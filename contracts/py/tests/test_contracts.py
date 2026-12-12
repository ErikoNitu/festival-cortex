import json
from pathlib import Path

import pytest

from octa_contracts import Envelope, Registry, new_event

ROOT = Path(__file__).resolve().parents[2]
REG = Registry.load(ROOT / "types")
EXAMPLES = sorted((ROOT / "examples").glob("*.json"))


@pytest.mark.parametrize("path", EXAMPLES, ids=lambda p: p.stem)
def test_example_valid(path):
    env = Envelope.model_validate(json.loads(path.read_text()))
    assert env.type == path.stem and REG.get(env.type)
    assert REG.validate(env) == []


def test_bad_payload():
    ev = json.loads((ROOT / "examples/incident.reported.json").read_text())
    ev["payload"]["severity"] = 9
    assert REG.validate(Envelope.model_validate(ev))


def test_new_event_roundtrip():
    e = new_event("zone.risk", "zone:camping", {"score": 0.5}, "models")
    assert e.model_dump(mode="json")["time"].endswith("Z") and REG.validate(e) == []
