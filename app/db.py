"""SQLite storage: managers, volunteers, queues, tickets."""

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

DB_PATH = os.environ.get("DB_PATH", "data/tickets.db")

# v1: the first version (members + tickets). Kept as is so old databases upgrade in place.
SCHEMA_V1 = """
CREATE TABLE IF NOT EXISTS members (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL,
    whatsapp_jid TEXT UNIQUE,
    active       INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS tickets (
    id            INTEGER PRIMARY KEY,
    title         TEXT NOT NULL,
    description   TEXT NOT NULL DEFAULT '',
    priority      TEXT NOT NULL DEFAULT 'medium',
    category      TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'todo',
    assignee_id   INTEGER REFERENCES members(id),
    reporter_name TEXT NOT NULL DEFAULT '',
    reporter_jid  TEXT NOT NULL DEFAULT '',
    source        TEXT NOT NULL DEFAULT 'web',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
"""

# v2: manager accounts, email invites, sessions, queues. `members` are the volunteers.
SCHEMA_V2 = """
CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL
);
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
);
CREATE TABLE invites (
    id         INTEGER PRIMARY KEY,
    email      TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    invited_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at    TEXT
);
CREATE TABLE queues (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,
    kind       TEXT NOT NULL DEFAULT 'normal',  -- 'intake' = where WhatsApp tickets land
    created_at TEXT NOT NULL
);
INSERT INTO queues (name, kind, created_at) VALUES ('WhatsApp', 'intake', datetime('now'));
INSERT INTO queues (name, kind, created_at) VALUES ('General', 'normal', datetime('now'));
ALTER TABLE tickets ADD COLUMN queue_id INTEGER REFERENCES queues(id);
ALTER TABLE tickets ADD COLUMN created_by INTEGER REFERENCES users(id);
UPDATE tickets SET queue_id = (SELECT id FROM queues WHERE kind = 'intake') WHERE source = 'whatsapp';
UPDATE tickets SET queue_id = (SELECT id FROM queues WHERE name = 'General') WHERE queue_id IS NULL;
"""

# v3: the ids the Octa twin knows things by (app/octa.py): every ticket is an incident, every
# assignment a task, every volunteer a staff member; plus the assignee's acknowledgement.
SCHEMA_V3 = """
ALTER TABLE tickets ADD COLUMN incident_id TEXT;
ALTER TABLE tickets ADD COLUMN task_id TEXT;
ALTER TABLE tickets ADD COLUMN ack_at TEXT;
ALTER TABLE tickets ADD COLUMN ack_eta_min INTEGER;
ALTER TABLE members ADD COLUMN staff_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS tickets_incident ON tickets(incident_id);
CREATE INDEX IF NOT EXISTS tickets_task ON tickets(task_id);
"""

TICKET_SELECT = """
SELECT t.*, m.name AS assignee_name, m.staff_id AS assignee_staff_id, q.name AS queue_name, u.name AS created_by_name
FROM tickets t
LEFT JOIN members m ON m.id = t.assignee_id
LEFT JOIN queues q ON q.id = t.queue_id
LEFT JOIN users u ON u.id = t.created_by
"""


