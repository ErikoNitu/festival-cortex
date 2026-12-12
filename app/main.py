"""Ticketing app: managers log in and run the queues, volunteers file tickets through the WhatsApp bot."""

import hmac
from contextlib import asynccontextmanager
import logging
import os
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import List, Literal, Optional, Union

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import ai, auth, db, mailer, octa

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("tickets")

INTAKE_TOKEN = os.environ.get("INTAKE_TOKEN", "")
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")
STATIC = Path(__file__).parent / "static"

@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Follow task.acknowledged from the Octa twin when TWIN_URL is set (app/octa.py).
    octa.start_listener(handle_acknowledged)
    with db.connect() as conn:
        octa.publish(octa.home_status(m) for m in db.list_members(conn))
    yield


app = FastAPI(title="Tichete", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")
db.init()


# ---------- Octa (app/octa.py): tickets as incidents and tasks in the twin, when TWIN_URL is set ----------

def guess_zone(*texts: str) -> "str | None":
    """Zone from the text, using the twin's map names and aliases; None when nothing matches."""
    z = octa.zone_for(" ".join(t for t in texts if t))
    return z if z.startswith("zone:") else None


def publish_created(conn, ticket: dict) -> None:
    octa.publish(octa.on_created(ticket, lambda mid: db.staff_of(conn, mid), db.staff_by_jid(conn)))


def publish_changed(conn, before: dict, after: dict) -> None:
    octa.publish(octa.on_changed(before, after, lambda mid: db.staff_of(conn, mid), db.staff_by_jid(conn)))


def handle_acknowledged(env: dict) -> None:
    """task.acknowledged from the twin: the volunteer accepted (with an ETA) or declined."""
    payload = env.get("payload") or {}
    task_id = env.get("entity")
    if not isinstance(task_id, str) or not task_id.startswith("task:"):
        return
    eta = payload.get("eta_min")
    with db.connect() as conn:
        before = conn.execute("SELECT * FROM tickets WHERE task_id = ?", (task_id,)).fetchone()
        after = db.acknowledge(conn, task_id, bool(payload.get("accepted", True)), eta if isinstance(eta, int) else None)
        if before and after:
            publish_changed(conn, dict(before), after)


@app.get("/health")
def health():
    """For Docker and the other Octa services (CLAUDE.md: every service has GET /health)."""
    with db.connect() as conn:
        conn.execute("SELECT 1").fetchone()
    return {"status": "ok", "service": "tickets", "twin": octa.twin_url() or None}

Priority = Literal["low", "medium", "high", "urgent"]
Status = Literal["backlog", "todo", "in_progress", "done", "canceled"]
Manager = Depends(auth.require_manager)


def base_url(request: Request) -> str:
    return PUBLIC_URL or str(request.base_url).rstrip("/")


# ---------- pages ----------

# The pages are built from web/ (npm run build) into static/: index, login and invite, with their
# JS, CSS and fonts in static/assets/. The pages are always revalidated so a new build shows up after
# a deploy; the assets have hashed names and can be cached.
def page(name: str) -> FileResponse:
    return FileResponse(STATIC / name, headers={"Cache-Control": "no-cache"})


@app.get("/")
def index(request: Request):
    if not auth.user_from_request(request):
        return RedirectResponse("/login", status_code=303)
    return page("index.html")


@app.get("/login")
def login_page():
    return page("login.html")


@app.get("/invite")
def invite_page():
    return page("invite.html")


@app.get("/favicon.svg")
def favicon():
    return FileResponse(STATIC / "favicon.svg", media_type="image/svg+xml", headers={"Cache-Control": "max-age=86400"})


if (STATIC / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")


# ---------- bot intake (volunteers, via WhatsApp) ----------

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
    """Called by the WhatsApp bot. The ticket lands, unassigned, in the WhatsApp queue for a manager to triage."""
    fields = ai.extract_ticket(
        body.text,
        body.sender_name or body.sender_jid or "?",
        [{"from": c.from_, "text": c.text} for c in body.context[-20:]],
    )
    with db.connect() as conn:
        ticket = db.create_ticket(
            conn,
            **fields,
            zone=guess_zone(body.text, fields.get("title", ""), fields.get("description", "")),
            queue_id=db.intake_queue_id(conn),
            reporter_name=body.sender_name,
            reporter_jid=body.sender_jid,
            source="whatsapp",
        )
        publish_created(conn, ticket)
    return {"ticket": ticket, "reply": whatsapp_reply(ticket)}


def whatsapp_reply(t: dict) -> str:
    return f"📥 Am primit tichetul *{t['key']}*: {t['title']}\nUn coordonator îl preia și îl dă cuiva."


# ---------- auth ----------

class Login(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


class AcceptInvite(BaseModel):
    token: str = Field(max_length=200)
    name: str = Field(min_length=1, max_length=100)
    password: str = Field(max_length=200)


@app.post("/api/auth/login")
def login(body: Login, response: Response):
    with db.connect() as conn:
        user_id = auth.authenticate(conn, body.email, body.password)
        if not user_id:
            raise HTTPException(401, "Email sau parolă greșită.")
        auth.set_session_cookie(response, auth.start_session(conn, user_id))
    return {"ok": True}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(auth.SESSION_COOKIE)
    if token:
        with db.connect() as conn:
            auth.end_session(conn, token)
    response.delete_cookie(auth.SESSION_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(user: dict = Manager):
    return user


@app.get("/api/invites/lookup")
def invite_lookup(token: str):
    """Used by the invite page to show which email the account is for."""
    with db.connect() as conn:
        invite = auth.find_invite(conn, token)
    if not invite:
        raise HTTPException(404, "Invitația nu mai e valabilă. Cere una nouă.")
    return {"email": invite["email"]}


@app.post("/api/invites/accept")
def invite_accept(body: AcceptInvite, response: Response):
    with db.connect() as conn:
        user_id = auth.accept_invite(conn, body.token, body.name, body.password)
        auth.set_session_cookie(response, auth.start_session(conn, user_id))
    return {"ok": True}


# ---------- managers & invites (managers only) ----------

class InviteIn(BaseModel):
    email: str = Field(max_length=254)


class ManagerPatch(BaseModel):
    active: bool


@app.get("/api/managers")
def managers(user: dict = Manager):
    with db.connect() as conn:
        users = conn.execute("SELECT id, email, name, active, created_at FROM users ORDER BY name").fetchall()
        invites = conn.execute(
            "SELECT id, email, created_at, expires_at FROM invites WHERE used_at IS NULL AND expires_at > ? ORDER BY id DESC",
            (db.now(),),
        ).fetchall()
    return {"managers": [dict(u) for u in users], "invites": [dict(i) for i in invites]}


@app.post("/api/invites", status_code=201)
def create_invite(body: InviteIn, request: Request, user: dict = Manager):
    with db.connect() as conn:
        token = auth.create_invite(conn, body.email, user["id"])
    link = f"{base_url(request)}/invite?token={token}"
    sent = mailer.send_invite(auth.normalize_email(body.email), link, user["name"])
    # Without SMTP (or if sending failed) the manager gets the link to pass on by hand.
    return {"sent": sent, "link": None if sent else link}


@app.delete("/api/invites/{invite_id}")
def cancel_invite(invite_id: int, user: dict = Manager):
    with db.connect() as conn:
        conn.execute("DELETE FROM invites WHERE id = ? AND used_at IS NULL", (invite_id,))
    return {"ok": True}


@app.patch("/api/managers/{manager_id}")
def patch_manager(manager_id: int, body: ManagerPatch, user: dict = Manager):
    if manager_id == user["id"]:
        raise HTTPException(400, "Nu îți poți dezactiva propriul cont.")
    with db.connect() as conn:
        cur = conn.execute("UPDATE users SET active = ? WHERE id = ?", (int(body.active), manager_id))
        if not cur.rowcount:
            raise HTTPException(404, "Nu există managerul.")
        if not body.active:
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (manager_id,))
    return {"ok": True}


# ---------- queues ----------

def clean_key(key: str) -> str:
    key = key.strip().upper()
    if not db.KEY_RE.match(key):
        raise HTTPException(400, "Codul cozii: 2–6 litere sau cifre, începe cu o literă (ex. TEH).")
    return key


class QueueIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    key: Optional[str] = Field(None, max_length=6)  # e.g. TEH; suggested from the name when left out


class QueuePatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=60)
    key: Optional[str] = Field(None, max_length=6)


@app.get("/api/queues")
def queues(user: dict = Manager):
    with db.connect() as conn:
        return db.list_queues(conn)


@app.post("/api/queues", status_code=201)
def create_queue(body: QueueIn, user: dict = Manager):
    name = body.name.strip()
    with db.connect() as conn:
        if conn.execute("SELECT 1 FROM queues WHERE name = ?", (name,)).fetchone():
            raise HTTPException(409, "Există deja o coadă cu numele ăsta.")
        if body.key:
            key = clean_key(body.key)
            if conn.execute("SELECT 1 FROM queues WHERE key = ?", (key,)).fetchone():
                raise HTTPException(409, f"Codul {key} e deja folosit de altă coadă.")
        else:
            key = db.unique_key(conn, db.suggest_key(name))
        cur = conn.execute("INSERT INTO queues (name, key, created_at) VALUES (?, ?, ?)", (name, key, db.now()))
        return db.get_queue(conn, cur.lastrowid)


@app.patch("/api/queues/{queue_id}")
def patch_queue(queue_id: int, body: QueuePatch, user: dict = Manager):
    with db.connect() as conn:
        if not db.get_queue(conn, queue_id):
            raise HTTPException(404, "Nu există coada.")
        if body.name is not None:
            name = body.name.strip()
            if conn.execute("SELECT 1 FROM queues WHERE name = ? AND id != ?", (name, queue_id)).fetchone():
                raise HTTPException(409, "Există deja o coadă cu numele ăsta.")
            conn.execute("UPDATE queues SET name = ? WHERE id = ?", (name, queue_id))
        if body.key is not None:
            # Ticket codes are built from the key, so renaming it renames them all (GEN-4 -> GN-4).
            key = clean_key(body.key)
            if conn.execute("SELECT 1 FROM queues WHERE key = ? AND id != ?", (key, queue_id)).fetchone():
                raise HTTPException(409, f"Codul {key} e deja folosit de altă coadă.")
            conn.execute("UPDATE queues SET key = ? WHERE id = ?", (key, queue_id))
        return db.get_queue(conn, queue_id)


# ---------- projects ----------

ProjectStatus = Literal["planned", "active", "done"]


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field("", max_length=4000)
    status: ProjectStatus = "planned"
    target_date: Optional[date] = None


class ProjectPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=80)
    description: Optional[str] = Field(None, max_length=4000)
    status: Optional[ProjectStatus] = None
    target_date: Optional[date] = None


@app.get("/api/projects")
def projects(user: dict = Manager):
    with db.connect() as conn:
        return db.list_projects(conn)


@app.post("/api/projects", status_code=201)
def create_project(body: ProjectIn, user: dict = Manager):
    with db.connect() as conn:
        try:
            cur = conn.execute(
                "INSERT INTO projects (name, description, status, target_date, created_at) VALUES (?, ?, ?, ?, ?)",
                (body.name.strip(), body.description.strip(), body.status,
                 body.target_date.isoformat() if body.target_date else None, db.now()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Există deja un proiect cu numele ăsta.")
        return db.get_project(conn, cur.lastrowid)


@app.patch("/api/projects/{project_id}")
def patch_project(project_id: int, body: ProjectPatch, user: dict = Manager):
    changes = body.model_dump(exclude_unset=True)
    if "name" in changes:
        if changes["name"] is None:
            raise HTTPException(400, "Proiectul trebuie să aibă un nume.")
        changes["name"] = changes["name"].strip()
    if changes.get("target_date"):
        changes["target_date"] = changes["target_date"].isoformat()
    with db.connect() as conn:
        if not conn.execute("SELECT 1 FROM projects WHERE id = ?", (project_id,)).fetchone():
            raise HTTPException(404, "Nu există proiectul.")
        try:
            for key, value in changes.items():
                conn.execute(f"UPDATE projects SET {key} = ? WHERE id = ?", (value, project_id))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Există deja un proiect cu numele ăsta.")
        return db.get_project(conn, project_id)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: int, user: dict = Manager):
    """The tickets stay; they just no longer belong to a project."""
    with db.connect() as conn:
        conn.execute("UPDATE tickets SET project_id = NULL WHERE project_id = ?", (project_id,))
        conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
    return {"ok": True}


# ---------- labels ----------

class LabelIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)


@app.get("/api/labels")
def labels(user: dict = Manager):
    with db.connect() as conn:
        return db.list_labels(conn)


@app.post("/api/labels", status_code=201)
def create_label(body: LabelIn, user: dict = Manager):
    with db.connect() as conn:
        try:
            cur = conn.execute("INSERT INTO labels (name, created_at) VALUES (?, ?)", (body.name.strip(), db.now()))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Există deja o etichetă cu numele ăsta.")
        return {**dict(conn.execute("SELECT * FROM labels WHERE id = ?", (cur.lastrowid,)).fetchone()), "tickets": 0}


@app.patch("/api/labels/{label_id}")
def rename_label(label_id: int, body: LabelIn, user: dict = Manager):
    with db.connect() as conn:
        try:
            cur = conn.execute("UPDATE labels SET name = ? WHERE id = ?", (body.name.strip(), label_id))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Există deja o etichetă cu numele ăsta.")
        if not cur.rowcount:
            raise HTTPException(404, "Nu există eticheta.")
        return next(l for l in db.list_labels(conn) if l["id"] == label_id)


@app.delete("/api/labels/{label_id}")
def delete_label(label_id: int, user: dict = Manager):
    """Takes the label off every ticket that had it."""
    with db.connect() as conn:
        conn.execute("DELETE FROM labels WHERE id = ?", (label_id,))
    return {"ok": True}


# ---------- tickets (managers only) ----------

class TicketIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    priority: Priority = "medium"
    category: str = ""
    status: Literal["backlog", "todo"] = "todo"
    queue_id: int
    assignee_id: Union[int, Literal["auto"], None] = None  # "auto" = volunteer with the fewest open tickets
    project_id: Optional[int] = None
    label_ids: List[int] = []
    due_date: Optional[date] = None
    # Set by SeiiBot for tickets made on WhatsApp: who asked for it (its permission checks use reporter_jid).
    reporter_name: str = Field("", max_length=100)
    reporter_jid: str = Field("", max_length=100)
    source: Literal["web", "whatsapp"] = "web"
    # A zone id from the twin's map (zone:main-stage). Omitted: guessed from the text.
    zone: Optional[str] = Field(None, max_length=80, pattern=r"^zone:[a-z0-9-]+$")


class TicketPatch(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    priority: Optional[Priority] = None
    category: Optional[str] = None
    status: Optional[Status] = None
    queue_id: Optional[int] = None
    assignee_id: Optional[int] = None
    project_id: Optional[int] = None
    label_ids: Optional[List[int]] = None
    due_date: Optional[date] = None
    # A zone id from the twin's map, or null to clear it (the twin then gets "unknown").
    zone: Optional[str] = Field(None, max_length=80, pattern=r"^zone:[a-z0-9-]+$")


def check_refs(conn, queue_id=None, assignee_id=None, project_id=None, label_ids=None) -> None:
    if queue_id is not None and not db.get_queue(conn, queue_id):
        raise HTTPException(400, "Nu există coada.")
    if assignee_id is not None and not conn.execute("SELECT 1 FROM members WHERE id = ?", (assignee_id,)).fetchone():
        raise HTTPException(400, "Nu există voluntarul.")
    if project_id is not None and not conn.execute("SELECT 1 FROM projects WHERE id = ?", (project_id,)).fetchone():
        raise HTTPException(400, "Nu există proiectul.")
    if label_ids:
        found = conn.execute(
            f"SELECT COUNT(*) FROM labels WHERE id IN ({','.join('?' * len(set(label_ids)))})", list(set(label_ids))
        ).fetchone()[0]
        if found != len(set(label_ids)):
            raise HTTPException(400, "Nu există eticheta.")


def dates_to_text(fields: dict) -> dict:
    if fields.get("due_date"):
        fields["due_date"] = fields["due_date"].isoformat()
    return fields


@app.get("/api/tickets")
def tickets(queue_id: Optional[int] = None, user: dict = Manager):
    with db.connect() as conn:
        return db.list_tickets(conn, queue_id)


@app.post("/api/tickets", status_code=201)
def create_ticket(body: TicketIn, user: dict = Manager):
    fields = dates_to_text(body.model_dump())
    if not fields.get("zone"):
        fields["zone"] = guess_zone(fields["title"], fields.get("description", ""))
    with db.connect() as conn:
        if fields["assignee_id"] == "auto":
            fields["assignee_id"] = db.least_loaded_member(conn)
        check_refs(conn, fields["queue_id"], fields["assignee_id"], fields["project_id"], fields["label_ids"])
        ticket = db.create_ticket(conn, **fields, created_by=user["id"])
        publish_created(conn, ticket)
        return ticket


@app.get("/api/zones")
def zones(user: dict = Manager):
    """The festival map's zones, for the ticket's zone picker (from the twin; [] while it loads)."""
    return octa.zone_names()


@app.patch("/api/tickets/{ticket_id}")
def patch_ticket(ticket_id: int, body: TicketPatch, user: dict = Manager):
    changes = dates_to_text(body.model_dump(exclude_unset=True))
    if changes.get("queue_id", 0) is None:
        raise HTTPException(400, "Tichetul trebuie să fie într-o coadă.")
    if "label_ids" in changes and changes["label_ids"] is None:
        changes["label_ids"] = []
    with db.connect() as conn:
        check_refs(conn, changes.get("queue_id"), changes.get("assignee_id"), changes.get("project_id"), changes.get("label_ids"))
        before = db.get_ticket(conn, ticket_id)
        ticket = db.update_ticket(conn, ticket_id, changes)
        if before and ticket:
            publish_changed(conn, before, ticket)
    if not ticket:
        raise HTTPException(404, "Nu există tichetul.")
    return ticket


# ---------- volunteers (managers only) ----------

class Profile(BaseModel):
    """What a volunteer can do; the bot only sends them tasks that fit."""

    max_carry_kg: int = Field(10, ge=0, le=80)
    skills: list[str] = Field(default_factory=list, max_length=20)
    languages: list[str] = Field(default_factory=lambda: ["ro"], max_length=10)
    limits: list[str] = Field(default_factory=list, max_length=10)
    home_zone: Optional[str] = Field(None, max_length=60)
    note: str = Field("", max_length=300)


class VolunteerIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    whatsapp_jid: Optional[str] = Field(None, max_length=100)
    profile: Optional[Profile] = None


class VolunteerPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    active: Optional[bool] = None
    profile: Optional[Profile] = None


@app.get("/api/volunteers")
def volunteers(user: dict = Manager):
    with db.connect() as conn:
        return db.list_members(conn)


@app.post("/api/volunteers", status_code=201)
def add_volunteer(body: VolunteerIn, user: dict = Manager):
    with db.connect() as conn:
        try:
            cur = conn.execute(
                "INSERT INTO members (name, whatsapp_jid, staff_id, profile) VALUES (?, ?, ?, ?)",
                (
                    body.name.strip(),
                    (body.whatsapp_jid or "").strip() or None,
                    db.unique_staff_id(conn, body.name.strip()),
                    body.profile.model_dump_json() if body.profile else None,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Există deja un voluntar cu acest număr de WhatsApp.")
        member = db.member_dict(conn.execute("SELECT * FROM members WHERE id = ?", (cur.lastrowid,)).fetchone())
    octa.publish([octa.home_status(member)])
    return member


@app.patch("/api/volunteers/{volunteer_id}")
def patch_volunteer(volunteer_id: int, body: VolunteerPatch, user: dict = Manager):
    changes = body.model_dump(exclude_unset=True)
    if "profile" in changes:
        changes["profile"] = body.profile.model_dump_json() if body.profile else None
    with db.connect() as conn:
        for key, value in changes.items():
            conn.execute(f"UPDATE members SET {key} = ? WHERE id = ?", (value, volunteer_id))
        row = conn.execute("SELECT * FROM members WHERE id = ?", (volunteer_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Nu există voluntarul.")
    octa.publish([octa.home_status(db.member_dict(row))])
    return db.member_dict(row)


# ---------- messages: private WhatsApp conversations, through the twin (managers only) ----------

MESSAGE_DAYS = 3


class MessageIn(BaseModel):
    to: str = Field(pattern=octa.ENTITY_RE.pattern)
    text: str = Field(min_length=1, max_length=2000)


def require_twin() -> None:
    if not octa.enabled():
        raise HTTPException(503, "Nu pot încărca mesajele: aplicația de tichete nu e legată de twin. Pentru admin: setează TWIN_URL pe server.")


def known_names() -> dict:
    """staff:* -> name: the WhatsApp team first, then volunteers on the board."""
    with db.connect() as conn:
        names = {r["staff_id"]: r["name"] for r in conn.execute("SELECT staff_id, name FROM members WHERE staff_id IS NOT NULL")}
    return {**names, **octa.TEAM}


@app.get("/api/messages")
def messages(user: dict = Manager):
    require_twin()
    since = (datetime.now(timezone.utc) - timedelta(days=MESSAGE_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        lines = octa.messages_since(since)
    except Exception as exc:
        log.warning("could not read messages from the twin: %s", exc)
        raise HTTPException(502, "Twin-ul nu răspunde.")
    names = known_names()
    threads: dict = {}
    for m in lines:
        t = threads.setdefault(m["entity"], {"entity": m["entity"], "name": "", "messages": []})
        t["messages"].append(m)
        if m["direction"] == "in" and m.get("sender_name") and not t["name"]:
            t["name"] = m["sender_name"]
    for t in threads.values():
        t["name"] = names.get(t["entity"]) or t["name"] or ("Contact WhatsApp" if t["entity"].startswith("contact:") else t["entity"])
        t["last_at"] = t["messages"][-1]["time"]
    conversations = sorted(threads.values(), key=lambda t: t["last_at"], reverse=True)
    people = [{"entity": e, "name": n} for e, n in octa.TEAM.items() if e not in threads]
    return {"conversations": conversations, "people": people, "days": MESSAGE_DAYS}


@app.post("/api/messages", status_code=201)
def send_message(body: MessageIn, user: dict = Manager):
    require_twin()
    text = body.text.strip()
    if not text:
        raise HTTPException(422, "Mesajul e gol.")
    env = octa.envelope("outbound.message", body.to, {"text": text, "author": user["name"]})
    try:
        octa.post_now([env])
    except Exception as exc:
        log.warning("could not send a message through the twin: %s", exc)
        raise HTTPException(502, "Twin-ul nu răspunde; mesajul nu a plecat.")
    octa._cache["at"] = 0.0  # the sender sees it at the next read
    return octa.to_message(env)
