"""Minimal ticketing app: a board in the browser, an intake endpoint for the WhatsApp bot."""

import hmac
import logging
import os
from pathlib import Path
from typing import List, Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import ai, db

logging.basicConfig(level=logging.INFO)

INTAKE_TOKEN = os.environ.get("INTAKE_TOKEN", "")
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")

app = FastAPI(title="Tichete")
db.init()

Priority = Literal["low", "medium", "high", "urgent"]
Status = Literal["todo", "in_progress", "done"]
PRIORITY_RO = {"low": "scăzută", "medium": "medie", "high": "mare", "urgent": "urgentă"}


# ---------- bot intake ----------

class ChatLine(BaseModel):
    from_: str = Field("", alias="from")
    text: str


class Intake(BaseModel):
    text: str = Field(min_length=1, max_length=8000)
    sender_name: str = ""
    sender_jid: str = ""
    context: List[ChatLine] = []


def require_token(authorization: str = Header("")) -> None:
    if not INTAKE_TOKEN:
        raise HTTPException(503, "INTAKE_TOKEN is not set on the server")
    if not hmac.compare_digest(authorization, f"Bearer {INTAKE_TOKEN}"):
        raise HTTPException(401, "bad token")


@app.post("/api/intake", dependencies=[Depends(require_token)])
def intake(body: Intake):
    """Called by the WhatsApp bot. Returns the ticket and a reply ready to send in the group."""
    fields = ai.extract_ticket(
        body.text,
        body.sender_name or body.sender_jid or "?",
        [{"from": c.from_, "text": c.text} for c in body.context[-20:]],
    )
    with db.connect() as conn:
        ticket = db.create_ticket(
            conn,
            **fields,
            reporter_name=body.sender_name,
            reporter_jid=body.sender_jid,
            source="whatsapp",
        )
    return {"ticket": ticket, "reply": whatsapp_reply(ticket)}


def whatsapp_reply(t: dict) -> str:
    who = t["assignee_name"] or "nimeni (nu există membri activi)"
    lines = [
        f"✅ Tichet *#{t['id']}* creat: {t['title']}",
        f"Asignat: *{who}* · prioritate {PRIORITY_RO[t['priority']]}",
    ]
    if PUBLIC_URL:
        lines.append(f"{PUBLIC_URL}/#t{t['id']}")
    return "\n".join(lines)


# ---------- board API (used by the web page) ----------

class TicketIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    priority: Priority = "medium"
    category: str = ""


class TicketPatch(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    priority: Optional[Priority] = None
    category: Optional[str] = None
    status: Optional[Status] = None
    assignee_id: Optional[int] = None


class MemberIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    whatsapp_jid: Optional[str] = None


class MemberPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    active: Optional[bool] = None


@app.get("/api/tickets")
def tickets():
    with db.connect() as conn:
        return db.list_tickets(conn)


@app.post("/api/tickets", status_code=201)
def create_ticket(body: TicketIn):
    with db.connect() as conn:
        return db.create_ticket(conn, **body.model_dump())


@app.patch("/api/tickets/{ticket_id}")
def patch_ticket(ticket_id: int, body: TicketPatch):
    changes = body.model_dump(exclude_unset=True)
    with db.connect() as conn:
        if "assignee_id" in changes and changes["assignee_id"] is not None:
            if not conn.execute("SELECT 1 FROM members WHERE id = ?", (changes["assignee_id"],)).fetchone():
                raise HTTPException(400, "no such member")
        ticket = db.update_ticket(conn, ticket_id, changes)
    if not ticket:
        raise HTTPException(404, "no such ticket")
    return ticket


@app.get("/api/members")
def members():
    with db.connect() as conn:
        return db.list_members(conn)


@app.post("/api/members", status_code=201)
def add_member(body: MemberIn):
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO members (name, whatsapp_jid) VALUES (?, ?)",
            (body.name.strip(), body.whatsapp_jid or None),
        )
        return dict(conn.execute("SELECT * FROM members WHERE id = ?", (cur.lastrowid,)).fetchone())


@app.patch("/api/members/{member_id}")
def patch_member(member_id: int, body: MemberPatch):
    changes = body.model_dump(exclude_unset=True)
    with db.connect() as conn:
        for key, value in changes.items():
            conn.execute(f"UPDATE members SET {key} = ? WHERE id = ?", (value, member_id))
        row = conn.execute("SELECT * FROM members WHERE id = ?", (member_id,)).fetchone()
    if not row:
        raise HTTPException(404, "no such member")
    return dict(row)


STATIC = Path(__file__).parent / "static"


@app.get("/")
def index():
    # Always revalidated, so a new build shows up after a deploy; the hashed assets can be cached.
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-cache"})


# The board is built from web/ (npm run build) into static/; its JS, CSS and fonts live in assets/.
if (STATIC / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")
