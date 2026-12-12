"""Scenario API (FastAPI, port 8001).

POST /scenarios/sales  -> {scenario_id}; results arrive as events in the twin.
GET  /scenarios/{id}   -> revenue, tickets, delta vs baseline, summary.
GET  /scenarios        -> list.   GET /backtest -> backtest numbers (+ /backtest.png).
GET  /health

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


class _Runtime:
    engine: Engine | None = None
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
    if rt.engine:
        if SUBSCRIBE:
            rt.tasks.append(asyncio.create_task(_occupancy_listener()))
        rt.tasks.append(asyncio.create_task(_scheduler()))
        await _start_scenario(None, "baseline")
    yield
    for t in rt.tasks:
        t.cancel()


app = FastAPI(title="Octa models", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"],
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


def main() -> None:
    import uvicorn

    uvicorn.run("octa_models.api:app", host="0.0.0.0", port=int(os.environ.get("PORT", 8001)))


if __name__ == "__main__":
    main()
