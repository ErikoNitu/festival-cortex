import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from twin.main import create_app

EX = Path(__file__).resolve().parents[2] / "contracts" / "examples"


def load(name):
    return json.loads((EX / f"{name}.json").read_text())


@pytest.fixture()
def client():
    with TestClient(create_app()) as c:
        yield c


def test_examples_state_timeseries_at(client):
    envs = [json.loads(p.read_text()) for p in sorted(EX.glob("*.json"))]
    assert client.post("/events", json=envs).json() == {"accepted": len(envs)}

    occ = load("zone.occupancy")
    later = {
        **occ,
        "id": "01JF8Z7Q4N2W8R3T5Y6V7J8P9R",
        "time": "2027-07-10T20:00:00Z",
        "payload": {"people": 31000, "capacity": 25000},
    }
    assert client.post("/events", json=later).status_code == 202

    ent = occ["entity"]
    layers = client.get("/state", params={"entity": ent}).json()["layers"]
    assert layers["zone.occupancy"]["payload"]["people"] == 31000
    at = client.get("/state", params={"entity": ent, "at": "2027-07-10T19:30:00Z"}).json()["layers"]
    assert at["zone.occupancy"]["payload"]["people"] == 29800
    assert (
        "zone.occupancy"
        not in client.get("/state", params={"entity": ent, "at": "2027-07-10T18:00:00Z"}).json()["layers"]
    )

    ts = client.get("/timeseries", params={"entity": ent, "type": "zone.occupancy"}).json()["points"]
    assert [p["payload"]["people"] for p in ts] == [29800, 31000]

    b = client.get("/state/batch", params={"kind": "zone", "types": "zone.occupancy"}).json()
    assert b["entities"][ent]["zone.occupancy"]["payload"]["people"] == 31000
    assert any(t["type"] == "zone.occupancy" for t in client.get("/registry").json()["types"])


def test_validation_and_unknown_type(client):
    bad = {**load("zone.occupancy"), "payload": {"people": "many"}}
    assert client.post("/events", json=bad).status_code == 422
    assert client.post("/events", json={"nope": 1}).status_code == 422
    unk = {**load("zone.occupancy"), "type": "brand.new", "payload": {"x": 1}}
    assert client.post("/events", json=unk).status_code == 202
    assert client.get("/state", params={"entity": unk["entity"]}).json()["layers"]["brand.new"]


def test_ws_wildcard(client):
    with client.websocket_connect("/ws?types=zone.*&scenario=live") as ws:
        client.post("/events", json=load("incident.reported"))  # filtered out
        client.post("/events", json=load("zone.occupancy"))
        assert ws.receive_json()["type"] == "zone.occupancy"
