"""SQLite storage: members, tickets and the auto-assignment rule."""

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

DB_PATH = os.environ.get("DB_PATH", "data/tickets.db")

STATUSES = ("todo", "in_progress", "done")
PRIORITIES = ("low", "medium", "high", "urgent")

SCHEMA = """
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

TICKET_SELECT = """
SELECT t.*, m.name AS assignee_name
FROM tickets t LEFT JOIN members m ON m.id = t.assignee_id
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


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
        conn.executescript(SCHEMA)


def least_loaded_member(conn: sqlite3.Connection) -> "int | None":
    """Active member with the fewest open tickets.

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
        INSERT INTO tickets (title, description, priority, category, assignee_id,
                             reporter_name, reporter_jid, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            fields["title"],
            fields.get("description", ""),
            fields.get("priority", "medium"),
            fields.get("category", ""),
            least_loaded_member(conn),
            fields.get("reporter_name", ""),
            fields.get("reporter_jid", ""),
            fields.get("source", "web"),
            ts,
            ts,
        ),
    )
    return get_ticket(conn, cur.lastrowid)


def get_ticket(conn: sqlite3.Connection, ticket_id: int) -> "dict | None":
    row = conn.execute(TICKET_SELECT + " WHERE t.id = ?", (ticket_id,)).fetchone()
    return dict(row) if row else None


def list_tickets(conn: sqlite3.Connection) -> list:
    rows = conn.execute(TICKET_SELECT + " ORDER BY t.id DESC").fetchall()
    return [dict(r) for r in rows]


def update_ticket(conn: sqlite3.Connection, ticket_id: int, changes: dict) -> "dict | None":
    allowed = {"title", "description", "priority", "category", "status", "assignee_id"}
    changes = {k: v for k, v in changes.items() if k in allowed}
    if changes:
        cols = ", ".join(f"{k} = ?" for k in changes)
        conn.execute(
            f"UPDATE tickets SET {cols}, updated_at = ? WHERE id = ?",
            (*changes.values(), now(), ticket_id),
        )
    return get_ticket(conn, ticket_id)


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
