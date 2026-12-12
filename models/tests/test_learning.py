"""Shortage tickets are negative reinforcement: after the event they correct next edition's sizing."""

from __future__ import annotations

import datetime as dt

import pandas as pd

from octa_models import learning
from octa_models.derived import procurement
from octa_models.feedback import FieldRecord, ZoneMatcher, record_from_ticket
from octa_models.mapdata import Zone


def test_text_to_signals():
    e = learning.extract_signals
    assert e("S-au terminat prelungitoarele la food court 2, mai trebuie 30") == (
        {"item:extension-leads": 30.0}, {})
    assert e("Nu mai avem prelungitoare la food court 2") == ({"item:extension-leads": 0.0}, {})
    assert e("Mai trebuie 200 m de cablu la arena") == ({"item:power-cables": 200.0}, {})
    assert e("Lipsă bride metalice la scena 3") == ({"item:cable-ties-metal": 0.0}, {})
    assert e("Inventar: au rămas 300 m cablu nefolosit") == ({}, {"item:power-cables": 300.0})
    assert e("cineva a leșinat lângă bariera din stânga") == ({}, {})  # no stock cue


def test_closed_ticket_carries_signal_without_text():
    t = {"id": 1, "title": "Nu ajung gardurile la main stage", "description": "mai trebuie 60 m",
         "status": "done", "created_at": "2027-07-10T20:00:00Z",
         "updated_at": "2027-07-10T20:30:00Z"}
    r = record_from_ticket(t, ZoneMatcher())
    assert r.shortage == {"item:fences": 60.0} and r.zone == "zone:main-stage"
    assert not hasattr(r, "title")


def _rec(i, short=None, over=None):
    return FieldRecord("api", str(i), "logistics", None, "high", "2027-07-10T20:00:00Z", None,
                       None, short or {}, over or {})


def test_update_penalises_shortage_and_overstock():
    ordered = {"item:power-cables": 1000.0, "item:fences": 300.0}
    ev = learning.evidence([_rec(1, {"item:power-cables": 200.0}),
                            _rec(2, {"item:power-cables": 0.0}),  # default units per ticket
                            _rec(3, over={"item:fences": 60.0})])
    f = learning.update({}, ev, ordered, eta=1.0)
    assert abs(f["item:power-cables"] - 1.3) < 1e-6  # (1000 + 200 + 100) / 1000
    assert abs(f["item:fences"] - 0.8) < 1e-6        # (300 - 60) / 300
    # a deliberate safety margin is not learned away: implied need vs predicted p50
    f2 = learning.update({}, learning.evidence([_rec(4, over={"item:fences": 20.0})]),
                         {"item:fences": 320.0}, {"item:fences": 300.0}, eta=1.0)
    assert abs(f2["item:fences"] - 1.0) < 1e-6


def test_post_event_corrections_change_next_recommendation(tmp_path):
    path = tmp_path / "corr.json"
    c = learning.learn_post_event([_rec(1, {"item:extension-leads": 300.0})],
                                  {"item:extension-leads": 750.0}, 2027, path=path)
    f = c["factors"]["item:extension-leads"]
    assert f > 1.2 and learning.load_corrections(path)["history"][0]["edition"] == 2027
    zs = {"zone:main-stage": Zone("zone:main-stage", "stage", "Main", 60000, 0, 0)}
    occ = pd.DataFrame([dict(zone="zone:main-stage", time="2027-07-10T20:00:00Z",
                             date="2027-07-10", day_index=3, hour=23, people=70000,
                             capacity=60000, p10=65000, p90=76000)])
    days = [dict(date="2027-07-10", people=150000, p10=140000, p90=160000)]
    args = (occ, None, days, dt.date(2026, 12, 12), dt.date(2027, 7, 7), None, zs)
    plain = {r["entity"]: r for r in procurement.recommend(*args)}
    fixed = {r["entity"]: r for r in procurement.recommend(*args, c["factors"])}
    a, b = plain["item:extension-leads"], fixed["item:extension-leads"]
    assert b["quantity"] > a["quantity"] and "Corectat" in b["rationale"]
    assert plain["item:fences"]["quantity"] == fixed["item:fences"]["quantity"]


