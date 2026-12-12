"""Scenario API (FastAPI, port 8001).

POST /scenarios/sales  -> {scenario_id}; results arrive as events in the twin.
GET  /scenarios/{id}   -> revenue, tickets, delta vs baseline, summary.
GET  /scenarios        -> list.   GET /backtest -> backtest numbers (+ /backtest.png).
GET  /health.   POST /assistant/chat -> {answer, sources} (LLM over the tools in assistant.py)

Background tasks: baseline at startup; WS subscription to zone.forecast.occupancy (debounced per
scenario); fallback occupancy when the twin does not answer within OCTA_OCC_TIMEOUT seconds.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .bus import subscribe
from .config import MODELS_DIR
from .scenario import Engine, occupancy_events_to_df
from .world import Actions as WorldActions
from .world import WorldEngine

log = logging.getLogger("octa.models.api")
logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"),
                    format="%(asctime)s %(levelname)s %(name)s: %(message)s")

OCC_TIMEOUT = float(os.environ.get("OCTA_OCC_TIMEOUT", "6"))  # s to wait for twin occupancy
OCC_DEBOUNCE = float(os.environ.get("OCTA_OCC_DEBOUNCE", "1.5"))  # quiet period before compute
SUBSCRIBE = os.environ.get("OCTA_SUBSCRIBE", "1") != "0"
REPORTS = MODELS_DIR / "reports"


class Campaign(BaseModel):
    kind: str = Field("discount", description="discount | 1+1 | fixed_price | flash")
    start: str
    end: str | None = None
    discount_pct: float | None = None
    price_eur: float | None = None
    ticket_types: list[str] = Field(default_factory=list,
                                    description="pass, vip, day-wed..day-sun (aliases: thu, joi)")


class Announcement(BaseModel):
    date: str
    popularity: float = Field(0.8, ge=0, le=1)
    artist: str | None = None
    headliner: bool | None = None


class LineupChange(BaseModel):
    day_index: int = Field(3, ge=0, le=4)
    stage: str = "zone:main-stage"


class SalesScenario(BaseModel):
    campaigns: list[Campaign] = Field(default_factory=list)
    announcements: list[Announcement] = Field(default_factory=list)
    lineup_changes: list[LineupChange] = Field(default_factory=list)
    scenario_id: str | None = None


class ClosedTask(BaseModel):
    id: str | None = None
    title: str = ""
    description: str = ""
    category: str = ""
    zone: str | None = Field(None, description="zone id or a name/alias from the map")
    priority: str = "medium"
    source: str = Field("api", description="'tickets' when pushed by the ticket app (dedups "
                                            "with the poller)")
    created_at: str
    resolved_at: str | None = None
    duration_min: float | None = None


TICKETS_URL = os.environ.get("TICKETS_URL", "")
TICKETS_EMAIL = os.environ.get("TICKETS_EMAIL", "")
TICKETS_PASSWORD = os.environ.get("TICKETS_PASSWORD", "")
TICKETS_POLL = float(os.environ.get("OCTA_TICKETS_POLL", "60"))
CORS_ORIGINS = [o.strip() for o in os.environ.get("OCTA_CORS_ORIGINS", "*").split(",") if o.strip()]


class _Runtime:
    engine: Engine | None = None
    world: WorldEngine | None = None
    occ_buffer: dict[str, dict[tuple[str, str], dict]] = {}
    occ_last: dict[str, float] = {}
    tasks: list[asyncio.Task] = []
    startup_error: str | None = None


rt = _Runtime()


async def _start_scenario(req: SalesScenario | None, sid: str | None) -> str:
    eng = rt.engine
    assert eng is not None
    payload = req or SalesScenario()
    st = await asyncio.to_thread(
        eng.run_sales, sid or payload.scenario_id,
        [c.model_dump(exclude_none=True) for c in payload.campaigns],
        [a.model_dump(exclude_none=True) for a in payload.announcements],
        [x.model_dump() for x in payload.lineup_changes],
    )
    return st.id


async def _occupancy_listener() -> None:
    async for ev in subscribe("zone.forecast.occupancy"):
        sid = ev.get("scenario")
        if not sid or sid == "live":
            continue
        rt.occ_buffer.setdefault(sid, {})[(ev.get("entity", ""), ev.get("time", ""))] = ev
        rt.occ_last[sid] = time.monotonic()


async def _refresh_field() -> None:
    eng = rt.engine
    if eng is not None:
        ids = await asyncio.to_thread(eng.refresh_from_field)
        log.info("field feedback: recomputed %s", ids)


async def _tickets_poller() -> None:
    """Closed tickets from the ticket app -> field log -> model."""
    eng = rt.engine
    assert eng is not None
    while True:
        try:
            n = await asyncio.to_thread(eng.field.pull_tickets, TICKETS_URL, TICKETS_EMAIL,
                                        TICKETS_PASSWORD)
            if n:
                log.info("tickets: %d newly closed", n)
                await _refresh_field()
        except Exception as e:
            log.warning("tickets poll failed: %s", e)
        await asyncio.sleep(TICKETS_POLL)


async def _incident_listener() -> None:
    """Resolved incidents in the twin -> field log -> model."""
    eng = rt.engine
    assert eng is not None
    try:  # incidents resolved while we were down (restart, first deploy)
        n = await asyncio.to_thread(eng.field.backfill_from_twin)
        if n:
            log.info("field feedback: %d resolved incidents backfilled from the twin", n)
            await _refresh_field()
    except Exception as e:
        log.warning("backfill from twin failed: %s", e)
    async for ev in subscribe("incident.*"):
        if eng.field.on_twin_event(ev):
            await _refresh_field()


async def _scheduler() -> None:
    """Debounced twin occupancy -> derived; timeout -> fallback occupancy."""
    eng = rt.engine
    assert eng is not None
    while True:
        await asyncio.sleep(0.25)
        now = time.monotonic()
        for sid, last in list(rt.occ_last.items()):
            if now - last >= OCC_DEBOUNCE and rt.occ_buffer.get(sid):
                events = list(rt.occ_buffer.pop(sid).values())
                rt.occ_last.pop(sid, None)
                df = occupancy_events_to_df(events)
                if len(df):
                    try:
                        await asyncio.to_thread(eng.run_derived, sid, df, "twin")
                    except Exception as e:  # keep the service alive
                        log.exception("derived layers failed for %s", sid)
                        if sid in eng.scenarios:
                            eng.scenarios[sid].error = str(e)
        for st in list(eng.scenarios.values()):
            if (st.status == "waiting_occupancy" and st.id not in rt.occ_last
                    and time.time() - st.created_at >= OCC_TIMEOUT):
                log.info("no twin occupancy for %s after %.0fs: using fallback", st.id,
                         OCC_TIMEOUT)
                try:
                    df = await asyncio.to_thread(eng.fallback_occupancy, st)
                    await asyncio.to_thread(eng.run_derived, st.id, df, "fallback")
                except Exception as e:
                    log.exception("fallback failed for %s", st.id)
                    st.status, st.error = "failed", str(e)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        rt.engine = await asyncio.to_thread(Engine)
    except FileNotFoundError as e:
        rt.startup_error = f"model artifacts missing ({e}); run `make -C models seed`"
        log.error(rt.startup_error)
    try:
        rt.world = await asyncio.to_thread(WorldEngine)
    except Exception as e:
        log.warning("world model failed to load: %s", e)
    if rt.engine:
        if SUBSCRIBE:
            rt.tasks.append(asyncio.create_task(_occupancy_listener()))
            rt.tasks.append(asyncio.create_task(_incident_listener()))
        if TICKETS_URL and TICKETS_EMAIL and TICKETS_PASSWORD:
            rt.tasks.append(asyncio.create_task(_tickets_poller()))
        rt.tasks.append(asyncio.create_task(_scheduler()))
        await _start_scenario(None, "baseline")
    yield
    for t in rt.tasks:
        t.cancel()


app = FastAPI(title="Octa models", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["*"],
                   allow_headers=["*"])


def _engine() -> Engine:
    if rt.engine is None:
        raise HTTPException(503, rt.startup_error or "models not loaded yet")
    return rt.engine


@app.get("/health")
def health() -> dict:
    eng = rt.engine
    return {
        "status": "ok" if eng else "degraded",
        "error": rt.startup_error,
        "scenarios": len(eng.scenarios) if eng else 0,
        "baseline": eng.scenarios["baseline"].status if eng and "baseline" in eng.scenarios
        else None,
        "twin_outbox": len(eng.publisher.outbox) if eng else 0,
        "world_model": bool(rt.world and rt.world.ready),
    }


@app.post("/scenarios/sales", status_code=202)
async def create_sales_scenario(req: SalesScenario) -> dict:
    _engine()
    sid = await _start_scenario(req, None)
    return {"scenario_id": sid}


@app.get("/scenarios")
def list_scenarios() -> list[dict]:
    eng = _engine()
    return [{"scenario_id": s.id, "status": s.status, "occupancy_source": s.occupancy_source,
             "revenue_eur": (s.sales or {}).get("revenue_eur"),
             "tickets": (s.sales or {}).get("tickets_total")} for s in eng.scenarios.values()]


@app.get("/scenarios/{scenario_id}")
def get_scenario(scenario_id: str, layers: Literal["none", "all"] = "none") -> dict:
    eng = _engine()
    out = eng.describe(scenario_id)
    if out is None:
        raise HTTPException(404, f"unknown scenario {scenario_id}")
    if layers == "all":
        st = eng.scenarios[scenario_id]
        out["layers"] = {k: json.loads(v.to_json(orient="records")) for k, v in st.layers.items()}
        out["sales"] = {k: v for k, v in (st.sales or {}).items() if k != "attendance_samples"}
    return out


@app.post("/feedback/tasks")
async def feedback_tasks(tasks: list[ClosedTask]) -> dict:
    """Closed tasks from the field. They update zone.risk and zone.staffing of every scenario."""
    from .feedback import record_from_task

    eng = _engine()
    recs = [record_from_task(t.model_dump(), eng.field.matcher) for t in tasks]
    added = eng.field.add(recs)
    if added:
        await _refresh_field()
    return {"added": added, "field": eng.field.stats().summary(),
            "zones": {r.ref: r.zone for r in recs}}


@app.delete("/feedback/demo")
async def feedback_demo_cleanup() -> dict:
    """Remove the demo tickets (ids starting with 'demo-') and recompute."""
    eng = _engine()
    n = eng.field.remove("demo-")
    if n:
        await _refresh_field()
    return {"removed": n}


@app.post("/feedback/pull")
async def feedback_pull() -> dict:
    """Pull closed tickets from the ticket app now (TICKETS_URL/EMAIL/PASSWORD)."""
    eng = _engine()
    if not (TICKETS_URL and TICKETS_EMAIL and TICKETS_PASSWORD):
        raise HTTPException(400, "set TICKETS_URL, TICKETS_EMAIL, TICKETS_PASSWORD")
    try:
        added = await asyncio.to_thread(eng.field.pull_tickets, TICKETS_URL, TICKETS_EMAIL,
                                        TICKETS_PASSWORD)
    except Exception as e:
        raise HTTPException(502, f"ticket app: {e}") from e
    if added:
        await _refresh_field()
    return {"added": added, "field": eng.field.stats().summary()}


@app.get("/feedback")
def feedback() -> dict:
    eng = _engine()
    st = eng.field.stats()
    return st.summary() | {"minutes_per_task": round(st.mean_minutes(), 1)}


@app.get("/budget/{scenario_id}")
def get_budget(scenario_id: str = "baseline") -> dict:
    """Pre-event budget proposal for the general director (also published as budget.proposal)."""
    eng = _engine()
    st = eng.scenarios.get(scenario_id)
    if st is None or st.budget is None:
        raise HTTPException(404, f"no budget for {scenario_id} yet")
    from .scenario import _jsonable

    return {"scenario_id": scenario_id, **_jsonable(st.budget)}


class PostEvent(BaseModel):
    edition: int = 2027
    reset: bool = Field(False, description="forget earlier corrections first (demo)")


@app.post("/learning/post-event")
async def learning_post_event(req: PostEvent) -> dict:
    """After the event: tickets that signalled missing (or leftover) equipment correct the sizing
    of the next edition (negative reinforcement). Uses every closed task in the field log."""
    from . import learning

    eng = _engine()
    if req.reset:
        learning.save_corrections({"factors": {}, "history": []})
    _, ordered, _, _, predicted = await asyncio.to_thread(eng.learning_inputs)
    c = learning.learn_post_event(list(eng.field.records.values()), ordered, req.edition,
                                  predicted)
    await _refresh_field()
    return {"factors": c["factors"], "evidence": c["history"][-1]["evidence"],
            "ordered": ordered}


@app.get("/learning")
def learning_state() -> dict:
    from . import learning

    return learning.load_corrections()


@app.put("/learning")
async def learning_restore(body: dict) -> dict:
    """Restore a corrections snapshot (from GET /learning), e.g. after a demo."""
    from . import learning

    eng = _engine()
    factors = {k: float(v) for k, v in (body.get("factors") or {}).items()}
    learning.save_corrections({"factors": factors, "history": list(body.get("history") or [])})
    await _refresh_field()
    _ = eng
    return {"factors": factors}


@app.post("/learning/simulate")
async def learning_simulate(editions: int = 4) -> dict:
    """Fake world: the base rules underestimate reality; each simulated edition writes shortage
    tickets as text, they go through the same pipeline, and the model corrects itself."""
    from . import learning

    eng = _engine()
    base, _, price, mult, _ = await asyncio.to_thread(eng.learning_inputs)
    rep = learning.simulate(base, price, mult, editions=max(2, min(editions, 8)))
    return rep | {"chart": "/learning.png"}


@app.get("/learning.png")
def learning_png() -> FileResponse:
    p = REPORTS / "learning_loop.png"
    if not p.exists():
        raise HTTPException(404, "run `make -C models seed`")
    return FileResponse(p, media_type="image/png")


@app.get("/backtest")
def backtest() -> dict:
    p = REPORTS / "backtest_2026.json"
    if not p.exists():
        raise HTTPException(404, "run `make -C models backtest`")
    return json.loads(p.read_text()) | {"chart": "/backtest.png"}


@app.get("/backtest.png")
def backtest_png() -> FileResponse:
    p = REPORTS / "backtest_2026.png"
    if not p.exists():
        raise HTTPException(404, "run `make -C models backtest`")
    return FileResponse(p, media_type="image/png")


# ----------------------------------------------------------------------------- crowd world model


class ClosedEdge(BaseModel):
    a: str
    b: str
    start_min: int = Field(0, ge=0)
    end_min: int = Field(840, ge=1)


class ClosedGate(BaseModel):
    zone: str
    start_min: int = Field(0, ge=0)
    end_min: int = Field(840, ge=1)


class WorldSimRequest(BaseModel):
    day: str = "2027-07-10"
    total: int = Field(140_000, ge=1000, le=400_000)
    closed_edges: list[ClosedEdge] = Field(default_factory=list)
    closed_gates: list[ClosedGate] = Field(default_factory=list)
    shift: dict[str, int] = Field(default_factory=dict)
    stride_min: int = Field(15, ge=1, le=60)
    compare_baseline: bool = True


class WorldAssimilateRequest(BaseModel):
    day: str = "2027-07-10"
    total: int = Field(140_000, ge=1000, le=400_000)
    t_now: int = Field(420, ge=0, le=838)
    observations: dict[str, float] = Field(default_factory=dict)
    horizon_min: int = Field(120, ge=5, le=480)
    closed_edges: list[ClosedEdge] = Field(default_factory=list)
    closed_gates: list[ClosedGate] = Field(default_factory=list)
    shift: dict[str, int] = Field(default_factory=dict)
    n_members: int = Field(64, ge=8, le=128)
    stride_min: int = Field(15, ge=1, le=60)


def _world() -> WorldEngine:
    if rt.world is None:
        rt.world = WorldEngine()
    return rt.world


def _to_world_actions(req: WorldSimRequest | WorldAssimilateRequest) -> WorldActions:
    return WorldActions(
        closed_edges=[(e.a, e.b, e.start_min, e.end_min) for e in req.closed_edges],
        closed_gates=[(g.zone, g.start_min, g.end_min) for g in req.closed_gates],
        shift=dict(req.shift),
    )


@app.get("/world")
def world_info() -> dict:
    """Crowd world model metadata: venue graph, real-data calibration, evaluation metrics."""
    return _world().info()


@app.post("/world/simulate")
async def world_simulate(req: WorldSimRequest) -> dict:
    """Counterfactual full-day crowd simulation (closed walkways/gates, shifted stages)."""
    w = _world()
    if not w.ready:
        raise HTTPException(503, "world model weights not trained yet")
    try:
        return await asyncio.to_thread(
            w.simulate,
            req.day,
            req.total,
            _to_world_actions(req),
            req.stride_min,
            req.compare_baseline,
        )
    except (KeyError, ValueError) as e:
        raise HTTPException(400, str(e)) from e


@app.post("/world/assimilate")
async def world_assimilate(req: WorldAssimilateRequest) -> dict:
    """EnKF data assimilation: update all zones from partial live counts and forecast ahead."""
    w = _world()
    if not w.ready:
        raise HTTPException(503, "world model weights not trained yet")
    try:
        return await asyncio.to_thread(
            w.assimilate,
            req.day,
            req.total,
            req.t_now,
            req.observations,
            req.horizon_min,
            _to_world_actions(req),
            req.n_members,
            req.stride_min,
        )
    except (KeyError, ValueError) as e:
        raise HTTPException(400, str(e)) from e


# ----------------------------------------------------------------------------- assistant


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., max_length=8000)


class ChatRequest(BaseModel):
    messages: list[ChatTurn] = Field(..., min_length=1, max_length=40)
    view: dict[str, str] | None = None


@app.post("/assistant/chat")
async def assistant_chat(req: ChatRequest) -> dict:
    """Assistant over forecasts, scenarios, the crowd world model and the live twin. {answer, sources[]}"""
    from . import assistant
    from .config import TWIN_URL

    key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not key:
        raise HTTPException(503, "Asistentul nu are cheie AI pe server (OPENROUTER_API_KEY).")
    if not assistant.limiter.take():
        raise HTTPException(429, "Prea multe întrebări în ultima oră. Încearcă mai târziu.")
    ctx = assistant.Context(engine=lambda: rt.engine, world=_world,
                            twin_url=TWIN_URL.rstrip("/"))
    try:
        return await asyncio.to_thread(assistant.chat, ctx, [m.model_dump() for m in req.messages],
                                       req.view, assistant.openrouter(key))
    except assistant.AssistantError as e:
        raise HTTPException(502, str(e)) from e
    except Exception as e:
        log.exception("assistant failed")
        raise HTTPException(502, "Asistentul nu a putut răspunde acum.") from e


def main() -> None:
    import uvicorn

    uvicorn.run("octa_models.api:app", host="0.0.0.0", port=int(os.environ.get("PORT", 8001)))


if __name__ == "__main__":
    main()
