"""Bridge to the Octa twin (CLAUDE.md, "Contractul").

The ticket app stays its own component, with its own database and queues. When TWIN_URL is set it
also speaks the Octa contract, so tickets show up as incidents and assignments as tasks:

    ticket created             -> incident.reported
    volunteer given the ticket -> task.assigned + incident.updated (status assigned)
    nobody on it again         -> incident.updated (status open)
    ticket done                -> incident.updated (status resolved)
    task.acknowledged (twin)   -> the ticket shows "acceptat, ETA X min" and moves to in progress

Every event goes out in the shared envelope (id ULID, type, version, source, entity, time,
emitted_at, scenario, payload). Publishing never blocks or fails a request: events leave on a
background thread, and a twin that is down only costs a warning in the log. Without TWIN_URL nothing
is sent and nothing is listened to; the app works on its own.
"""

import asyncio
import hashlib
import json
import logging
import os
import re
import secrets
import threading
import time
import unicodedata
import urllib.request
from datetime import datetime, timezone
from typing import Callable, Iterable, Optional

log = logging.getLogger("tickets.octa")

SOURCE = "tickets"
SCENARIO = "live"

# How our free-text categories map onto the contract's fixed list (incident.reported); default "other".
CATEGORIES = [
    ("medical", ("medical", "medic", "lesin", "ranit", "sanatate", "prim ajutor")),
    ("fire", ("foc", "incendiu", "fum", "fire")),
    ("security", ("securitate", "security", "paza", "bataie", "furt", "agresiune")),
    ("crowd", ("crowd", "aglomer", "multime", "coada", "acces")),
    ("technical", ("tehnic", "technical", "sunet", "sonor", "lumini", "curent", "it", "wifi", "retea", "energie")),
    ("lost-person", ("pierdut", "gasit", "lost", "found")),
]
SEVERITY = {"urgent": 5, "high": 4, "medium": 3, "low": 2}


def twin_url() -> str:
    return os.environ.get("TWIN_URL", "").rstrip("/")


def enabled() -> bool:
    return bool(twin_url())


# ---------- ids and time, as the contract wants them ----------

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def ulid() -> str:
    """A ULID: 48 bits of milliseconds + 80 random bits, Crockford base32, 26 characters."""
    value = (int(time.time() * 1000) << 80) | secrets.randbits(80)
    return "".join(_CROCKFORD[(value >> shift) & 31] for shift in range(125, -1, -5))


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def to_utc_z(iso: str) -> str:
    """Our stored times as the contract writes them: UTC with a Z."""
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        return utc_now()


