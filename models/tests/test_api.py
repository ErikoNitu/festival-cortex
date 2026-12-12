"""End-to-end: contract examples validate against our registry, the engine's events validate too,
twin-style occupancy goes through the derived chain, and the HTTP API answers."""

from __future__ import annotations

import json
import re
import time

import pytest
import yaml

from octa_models.config import ARTIFACTS_DIR, CONTRACTS_DIR

OUR_TYPES = ["attendance.forecast", "sales.forecast", "zone.power", "zone.food_demand",
             "sponsor.traffic", "zone.risk", "procurement.recommendation", "scenario.completed",
             "zone.staffing", "budget.proposal"]
ENVELOPE_KEYS = {"id", "type", "version", "source", "entity", "time", "emitted_at", "scenario",
                 "payload"}


def _registry() -> dict:
    return {t: yaml.safe_load((CONTRACTS_DIR / "types" / f"{t}.yaml").read_text())
            for t in OUR_TYPES}


def _check_fields(payload: dict, spec: dict, where: str) -> None:
    for name, f in spec.items():
        if not isinstance(f, dict):
            continue
        if f.get("required") and name not in payload:
            raise AssertionError(f"{where}: missing required field {name}")
        if name not in payload:
            continue
        v = payload[name]
        if f.get("type") == "number":
            assert isinstance(v, (int, float)), f"{where}.{name} not a number"
            if "min" in f:
                assert v >= f["min"] - 1e-9, f"{where}.{name} < min"
            if "max" in f:
                assert v <= f["max"] + 1e-9, f"{where}.{name} > max"
        if f.get("type") == "array":
            assert isinstance(v, list), f"{where}.{name} not a list"
            items = f.get("items")
            if isinstance(items, dict):
                for i, it in enumerate(v):
                    _check_fields(it, items, f"{where}.{name}[{i}]")


def validate(ev: dict, reg: dict) -> None:
    assert ENVELOPE_KEYS <= set(ev), f"envelope keys missing: {ENVELOPE_KEYS - set(ev)}"
    assert ev["source"] == "models"
    spec = reg[ev["type"]]
    assert ev["entity"].split(":")[0] == spec["entity_kind"], ev["entity"]
    _check_fields(ev["payload"], spec["payload"], ev["type"])
    json.dumps(ev)  # JSON-serialisable


@pytest.fixture(scope="session")
def reg():
    return _registry()


@pytest.fixture(scope="session")
def artifacts():
    if not ((ARTIFACTS_DIR / "sales_model.pt").exists()
            and (ARTIFACTS_DIR / "derived_calib.json").exists()):
        from octa_models import seed

        seed.main(["--quick", "--no-publish"])
    return ARTIFACTS_DIR


class Capture:
    def __init__(self):
        self.events: list[dict] = []
        self.outbox: list[dict] = []
        self.sent = 0

    def publish(self, evs):
        evs = list(evs)
        self.events += evs
        self.sent += len(evs)
        return len(evs)


def test_examples_match_registry(reg):
    for t in OUR_TYPES:
        ex = json.loads((CONTRACTS_DIR / "examples" / f"{t}.json").read_text())
        assert ex["type"] == t
        assert re.fullmatch(r"[0-9A-HJKMNP-TV-Z]{26}", ex["id"]), f"{t}: id is not a ULID"
        validate(ex, reg)
        assert "display" in reg[t] and "layer" in reg[t]["display"]


def test_twin_occupancy_through_derived_chain(reg, artifacts):
    from octa_models.scenario import Engine
    from octa_models.bus import new_event

    cap = Capture()
    eng = Engine(publisher=cap)
    st = eng.run_sales("scn-test", campaigns=[{"kind": "1+1", "start": "2027-03-10",
                                                "end": "2027-03-12", "ticket_types": ["thu"]}])
    # sales + attendance published first, attendance shaped like the contract example
    types = [e["type"] for e in cap.events]
    assert types == ["sales.forecast", "attendance.forecast"]
    att_ex = json.loads((CONTRACTS_DIR / "examples" / "attendance.forecast.json").read_text())
    att = cap.events[1]["payload"]
    assert len(att["days"]) == len(att_ex["payload"]["days"]) == 5
    assert set(att_ex["payload"]["days"][0]) <= set(att["days"][0])

    # pretend to be the twin: zone.forecast.occupancy envelopes for this scenario
    occ = eng.fallback_occupancy(st)
    twin_events = [new_event("zone.forecast.occupancy", r.zone,
                             {"people": r.people, "capacity": r.capacity, "p10": r.p10,
                              "p90": r.p90}, scenario="scn-test", time=r.time)
                   for r in occ.itertuples()]
    from octa_models.scenario import occupancy_events_to_df

    df = occupancy_events_to_df(twin_events)
    assert len(df) == len(occ)
    assert set(df["day_index"]) == {0, 1, 2, 3, 4}
    t0 = time.perf_counter()
    summary = eng.run_derived("scn-test", df, "twin")
    assert time.perf_counter() - t0 < 3
    for ev in cap.events:
        validate(ev, reg)
        assert ev["scenario"] == "scn-test"
    seen = {e["type"] for e in cap.events}
    assert seen == set(OUR_TYPES)
    assert cap.events[-1]["type"] == "scenario.completed"
    assert summary["occupancy_source"] == "twin"
    fences = next(p for p in summary["procurement"] if p["item"] == "item:fences")
    # official map: the main-stage field is ~14.5k m2, so a full Saturday overflows it and needs ~1 km of barrier
    assert 150 <= fences["quantity"] <= 1500


def test_http_api(monkeypatch, artifacts):
    monkeypatch.setenv("OCTA_SUBSCRIBE", "0")
    import importlib

    from fastapi.testclient import TestClient

    import octa_models.api as api

    api = importlib.reload(api)
    api.OCC_TIMEOUT = 0.2
    cap = Capture()
    import octa_models.scenario as sc

    monkeypatch.setattr(sc, "TwinPublisher", lambda *a, **k: cap)
    with TestClient(api.app) as c:
        assert c.get("/health").json()["status"] == "ok"
        r = c.post("/scenarios/sales", json={"campaigns": [
            {"kind": "1+1", "start": "2027-03-10", "end": "2027-03-12",
             "ticket_types": ["day-thu"]}]})
        assert r.status_code == 202
        sid = r.json()["scenario_id"]
        assert sid.startswith("scn-")
        for _ in range(100):
            d = c.get(f"/scenarios/{sid}").json()
            if d["status"] == "completed" and c.get("/scenarios/baseline").json()[
                    "status"] == "completed":
                break
            time.sleep(0.05)
        assert d["status"] == "completed", d
        assert d["occupancy_source"] == "fallback"
        assert d["delta_vs_baseline"]["tickets"] > 0
        assert d["delta_vs_baseline"]["by_type"]["day-thu"] > 0
        assert c.get("/scenarios/nope").status_code == 404
    done = [e for e in cap.events if e["type"] == "scenario.completed"]
    assert {e["scenario"] for e in done} >= {"baseline", sid}
