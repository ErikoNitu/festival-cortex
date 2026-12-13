"""People-flow simulation: attendance.forecast -> hourly zone.forecast.occupancy per zone and sponsor."""

import math
from datetime import UTC, datetime, timedelta

import yaml
from octa_contracts import Envelope, new_event

HOURS = range(13, 26)  # 13:00Z .. 01:00Z next day
# fraction of the day's attendance on site per hour (UTC; local = UTC+3)
PRESENCE = dict(zip(HOURS, [0.25, 0.38, 0.5, 0.62, 0.75, 0.88, 0.95, 1.0, 1.0, 0.92, 0.75, 0.55, 0.3]))
# share of present people per zone kind, split among the zones of the kind by capacity.
# Stages are handled by softmax; STAGE_SHARE is calibrated so that, with data/scenarios/attendance-baseline.json,
# main-stage + golden-circle sit at ~100% of capacity at the Saturday headliner (140k people).
STAGE_SHARE = 0.31  # recalibrated for the official-map stage capacities (main-stage ~21.5k): headliner main-stage ~1.0 of capacity
KIND_SHARE = {
    "food": 0.07, "bar": 0.006, "path": 0.03, "camping": 0.02, "vip": 0.01, "leisure": 0.02, "plaza": 0.02,
    "beach": 0.008,  # official map: the beach strip is ~1.5k places, so ~75% at the evening peak (0.03 put it at 240%)
}  # fmt: skip
# parking and bus terminal: people only around arrival (<=15Z) and departure (>=23Z), by share of the day's total
ARRIVAL_ONLY = {"parking": 0.03, "transport": 0.025}
FIXED = {"medical": 0.35, "backstage": 0.3}  # fraction of capacity
TEMP = 0.28  # softmax temperature on artist popularity
IDLE_POP = 0.05  # score of a stage with nothing playing
SPONSOR_SHARE = 0.015  # of the host zone's people


def _gate_share(h: int) -> float:
    return 0.12 if h <= 15 else 0.03 if h <= 22 else 0.1  # arrivals early, departures late


def simulate_day(day: dict, zones: list[dict], slots: list[dict]) -> list[tuple]:
    """-> [(time, zone_id, people, p10, p90)] for one `attendance.forecast` day.

    `zones` are map properties (zones and sponsors); `slots` have stage, start (datetime), end, popularity.
    A stage with a `parent` (golden-circle) shares the parent's slot: parent and children compete as one stage
    in the softmax and split its people by capacity.
    """
    date = datetime.fromisoformat(day["date"]).replace(tzinfo=UTC)
    total = day["people"]
    lo, hi = day.get("p10", total) / total, day.get("p90", total) / total
    by_kind: dict[str, list[dict]] = {}
    for z in zones:
        by_kind.setdefault(z["kind"], []).append(z)
    stages = by_kind.get("stage", [])
    roots = [s for s in stages if not s.get("parent")]
    members = {r["id"]: [r, *(s for s in stages if s.get("parent") == r["id"])] for r in roots}
    out = []
    for h in HOURS:
        t = date + timedelta(hours=h)
        present = total * PRESENCE[h]
        pop = {r["id"]: IDLE_POP for r in roots}
        for sl in slots:
            if sl["start"] <= t < sl["end"] and sl["stage"] in pop:
                pop[sl["stage"]] = sl["popularity"]
        cap = {rid: sum(s["capacity"] for s in m) for rid, m in members.items()}
        w = {rid: math.exp(pop[rid] / TEMP) * cap[rid] for rid in pop}
        wsum = sum(w.values()) or 1
        people = {}
        for rid, m in members.items():
            grp = present * STAGE_SHARE * w[rid] / wsum
            for s in m:
                people[s["id"]] = grp * s["capacity"] / cap[rid]
        for kind, share in KIND_SHARE.items():
            grp = by_kind.get(kind, [])
            kcap = sum(z["capacity"] for z in grp) or 1
            for z in grp:
                people[z["id"]] = present * share * z["capacity"] / kcap
        for kind, share in ARRIVAL_ONLY.items():
            grp = by_kind.get(kind, [])
            kcap = sum(z["capacity"] for z in grp) or 1
            on = share * total if h <= 15 or h >= 23 else 0
            for z in grp:
                people[z["id"]] = on * z["capacity"] / kcap
        gates = by_kind.get("gate", [])
        gcap = sum(z["capacity"] for z in gates) or 1
        for z in gates:
            people[z["id"]] = present * _gate_share(h) * z["capacity"] / gcap
        for kind, f in FIXED.items():
            for z in by_kind.get(kind, []):
                people[z["id"]] = z["capacity"] * f
        for z in by_kind.get("sponsor", []):
            people[z["id"]] = people.get(z.get("zone"), 0) * SPONSOR_SHARE
        for zid, p in people.items():
            out.append((t, zid, round(p), round(p * lo), round(p * hi)))
    return out


def _utc(v) -> datetime:
    if isinstance(v, str):
        v = datetime.fromisoformat(v)
    return v.replace(tzinfo=UTC) if v.tzinfo is None else v.astimezone(UTC)


def setup(app) -> None:
    world, publish = app.state.world, app.state.publish
    cache = {}

    def data():
        if not cache:
            slots = yaml.safe_load((world.root / "data" / "scenarios" / "lineup.yaml").read_text())["slots"]
            cache["slots"] = [{**s, "start": _utc(s["start"]), "end": _utc(s["end"])} for s in slots]
            cache["zones"] = world.zones
        return cache["zones"], cache["slots"]

    async def on_attendance(e: Envelope) -> None:
        zones, slots = data()
        info = {z["id"]: (z["capacity"], z.get("usable_m2") or z.get("area_m2")) for z in zones}
        envs = [
            new_event(
                "zone.forecast.occupancy",
                zid,
                {
                    "people": p,
                    "capacity": info[zid][0],
                    "p10": p10,
                    "p90": p90,
                    **({"density": round(p / info[zid][1], 3)} if info[zid][1] else {}),
                },
                source="twin",
                scenario=e.scenario,
                time=t,
            )
            for day in e.payload.get("days", [])
            for t, zid, p, p10, p90 in simulate_day(day, zones, slots)
        ]
        await publish(envs)

    app.state.bus.on("attendance.forecast", on_attendance)
