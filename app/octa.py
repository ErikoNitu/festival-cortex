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
_zones_tried = 0.0


def _load_zones() -> None:
    global _zones
    try:
        with urllib.request.urlopen(f"{twin_url()}/map", timeout=5) as res:
            feats = json.load(res)["features"]
    except Exception as exc:
        log.warning("could not load the twin map: %s", exc)
        return
    _zones = [
        (f" {slug(n).replace('-', ' ')} ", p["id"])
        for f in feats
        if str((p := f.get("properties", {})).get("id", "")).startswith("zone:")
        for n in [p.get("name", ""), *p.get("aliases", [])]
        if n
    ]


def zone_for(text: str) -> str:
    global _zones_tried
    if not _zones and enabled() and time.time() - _zones_tried > 60:
        _zones_tried = time.time()
        threading.Thread(target=_load_zones, daemon=True).start()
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
        "payload": payload,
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
            "zone": zone_for(f"{ticket['title']} {ticket.get('description') or ''} {ticket.get('category', '')}"),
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
        {"assignee": assignee_staff, "incident": ticket["incident_id"], "text": text, "due": None, "ticket_id": ticket["id"]},
    )


def on_created(ticket: dict, staff_of: Callable[[Optional[int]], Optional[str]], staff_by_jid: dict) -> list:
    events = [reported(ticket, staff_by_jid)]
    if ticket.get("assignee_id") and ticket.get("task_id"):
        staff = staff_of(ticket["assignee_id"])
        if staff:
            events += [assigned(ticket, staff), updated(ticket, staff)]
    return events


def on_changed(before: dict, after: dict, staff_of: Callable[[Optional[int]], Optional[str]]) -> list:
    staff = staff_of(after.get("assignee_id"))
    events = []
    if after.get("assignee_id") != before.get("assignee_id") and after.get("assignee_id") and staff and after.get("task_id"):
        events.append(assigned(after, staff))
    if _status(after) != _status(before) or after.get("assignee_id") != before.get("assignee_id"):
        events.append(updated(after, staff))
    return events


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
