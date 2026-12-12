"""Closed tasks feed the model: classification, zone matching, dedup, risk and staffing update."""

from __future__ import annotations

import json

import pandas as pd

from octa_models.config import CONTRACTS_DIR
from octa_models.derived.field_risk import adjust_risk
from octa_models.derived.staffing import staffing_summary, zone_staffing
from octa_models.feedback import (
    FieldRecord,
    FieldStats,
    FieldStore,
    ZoneMatcher,
    classify,
    record_from_ticket,
)
from octa_models.mapdata import Zone


def test_classify_and_zone_match():
    m = ZoneMatcher()
    assert classify("cineva a leșinat lângă bariera din stânga") == "medical"
    assert classify("nu merge sonorizarea la scena 2") == "tech"
    assert classify("x", "Securitate / security") == "security"
    # aliases come from the twin's map
    assert m.match("cineva a leșinat lângă bariera din stânga la main stage") == "zone:main-stage"
    assert m.match("nimic aici") is None


def test_ticket_record_only_when_done():
    m = ZoneMatcher()
    t = {"id": 7, "title": "Toaletele de la food court 1 sunt pline", "description": "",
         "category": "", "priority": "high", "status": "done",
         "created_at": "2027-07-10T18:00:00Z", "updated_at": "2027-07-10T18:40:00Z"}
    r = record_from_ticket(t, m)
    assert r and r.category == "sanitation" and r.zone == "zone:food-court-1"
    assert r.duration_min == 40.0
    assert record_from_ticket({**t, "status": "todo"}, m) is None


def test_store_dedup_and_persist(tmp_path):
    p = tmp_path / "log.jsonl"
    s = FieldStore(p)
    r = FieldRecord("api", "1", "medical", "zone:main-stage", "high", "2027-07-10T20:00:00Z",
                    "2027-07-10T20:30:00Z", 30.0)
    assert s.add([r, r]) == 1
    assert s.add([r]) == 0
    assert FieldStore(p).stats().n == 1


def test_twin_incident_events_close_the_loop(tmp_path):
    s = FieldStore(tmp_path / "log.jsonl")
    rep = json.loads((CONTRACTS_DIR / "examples" / "zone.risk.json").read_text())  # any envelope
    base = {k: rep[k] for k in ("version", "source", "emitted_at", "scenario")}
    s.on_twin_event({**base, "type": "incident.reported", "entity": "incident:01A",
                     "time": "2027-07-10T20:00:00Z",
                     "payload": {"zone": "zone:main-stage", "category": "medical", "severity": 4,
                                 "description": "a leșinat"}})
    assert s.stats().n == 0
    s.on_twin_event({**base, "type": "incident.updated", "entity": "incident:01A",
                     "time": "2027-07-10T20:18:00Z", "payload": {"status": "resolved"}})
    st = s.stats()
    assert st.n == 1 and st.by_zone == {"zone:main-stage": 1}
    assert st.resolution_min["medical"] == 18.0


def _occ_and_risk():
    zones = {"zone:main-stage": Zone("zone:main-stage", "stage", "Main", 60000, 0, 0),
             "zone:food-court-1": Zone("zone:food-court-1", "food", "Food", 8000, 0, 0)}
    times = [f"2027-07-10T{h:02d}:00:00Z" for h in range(16, 22)]
    occ = pd.DataFrame([dict(zone=z, time=t, date="2027-07-10", day_index=3, hour=i + 19,
                             people=p, capacity=zones[z].capacity, p10=p * .9, p90=p * 1.1)
                        for i, t in enumerate(times)
                        for z, p in (("zone:main-stage", 50000 + 3000 * i),
                                     ("zone:food-court-1", 5000))])
    risk = pd.DataFrame([dict(entity=r.zone, time=r.time, score=0.3, reasons=[])
                         for r in occ.itertuples()])
    return zones, occ, risk


def test_field_tasks_raise_risk_and_staffing_where_they_happen():
    zones, occ, risk = _occ_and_risk()
    stats = FieldStats.from_records([
        FieldRecord("api", str(i), "medical", "zone:main-stage", "high",
                    "2027-07-08T20:00:00Z", None, 60.0) for i in range(10)])
    adj = adjust_risk(risk, stats)
    main = adj[adj.entity == "zone:main-stage"]
    food = adj[adj.entity == "zone:food-court-1"]
    assert (main.score > 0.3).all() and (food.score < 0.3).all()
    assert any("tichete închise" in x for x in main.iloc[0].reasons)

    base = zone_staffing(occ, zones, adjust_risk(risk, None), FieldStats())
    upd = zone_staffing(occ, zones, adj, stats)
    b = base[base.entity == "zone:main-stage"].staff_needed.sum()
    u = upd[upd.entity == "zone:main-stage"].staff_needed.sum()
    assert u > b  # more field tasks + slower resolution -> more people at the main stage


def test_staffing_contract_and_savings():
    zones, occ, risk = _occ_and_risk()
    st = zone_staffing(occ, zones, adjust_risk(risk, None))
    ex = json.loads((CONTRACTS_DIR / "examples" / "zone.staffing.json").read_text())
    row = st.iloc[0]
    for k in ("staff_needed", "p90_staff_needed", "by_role", "reasons"):
        assert k in ex["payload"] and k in st.columns
    assert row.p90_staff_needed >= row.staff_needed > 0
    assert set(row.by_role) == set(ex["payload"]["by_role"])
    s = staffing_summary(st)
    assert s["flat_staff_hours"] >= s["staff_hours"] > 0 and s["savings_eur"] >= 0
