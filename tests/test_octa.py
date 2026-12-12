"""The ticket app speaking the Octa contract (CLAUDE.md, "Contractul"; app/octa.py).

contracts/examples/ doesn't exist in the repo yet; the task.acknowledged example below follows the
table in CLAUDE.md. When the examples land, load them here instead (CLAUDE.md asks every component to
run the contract's example through itself).
"""

import importlib
import re

import pytest
from fastapi.testclient import TestClient

AUTH = {"Authorization": "Bearer secret"}
ULID = re.compile(r"^[0-9A-HJKMNP-TV-Z]{26}$")
UTC_Z = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
ENVELOPE_KEYS = {"id", "type", "version", "source", "entity", "time", "emitted_at", "scenario", "payload"}

TASK_ACKNOWLEDGED_EXAMPLE = {
    "id": "01JF8Z7Q4N2W8R3T5Y6U7I8O9P",
    "type": "task.acknowledged",
    "version": 1,
    "source": "whatsapp-brain",
    "entity": None,  # filled with the task id the app published
    "time": "2027-07-10T21:05:00Z",
    "emitted_at": "2027-07-10T21:05:01Z",
    "scenario": "live",
    "payload": {"by": "staff:ana-pop", "eta_min": 3, "accepted": True},
}


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    monkeypatch.setenv("INTAKE_TOKEN", "secret")
    monkeypatch.setenv("TWIN_URL", "http://twin.test:8000")
    for var in ("SMTP_HOST", "SMTP_FROM", "PUBLIC_URL"):
        monkeypatch.delenv(var, raising=False)
    from app import ai, auth, db, main, octa

    for mod in (db, auth, octa, main):
        importlib.reload(mod)
    sent = []
    monkeypatch.setattr(octa, "sink", lambda events: sent.extend(events))
    monkeypatch.setattr(octa, "start_listener", lambda handle: None)  # no twin to connect to in tests
    monkeypatch.setattr(ai, "extract_ticket", lambda text, sender, ctx: {
        "title": "Sonorizare scena 2", "description": text, "priority": "urgent", "category": "tehnic"})
    with db.connect() as conn:
        auth.create_user(conn, "sef@festival.ro", "Șef Festival", "parola-buna")
    client = TestClient(main.app)
    assert client.post("/api/auth/login", json={"email": "sef@festival.ro", "password": "parola-buna"}).status_code == 200
    return client, sent, main


def check_envelope(env, type_, entity_prefix):
    assert set(env) == ENVELOPE_KEYS
    assert env["type"] == type_ and env["version"] == 1 and env["source"] == "tickets" and env["scenario"] == "live"
    assert ULID.match(env["id"])
    assert env["entity"].startswith(entity_prefix) and ULID.match(env["entity"].split(":", 1)[1])
    assert UTC_Z.match(env["time"]) and UTC_Z.match(env["emitted_at"])


def test_ticket_from_whatsapp_is_reported_as_an_incident(app):
    client, sent, _ = app
    r = client.post("/api/intake", headers=AUTH, json={"text": "nu merge sunetul la scena 2", "sender_name": "Mihai", "sender_jid": "40700000001@s.whatsapp.net"})
    assert r.status_code == 200
    (env,) = sent
    check_envelope(env, "incident.reported", "incident:")
    p = env["payload"]
    assert p["category"] == "technical" and p["severity"] == 5 and p["zone"] == "unknown"
    assert p["reporter"].startswith("contact:") and p["evidence"] == []
    assert env["entity"] == r.json()["ticket"]["incident_id"]


def test_assigning_a_volunteer_is_a_task_and_an_update(app):
    client, sent, _ = app
    vid = client.post("/api/volunteers", json={"name": "Ana Pop"}).json()["id"]
    q = client.get("/api/queues").json()[0]["id"]
    t = client.post("/api/tickets", json={"title": "Prelungitoare", "queue_id": q}).json()
    sent.clear()
    client.patch(f"/api/tickets/{t['id']}", json={"assignee_id": vid})
    task, upd = sent
    check_envelope(task, "task.assigned", "task:")
    assert task["payload"]["assignee"] == "staff:ana-pop" and task["payload"]["incident"] == t["incident_id"]
    assert None not in task["payload"].values()  # the twin rejects null for typed fields (due: expected string)
    check_envelope(upd, "incident.updated", "incident:")
    assert upd["payload"]["status"] == "assigned" and upd["payload"]["assignee"] == "staff:ana-pop"

    sent.clear()
    client.patch(f"/api/tickets/{t['id']}", json={"status": "done"})
    (done,) = sent
    assert done["type"] == "incident.updated" and done["payload"]["status"] == "resolved"


