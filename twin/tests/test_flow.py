import json
import time
from pathlib import Path

from fastapi.testclient import TestClient

from twin.main import create_app

ROOT = Path(__file__).resolve().parents[2]
BASELINE = ROOT / "data" / "scenarios" / "attendance-baseline.json"


def _run(scenario: str, scale: float = 1.0):
    ev = json.loads(BASELINE.read_text())
    ev["scenario"] = scenario
    for d in ev["payload"]["days"]:
        d["people"] = round(d["people"] * scale)
    q = f"/state/batch?kind={{}}&types={{}}&scenario={scenario}&at=2027-07-10T{{}}:00:00Z"
    with TestClient(create_app()) as c:
        assert c.post("/events", json=ev).status_code == 202
        for _ in range(100):  # handlers run as background tasks
            if c.get(q.format("asset", "gate.forecast.queue", "13")).json()["entities"]:
                break
            time.sleep(0.05)
        zones = c.get(q.format("zone", "zone.forecast.occupancy", "19")).json()["entities"]
        gates = c.get(q.format("asset", "gate.forecast.queue", "13")).json()["entities"]
        cap = {z["id"]: z["capacity"] for z in c.app.state.world.zones}
    return zones, gates, cap


def test_attendance_to_occupancy():
    zones, _, cap = _run("scn-test")
    p = zones["zone:main-stage"]["zone.forecast.occupancy"]["payload"]
    assert (
        p["capacity"] == cap["zone:main-stage"] and p["p10"] <= p["people"] <= p["p90"] and p["density"] > 0
    )
    assert 0.95 <= p["people"] / p["capacity"] <= 1.05  # Saturday headliner, baseline 140k
    for sid in ("arena", "essence-stage", "hype-stage", "beach-stage"):
        q = zones[f"zone:{sid}"]["zone.forecast.occupancy"]["payload"]
        assert 0.15 <= q["people"] / q["capacity"] <= 0.45, sid
    assert zones["zone:golden-circle"]["zone.forecast.occupancy"]["payload"]["people"] > 0
    assert zones["zone:parking"]["zone.forecast.occupancy"]["payload"]["people"] == 0  # arrival hours only
    # baseline: only the headliner's stage may reach capacity; no other zone is overcrowded (beach was at 240%)
    for zid, layers in zones.items():
        q = layers["zone.forecast.occupancy"]["payload"]
        if zid not in ("zone:main-stage", "zone:golden-circle"):
            assert q["people"] <= q["capacity"], (zid, q["people"], q["capacity"])
    over, _, _ = _run("scn-test2", 1.2)  # +20% attendance goes clearly over capacity
    assert over["zone:main-stage"]["zone.forecast.occupancy"]["payload"]["people"] > 1.15 * p["capacity"]


def test_gate_queues_at_opening():
    _, gates, _ = _run("scn-gates")
    waits = [g["gate.forecast.queue"]["payload"]["wait_min"] for g in gates.values()]
    assert gates and max(waits) > 0 and min(waits) >= 0