def slug(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-") or "fara-nume"


def contact_id(jid: str) -> str:
    """Someone we only know by their WhatsApp id; hashed, as the gateway does."""
    return "contact:" + hashlib.sha256(jid.encode()).hexdigest()[:12]


def category_for(text: str) -> str:
    plain = slug(text).replace("-", " ")
    for name, words in CATEGORIES:
        if any(w in plain for w in words):
            return name
    return "other"


# Zone names from the twin's map. The fetch runs on a background thread (first use, retried at most once
# a minute), so a down twin never slows a request; until it lands, zones stay "unknown".
_zones: list = []  # [(" padded alias ", "zone:id")]
_zone_names: list = []  # [{"id": "zone:id", "name": "Main Stage", "kind": "stage"}], for the picker
_zones_tried = 0.0


def _load_zones() -> None:
    global _zones, _zone_names
    try:
        with urllib.request.urlopen(f"{twin_url()}/map", timeout=5) as res:
            feats = json.load(res)["features"]
    except Exception as exc:
        log.warning("could not load the twin map: %s", exc)
        return
    _zone_names = sorted(
        ({"id": p["id"], "name": p.get("name") or p["id"], "kind": p.get("kind") or ""}
         for f in feats if str((p := f.get("properties", {})).get("id", "")).startswith("zone:")),
        key=lambda z: z["name"].lower(),
    )
    _zones = [
        (f" {slug(n).replace('-', ' ')} ", p["id"])
        for f in feats
        if str((p := f.get("properties", {})).get("id", "")).startswith("zone:")
        for n in [p.get("name", ""), *p.get("aliases", [])]
        if n
    ]


def _ensure_zones() -> None:
    global _zones_tried
    if not _zones and enabled() and time.time() - _zones_tried > 60:
        _zones_tried = time.time()
        threading.Thread(target=_load_zones, daemon=True).start()


def zone_names() -> list:
    """The map's zones for the board's picker ([] until the twin's map has loaded)."""
    _ensure_zones()
    return list(_zone_names)


def zone_for(text: str) -> str:
    _ensure_zones()
    plain = f" {slug(text).replace('-', ' ')} "
    hits = [(len(alias), zone) for alias, zone in _zones if alias in plain]
    return max(hits)[1] if hits else "unknown"


def envelope(type_: str, entity: str, payload: dict, at: Optional[str] = None) -> dict:
    return {
        "id": ulid(),
        "type": type_,
        "version": 1,
        "source": SOURCE,
        "entity": entity,
        "time": at or utc_now(),
        "emitted_at": utc_now(),
        "scenario": SCENARIO,
        # The twin rejects null for optional fields (e.g. "due"): an absent field is how "none" is said.
        "payload": {k: v for k, v in payload.items() if v is not None},
    }


# ---------- publishing ----------

def _post(events: list) -> None:
    req = urllib.request.Request(
        f"{twin_url()}/events",
        data=json.dumps(events).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as res:
            if res.status >= 300:
                log.warning("twin answered %s to %s", res.status, [e["type"] for e in events])
    except Exception as exc:  # the twin being down must never break the ticket app
        log.warning("could not publish %s to the twin: %s", [e["type"] for e in events], exc)


# Replaced in tests to capture what would be sent.
sink: Callable[[list], None] = lambda events: threading.Thread(target=_post, args=(events,), daemon=True).start()


def publish(events: Iterable[dict]) -> None:
    events = [e for e in events if e]
    if events and enabled():
        sink(events)


# ---------- tickets -> incidents and tasks ----------

def _status(ticket: dict) -> str:
    if ticket["status"] in ("done", "canceled"):
        return "resolved"
    return "assigned" if ticket.get("assignee_id") else "open"


def _reporter(ticket: dict, staff_by_jid: dict) -> str:
    jid = ticket.get("reporter_jid") or ""
    if jid and jid in staff_by_jid:
        return staff_by_jid[jid]
    if jid:
        return contact_id(jid)
    if ticket.get("created_by"):
        return f"manager:{ticket['created_by']}"
    return "unknown"


def reported(ticket: dict, staff_by_jid: dict) -> dict:
    return envelope(
        "incident.reported",
        ticket["incident_id"],
        {
            # The zone set on the ticket (guessed at creation or picked on the board), else a guess.
            "zone": ticket.get("zone") or zone_for(f"{ticket['title']} {ticket.get('description') or ''} {ticket.get('category', '')}"),
            "category": category_for(f"{ticket.get('category', '')} {ticket['title']}"),
            "severity": SEVERITY.get(ticket["priority"], 3),
            "description": ticket["title"] + (f"\n{ticket['description']}" if ticket.get("description") and ticket["description"] != ticket["title"] else ""),
            "reporter": _reporter(ticket, staff_by_jid),
            "evidence": [],
            # Optional extras (tolerant readers ignore them): where the ticket lives.
            "ticket_id": ticket["id"],
            "reporter_name": ticket.get("reporter_name") or None,
        },
        at=to_utc_z(ticket["created_at"]),
    )


def updated(ticket: dict, assignee_staff: Optional[str]) -> dict:
    payload = {"status": _status(ticket), "ticket_id": ticket["id"]}
    if assignee_staff and payload["status"] != "open":
        payload["assignee"] = assignee_staff
    return envelope("incident.updated", ticket["incident_id"], payload)


def assigned(ticket: dict, assignee_staff: str) -> dict:
    text = ticket["title"] + (f": {ticket['description']}" if ticket.get("description") and ticket["description"] != ticket["title"] else "")
    return envelope(
        "task.assigned",
        ticket["task_id"],
        {"assignee": assignee_staff, "incident": ticket["incident_id"], "text": text, "ticket_id": ticket["id"]},
    )


def on_created(ticket: dict, staff_of: Callable[[Optional[int]], Optional[str]], staff_by_jid: dict) -> list:
    events = [reported(ticket, staff_by_jid)]
    if ticket.get("assignee_id") and ticket.get("task_id"):
        staff = staff_of(ticket["assignee_id"])
        if staff:
            events += [assigned(ticket, staff), updated(ticket, staff)]
    return events


def on_changed(before: dict, after: dict, staff_of: Callable[[Optional[int]], Optional[str]],
               staff_by_jid: Optional[dict] = None) -> list:
    staff = staff_of(after.get("assignee_id"))
    events = []
    if (after.get("zone") or None) != (before.get("zone") or None):
        # The twin keeps the latest incident.reported per incident: re-reporting moves it on the map.
        events.append(reported(after, staff_by_jid or {}))
    if after.get("assignee_id") != before.get("assignee_id") and after.get("assignee_id") and staff and after.get("task_id"):
        events.append(assigned(after, staff))
    if _status(after) != _status(before) or after.get("assignee_id") != before.get("assignee_id"):
        events.append(updated(after, staff))
    return events


# ---------- volunteers on the map ----------

# Older than any real status, so where someone says they are (the bot's staff.status) always wins.
HOME_AT = "2026-01-01T00:00:00Z"


def home_status(member: dict) -> Optional[dict]:
    """staff.status putting a volunteer in their profile's home zone, so the map shows them before they report."""
    zone = (member.get("profile") or {}).get("home_zone")
    if not member.get("staff_id") or not zone:
        return None
    return envelope("staff.status", member["staff_id"],
                    {"available": bool(member.get("active")), "zone": zone, "note": member.get("name") or ""}, at=HOME_AT)


# ---------- listening: task.acknowledged ----------

def ws_url() -> str:
    base = twin_url()
    base = "wss://" + base[len("https://"):] if base.startswith("https://") else "ws://" + base.removeprefix("http://")
    return f"{base}/ws?types=task.acknowledged&scenario={SCENARIO}"


def start_listener(handle: Callable[[dict], None]) -> None:
    """Follow the twin's task.acknowledged events on a background thread, reconnecting as needed."""
    if not enabled():
        return
    zone_for("")  # load the map now, so the first ticket already lands in a zone

    async def run() -> None:
        import websockets  # installed with uvicorn[standard]

        delay = 1
        while True:
            try:
                async with websockets.connect(ws_url(), open_timeout=10) as ws:
                    log.info("listening to the twin for task.acknowledged")
                    delay = 1
                    async for raw in ws:
                        try:
                            msg = json.loads(raw)
                            for env in msg if isinstance(msg, list) else [msg]:
                                if isinstance(env, dict) and env.get("type") == "task.acknowledged":
                                    handle(env)
                        except Exception as exc:  # tolerant reader: a bad message is skipped
                            log.warning("skipped a message from the twin: %s", exc)
            except Exception as exc:
                log.warning("twin connection lost (%s); retrying in %ss", exc, delay)
                await asyncio.sleep(delay)
                delay = min(delay * 2, 60)

    threading.Thread(target=lambda: asyncio.run(run()), daemon=True, name="twin-listener").start()


# ---------- messages: the WhatsApp conversations the twin has seen ----------

# The team reachable on WhatsApp: staff:* ids SeiiBot has a phone for (its phone map lives only on its
# server). Used to name conversations and to start one with someone who hasn't written yet.
TEAM = {
    "staff:selly": "Alex Micu",
    "staff:ruxandra-vlad": "Matei Mihut",
    "staff:carina-niculescu-3": "Eriko",
    "staff:sinziana-ciobanu": "Ioan Urs",
    "staff:ana-pop": "Octavian Stanescu",
    "staff:stefan-albu": "Paul Burca",
}
MESSAGE_TYPES = ("message.received", "outbound.message")
ENTITY_RE = re.compile(r"^(staff|contact):[a-z0-9][a-z0-9-]{0,80}$")


HEADERS = {"User-Agent": "tickets-app"}  # a public twin behind a CDN refuses Python's default agent


def _get(path: str) -> dict:
    with urllib.request.urlopen(urllib.request.Request(f"{twin_url()}{path}", headers=HEADERS), timeout=5) as res:
        return json.loads(res.read())


def post_now(events: list) -> None:
    """Publish and wait: for a message a person is sending, a failure must reach them."""
    req = urllib.request.Request(
        f"{twin_url()}/events",
        data=json.dumps(events).encode(),
        headers={"Content-Type": "application/json", **HEADERS},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as res:
        if res.status >= 300:
            raise RuntimeError(f"twin answered {res.status}")


def to_message(env: dict) -> Optional[dict]:
    """One twin event as a chat line; None for what isn't a private conversation."""
    p = env.get("payload") or {}
    if env.get("type") == "message.received":
        # Group chatter becomes tickets (SeiiBot /api/intake); the conversations are the private chats.
        if str(p.get("chat_id") or "").endswith("@g.us"):
            return None
        text = str(p.get("transcript") or p.get("text") or "").strip()
        if not text:
            return None
        return {
            "id": env.get("id"), "entity": env.get("entity"), "direction": "in", "time": env.get("time"),
            "text": text, "kind": "voice" if p.get("kind") == "audio" else "text",
            "sender_name": str(p.get("sender_name") or ""),
        }
    if env.get("type") == "outbound.message":
        text = str(p.get("text") or "").strip()
        if not text:
            return None
        return {
            "id": env.get("id"), "entity": env.get("entity"), "direction": "out", "time": env.get("time"),
            "text": text, "kind": "text", "author": str(p.get("author") or ""),
        }
    return None


_cache: dict = {"at": 0.0, "since": "", "messages": []}


def messages_since(since: str) -> list:
    """Every private message in or out since `since`, oldest first. Cached for a few seconds:
    each open sidebar asks every few seconds, and the twin needs one request per conversation."""
    if _cache["since"][:15] == since[:15] and time.monotonic() - _cache["at"] < 3:
        return _cache["messages"]
    from urllib.parse import quote

    batch = _get(f"/state/batch?types={','.join(MESSAGE_TYPES)}&scenario={SCENARIO}")
    out = []
    for ent, layers in (batch.get("entities") or {}).items():
        if not ENTITY_RE.match(ent):
            continue
        for type_ in layers:
            if type_ not in MESSAGE_TYPES:
                continue
            series = _get(f"/timeseries?entity={quote(ent)}&type={type_}&scenario={SCENARIO}&from={quote(since)}")
            out += [m for m in map(to_message, series.get("points") or []) if m]
    out.sort(key=lambda m: m["time"] or "")
    _cache.update(at=time.monotonic(), since=since, messages=out)
    return out