def test_task_acknowledged_from_the_twin_moves_the_ticket(app):
    client, sent, main = app
    vid = client.post("/api/volunteers", json={"name": "Ana Pop"}).json()["id"]
    q = client.get("/api/queues").json()[0]["id"]
    t = client.post("/api/tickets", json={"title": "Leșin la main stage", "queue_id": q, "assignee_id": vid}).json()
    assert t["task_id"].startswith("task:")

    env = dict(TASK_ACKNOWLEDGED_EXAMPLE, entity=t["task_id"])
    main.handle_acknowledged(env)
    after = next(x for x in client.get("/api/tickets").json() if x["id"] == t["id"])
    assert after["status"] == "in_progress" and after["ack_eta_min"] == 3 and after["ack_at"]


def test_declined_task_leaves_the_ticket_with_nobody(app):
    client, sent, main = app
    vid = client.post("/api/volunteers", json={"name": "Ana Pop"}).json()["id"]
    q = client.get("/api/queues").json()[0]["id"]
    t = client.post("/api/tickets", json={"title": "Garduri", "queue_id": q, "assignee_id": vid}).json()
    sent.clear()
    main.handle_acknowledged(dict(TASK_ACKNOWLEDGED_EXAMPLE, entity=t["task_id"], payload={"by": "staff:ana-pop", "accepted": False}))
    after = next(x for x in client.get("/api/tickets").json() if x["id"] == t["id"])
    assert after["assignee_id"] is None and after["task_id"] is None
    assert [e["payload"]["status"] for e in sent] == ["open"]


def test_unknown_or_broken_events_are_ignored(app):
    _, _, main = app
    main.handle_acknowledged({"type": "task.acknowledged", "entity": "task:NOPE", "payload": {}})
    main.handle_acknowledged({"type": "task.acknowledged", "entity": 42})


def test_nothing_is_sent_without_a_twin(app, monkeypatch):
    client, sent, _ = app
    monkeypatch.delenv("TWIN_URL")
    client.post("/api/intake", headers=AUTH, json={"text": "test"})
    assert sent == []


def test_health(app):
    client, _, _ = app
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_zone_is_resolved_from_the_twin_map(monkeypatch):
    from app import octa

    monkeypatch.setattr(octa, "_zones", [(" main stage ", "zone:main-stage"), (" poarta plaja ", "zone:gate-beach"),
                                         (" plaja ", "zone:beach")])
    assert octa.zone_for("cineva a leșinat lângă bariera din stânga la Main Stage") == "zone:main-stage"
    assert octa.zone_for("bataie la poarta plaja") == "zone:gate-beach"  # longest alias wins
    assert octa.zone_for("nimic") == "unknown"
    assert octa.category_for("copil pierdut") == "lost-person" and octa.category_for("ceva") == "other"

def fake_twin(monkeypatch, octa, events):
    """A twin holding `events`, answering the two reads the messages sidebar makes."""
    from urllib.parse import parse_qs, urlparse

    def get(path):
        q = {k: v[0] for k, v in parse_qs(urlparse(path).query).items()}
        if path.startswith("/state/batch"):
            ents = {}
            for e in events:
                ents.setdefault(e["entity"], {})[e["type"]] = e
            return {"entities": ents}
        return {"points": [e for e in events if e["entity"] == q["entity"] and e["type"] == q["type"] and e["time"] >= q["from"]]}

    monkeypatch.setattr(octa, "_get", get)
    octa._cache.update(at=0.0, since="", messages=[])


def recent(minutes=1):
    from datetime import datetime, timedelta, timezone

    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")


def test_messages_threads_private_chats_only(app, monkeypatch):
    client, _, main = app
    octa = main.octa
    events = [
        {"id": "01M9N74GB0P1TV29VE70RZ51A1", "type": "message.received", "entity": "staff:ana-pop", "time": recent(5),
         "payload": {"chat_id": "staff:ana-pop", "kind": "audio", "text": "", "transcript": "ajung la scena", "sender_name": "Tavi"}},
        {"id": "01M9N74GB0P1TV29VE70RZ51A2", "type": "message.received", "entity": "staff:selly", "time": recent(4),
         "payload": {"chat_id": "1203@g.us", "kind": "text", "text": "în grup", "sender_name": "Alex"}},
        {"id": "01M9N74GB0P1TV29VE70RZ51A3", "type": "outbound.message", "entity": "staff:ana-pop", "time": recent(3),
         "payload": {"text": "mulțumim"}},
        {"id": "01M9N74GB0P1TV29VE70RZ51A4", "type": "message.received", "entity": "contact:abc123", "time": recent(2),
         "payload": {"chat_id": "contact:abc123", "kind": "text", "text": "salut", "sender_name": "Ion"}},
        {"id": "01M9N74GB0P1TV29VE70RZ51A5", "type": "message.received", "entity": "staff:ana-pop", "time": "2020-01-01T00:00:00Z",
         "payload": {"chat_id": "staff:ana-pop", "kind": "text", "text": "vechi"}},
    ]
    fake_twin(monkeypatch, octa, events)
    r = client.get("/api/messages")
    assert r.status_code == 200
    body = r.json()
    convs = {c["entity"]: c for c in body["conversations"]}
    assert set(convs) == {"staff:ana-pop", "contact:abc123"}  # the group message and the old one are left out
    ana = convs["staff:ana-pop"]
    assert ana["name"] == "Octavian Stanescu"  # the team's name wins over the WhatsApp push name
    assert [(m["direction"], m["text"], m["kind"]) for m in ana["messages"]] == [("in", "ajung la scena", "voice"), ("out", "mulțumim", "text")]
    assert convs["contact:abc123"]["name"] == "Ion"
    assert body["conversations"][0]["entity"] == "contact:abc123"  # newest first
    assert "staff:selly" in {p["entity"] for p in body["people"]}
    assert "staff:ana-pop" not in {p["entity"] for p in body["people"]}


