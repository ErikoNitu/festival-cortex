"""Derived layers (zone.power, zone.food_demand, sponsor.traffic, zone.risk,
procurement.recommendation) on synthetic history generated with stand-in attendance."""

from __future__ import annotations

import datetime as dt
import json
import time
from pathlib import Path

import pandas as pd
import pytest

from octa_models import calibrate, synth_onsite
from octa_models.config import CONTRACTS_DIR, EDITIONS, ITEMS
from octa_models.derived import food, occupancy_fallback, power, procurement, risk, sponsor, weather
from octa_models.mapdata import load_lineup_2027, load_map

ED = EDITIONS[2027]
SHAPE = [0.70, 0.76, 0.90, 1.0, 0.82]


def _days(sat: float = 155000, rel: float = 0.10) -> list[dict]:
    return [dict(date=d.isoformat(), people=int(sat * s), p10=int(sat * s * (1 - rel)),
                 p90=int(sat * s * (1 + rel))) for d, s in zip(ED.fest_days, SHAPE)]


@pytest.fixture(scope="module")
def hist(tmp_path_factory) -> Path:
    out = tmp_path_factory.mktemp("history")
    att = synth_onsite.fake_attendance()
    att.to_csv(out / "attendance_daily.csv", index=False)
    synth_onsite.generate_onsite(att, out_dir=out)
    return out


@pytest.fixture(scope="module")
def calib(hist) -> dict:
    c = calibrate.fit(hist)
    p = calibrate.save(c, hist / "calib.json")
    return calibrate.load(p)


@pytest.fixture(scope="module")
def world():
    zones, sponsors = load_map()
    return zones, sponsors, load_lineup_2027()


def _example(type_: str) -> dict:
    return json.loads((CONTRACTS_DIR / "examples" / f"{type_}.json").read_text())


def test_generator_deterministic():
    att = synth_onsite.fake_attendance()
    a = synth_onsite.generate_onsite(att, write=False)
    b = synth_onsite.generate_onsite(att, write=False)
    for k in a:
        pd.testing.assert_frame_equal(a[k], b[k])
    occ = a["occupancy_hourly"]
    sat_main = occ[(occ.zone == "zone:main-stage") & (occ.day_index == 3)]
    assert (sat_main.people / sat_main.capacity).max() > 1.0  # Saturday headliner over capacity
    assert a["procurement"]["emergency"].any()


def test_calibration_recovers_patterns(calib):
    b = dict(zip(calib["risk"]["features"], calib["risk"]["beta"]))
    assert b["occ_excess"] > 1 and b["heat"] > 0.05
    main = calib["power"]["zone:main-stage"]
    assert main["concert"] + main["concert_pop"] > 500
    assert calib["food"]["food"]["temp_coef"] > 0
    assert calib["procurement"]["item:fences"]["emergency_mult"] > 1.8


def _occ_from_example(type_: str, people: int, capacity: int, zone: str | None = None):
    ex = _example(type_)
    t = dt.datetime.fromisoformat(ex["time"].replace("Z", "+00:00"))
    local_hour = (t.hour + 3) % 24
    return pd.DataFrame([dict(zone=zone or ex["entity"], time=ex["time"], date="2027-07-10",
                              day_index=3, hour=local_hour, people=people, capacity=capacity,
                              p10=int(people * 0.9), p90=int(people * 1.1))])


def test_contract_example_entities(calib, world):
    zones, sponsors, lineup = world
    wx = weather.forecast_weather(calib, ED.fest_days)
    rk = risk.zone_risk(_occ_from_example("zone.risk", 30750, 25000), calib, zones, lineup, wx)
    r = rk.iloc[0]
    assert r.entity == _example("zone.risk")["entity"]
    assert 0 <= r.score <= 1 and isinstance(r.reasons, list) and r.reasons
    assert any("123%" in x for x in r.reasons)

    pw = power.zone_power(_occ_from_example("zone.power", 25000, 25000), calib, zones, lineup)
    assert set(_example("zone.power")["payload"]) <= set(pw.columns)
    assert pw.iloc[0].p90_kw >= pw.iloc[0].kw > 0

    fd = food.food_demand(_occ_from_example("zone.food_demand", 2500, 3000), calib, zones, wx)
    assert set(_example("zone.food_demand")["payload"]) <= set(fd.columns)
    assert fd.iloc[0].portions_per_hour > 0

    sp_ex = _example("sponsor.traffic")
    occ = pd.concat([_occ_from_example("sponsor.traffic", 6000, 8000, z)
                     for z in sponsors[sp_ex["entity"]].zones])
    sp = sponsor.sponsor_traffic(occ, calib, zones, sponsors)
    row = sp[sp.entity == sp_ex["entity"]].iloc[0]
    assert set(sp_ex["payload"]) <= set(sp.columns) and row.passersby_per_hour > 0


