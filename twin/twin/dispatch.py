"""GET /dispatch/candidates: available staff for an incident, by role fit, distance, load."""

import heapq
import math
from collections import defaultdict
from functools import cache

from fastapi import APIRouter, FastAPI, HTTPException

PRIMARY = {
    "medical": "medic",
    "security": "paza",
    "crowd": "paza",
    "fire": "paza",
    "lost-person": "paza",
    "technical": "logistica",
    "info": "voluntar-info",
    "other": "logistica",
}


FREE_SPEED = 1.34  # m/s


def distances(walk_graph: dict, src: str) -> dict[str, float]:
    """Dijkstra in meters over the walking graph from the anchor of `src`; -> {entity_id: meters}."""
    anchors = walk_graph.get("anchors", {})
    if src not in anchors:
        return {}
    g = defaultdict(list)
    for i, j, m in walk_graph["edges"]:
        g[i].append((j, m))
        g[j].append((i, m))
    start = anchors[src]
    dist, heap = {start: 0.0}, [(0.0, start)]
    while heap:
        d, u = heapq.heappop(heap)
        if d > dist.get(u, float("inf")):
            continue
        for v, m in g[u]:
            if d + m < dist.get(v, float("inf")):
                dist[v] = d + m
                heapq.heappush(heap, (d + m, v))
    return {ent: dist[n] for ent, n in anchors.items() if n in dist}


def walking_speed(rho: float) -> float:
    """Weidmann fundamental diagram, m/s; free speed in sparse crowds, never below 0.3."""
    if rho <= 0.2:
        return FREE_SPEED
    return max(0.3, FREE_SPEED * (1 - math.exp(-1.913 * (1 / rho - 1 / 5.4))))


def setup(app: FastAPI) -> None:
    store, world = app.state.store, app.state.world
    router = APIRouter()

    def latest_any(entity: str, typ: str):
        """Latest event of a type for an entity, preferring scenario live."""
        found = [
            e
            for (ent, t, sc) in store.keys()
            if ent == entity and t == typ and (e := store.latest(ent, t, sc))
        ]
        live = [e for e in found if e.scenario == "live"]
        return max(live or found, key=lambda e: e.time, default=None)

    def active_load() -> dict[str, int]:
        load: dict[str, int] = defaultdict(int)
        for ent, typ, sc in store.keys():
            if typ != "task.assigned" or sc != "live":
                continue
            for e in store.series(ent, typ, sc):
                inc = e.payload.get("incident")
                upd = latest_any(inc, "incident.updated") if inc else None
                if e.payload.get("assignee") and not (upd and upd.payload.get("status") == "resolved"):
                    load[e.payload["assignee"]] += 1
        return load

    @router.get("/dispatch/candidates")
    def candidates(incident: str):
        rep = latest_any(incident, "incident.reported")
        if rep is None:
            raise HTTPException(404, f"no incident.reported for {incident}")
        zone, cat = rep.payload.get("zone"), rep.payload.get("category")
        dist = distances(world.walk_graph, zone) if zone else {}
        usable = {z["id"]: z.get("usable_m2") or z.get("area_m2") for z in world.zones}

        @cache
        def density(z: str) -> float:
            occ = store.latest(z, "zone.occupancy", "live")
            return occ.payload.get("people", 0) / usable[z] if occ and usable.get(z) else 0.0

        rho_inc = density(zone) if zone else 0.0
        # intra-zone approach leg: every candidate also crosses the incident zone to reach the spot,
        # modelled as half the zone's side (0.5 * sqrt(usable m2)), walked at the incident zone's crowd speed.
        leg = 0.5 * math.sqrt(usable.get(zone) or 0)
        leg_s = leg / walking_speed(rho_inc)
        load, out = active_load(), []
        for s in world.staff:
            st = store.latest(s["id"], "staff.status", "live")
            if st is None or not st.payload.get("available") or cat not in s.get("authority", []):
                continue
            where = st.payload.get("zone") or s.get("home_zone")
            d = dist.get(where, float("inf")) + leg
            n = load[s["id"]]
            dm = round(d) if d != float("inf") else None
            eta = (
                None
                if dm is None
                else round(((d - leg) / walking_speed((density(where) + rho_inc) / 2) + leg_s) / 60, 1)
            )
            out.append(
                {
                    "id": s["id"],
                    "name": s["name"],
                    "role": s["role"],
                    "zone": where,
                    "distance_m": dm,
                    "eta_min": eta,
                    "load": n,
                    "available": True,
                    "reason": f"{s['role']}, disponibil, {'?' if dm is None else dm} m ({where}), {n} task-uri active, ETA {'?' if eta is None else eta} min",
                    "_k": (0 if s["role"] == PRIMARY.get(cat) else 1, d, n),
                }
            )
        out.sort(key=lambda c: c["_k"])
        for c in out:
            del c["_k"]
        return {"incident": incident, "zone": zone, "category": cat, "candidates": out[:5]}

    @router.get("/walk")
    def walk(to: str):
        """Walking minutes from every zone to `to`, at each zone's live crowd speed (bot dispatch)."""
        dist = distances(world.walk_graph, to)
        if not dist:
            raise HTTPException(404, f"unknown zone {to}")
        usable = {z["id"]: z.get("usable_m2") or z.get("area_m2") for z in world.zones}

        def rho(z: str) -> float:
            occ = store.latest(z, "zone.occupancy", "live")
            return occ.payload.get("people", 0) / usable[z] if occ and usable.get(z) else 0.0

        return {
            "to": to,
            "eta_min": {
                z: round(m / walking_speed((rho(z) + rho(to)) / 2) / 60, 1)
                for z, m in dist.items()
                if z.startswith("zone:")
            },
        }

    app.include_router(router)
