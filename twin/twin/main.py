"""Twin state server.

Plugin hooks: for each of `flow`, `gates`, `dispatch`, `livesim`, `inventory` (if the module exists) we call
`module.setup(app)` at import time. In setup, use `app.state.{store,bus,world,publish}`:
`app.state.bus.on("attendance.forecast", handler)`, `app.include_router(...)`, and
`app.state.startup.append(async_fn)` / `app.state.shutdown.append(async_fn)` for background work.
"""

import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from fnmatch import fnmatchcase
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from octa_contracts import Envelope
from pydantic import ValidationError

from . import dispatch, flow, gates, inventory, livesim
from .bus import Bus
from .store import Store
from .world import World

log = logging.getLogger("twin")


def _dump(e: Envelope) -> dict:
    return e.model_dump(mode="json")


def _t(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00").replace(" ", "+"))
    except ValueError:
        raise HTTPException(422, f"bad datetime: {s}")
    return d.replace(tzinfo=UTC) if d.tzinfo is None else d.astimezone(UTC)


def _kind(entity: str) -> str:
    return entity.split(":", 1)[0]


def create_app(world: World | None = None, db_path: str | Path | None = None) -> FastAPI:
    """db_path None or ':memory:' keeps state in memory only."""
    store, bus = Store(db_path), Bus()
    world = world or World()

    async def publish(envelopes: Envelope | list[Envelope]) -> None:
        """Store + fan out (same path as POST /events). Does not validate."""
        envs = [envelopes] if isinstance(envelopes, Envelope) else list(envelopes)
        store.put_many(envs)
        for e in envs:
            bus.emit(e)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        for f in app.state.startup:
            await f()
        yield
        for f in app.state.shutdown:
            await f()

    app = FastAPI(title="octa twin", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
    app.state.store, app.state.bus, app.state.world, app.state.publish = store, bus, world, publish
    app.state.startup, app.state.shutdown = [], []

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.post("/events", status_code=202)
    async def post_events(request: Request):
        try:
            body = await request.json()
        except ValueError:
            raise HTTPException(422, "invalid JSON")
        items = body if isinstance(body, list) else [body]
        envs, errors = [], []
        for i, it in enumerate(items):
            try:
                e = Envelope.model_validate(it)
            except ValidationError as ex:
                errors.append({"index": i, "errors": ex.errors(include_url=False, include_context=False)})
                continue
            if errs := world.registry.validate(e):
                errors.append({"index": i, "type": e.type, "errors": errs})
                continue
            if world.registry.get(e.type) is None:
                log.warning("unknown event type %s accepted", e.type)
            envs.append(e)
        if errors:
            return JSONResponse({"detail": errors}, status_code=422)
        await publish(envs)
        return {"accepted": len(envs)}

    @app.websocket("/ws")
    async def ws(sock: WebSocket, types: str | None = None, scenario: str | None = None):
        await sock.accept()
        q = bus.subscribe([x for x in types.split(",") if x] if types else None, scenario)
        gone = asyncio.ensure_future(sock.receive_text())  # completes/raises on disconnect
        try:
            while True:
                nxt = asyncio.ensure_future(q.get())
                await asyncio.wait({nxt, gone}, return_when=asyncio.FIRST_COMPLETED)
                if gone.done():
                    nxt.cancel()
                    break
                await sock.send_json(_dump(nxt.result()))
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            gone.cancel()
            bus.unsubscribe(q)

    @app.get("/registry")
    def registry():
        return {"types": list(world.registry.types.values())}

    @app.get("/map")
    def get_map():
        return world.map

    @app.get("/map/basemap")
    def get_basemap():
        # Drawn layer of the official map (surfaces, buildings, props); see data/map/README.md.
        p = world.root / "data" / "map" / "basemap.geojson"
        if not p.exists():
            raise HTTPException(
                404, "data/map/basemap.geojson missing: run twin/tools/extract_official_map.py"
            )
        return JSONResponse(content=json.loads(p.read_text()))

    @app.get("/entities")
    def entities(kind: str | None = None):
        out: dict[str, dict] = {}
        for p in world.entities():
            if "id" in p:
                out[p["id"]] = {**p, "kind": _kind(p["id"]), "sub_kind": p.get("kind")}
        for eid in store.entities():
            out.setdefault(eid, {"id": eid, "kind": _kind(eid)})
        return [v for v in out.values() if kind in (None, v["kind"])]

    @app.get("/state")
    def state(entity: str, at: str | None = None, scenario: str = "live"):
        t = _t(at)
        layers = {}
        for ent, typ, sc in store.keys():
            if ent == entity and sc == scenario and (e := store.at(ent, typ, sc, t)):
                layers[typ] = _dump(e)
        return {"entity": entity, "scenario": scenario, "at": at, "layers": layers}

    @app.get("/state/batch")
    def state_batch(
        kind: str | None = None, types: str | None = None, at: str | None = None, scenario: str = "live"
    ):
        t = _t(at)
        pats = [x for x in types.split(",") if x] if types else None
        ents: dict[str, dict] = {}
        for ent, typ, sc in store.keys():
            if sc != scenario or (kind and _kind(ent) != kind):
                continue
            if pats and not any(fnmatchcase(typ, p) for p in pats):
                continue
            if e := store.at(ent, typ, sc, t):
                ents.setdefault(ent, {})[typ] = _dump(e)
        return {"scenario": scenario, "at": at, "entities": ents}

    @app.get("/timeseries")
    def timeseries(
        entity: str,
        type: str,
        scenario: str = "live",
        from_: str | None = Query(None, alias="from"),
        to: str | None = None,
    ):
        lo, hi = _t(from_), _t(to)
        pts = [
            e
            for e in store.series(entity, type, scenario)
            if (not lo or e.time >= lo) and (not hi or e.time <= hi)
        ]
        return {"entity": entity, "type": type, "scenario": scenario, "points": [_dump(e) for e in pts]}

    @app.get("/debug/state")
    def debug_state():
        return [
            {"entity": k[0], "type": k[1], "scenario": k[2], "count": len(s), "latest": _dump(s[-1])}
            for k in store.keys()
            if (s := store.series(*k))
        ]

    for mod in (flow, gates, dispatch, livesim, inventory):
        mod.setup(app)
    return app


app = create_app(db_path=os.environ.get("TWIN_DB_PATH") or World().root / "data" / "twin.db")
