import json
import time
from pathlib import Path

from fastapi.testclient import TestClient

from twin.main import create_app

EX = Path(__file__).resolve().parents[2] / "contracts" / "examples"


def test_attendance_to_occupancy():
    ev = json.loads((EX / "attendance.forecast.json").read_text())
    ev["scenario"] = "scn-test"
    q = "/state/batch?kind=zone&types=zone.forecast.occupancy&scenario=scn-test&at=2027-07-10T19:00:00Z"
    with TestClient(create_app()) as c:
        assert c.post("/events", json=ev).status_code == 202
        for _ in range(50):  # handler runs as a background task
            ents = c.get(q).json()["entities"]
            if "zone:main-stage" in ents:
                break
            time.sleep(0.05)
        p = ents["zone:main-stage"]["zone.forecast.occupancy"]["payload"]
        assert p["capacity"] == 25000 and 0.85 * 25000 <= p["people"] <= 1.05 * 25000
        assert p["p10"] <= p["people"] <= p["p90"]
        assert "zone:camping" in ents
