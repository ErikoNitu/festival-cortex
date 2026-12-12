"""Assistant: the tool loop over the world model and the live twin (contract examples), no real LLM."""

from __future__ import annotations

import json

from octa_models import assistant
from octa_models.config import CONTRACTS_DIR
from octa_models.world import WorldEngine

EXAMPLES = CONTRACTS_DIR / "examples"


class FakeResponse:
    def __init__(self, body: dict):
        self.body = body

    def raise_for_status(self) -> None:
        pass

    def json(self) -> dict:
        return self.body


def fake_twin(url: str, params: dict, timeout: float) -> FakeResponse:
    occ = json.loads((EXAMPLES / "zone.occupancy.json").read_text())
    inc = json.loads((EXAMPLES / "incident.reported.json").read_text())
    if params["kind"] == "zone":
        return FakeResponse({"entities": {occ["entity"]: {"zone.occupancy": occ}}})
    return FakeResponse({"entities": {inc["entity"]: {"incident.reported": inc}}})


def test_chat_runs_tools_and_answers():
    world = WorldEngine()
    ctx = assistant.Context(
        engine=lambda: None, world=lambda: world, twin_url="http://twin", http=fake_twin
    )
    seen: list[dict] = []

    def complete(body: dict) -> dict:
        seen.append(body)
        if len(seen) == 1:
            calls = [
                (
                    "simulate_crowd",
                    {
                        "day": "2027-07-10",
                        "total": 140_000,
                        "closed_gates": [
                            {"zone": "zone:gate-north", "start_min": 120, "end_min": 300}
                        ],
                    },
                ),
                ("live", {}),
                ("overview", {}),  # engine not loaded: an error the model can read
                ("nope", {}),
            ]
            return {
                "content": None,
                "tool_calls": [
                    {
                        "id": f"c{i}",
                        "type": "function",
                        "function": {"name": n, "arguments": json.dumps(a)},
                    }
                    for i, (n, a) in enumerate(calls)
                ],
            }
        return {"content": "Main stage e peste capacitate."}

    out = assistant.chat(
        ctx,
        [{"role": "user", "content": "ce probleme avem la main stage?"}],
        {"tab": "live", "selected": "zone:main-stage"},
        complete,
    )

    assert out["answer"] == "Main stage e peste capacitate."
    assert out["sources"] == [
        "world model (simulare de flux)",
        "starea live din twin",
        "prognoza de bază",
    ]
    assert "zone:main-stage" in seen[0]["messages"][0]["content"]  # the view reaches the model
    results = {
        m["tool_call_id"]: json.loads(m["content"])
        for m in seen[1]["messages"]
        if m["role"] == "tool"
    }
    sim, live, overview, unknown = results["c0"], results["c1"], results["c2"], results["c3"]
    assert sim["most_crowded"] and sim["biggest_changes_vs_normal_day"]
    assert live["zones"]["zone:main-stage"]["pct"] == 119
    assert live["open_incidents"][0]["severity"] == 4
    assert live["forecast_next_2h"]["observed_zones"] == 1
    assert "error" in overview and "error" in unknown


def test_last_step_forbids_tools():
    world = WorldEngine()
    ctx = assistant.Context(engine=lambda: None, world=lambda: world)
    choices: list[str] = []

    def complete(body: dict) -> dict:
        choices.append(body["tool_choice"])
        if body["tool_choice"] == "none":
            return {"content": "gata"}
        return {"tool_calls": [{"id": "x", "function": {"name": "venue", "arguments": "{}"}}]}

    out = assistant.chat(ctx, [{"role": "user", "content": "zone?"}], None, complete)
    assert out["answer"] == "gata"
    assert choices[-1] == "none" and len(choices) == assistant.MAX_STEPS


def test_endpoint_needs_key(monkeypatch):
    monkeypatch.setenv("OCTA_SUBSCRIBE", "0")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    from fastapi.testclient import TestClient

    from octa_models import api

    r = TestClient(api.app).post(
        "/assistant/chat", json={"messages": [{"role": "user", "content": "salut"}]}
    )
    assert r.status_code == 503
