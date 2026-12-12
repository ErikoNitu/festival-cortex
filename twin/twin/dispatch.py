"""GET /dispatch/candidates: available staff for an incident, by role fit, distance, load."""

import heapq
from collections import defaultdict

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


def distances(adjacency: list[dict], src: str) -> dict[str, float]:
    """Dijkstra in meters over the undirected zone graph."""
    g = defaultdict(list)
    for e in adjacency:
        g[e["a"]].append((e["b"], e["m"]))
        g[e["b"]].append((e["a"], e["m"]))
    dist, heap = {src: 0.0}, [(0.0, src)]
    while heap:
        d, u = heapq.heappop(heap)
        if d > dist.get(u, float("inf")):
            continue
        for v, m in g[u]:
            if d + m < dist.get(v, float("inf")):
                dist[v] = d + m
                heapq.heappush(heap, (d + m, v))
    return dist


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
        dist = distances(world.map.get("adjacency", []), zone) if zone else {}
        load, out = active_load(), []
        for s in world.staff:
            st = store.latest(s["id"], "staff.status", "live")
            if st is None or not st.payload.get("available") or cat not in s.get("authority", []):
                continue
            where = st.payload.get("zone") or s.get("home_zone")
            d = dist.get(where, float("inf"))
            n = load[s["id"]]
            dm = round(d) if d != float("inf") else None
            out.append(
                {
                    "id": s["id"],
                    "name": s["name"],
                    "role": s["role"],
                    "zone": where,
                    "distance_m": dm,
                    "load": n,
                    "available": True,
                    "reason": f"{s['role']}, disponibil, {'?' if dm is None else dm} m ({where}), {n} task-uri active",
                    "_k": (0 if s["role"] == PRIMARY.get(cat) else 1, d, n),
                }
            )
        out.sort(key=lambda c: c["_k"])
        for c in out:
            del c["_k"]
        return {"incident": incident, "zone": zone, "category": cat, "candidates": out[:5]}

    app.include_router(router)