def test_risk_monotone(calib, world):
    zones, _, lineup = world
    base = _occ_from_example("zone.risk", 15000, 25000)
    lo = risk.zone_risk(base, calib, zones, lineup).score.iloc[0]
    hi = risk.zone_risk(base.assign(people=31000), calib, zones, lineup).score.iloc[0]
    assert hi > lo
    cool = pd.DataFrame([dict(date="2027-07-10", hour=int(base.hour.iloc[0]), temp_c=24.0)])
    hot = cool.assign(temp_c=33.0)
    s_cool = risk.zone_risk(base, calib, zones, lineup, cool).score.iloc[0]
    s_hot = risk.zone_risk(base, calib, zones, lineup, hot)
    assert s_hot.score.iloc[0] > s_cool and "33°C" in s_hot.reasons.iloc[0]


def _pipeline(calib, world, days):
    zones, sponsors, lineup = world
    occ = occupancy_fallback.fallback_occupancy(days, calib, zones, lineup)
    wx = weather.forecast_weather(calib, ED.fest_days)
    pw = power.zone_power(occ, calib, zones, lineup)
    out = dict(occ=occ, power=pw, food=food.food_demand(occ, calib, zones, wx),
               sponsor=sponsor.sponsor_traffic(occ, calib, zones, sponsors),
               risk=risk.zone_risk(occ, calib, zones, lineup, wx))
    out["proc"] = procurement.recommend(occ, pw, days, dt.date(2026, 12, 12), ED.fest_start,
                                        calib, zones)
    return out


def test_pipeline_fast_and_complete(calib, world):
    t = time.perf_counter()
    out = _pipeline(calib, world, _days())
    assert time.perf_counter() - t < 2.0
    assert len(out["occ"]) == 5 * 24 * len(world[0])
    assert out["risk"].score.between(0, 1).all()
    recs = {r["entity"]: r for r in out["proc"]}
    assert set(recs) == set(ITEMS)
    keys = set(_example("procurement.recommendation")["payload"])
    for r in recs.values():
        assert keys <= set(r)
        assert dt.date(2026, 12, 12) <= dt.date.fromisoformat(r["order_by"]) < ED.fest_start
        assert r["cost_late_eur"] > r["cost_at_order_by_eur"] > 0
    f = recs["item:fences"]
    # the official map's main-stage field (~14.5k m2) is far smaller than the old traced lawn, so more overflow barrier
    assert 150 <= f["quantity"] <= 700
    assert dt.date(2027, 4, 1) <= dt.date.fromisoformat(f["order_by"]) <= dt.date(2027, 5, 15)


def test_fences_grow_with_saturday_crowd(calib, world):
    zones, _, lineup = world
    days = _days()
    occ = occupancy_fallback.fallback_occupancy(days, calib, zones, lineup)
    pw = power.zone_power(occ, calib, zones, lineup)
    base = procurement.recommend(occ, pw, days, dt.date(2026, 12, 12), ED.fest_start, calib)
    sat = (occ.zone == "zone:main-stage") & (occ.day_index == 3)
    occ2 = occ.copy()
    occ2.loc[sat, ["people", "p10", "p90"]] = (occ2.loc[sat, ["people", "p10", "p90"]]
                                               * 1.15).round()
    more = procurement.recommend(occ2, pw, days, dt.date(2026, 12, 12), ED.fest_start, calib)
    def q(rs):
        return next(r["quantity"] for r in rs if r["entity"] == "item:fences")

    assert q(more) > q(base)
