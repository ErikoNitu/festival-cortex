import json
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from octa_contracts import new_event

from twin.dispatch import distances
from twin.main import create_app

EX = Path(__file__).resolve().parents[2] / "contracts" / "examples"


@pytest.fixture()
def client():
    with TestClient(create_app()) as c:
        yield c


def test_dispatch_medics_first_by_distance(client):
    staff = {s["id"]: s for s in client.app.state.world.staff}
    medics = [i for i, s in staff.items() if s["role"] == "medic"][:2]
    paza = next(i for i, s in staff.items() if s["role"] == "paza")
    # medic 0 far (gate-south), medic 1 near (medical-1), paza right at the incident
    evs = [
        new_event("staff.status", medics[0], {"available": True, "zone": "zone:gate-south"}, "t"),
        new_event("staff.status", medics[1], {"available": True, "zone": "zone:medical-1"}, "t"),
        new_event("staff.status", paza, {"available": True, "zone": "zone:main-stage"}, "t"),
    ]
    client.post("/events", json=[e.model_dump(mode="json") for e in evs]).raise_for_status()
    inc = json.loads((EX / "incident.reported.json").read_text())
    client.post("/events", json=inc).raise_for_status()
    inc_zone = inc["payload"]["zone"]

    r = client.get("/dispatch/candidates", params={"incident": inc["entity"]}).json()
    ids = [c["id"] for c in r["candidates"]]
    assert ids[:2] == [medics[1], medics[0]]
    assert paza not in ids  # paza lacks medical authority or ranks after medics
    usable = next(z for z in client.app.state.world.zones if z["id"] == inc_zone)["usable_m2"]
    want = distances(client.app.state.world.walk_graph, inc_zone)["zone:medical-1"]
    assert (
        r["candidates"][0]["distance_m"] == round(want + 0.5 * usable**0.5)
        and r["candidates"][0]["eta_min"] > 0
    )
    assert "ETA" in r["candidates"][0]["reason"]
    assert client.get("/dispatch/candidates", params={"incident": "incident:nope"}).status_code == 404


def test_sim_play_publishes_occupancy(client):
    assert client.post("/sim/play", json={"scenario": "../x"}).status_code in (404, 422)
    assert client.post("/sim/play", json={"scenario": "nope"}).status_code == 404
    assert (
        client.post("/sim/play", json={"scenario": "saturday-headliner", "speed": 100000}).status_code == 200
    )
    for _ in range(50):
        layers = client.get("/state", params={"entity": "zone:main-stage"}).json()["layers"]
        if "zone.occupancy" in layers and not client.get("/sim/status").json()["running"]:
            break
        time.sleep(0.1)
    assert layers["zone.occupancy"]["payload"]["sim_time"].startswith("2027-07-10T21:00")
    s = client.get("/sim/status").json()
    assert s["scenario"] == "saturday-headliner" and s["sim_time"].startswith("2027-07-10T21:00")
    assert client.post("/sim/stop").json() == {"running": False}


def test_walk_minutes_to_zone(client):
    r = client.get("/walk", params={"to": "zone:main-stage"}).json()
    eta = r["eta_min"]
    assert eta["zone:main-stage"] == 0
    assert 0 < eta["zone:golden-circle"] < eta["zone:camping"]
    assert client.get("/walk", params={"to": "zone:nowhere"}).status_code == 404
