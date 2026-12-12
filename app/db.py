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

TICKET_SELECT = """
SELECT t.*, m.name AS assignee_name, q.name AS queue_name, u.name AS created_by_name
FROM tickets t
LEFT JOIN members m ON m.id = t.assignee_id
LEFT JOIN queues q ON q.id = t.queue_id
LEFT JOIN users u ON u.id = t.created_by
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def later(**delta) -> str:
    return (datetime.now(timezone.utc) + timedelta(**delta)).isoformat(timespec="seconds")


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
                             reporter_name, reporter_jid, source, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
