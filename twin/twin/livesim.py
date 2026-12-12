"""Live demo feed: replays a scenario file as wall-clock `live` events.

Events use now() as `time` so they never shadow updates stamped by other services; the scenario's
own clock is internal and exposed at GET /sim/status. Incidents are never published here.
"""

import asyncio
import re
from datetime import UTC, datetime, timedelta
from itertools import pairwise

import yaml
from fastapi import FastAPI, HTTPException
from octa_contracts import new_event
from pydantic import BaseModel


def _dt(v) -> datetime:
    if isinstance(v, str):
        v = datetime.fromisoformat(v)
    return v.replace(tzinfo=UTC) if v.tzinfo is None else v.astimezone(UTC)


def on_shift(person: dict, t: datetime) -> bool:
    return any(_dt(s["start"]) <= t < _dt(s["end"]) for s in person.get("shift", []))


def shift_status_events(staff: list[dict], t: datetime, source: str = "twin"):
    return [
        new_event(
            "staff.status",
            s["id"],
            {"available": True, "zone": s["home_zone"], "note": "tura începe"},
            source,
            scenario="live",
        )
        for s in staff
        if on_shift(s, t) and s.get("authority")  # dispatchable only
    ]


def _interp(frames: list[dict], t: datetime) -> dict[str, float]:
    if t <= _dt(frames[0]["time"]):
        return dict(frames[0]["zones"])
    for a, b in pairwise(frames):
        ta, tb = _dt(a["time"]), _dt(b["time"])
        if t <= tb:
            f = (t - ta) / (tb - ta)
            return {z: v + (b["zones"].get(z, v) - v) * f for z, v in a["zones"].items()}
    return dict(frames[-1]["zones"])


class Play(BaseModel):
    scenario: str = "saturday-headliner"
    speed: float = 60


def setup(app: FastAPI) -> None:
    world, publish = app.state.world, app.state.publish
    st: dict = {"task": None, "running": False, "scenario": None, "speed": None, "sim_time": None}

    async def run(sc: dict, speed: float) -> None:
        info = {z["id"]: (z["capacity"], z.get("usable_m2") or z.get("area_m2")) for z in world.zones}
        t, end = _dt(sc["start"]), _dt(sc["end"])
        step = timedelta(minutes=sc.get("tick_minutes", 5))
        changes = sorted(sc.get("staff", []), key=lambda c: _dt(c["time"]))
        try:
            await publish(shift_status_events(world.staff, t))
            while t <= end:
                st["sim_time"] = t.strftime("%Y-%m-%dT%H:%M:%SZ")
                evs = [
                    new_event(
                        "zone.occupancy",
                        z,
                        {
                            "people": round(p),
                            "capacity": info.get(z, (None,))[0] or round(p),
                            "sim_time": st["sim_time"],
                            **({"density": round(p / info[z][1], 3)} if info.get(z, (0, 0))[1] else {}),
                        },
                        "twin",
                        scenario="live",
                    )
                    for z, p in _interp(sc["occupancy"], t).items()
                ]
                while changes and _dt(changes[0]["time"]) <= t:
                    c = changes.pop(0)
                    p = {"available": bool(c["available"])}
                    p.update({k: c[k] for k in ("zone", "note") if c.get(k)})
                    evs.append(new_event("staff.status", c["id"], p, "twin", scenario="live"))
                await publish(evs)
                t += step
                await asyncio.sleep(step.total_seconds() / speed)
        finally:
            st["running"] = False

    async def stop() -> None:
        task = st["task"]
        if task and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        st["task"], st["running"] = None, False

    @app.post("/sim/play")
    async def play(body: Play):
        if not re.fullmatch(r"[A-Za-z0-9_-]+", body.scenario) or body.speed <= 0:
            raise HTTPException(422, "bad scenario name or speed")
        p = world.root / "data" / "scenarios" / f"{body.scenario}.yaml"
        if not p.is_file():
            raise HTTPException(404, f"scenario not found: {body.scenario}")
        sc = yaml.safe_load(p.read_text())
        if not sc.get("occupancy"):
            raise HTTPException(422, "scenario has no occupancy keyframes")
        await stop()
        st.update(running=True, scenario=body.scenario, speed=body.speed, sim_time=None)
        st["task"] = asyncio.get_running_loop().create_task(run(sc, body.speed))
        return {"running": True, "scenario": body.scenario, "speed": body.speed}

    @app.post("/sim/stop")
    async def stop_ep():
        await stop()
        return {"running": False}

    @app.get("/sim/status")
    def status():
        return {k: st[k] for k in ("running", "scenario", "speed", "sim_time")}

    app.state.shutdown.append(stop)