def test_fake_world_learns_over_editions():
    base = {i: 1000.0 for i in learning.TRUE_FACTOR}
    price = {i: 10.0 for i in base}
    mult = {i: 2.0 for i in base}
    rep = learning.simulate(base, price, mult, editions=4)
    eds = rep["editions"]
    assert eds[-1]["emergency_cost_eur"] < 0.3 * eds[0]["emergency_cost_eur"]
    assert eds[-1]["shortage_tickets"] < eds[0]["shortage_tickets"]
    assert eds[-1]["mean_abs_error_pct"] < eds[0]["mean_abs_error_pct"]
    for i, t in learning.TRUE_FACTOR.items():  # learned factors close to the hidden truth
        assert abs(rep["learned_factors"].get(i, 1.0) - t) < 0.15, i


def test_ticket_app_incidents_through_twin(tmp_path, monkeypatch):
    """The ticket app publishes tickets as incidents with zone 'unknown'; models finds the zone in
    the text, reads the shortage, and recovers reports it missed from the twin (restart)."""
    from octa_models.feedback import FieldStore

    s = FieldStore(tmp_path / "log.jsonl")
    env = lambda t, e, p, at: {"type": t, "entity": e, "payload": p, "time": at}  # noqa: E731
    s.on_twin_event(env("incident.reported", "incident:A",
                        {"zone": "unknown", "category": "logistics", "severity": 3,
                         "description": "Nu mai avem prelungitoare la food court 1\nmai trebuie 25"},
                        "2027-07-09T18:00:00Z"))
    assert s.on_twin_event(env("incident.updated", "incident:A", {"status": "resolved"},
                               "2027-07-09T18:30:00Z")) == 1
    r = s.records["twin:incident:A"]
    assert r.zone == "zone:food-court-1" and r.shortage == {"item:extension-leads": 25.0}
    assert r.duration_min == 30.0

    # missed report (models restarted): fetched from the twin's /state
    monkeypatch.setattr(s, "_twin_get", lambda path, params: {"layers": {"incident.reported": {
        "payload": {"zone": "unknown", "description": "S-au terminat bridele la arena"},
        "time": "2027-07-09T19:00:00Z"}}})
    assert s.on_twin_event(env("incident.updated", "incident:B", {"status": "resolved"},
                               "2027-07-09T19:10:00Z")) == 1
    assert s.records["twin:incident:B"].shortage == {"item:cable-ties-plastic": 0.0}

    # backfill after a restart: resolved incidents from /state/batch, open ones skipped
    monkeypatch.setattr(s, "_twin_get", lambda path, params: {"entities": {
        "incident:C": {"incident.reported": {"payload": {"description": "Lipsă fibră 150 m"},
                                             "time": "2027-07-09T20:00:00Z"},
                       "incident.updated": {"payload": {"status": "resolved"},
                                            "time": "2027-07-09T21:00:00Z"}},
        "incident:D": {"incident.reported": {"payload": {"description": "x"}, "time": "t"},
                       "incident.updated": {"payload": {"status": "open"}, "time": "t"}}}})
    assert s.backfill_from_twin() == 1 and s.backfill_from_twin() == 0
    assert s.records["twin:incident:C"].shortage == {"item:fiber-optic": 150.0}


def test_corrections_path_from_env(tmp_path, monkeypatch):
    import importlib

    monkeypatch.setenv("OCTA_CORRECTIONS", str(tmp_path / "c.json"))
    m = importlib.reload(learning)
    try:
        assert m.CORRECTIONS_PATH == tmp_path / "c.json"
    finally:
        monkeypatch.delenv("OCTA_CORRECTIONS")
        importlib.reload(learning)


def test_consumable_kits_add_up():
    from octa_models.derived import consumables
    from octa_models.mapdata import load_assets, load_map

    zones, _ = load_map()
    a = load_assets()
    inst = consumables.installed(a, zones)
    kits = consumables.kits(a, zones)
    for item, k in kits.items():
        need = consumables.needs(a, zones)[item]
        assert abs(sum(k["by_zone"].values()) - need) <= max(2, 0.01 * need), item
    pc = kits["item:power-cables"]["by_type"]
    assert set(pc) == {"63A", "32A", "16A"} and all(v > 0 for v in pc.values())
    assert abs(sum(pc.values()) - consumables.needs(a, zones)["item:power-cables"]) < 5
    assert inst["item:power-cables"] > 0
