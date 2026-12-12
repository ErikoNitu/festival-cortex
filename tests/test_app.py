import importlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    monkeypatch.setenv("INTAKE_TOKEN", "secret")
    from app import ai, db, main
    importlib.reload(db)
    importlib.reload(main)
    # No network in tests: pretend Claude answered.
    monkeypatch.setattr(ai, "extract_ticket", lambda text, sender, ctx: {
        "title": "Sonorizare scena 2", "description": text, "priority": "high", "category": "tehnic"})
    return TestClient(main.app)


def add(client, name):
    return client.post("/api/members", json={"name": name}).json()["id"]


def test_least_loaded_gets_the_ticket(client):
    ana, bogdan = add(client, "Ana"), add(client, "Bogdan")
    ids = [client.post("/api/tickets", json={"title": f"t{i}"}).json()["assignee_id"] for i in range(4)]
    assert ids == [ana, bogdan, ana, bogdan]  # equal load rotates

    # Bogdan closes his tickets -> he is now least loaded and gets the next two
    for t in client.get("/api/tickets").json():
        if t["assignee_id"] == bogdan:
            client.patch(f"/api/tickets/{t['id']}", json={"status": "done"})
    nxt = [client.post("/api/tickets", json={"title": "x"}).json()["assignee_id"] for _ in range(2)]
    assert nxt == [bogdan, bogdan]


def test_inactive_members_are_skipped(client):
    ana, bogdan = add(client, "Ana"), add(client, "Bogdan")
    client.patch(f"/api/members/{ana}", json={"active": False})
    assert client.post("/api/tickets", json={"title": "x"}).json()["assignee_id"] == bogdan


def test_no_members_leaves_ticket_unassigned(client):
    assert client.post("/api/tickets", json={"title": "x"}).json()["assignee_id"] is None


def test_intake_needs_token(client):
    assert client.post("/api/intake", json={"text": "hi"}).status_code == 401
    r = client.post("/api/intake", json={"text": "hi"}, headers={"Authorization": "Bearer nope"})
    assert r.status_code == 401


def test_intake_creates_assigned_ticket_and_reply(client):
    add(client, "Ana")
    r = client.post(
        "/api/intake",
        headers={"Authorization": "Bearer secret"},
        json={"text": "nu merge sonorizarea la scena 2", "sender_name": "Mihai",
              "context": [{"from": "Ioana", "text": "cine se ocupa?"}]},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["ticket"]["assignee_name"] == "Ana"
    assert body["ticket"]["source"] == "whatsapp"
    assert body["ticket"]["reporter_name"] == "Mihai"
    assert "#1" in body["reply"] and "Ana" in body["reply"]


def test_board_page_and_its_assets_are_served(client):
    page = client.get("/")
    assert page.status_code == 200
    assert "text/html" in page.headers["content-type"]
    # The built board references its bundle under /assets/; it must be reachable.
    import re
    src = re.search(r'src="(/assets/[^"]+\.js)"', page.text)
    assert src, "index.html should load the built bundle"
    assert client.get(src.group(1)).status_code == 200
