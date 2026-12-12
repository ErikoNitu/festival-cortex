"""Manager accounts: password hashing, cookie sessions, email invites."""

import hashlib
import hmac
import os
import secrets
import sqlite3

from fastapi import HTTPException, Request

from . import db

SESSION_COOKIE = "session"
SESSION_DAYS = 30
INVITE_DAYS = 7
MIN_PASSWORD = 8

# Secure cookies when the app is served over https (set PUBLIC_URL=https://...).
COOKIE_SECURE = os.environ.get("PUBLIC_URL", "").startswith("https://")


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt, digest = stored.split("$")
    except ValueError:
        return False
    check = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1, dklen=32)
    return hmac.compare_digest(check.hex(), digest)


# Compared against when the email is unknown, so a login takes as long either way.
_DUMMY_HASH = hash_password(secrets.token_hex(8))


def _sha(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def normalize_email(email: str) -> str:
    return email.strip().lower()


def check_password_rules(password: str) -> None:
    if len(password) < MIN_PASSWORD:
        raise HTTPException(400, f"Parola trebuie să aibă cel puțin {MIN_PASSWORD} caractere.")


# ---------- users & sessions ----------

def create_user(conn: sqlite3.Connection, email: str, name: str, password: str) -> int:
    check_password_rules(password)
    email = normalize_email(email)
    if conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
        raise HTTPException(409, "Există deja un cont cu acest email.")
    cur = conn.execute(
        "INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)",
        (email, name.strip(), hash_password(password), db.now()),
    )
    return cur.lastrowid


def authenticate(conn: sqlite3.Connection, email: str, password: str) -> "int | None":
    row = conn.execute(
        "SELECT id, password_hash FROM users WHERE email = ? AND active = 1",
        (normalize_email(email),),
    ).fetchone()
    if not row:
        verify_password(password, _DUMMY_HASH)
        return None
    return row["id"] if verify_password(password, row["password_hash"]) else None


def start_session(conn: sqlite3.Connection, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (db.now(),))
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (_sha(token), user_id, db.later(days=SESSION_DAYS)),
    )
    return token


def end_session(conn: sqlite3.Connection, token: str) -> None:
    conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_sha(token),))


def set_session_cookie(response, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE, token, max_age=SESSION_DAYS * 86400,
        httponly=True, samesite="lax", secure=COOKIE_SECURE, path="/",
    )


def user_from_request(request: Request) -> "dict | None":
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    with db.connect() as conn:
        row = conn.execute(
            """
            SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
            """,
            (_sha(token), db.now()),
        ).fetchone()
    return dict(row) if row else None


def require_manager(request: Request) -> dict:
    """FastAPI dependency: the logged-in manager, or 401."""
    user = user_from_request(request)
    if not user:
        raise HTTPException(401, "Nu ești autentificat.")
    return user


# ---------- invites ----------

def create_invite(conn: sqlite3.Connection, email: str, invited_by: int) -> str:
    """Returns the invite token (only its hash is stored). Replaces any pending invite for the email."""
    email = normalize_email(email)
    if "@" not in email or len(email) > 254:
        raise HTTPException(400, "Adresă de email invalidă.")
    if conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
        raise HTTPException(409, "Există deja un cont cu acest email.")
    conn.execute("DELETE FROM invites WHERE email = ? AND used_at IS NULL", (email,))
    token = secrets.token_urlsafe(32)
    conn.execute(
        "INSERT INTO invites (email, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
        (email, _sha(token), invited_by, db.now(), db.later(days=INVITE_DAYS)),
    )
    return token


def find_invite(conn: sqlite3.Connection, token: str) -> "dict | None":
    row = conn.execute(
        "SELECT * FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
        (_sha(token), db.now()),
    ).fetchone()
    return dict(row) if row else None


def accept_invite(conn: sqlite3.Connection, token: str, name: str, password: str) -> int:
    invite = find_invite(conn, token)
    if not invite:
        raise HTTPException(400, "Invitația nu mai e valabilă. Cere una nouă.")
    user_id = create_user(conn, invite["email"], name, password)
    conn.execute("UPDATE invites SET used_at = ? WHERE id = ?", (db.now(), invite["id"]))
    return user_id
