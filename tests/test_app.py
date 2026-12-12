import importlib
import sqlite3

import pytest
from fastapi.testclient import TestClient

AUTH = {"Authorization": "Bearer secret"}


@pytest.fixture
def make_app(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    monkeypatch.setenv("INTAKE_TOKEN", "secret")
    for var in ("SMTP_HOST", "SMTP_FROM", "PUBLIC_URL"):
        monkeypatch.delenv(var, raising=False)

    def make():
        from app import ai, auth, db, main
        for mod in (db, auth, main):
            importlib.reload(mod)
        # No network in tests: pretend Claude answered.
        monkeypatch.setattr(ai, "extract_ticket", lambda text, sender, ctx: {
            "title": "Sonorizare scena 2", "description": text, "priority": "high", "category": "tehnic"})
        return main, db, auth

    return make


@pytest.fixture
def setup(make_app):
    main, db, auth = make_app()
    with db.connect() as conn:
        auth.create_user(conn, "Sef@Festival.ro", "Șef", "parola-buna")
    return main, db, auth


@pytest.fixture
def client(setup):
    return TestClient(setup[0].app)


@pytest.fixture
def manager(client):
    r = client.post("/api/auth/login", json={"email": "sef@festival.ro", "password": "parola-buna"})
    assert r.status_code == 200
    return client


def queue_id(c, name):
    return next(q["id"] for q in c.get("/api/queues").json() if q["name"] == name)


def add_volunteer(c, name):
    return c.post("/api/volunteers", json={"name": name}).json()["id"]


# ---------- auth ----------

def test_board_and_api_need_login(client):
    assert client.get("/", follow_redirects=False).headers["location"] == "/login"
    for path in ("/api/tickets", "/api/queues", "/api/volunteers", "/api/managers", "/api/me"):
        assert client.get(path).status_code == 401
    assert client.post("/api/tickets", json={"title": "x", "queue_id": 1}).status_code == 401


def test_wrong_password_is_rejected(client):
    r = client.post("/api/auth/login", json={"email": "sef@festival.ro", "password": "gresita!!"})
    assert r.status_code == 401
    assert client.post("/api/auth/login", json={"email": "nimeni@x.ro", "password": "parola-buna"}).status_code == 401


def test_login_and_logout(manager):
    assert manager.get("/api/me").json()["email"] == "sef@festival.ro"
    assert manager.get("/", follow_redirects=False).status_code == 200
    manager.post("/api/auth/logout")
    assert manager.get("/api/me").status_code == 401


def test_password_is_not_stored_in_clear(setup):
    _, db, _ = setup
    with db.connect() as conn:
        stored = conn.execute("SELECT password_hash FROM users").fetchone()[0]
    assert "parola-buna" not in stored and stored.startswith("scrypt$")


# ---------- invites ----------

def test_invite_flow(manager, setup):
    r = manager.post("/api/invites", json={"email": "Ana@Festival.ro"})
    assert r.status_code == 201 and r.json()["sent"] is False
    token = r.json()["link"].split("token=")[1]

    guest = TestClient(setup[0].app)
    assert guest.get(f"/api/invites/lookup?token={token}").json() == {"email": "ana@festival.ro"}
    assert guest.post("/api/invites/accept", json={"token": token, "name": "Ana", "password": "scurt"}).status_code == 400
    assert guest.post("/api/invites/accept", json={"token": token, "name": "Ana", "password": "parola-ana"}).status_code == 200
    assert guest.get("/api/me").json()["name"] == "Ana"  # logged in right away

    # single use
    assert guest.post("/api/invites/accept", json={"token": token, "name": "X", "password": "parola-xx"}).status_code == 400
    # can't invite an existing account
    assert manager.post("/api/invites", json={"email": "ana@festival.ro"}).status_code == 409


def test_bad_or_expired_invite(manager, setup):
    _, db, _ = setup
    assert manager.get("/api/invites/lookup?token=nope").status_code == 404
    token = manager.post("/api/invites", json={"email": "b@x.ro"}).json()["link"].split("token=")[1]
    with db.connect() as conn:
        conn.execute("UPDATE invites SET expires_at = '2000-01-01T00:00:00+00:00'")
    assert manager.get(f"/api/invites/lookup?token={token}").status_code == 404


def test_deactivated_manager_is_logged_out(manager, setup):
    token = manager.post("/api/invites", json={"email": "ana@x.ro"}).json()["link"].split("token=")[1]
    ana = TestClient(setup[0].app)
    ana.post("/api/invites/accept", json={"token": token, "name": "Ana", "password": "parola-ana"})
    ana_id = ana.get("/api/me").json()["id"]

    assert manager.patch(f"/api/managers/{manager.get('/api/me').json()['id']}", json={"active": False}).status_code == 400
    assert manager.patch(f"/api/managers/{ana_id}", json={"active": False}).status_code == 200
    assert ana.get("/api/me").status_code == 401
    assert ana.post("/api/auth/login", json={"email": "ana@x.ro", "password": "parola-ana"}).status_code == 401


# ---------- queues & tickets ----------

def test_default_queues(manager):
    qs = manager.get("/api/queues").json()
    assert [(q["name"], q["kind"]) for q in qs] == [("WhatsApp", "intake"), ("General", "normal")]


def test_queues_keep_tickets_apart(manager):
    tehnic = manager.post("/api/queues", json={"name": "Tehnic"}).json()["id"]
    general = queue_id(manager, "General")
    assert manager.post("/api/queues", json={"name": "Tehnic"}).status_code == 409
    manager.post("/api/tickets", json={"title": "cablu", "queue_id": tehnic})
    manager.post("/api/tickets", json={"title": "afis", "queue_id": general})
    assert [t["title"] for t in manager.get(f"/api/tickets?queue_id={tehnic}").json()] == ["cablu"]

    t = manager.get(f"/api/tickets?queue_id={general}").json()[0]
    manager.patch(f"/api/tickets/{t['id']}", json={"queue_id": tehnic})
    assert len(manager.get(f"/api/tickets?queue_id={tehnic}").json()) == 2
    assert manager.patch(f"/api/tickets/{t['id']}", json={"queue_id": 999}).status_code == 400


def test_manual_and_auto_assignment(manager):
    q = queue_id(manager, "General")
    ana, bogdan = add_volunteer(manager, "Ana"), add_volunteer(manager, "Bogdan")
    auto = [manager.post("/api/tickets", json={"title": f"t{i}", "queue_id": q, "assignee_id": "auto"}).json()["assignee_id"]
            for i in range(4)]
    assert auto == [ana, bogdan, ana, bogdan]

    explicit = manager.post("/api/tickets", json={"title": "x", "queue_id": q, "assignee_id": ana}).json()
    assert explicit["assignee_name"] == "Ana" and explicit["created_by_name"] == "Șef"
    assert manager.post("/api/tickets", json={"title": "x", "queue_id": q}).json()["assignee_id"] is None
    assert manager.post("/api/tickets", json={"title": "x", "queue_id": q, "assignee_id": 999}).status_code == 400

    manager.patch(f"/api/volunteers/{ana}", json={"active": False})
    assert manager.post("/api/tickets", json={"title": "x", "queue_id": q, "assignee_id": "auto"}).json()["assignee_id"] == bogdan


def test_duplicate_volunteer_phone(manager):
    assert manager.post("/api/volunteers", json={"name": "A", "whatsapp_jid": "4070"}).status_code == 201
    assert manager.post("/api/volunteers", json={"name": "B", "whatsapp_jid": "4070"}).status_code == 409


# ---------- WhatsApp intake ----------

def test_intake_needs_token(client):
    assert client.post("/api/intake", json={"text": "hi"}).status_code == 401
    assert client.post("/api/intake", json={"text": "hi"}, headers={"Authorization": "Bearer nope"}).status_code == 401


def test_intake_lands_unassigned_in_whatsapp_queue(manager):
    add_volunteer(manager, "Ana")
    r = manager.post("/api/intake", headers=AUTH, json={
        "text": "nu merge sonorizarea la scena 2", "sender_name": "Mihai",
        "context": [{"from": "Ioana", "text": "cine se ocupa?"}]})
    assert r.status_code == 200
    t = r.json()["ticket"]
    assert t["queue_name"] == "WhatsApp" and t["assignee_id"] is None
    assert t["source"] == "whatsapp" and t["reporter_name"] == "Mihai"
    assert "WA-1" in r.json()["reply"] and t["key"] == "WA-1"


# ---------- upgrade from the first version ----------

def test_v1_database_is_upgraded(tmp_path, make_app):
    path = tmp_path / "t.db"
    conn = sqlite3.connect(path)
    conn.executescript("""
        CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, whatsapp_jid TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE tickets (id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
            priority TEXT NOT NULL DEFAULT 'medium', category TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'todo',
            assignee_id INTEGER REFERENCES members(id), reporter_name TEXT NOT NULL DEFAULT '', reporter_jid TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'web', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO members (name) VALUES ('Ana');
        INSERT INTO tickets (title, source, assignee_id, created_at, updated_at) VALUES ('vechi web', 'web', 1, 'x', 'x');
        INSERT INTO tickets (title, source, created_at, updated_at) VALUES ('vechi wa', 'whatsapp', 'x', 'x');
    """)
    conn.close()
    _, db, _ = make_app()
    with db.connect() as c:
        rows = {r["title"]: r["queue_name"] for r in db.list_tickets(c)}
        assert c.execute("PRAGMA user_version").fetchone()[0] == 6  # v3 projects and labels, v4 Octa ids, v5 volunteer profiles, v6 zone
    assert rows == {"vechi web": "General", "vechi wa": "WhatsApp"}
    with db.connect() as c:
        keys = {t["title"]: t["key"] for t in db.list_tickets(c)}
        assert keys == {"vechi web": "GEN-1", "vechi wa": "WA-1"}
        # numbering continues after the upgraded tickets
        assert db.create_ticket(c, title="nou", queue_id=db.intake_queue_id(c))["key"] == "WA-2"
    db.init()  # running again is a no-op


# ---------- the built pages (web/ → app/static) ----------

def _bundle(html):
    import re
    m = re.search(r'src="(/assets/[^"]+\.js)"', html)
    assert m, "the page should load its built bundle from /assets/"
    return m.group(1)


def test_login_and_invite_pages_and_their_assets_need_no_login(client):
    for path in ("/login", "/invite?token=x"):
        page = client.get(path)
        assert page.status_code == 200 and "text/html" in page.headers["content-type"]
        assert page.headers["cache-control"] == "no-cache"
        assert client.get(_bundle(page.text)).status_code == 200


def test_board_page_is_served_to_a_manager(manager):
    page = manager.get("/")
    assert page.status_code == 200 and "text/html" in page.headers["content-type"]
    assert manager.get(_bundle(page.text)).status_code == 200


# ---------- Linear-style: keys, backlog, projects, labels, due dates ----------

def test_queue_keys_and_numbers(manager):
    gen = queue_id(manager, "General")
    log = manager.post("/api/queues", json={"name": "Logistică"}).json()
    assert log["key"] == "LOG"
    assert manager.post("/api/queues", json={"name": "Logistică 2"}).json()["key"] == "LOG2"
    assert manager.post("/api/queues", json={"name": "Tehnic", "key": "log"}).status_code == 409
    assert manager.post("/api/queues", json={"name": "Tehnic", "key": "1X"}).status_code == 400

    a = manager.post("/api/tickets", json={"title": "a", "queue_id": gen}).json()
    b = manager.post("/api/tickets", json={"title": "b", "queue_id": gen}).json()
    assert (a["key"], b["key"]) == ("GEN-1", "GEN-2")
    # moving gives the next number in the new queue
    moved = manager.patch(f"/api/tickets/{a['id']}", json={"queue_id": log["id"]}).json()
    assert moved["key"] == "LOG-1"
    # renaming a key renames the codes
    manager.patch(f"/api/queues/{gen}", json={"key": "gn"})
    assert manager.get(f"/api/tickets?queue_id={gen}").json()[0]["key"] == "GN-2"


def test_backlog_and_canceled_are_not_load(manager):
    gen = queue_id(manager, "General")
    ana = add_volunteer(manager, "Ana")
    t = manager.post("/api/tickets", json={"title": "mai tarziu", "queue_id": gen, "status": "backlog", "assignee_id": ana}).json()
    assert t["status"] == "backlog"
    vol = lambda: next(v for v in manager.get("/api/volunteers").json() if v["id"] == ana)
    assert vol()["open_tickets"] == 1  # backlog is still open work
    manager.patch(f"/api/tickets/{t['id']}", json={"status": "canceled"})
    assert vol()["open_tickets"] == 0
    assert manager.post("/api/tickets", json={"title": "x", "queue_id": gen, "status": "done"}).status_code == 422


def test_projects(manager):
    gen = queue_id(manager, "General")
    p = manager.post("/api/projects", json={"name": "Scena principală", "target_date": "2027-07-01"}).json()
    assert p["status"] == "planned" and p["target_date"] == "2027-07-01" and p["total_tickets"] == 0
    assert manager.post("/api/projects", json={"name": "scena principală"}).status_code == 409

    t1 = manager.post("/api/tickets", json={"title": "a", "queue_id": gen, "project_id": p["id"]}).json()
    manager.post("/api/tickets", json={"title": "b", "queue_id": gen, "project_id": p["id"]})
    assert t1["project_name"] == "Scena principală"
    manager.patch(f"/api/tickets/{t1['id']}", json={"status": "done"})
    got = manager.get("/api/projects").json()[0]
    assert (got["total_tickets"], got["done_tickets"], got["open_tickets"]) == (2, 1, 1)

    assert manager.patch(f"/api/projects/{p['id']}", json={"status": "active", "target_date": None}).json()["target_date"] is None
    assert manager.post("/api/tickets", json={"title": "x", "queue_id": gen, "project_id": 999}).status_code == 400
    # clearing the project from a ticket, then deleting the project keeps the tickets
    assert manager.patch(f"/api/tickets/{t1['id']}", json={"project_id": None}).json()["project_id"] is None
    manager.delete(f"/api/projects/{p['id']}")
    assert manager.get("/api/projects").json() == []
    assert len(manager.get("/api/tickets").json()) == 2


def test_labels(manager):
    gen = queue_id(manager, "General")
    bug = manager.post("/api/labels", json={"name": "bug"}).json()
    sunet = manager.post("/api/labels", json={"name": "sunet"}).json()
    assert manager.post("/api/labels", json={"name": "BUG"}).status_code == 409

    t = manager.post("/api/tickets", json={"title": "a", "queue_id": gen, "label_ids": [sunet["id"], bug["id"]]}).json()
    assert [l["name"] for l in t["labels"]] == ["bug", "sunet"]
    t = manager.patch(f"/api/tickets/{t['id']}", json={"label_ids": [bug["id"]]}).json()
    assert [l["name"] for l in t["labels"]] == ["bug"]
    assert manager.patch(f"/api/tickets/{t['id']}", json={"label_ids": [999]}).status_code == 400

    assert manager.patch(f"/api/labels/{bug['id']}", json={"name": "defect"}).json()["tickets"] == 1
    manager.delete(f"/api/labels/{bug['id']}")
    assert manager.get("/api/tickets").json()[0]["labels"] == []


def test_due_date(manager):
    gen = queue_id(manager, "General")
    t = manager.post("/api/tickets", json={"title": "a", "queue_id": gen, "due_date": "2027-07-03"}).json()
    assert t["due_date"] == "2027-07-03"
    assert manager.patch(f"/api/tickets/{t['id']}", json={"due_date": "nu"}).status_code == 422
    assert manager.patch(f"/api/tickets/{t['id']}", json={"due_date": None}).json()["due_date"] is None


def test_whatsapp_ticket_keeps_its_reporter(manager):
    q = queue_id(manager, "WhatsApp")
    r = manager.post("/api/tickets", json={
        "title": "Gard căzut", "queue_id": q, "reporter_name": "Ana", "reporter_jid": "40700000001@s.whatsapp.net", "source": "whatsapp",
    })
    assert r.status_code == 201, r.text
    t = r.json()
    assert (t["reporter_name"], t["reporter_jid"], t["source"]) == ("Ana", "40700000001@s.whatsapp.net", "whatsapp")
    plain = manager.post("/api/tickets", json={"title": "Din placă", "queue_id": q}).json()
    assert (plain["reporter_jid"], plain["source"]) == ("", "web")
    assert manager.post("/api/tickets", json={"title": "x", "queue_id": q, "source": "sms"}).status_code == 422


def test_volunteer_profile_roundtrip_and_validation(manager):
    p = {"max_carry_kg": 8, "skills": ["translation"], "languages": ["ro", "fr"], "limits": ["no-heavy"], "home_zone": "zone:gate-north"}
    v = manager.post("/api/volunteers", json={"name": "Ioana", "profile": p}).json()
    assert v["profile"]["max_carry_kg"] == 8 and v["profile"]["languages"] == ["ro", "fr"]
    assert manager.patch(f"/api/volunteers/{v['id']}", json={"profile": {**p, "max_carry_kg": 12}}).json()["profile"]["max_carry_kg"] == 12
    assert next(m for m in manager.get("/api/volunteers").json() if m["id"] == v["id"])["profile"]["skills"] == ["translation"]
    assert manager.post("/api/volunteers", json={"name": "X", "profile": {"max_carry_kg": 500}}).status_code == 422
    assert manager.post("/api/volunteers", json={"name": "Fara profil"}).json()["profile"] is None


def test_import_volunteers_moves_numbers(setup, tmp_path, manager):
    import json

    from app import cli

    manager.post("/api/volunteers", json={"name": "Vechi", "whatsapp_jid": "0711222333"})
    roster = tmp_path / "v.yaml"
    roster.write_text(json.dumps({"volunteers": [
        {"id": "staff:bogdan-stoica", "name": "Bogdan Stoica", "profile": {"max_carry_kg": 40, "skills": ["forklift"]}},
        {"id": "staff:ioana-rusu", "name": "Ioana Rusu", "profile": {"max_carry_kg": 8}},
    ]}))  # fmt: skip
    phones = tmp_path / "p.yaml"
    phones.write_text("# test\nstaff:bogdan-stoica: +40 711 222 333  # Alex\nstaff:altcineva: 0700000000\n")
    assert cli.import_volunteers(str(roster), str(phones)) == {"added": 2, "updated": 0, "with_phone": 1}
    assert cli.import_volunteers(str(roster)) == {"added": 0, "updated": 2, "with_phone": 0}
    ms = {m["name"]: m for m in manager.get("/api/volunteers").json()}
    assert ms["Bogdan Stoica"]["whatsapp_jid"] == "40711222333" and ms["Vechi"]["whatsapp_jid"] is None
    assert ms["Bogdan Stoica"]["profile"]["skills"] == ["forklift"] and ms["Ioana Rusu"]["profile"]["languages"] == ["ro"]