# UTC with a Z, as the Octa contract writes time (CLAUDE.md: "Timp"). Rows written before keep
# "+00:00"; both sort and parse the same.
def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def later(**delta) -> str:
    return (datetime.now(timezone.utc) + timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%SZ")


@contextmanager
def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init() -> None:
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    with connect() as conn:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            conn.executescript(SCHEMA_V1)
        if version < 2:
            conn.executescript("BEGIN;" + SCHEMA_V2 + "PRAGMA user_version = 2; COMMIT;")
        if version < 3:
            conn.executescript("BEGIN;" + SCHEMA_V3 + "PRAGMA user_version = 3; COMMIT;")
        # Give older rows their Octa ids (cheap, idempotent).
        for (tid,) in conn.execute("SELECT id FROM tickets WHERE incident_id IS NULL").fetchall():
            conn.execute("UPDATE tickets SET incident_id = ? WHERE id = ?", (new_incident_id(), tid))
        for (tid,) in conn.execute("SELECT id FROM tickets WHERE task_id IS NULL AND assignee_id IS NOT NULL").fetchall():
            conn.execute("UPDATE tickets SET task_id = ? WHERE id = ?", (new_task_id(), tid))
        for (mid, name) in conn.execute("SELECT id, name FROM members WHERE staff_id IS NULL").fetchall():
            conn.execute("UPDATE members SET staff_id = ? WHERE id = ?", (unique_staff_id(conn, name), mid))


# ---------- Octa ids ----------

def new_incident_id() -> str:
    from .octa import ulid
    return f"incident:{ulid()}"


def new_task_id() -> str:
    from .octa import ulid
    return f"task:{ulid()}"


def unique_staff_id(conn: sqlite3.Connection, name: str) -> str:
    """staff:<slug of the name>, as in data/people/staff.yaml; -2, -3... if taken."""
    from .octa import slug
    base = f"staff:{slug(name)}"
    candidate, n = base, 2
    while conn.execute("SELECT 1 FROM members WHERE staff_id = ?", (candidate,)).fetchone():
        candidate, n = f"{base}-{n}", n + 1
    return candidate


# ---------- queues ----------

def intake_queue_id(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT id FROM queues WHERE kind = 'intake'").fetchone()["id"]


def list_queues(conn: sqlite3.Connection) -> list:
    rows = conn.execute(
        """
        SELECT q.*, COUNT(t.id) AS open_tickets
        FROM queues q
        LEFT JOIN tickets t ON t.queue_id = q.id AND t.status != 'done'
        GROUP BY q.id
        ORDER BY q.kind = 'intake' DESC, q.name
        """
    ).fetchall()
    return [dict(r) for r in rows]


def get_queue(conn: sqlite3.Connection, queue_id: int) -> "dict | None":
    row = conn.execute("SELECT * FROM queues WHERE id = ?", (queue_id,)).fetchone()
    return dict(row) if row else None


# ---------- tickets ----------

def least_loaded_member(conn: sqlite3.Connection) -> "int | None":
    """Active volunteer with the fewest open tickets.

    Ties go to whoever was assigned a ticket least recently (never = first),
    then to the lowest id, so equal loads rotate instead of piling on one person.
    """
    row = conn.execute(
        """
        SELECT m.id
        FROM members m
        LEFT JOIN tickets t ON t.assignee_id = m.id
        WHERE m.active = 1
        GROUP BY m.id
        ORDER BY SUM(CASE WHEN t.status != 'done' THEN 1 ELSE 0 END),
                 COALESCE(MAX(t.id), 0),
                 m.id
        LIMIT 1
        """
    ).fetchone()
    return row["id"] if row else None


def create_ticket(conn: sqlite3.Connection, **fields) -> dict:
    ts = now()
    cur = conn.execute(
        """
        INSERT INTO tickets (title, description, priority, category, queue_id, assignee_id,
                             reporter_name, reporter_jid, source, created_by, created_at, updated_at,
                             incident_id, task_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            fields["title"],
            fields.get("description", ""),
            fields.get("priority", "medium"),
            fields.get("category", ""),
            fields["queue_id"],
            fields.get("assignee_id"),
            fields.get("reporter_name", ""),
            fields.get("reporter_jid", ""),
            fields.get("source", "web"),
            fields.get("created_by"),
            ts,
            ts,
            new_incident_id(),
            new_task_id() if fields.get("assignee_id") else None,
        ),
    )
    return get_ticket(conn, cur.lastrowid)


def get_ticket(conn: sqlite3.Connection, ticket_id: int) -> "dict | None":
    row = conn.execute(TICKET_SELECT + " WHERE t.id = ?", (ticket_id,)).fetchone()
    return dict(row) if row else None


def list_tickets(conn: sqlite3.Connection, queue_id: "int | None" = None) -> list:
    if queue_id is None:
        rows = conn.execute(TICKET_SELECT + " ORDER BY t.id DESC").fetchall()
    else:
        rows = conn.execute(TICKET_SELECT + " WHERE t.queue_id = ? ORDER BY t.id DESC", (queue_id,)).fetchall()
    return [dict(r) for r in rows]


def update_ticket(conn: sqlite3.Connection, ticket_id: int, changes: dict) -> "dict | None":
    allowed = {"title", "description", "priority", "category", "status", "assignee_id", "queue_id"}
    changes = {k: v for k, v in changes.items() if k in allowed}
    if "assignee_id" in changes:
        current = conn.execute("SELECT assignee_id FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
        if current and current["assignee_id"] != changes["assignee_id"]:
            # A new person means a new task, and a new acknowledgement to wait for.
            changes["task_id"] = new_task_id() if changes["assignee_id"] else None
            changes["ack_at"] = None
            changes["ack_eta_min"] = None
    if changes:
        cols = ", ".join(f"{k} = ?" for k in changes)
        conn.execute(
            f"UPDATE tickets SET {cols}, updated_at = ? WHERE id = ?",
            (*changes.values(), now(), ticket_id),
        )
    return get_ticket(conn, ticket_id)


# ---------- volunteers ----------

def list_members(conn: sqlite3.Connection) -> list:
    rows = conn.execute(
        """
        SELECT m.*, COUNT(t.id) AS open_tickets
        FROM members m
        LEFT JOIN tickets t ON t.assignee_id = m.id AND t.status != 'done'
        GROUP BY m.id ORDER BY m.name
        """
    ).fetchall()
    return [dict(r) for r in rows]


def staff_of(conn: sqlite3.Connection, member_id: "int | None") -> "str | None":
    if not member_id:
        return None
    row = conn.execute("SELECT staff_id FROM members WHERE id = ?", (member_id,)).fetchone()
    return row["staff_id"] if row else None


def staff_by_jid(conn: sqlite3.Connection) -> dict:
    return {r["whatsapp_jid"]: r["staff_id"] for r in conn.execute("SELECT whatsapp_jid, staff_id FROM members WHERE whatsapp_jid IS NOT NULL")}


def acknowledge(conn: sqlite3.Connection, task_id: str, accepted: bool, eta_min: "int | None") -> "dict | None":
    """The assignee answered the task (task.acknowledged from the twin)."""
    row = conn.execute("SELECT id, status FROM tickets WHERE task_id = ?", (task_id,)).fetchone()
    if not row:
        return None
    if accepted:
        status = "in_progress" if row["status"] == "todo" else row["status"]
        conn.execute(
            "UPDATE tickets SET ack_at = ?, ack_eta_min = ?, status = ?, updated_at = ? WHERE id = ?",
            (now(), eta_min, status, now(), row["id"]),
        )
    else:
        # Declined: the ticket is nobody's again, for a manager to give to someone else.
        conn.execute(
            "UPDATE tickets SET assignee_id = NULL, task_id = NULL, ack_at = NULL, ack_eta_min = NULL, updated_at = ? WHERE id = ?",
            (now(), row["id"]),
        )
    return get_ticket(conn, row["id"])
