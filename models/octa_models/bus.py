"""Envelope + twin client.

Uses `octa_contracts` (owned by the twin) when it is importable; otherwise a local shim that
produces exactly the envelope from CLAUDE.md. Publishing never crashes the caller: if the twin is
down, events are kept in an outbox and retried.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import os
import sys
import time
from typing import Any, AsyncIterator, Iterable

import httpx

from .config import CONTRACTS_DIR, SOURCE, TWIN_URL

log = logging.getLogger("octa.models.bus")

_contracts_py = CONTRACTS_DIR / "py"
if _contracts_py.exists() and str(_contracts_py) not in sys.path:
    sys.path.insert(0, str(_contracts_py))

OUTBOX_MAX = 50_000
_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def ulid() -> str:
    """26-char Crockford base32 ULID (48-bit ms timestamp + 80 random bits)."""
    ts = int(time.time() * 1000)
    rnd = int.from_bytes(os.urandom(10), "big")
    n = (ts << 80) | rnd
    return "".join(_CROCKFORD[(n >> (5 * i)) & 31] for i in range(25, -1, -1))


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def new_event(type: str, entity: str, payload: dict, *, scenario: str = "baseline",
              time: str | None = None, version: int = 1) -> dict:
    """Envelope as a plain dict (JSON-ready)."""
    try:  # prefer the shared helper if the twin has shipped it
        from octa_contracts import new_event as _ne  # type: ignore

        ev = _ne(type=type, entity=entity, payload=payload, source=SOURCE, scenario=scenario,
                 time=time)
        return json.loads(ev.model_dump_json()) if hasattr(ev, "model_dump_json") else dict(ev)
    except Exception:
        pass
    return {
        "id": ulid(),
        "type": type,
        "version": version,
        "source": SOURCE,
        "entity": entity,
        "time": time or _now_iso(),
        "emitted_at": _now_iso(),
        "scenario": scenario,
        "payload": payload,
    }


class TwinPublisher:
    """POST /events in batches; failed batches go to an outbox flushed on the next publish."""

    def __init__(self, base_url: str = TWIN_URL, batch: int = 500, enabled: bool = True):
        self.base_url = base_url.rstrip("/")
        self.batch = batch
        self.enabled = enabled and os.environ.get("OCTA_PUBLISH", "1") != "0"
        self.outbox: list[dict] = []
        self.sent = 0

    def publish(self, events: Iterable[dict]) -> int:
        events = list(events)
        if not self.enabled:
            return 0
        pending = self.outbox + events
        self.outbox = []
        ok = 0
        with httpx.Client(timeout=10) as c:
            for i in range(0, len(pending), self.batch):
                chunk = pending[i : i + self.batch]
                try:
                    r = c.post(f"{self.base_url}/events", json=chunk)
                    r.raise_for_status()
                    ok += len(chunk)
                except Exception as e:  # twin down or rejecting: keep for later
                    log.warning("publish to twin failed (%s); %d events queued", e, len(chunk))
                    self.outbox.extend(pending[i:])
                    if len(self.outbox) > OUTBOX_MAX:  # keep the newest events only
                        self.outbox = self.outbox[-OUTBOX_MAX:]
                    break
        self.sent += ok
        return ok


async def subscribe(types: str, scenario: str | None = None,
                    base_url: str = TWIN_URL) -> AsyncIterator[dict]:
    """Yield envelopes from the twin WS forever, reconnecting with backoff."""
    import websockets

    ws_url = base_url.replace("http://", "ws://").replace("https://", "wss://").rstrip("/")
    q = f"/ws?types={types}" + (f"&scenario={scenario}" if scenario else "")
    delay = 1.0
    while True:
        try:
            async with websockets.connect(ws_url + q, max_size=None) as ws:
                delay = 1.0
                async for msg in ws:
                    try:
                        data: Any = json.loads(msg)
                    except ValueError:
                        continue
                    for ev in data if isinstance(data, list) else [data]:
                        if isinstance(ev, dict):
                            yield ev
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.info("twin ws unavailable (%s), retry in %.0fs", e, delay)
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)
