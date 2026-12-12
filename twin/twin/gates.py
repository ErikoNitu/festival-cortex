"""Gate queues: attendance.forecast -> hourly gate.forecast.queue per entry gate asset.

Arrivals per hour = rise of the day's presence curve (plus everyone already on site when the gates open
at HOURS[0], who all arrive in the first hour), split across gate zones by where people come from and, inside a
zone, across its entry assets by lane throughput. Queue is a plain hourly bucket.
"""

from datetime import UTC, datetime, timedelta

from octa_contracts import Envelope, new_event

from .flow import HOURS, PRESENCE

# Share of arrivals per gate zone: parking + shuttle bus -> north gate, town + beach walkers -> beach gate,
# campers (mostly already on site, so small) -> camping gate. Assumed, not sourced.
ORIGIN_SHARE = {"zone:gate-north": 0.55, "zone:gate-beach": 0.35, "zone:gate-camping": 0.10}


def queues(total: float, assets: list[dict]) -> list[tuple[int, str, float, float, float, float]]:
    """-> [(hour, asset_id, arrivals, capacity, queue, wait_min)] for one day with `total` people."""
    entry = [a for a in assets if a.get("direction") in ("entry", "both") and a["zone"] in ORIGIN_SHARE]
    zone_cap = {z: sum(a["throughput_per_h"] for a in entry if a["zone"] == z) for z in ORIGIN_SHARE}
    out, queue, prev = [], {a["id"]: 0.0 for a in entry}, 0.0
    for h in HOURS:
        arrivals = max(0.0, (PRESENCE[h] - prev) * total)  # prev=0 at opening: everyone on site arrives
        prev = PRESENCE[h]
        for a in entry:
            share = ORIGIN_SHARE[a["zone"]] * a["throughput_per_h"] / zone_cap[a["zone"]]
            cap = a["lanes"] * a["throughput_per_lane_h"]
            arr = arrivals * share
            queue[a["id"]] = max(0.0, queue[a["id"]] + arr - cap)
            out.append((h, a["id"], arr, cap, queue[a["id"]], queue[a["id"]] / cap * 60 if cap else 0.0))
    return out


def setup(app) -> None:
    world, publish = app.state.world, app.state.publish

    async def on_attendance(e: Envelope) -> None:
        assets = [a for a in world.assets if a.get("asset_kind") == "gate"]
        envs = [
            new_event(
                "gate.forecast.queue",
                aid,
                {
                    "arrivals_per_hour": round(arr),
                    "capacity_per_hour": round(cap),
                    "queue_people": round(q),
                    "wait_min": round(w, 1),
                },
                source="twin",
                scenario=e.scenario,
                time=datetime.fromisoformat(day["date"]).replace(tzinfo=UTC) + timedelta(hours=h),
            )
            for day in e.payload.get("days", [])
            for h, aid, arr, cap, q, w in queues(day["people"], assets)
        ]
        await publish(envs)

    app.state.bus.on("attendance.forecast", on_attendance)
