"""People-flow simulation: attendance.forecast -> hourly zone.forecast.occupancy per zone and sponsor."""

import math
from datetime import UTC, datetime, timedelta

import yaml
from octa_contracts import Envelope, new_event

HOURS = range(13, 26)  # 13:00Z .. 01:00Z next day
# fraction of the day's attendance on site per hour (UTC; local = UTC+3)
PRESENCE = dict(zip(HOURS, [0.25, 0.38, 0.5, 0.62, 0.75, 0.88, 0.95, 1.0, 1.0, 0.92, 0.75, 0.55, 0.3]))
# rough share of present people per zone kind (stages are handled by softmax, gates by arrival/departure)
KIND_SHARE = {"stage": 0.55, "food": 0.05, "bar": 0.02, "path": 0.08, "camping": 0.07}
FIXED = {"medical": 0.35, "backstage": 0.3}  # fraction of capacity
TEMP = 0.3  # softmax temperature on artist popularity
IDLE_POP = 0.05  # score of a stage with nothing playing
SPONSOR_SHARE = 0.015  # of the host zone's people
SLOT_FILL = 0.6  # a lineup slot is "playing" from its start; hours straddling two slots use the later one


def _gate_share(h: int) -> float:
    return 0.12 if h <= 15 else 0.03 if h <= 22 else 0.1  # arrivals early, departures late


def simulate_day(day: dict, zones: list[dict], slots: list[dict]) -> list[tuple]:
    """-> [(time, zone_id, people, p10, p90)] for one `attendance.forecast` day.

    `zones` are map properties (zones and sponsors); `slots` have stage, start (datetime), end, popularity.
    """
    date = datetime.fromisoformat(day["date"]).replace(tzinfo=UTC)
    total = day["people"]
    lo, hi = day.get("p10", total) / total, day.get("p90", total) / total
    by_kind: dict[str, list[dict]] = {}
    for z in zones:
        by_kind.setdefault(z["kind"], []).append(z)
    stages = by_kind.get("stage", [])
    out = []
    for h in HOURS:
        t = date + timedelta(hours=h)
        present = total * PRESENCE[h]
        pop = {s["id"]: IDLE_POP for s in stages}
        for sl in slots:
            if sl["start"] <= t < sl["end"] and sl["stage"] in pop:
                pop[sl["stage"]] = sl["popularity"]
        w = {s["id"]: math.exp(pop[s["id"]] / TEMP) * math.sqrt(s["capacity"]) for s in stages}
        wsum = sum(w.values()) or 1
        people = {s["id"]: present * KIND_SHARE["stage"] * w[s["id"]] / wsum for s in stages}
        for kind, share in KIND_SHARE.items():
            if kind == "stage":
                continue
            grp = by_kind.get(kind, [])
            cap = sum(z["capacity"] for z in grp) or 1
            for z in grp:
                people[z["id"]] = present * share * z["capacity"] / cap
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


class _World:
    """Lazy-loaded map entities and lineup (read once)."""

    def __init__(self, root):
        self.root = root
        self._zones = self._slots = None

    @property
    def zones(self) -> list[dict]:
        if self._zones is None:
            feats = self.root_map["features"]
            self._zones = [f["properties"] for f in feats if f["properties"].get("capacity")]
        return self._zones

    @property
    def slots(self) -> list[dict]:
        if self._slots is None:
            raw = yaml.safe_load((self.root / "data" / "scenarios" / "lineup.yaml").read_text())["slots"]
            self._slots = [{**s, "start": _utc(s["start"]), "end": _utc(s["end"])} for s in raw]
        return self._slots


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
            cache["zones"] = [
                f["properties"] for f in world.map["features"] if f["properties"].get("capacity")
            ]
        return cache["zones"], cache["slots"]

    async def on_attendance(e: Envelope) -> None:
        zones, slots = data()
        caps = {z["id"]: z["capacity"] for z in zones}
        envs = [
            new_event(
                "zone.forecast.occupancy",
                zid,
                {"people": p, "capacity": caps[zid], "p10": p10, "p90": p90},
                source="twin",
                scenario=e.scenario,
                time=t,
            )
            for day in e.payload.get("days", [])
            for t, zid, p, p10, p90 in simulate_day(day, zones, slots)
        ]
        await publish(envs)

    app.state.bus.on("attendance.forecast", on_attendance)
