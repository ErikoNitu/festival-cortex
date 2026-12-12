import json
from pathlib import Path

from fastapi.testclient import TestClient

from twin.main import create_app

EX = Path(__file__).resolve().parents[2] / "contracts" / "examples" / "zone.occupancy.json"


def test_state_survives_restart(tmp_path):
    db = tmp_path / "sub" / "twin.db"
    env = json.loads(EX.read_text())
    with TestClient(create_app(db_path=db)) as c:
        assert c.post("/events", json=env).status_code == 202
    with TestClient(create_app(db_path=db)) as c:
        layers = c.get("/state", params={"entity": env["entity"], "scenario": env["scenario"]}).json()[
            "layers"
        ]
    assert layers["zone.occupancy"]["payload"] == env["payload"]


def test_module_app_accepts_events():
    # the app uvicorn serves (built from TWIN_DB_PATH) must be wired like create_app's
    from twin.main import app

    assert TestClient(app).post("/events", json=json.loads(EX.read_text())).status_code == 202