def test_send_message_publishes_outbound(app, monkeypatch):
    client, _, main = app
    posted = []
    monkeypatch.setattr(main.octa, "post_now", lambda events: posted.extend(events))
    r = client.post("/api/messages", json={"to": "staff:ana-pop", "text": "  vino la poarta nord "})
    assert r.status_code == 201
    assert r.json()["direction"] == "out" and r.json()["text"] == "vino la poarta nord"
    (env,) = posted
    assert env["type"] == "outbound.message" and env["entity"] == "staff:ana-pop" and env["source"] == "tickets"
    assert env["payload"] == {"text": "vino la poarta nord", "author": "Șef Festival"}
    assert client.post("/api/messages", json={"to": "zone:main-stage", "text": "x"}).status_code == 422


def test_send_message_reports_twin_down(app, monkeypatch):
    client, _, main = app

    def down(events):
        raise OSError("connection refused")

    monkeypatch.setattr(main.octa, "post_now", down)
    r = client.post("/api/messages", json={"to": "staff:ana-pop", "text": "salut"})
    assert r.status_code == 502


def test_messages_need_twin(app, monkeypatch):
    client, _, main = app
    monkeypatch.setenv("TWIN_URL", "")
    assert client.get("/api/messages").status_code == 503
    assert client.post("/api/messages", json={"to": "staff:ana-pop", "text": "x"}).status_code == 503


def test_ticket_zone_is_guessed_kept_and_corrected(app, monkeypatch):
    """The board shows tickets on the map: the zone is guessed from the text when the ticket is made,
    stored on it, can be corrected by hand, and every change re-reports the incident to the twin."""
    client, sent, main = app
    monkeypatch.setattr(main.octa, "_zones", [(" main stage ", "zone:main-stage"), (" arena ", "zone:arena")])
    monkeypatch.setattr(main.octa, "_zone_names", [{"id": "zone:arena", "name": "Arena", "kind": "stage"},
                                                   {"id": "zone:main-stage", "name": "Main Stage", "kind": "stage"}])
    r = client.post("/api/intake", headers=AUTH, json={"text": "cineva a leșinat lângă bariera din stânga la main stage",
                                                       "sender_name": "Ana", "sender_jid": "40700000002@s.whatsapp.net"})
    t = r.json()["ticket"]
    assert t["zone"] == "zone:main-stage" and sent[-1]["payload"]["zone"] == "zone:main-stage"

    sent.clear()
    r = client.patch(f"/api/tickets/{t['id']}", json={"zone": "zone:arena"})
    assert r.status_code == 200 and r.json()["zone"] == "zone:arena"
    reps = [e for e in sent if e["type"] == "incident.reported"]
    assert len(reps) == 1 and reps[0]["payload"]["zone"] == "zone:arena" and reps[0]["entity"] == t["incident_id"]

    sent.clear()
    assert client.patch(f"/api/tickets/{t['id']}", json={"priority": "low"}).status_code == 200
    assert not [e for e in sent if e["type"] == "incident.reported"]  # zone unchanged: no re-report

    assert client.patch(f"/api/tickets/{t['id']}", json={"zone": "Main Stage"}).status_code == 422
    r = client.patch(f"/api/tickets/{t['id']}", json={"zone": None})
    assert r.json()["zone"] is None

    assert [z["id"] for z in client.get("/api/zones").json()] == ["zone:arena", "zone:main-stage"]


def test_a_volunteer_with_a_home_zone_shows_on_the_map(app):
    client, sent, main = app
    r = client.post("/api/volunteers", json={"name": "Ioana Rusu", "profile": {"home_zone": "zone:gate-north"}})
    assert r.status_code == 201
    (env,) = sent
    assert env["type"] == "staff.status" and env["entity"] == r.json()["staff_id"]
    assert env["payload"] == {"available": True, "zone": "zone:gate-north", "note": "Ioana Rusu"}
    assert env["time"] == main.octa.HOME_AT  # older than any real report, which then wins
    sent.clear()
    client.post("/api/volunteers", json={"name": "Fără zonă"})
    assert sent == []  # nowhere to put them
