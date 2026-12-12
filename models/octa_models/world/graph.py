"""The venue as a graph for crowd dynamics: public zones, two virtual nodes and directed edges.

Nodes are the zones the public walks through (backstage and medical are staff-only and stay out). Two
virtual nodes close the system, so the number of people is conserved exactly:
  `pending` holds the people who have a ticket for the day but are not inside yet,
  `gone`    holds the people who have left.
Edges come from the map's zone adjacency (both directions), plus pending -> entries and exits -> gone.
Each edge has a length and a throughput (people per minute), from the gate lanes on the map for the
entry/exit edges and from an assumed walkway width otherwise.
"""

from __future__ import annotations

import heapq
import json
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import numpy as np

from ..config import MAP_PATH

STAFF_ONLY = {"backstage", "medical"}
# Where people come in (pending -> zone) and go out (zone -> gone).
ENTRIES = ["zone:gate-north", "zone:gate-beach", "zone:gate-camping"]
EXITS = ["zone:gate-north", "zone:gate-beach", "zone:gate-camping"]
# Real-data calibration (realdata.py on Lyon Fete des Lumieres 2022 + Juelich HERMES/BaSiGo); textbook values otherwise.
_CAL = Path(__file__).with_name("calibration.json")
_FD = json.loads(_CAL.read_text())["fundamental_diagram"] if _CAL.exists() else None
SPECIFIC_FLOW = (_FD["max_specific_flow"] if _FD else 1.3) * 60  # people per metre of width per minute
WIDTH_M = {"path": 14.0, "plaza": 12.0, "stage": 10.0, "gate": 10.0, "parking": 10.0, "transport": 10.0,
           "beach": 10.0, "food": 8.0, "leisure": 8.0, "camping": 8.0, "bar": 5.0, "vip": 4.0}  # fmt: skip
DEFAULT_WIDTH_M = 6.0
FRONT = 0.25
# Routing: people prefer walkways; crossing a crowded area (food court, sports court...) "costs" more metres.
CORRIDOR = {"path", "plaza", "gate", "pending", "gone"}
DETOUR = 2.5
EGRESS = 3.0  # leaving needs no ticket scan: exit lanes let through ~3x the entry rate
KINDS = ["stage", "food", "bar", "leisure", "plaza", "gate", "camping", "parking", "transport", "beach",
         "path", "vip", "pending", "gone"]  # fmt: skip


@dataclass
class VenueGraph:
    ids: list[str]  # node ids; the last two are "pending" and "gone"
    kind: list[str]
    capacity: np.ndarray  # people (virtual nodes: 1, rescaled by the day's total where it matters)
    usable_m2: np.ndarray
    src: np.ndarray  # directed edges
    dst: np.ndarray
    length_m: np.ndarray
    throughput: np.ndarray  # people per minute
    route_m: np.ndarray  # length used for route choice (DETOUR through non-corridor zones)
    index: dict[str, int] = field(default_factory=dict)

    @property
    def n(self) -> int:
        return len(self.ids)

    @property
    def pending(self) -> int:
        return self.n - 2

    @property
    def gone(self) -> int:
        return self.n - 1

    @property
    def zones(self) -> range:
        return range(self.n - 2)

    def edge(self, a: str, b: str) -> int:
        ia, ib = self.index[a], self.index[b]
        hits = np.nonzero((self.src == ia) & (self.dst == ib))[0]
        if not len(hits):
            raise KeyError(f"no edge {a} -> {b}")
        return int(hits[0])

    def kind_onehot(self) -> np.ndarray:
        out = np.zeros((self.n, len(KINDS)), np.float32)
        for i, k in enumerate(self.kind):
            out[i, KINDS.index(k)] = 1
        return out

    def shortest(self, open_edges: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
        """(dist [n,n] route metres, next_hop [n,n]) over the open edges (Dijkstra from every node).

        next_hop[a, b] is the node after a on a shortest a -> b path; -1 if b is unreachable.
        """
        open_edges = np.ones(len(self.src), bool) if open_edges is None else open_edges
        return _shortest(self.n, self.src.tobytes(), self.dst.tobytes(), self.route_m.tobytes(), open_edges.tobytes())


@lru_cache(maxsize=64)
def _shortest(n: int, src_b: bytes, dst_b: bytes, len_b: bytes, open_b: bytes) -> tuple[np.ndarray, np.ndarray]:
    src, dst = np.frombuffer(src_b, np.int64), np.frombuffer(dst_b, np.int64)
    length, open_ = np.frombuffer(len_b, np.float64), np.frombuffer(open_b, bool)
    adj: list[list[tuple[int, float]]] = [[] for _ in range(n)]
    for s, d, w, o in zip(src, dst, length, open_):
        if o:
            adj[s].append((int(d), float(w)))
    dist = np.full((n, n), np.inf)
    nxt = np.full((n, n), -1, np.int64)
    for a in range(n):
        dist[a, a] = 0
        first = {a: a}
        heap = [(0.0, a)]
        while heap:
            d, u = heapq.heappop(heap)
            if d > dist[a, u]:
                continue
            for v, w in adj[u]:
                if d + w < dist[a, v]:
                    dist[a, v] = d + w
                    first[v] = v if u == a else first[u]
                    heapq.heappush(heap, (d + w, v))
        for v, f in first.items():
            nxt[a, v] = f
    dist.setflags(write=False)
    nxt.setflags(write=False)
    return dist, nxt


def _gate_throughput(features: list[dict]) -> dict[str, tuple[float, float]]:
    """zone -> (entry, exit) people per minute, from the gate lanes on the map (exit lanes also count)."""
    out: dict[str, list[float]] = {}
    for f in features:
        p = f["properties"]
        if p.get("lanes") and p.get("zone"):
            per_min = p["lanes"] * p["throughput_per_lane_h"] / 60
            e = out.setdefault(p["zone"], [0.0, 0.0])
            if p["id"].endswith("-exit"):
                e[1] += per_min
            else:
                e[0] += per_min
                e[1] += per_min
    return {z: (a, b) for z, (a, b) in out.items()}


def load(path: Path = MAP_PATH) -> VenueGraph:
    g = json.loads(Path(path).read_text())
    props = [
        f["properties"]
        for f in g["features"]
        if f["properties"].get("id", "").startswith("zone:") and f["properties"].get("kind") not in STAFF_ONLY
    ]
    ids = [p["id"] for p in props] + ["pending", "gone"]
    index = {z: i for i, z in enumerate(ids)}
    kind = [p["kind"] for p in props] + ["pending", "gone"]
    capacity = np.array([p["capacity"] for p in props] + [1, 1], float)
    usable = np.array([p.get("usable_m2") or p.get("area_m2") or p["capacity"] / 2 for p in props] + [1, 1], float)
    src, dst, length, thr = [], [], [], []

    def add(a: str, b: str, m: float, per_min: float) -> None:
        src.append(index[a]), dst.append(index[b]), length.append(m), thr.append(per_min)

    for e in g["adjacency"]:
        a, b = e["a"], e["b"]
        if a in index and b in index and a not in ("pending", "gone") and b not in ("pending", "gone"):
            # throughput limited by the narrower side
            # open fields share a long front: the border grows with the smaller zone's size (~1/4 of its side)
            w = min(
                max(WIDTH_M.get(kind[index[k]], DEFAULT_WIDTH_M), FRONT * float(np.sqrt(usable[index[k]])))
                for k in (a, b)
            )
            add(a, b, float(e["m"]), w * SPECIFIC_FLOW)
            add(b, a, float(e["m"]), w * SPECIFIC_FLOW)
    gates = _gate_throughput(g["features"])
    for z in ENTRIES:
        add("pending", z, 50.0, gates.get(z, (100.0, 100.0))[0])
    for z in EXITS:
        add(z, "gone", 50.0, EGRESS * gates.get(z, (100.0, 100.0))[1])
    vg = VenueGraph(
        ids=ids,
        kind=kind,
        capacity=capacity,
        usable_m2=usable,
        src=np.array(src, np.int64),
        dst=np.array(dst, np.int64),
        length_m=np.array(length, float),
        throughput=np.array(thr, float),
        route_m=np.array(
            [m * (1 if kind[d] in CORRIDOR else DETOUR) for d, m in zip(dst, length)], float
        ),
        index=index,
    )
    dist, _ = vg.shortest()
    unreachable = [ids[i] for i in vg.zones if not np.isfinite(dist[vg.pending, i])]
    if unreachable:
        raise ValueError(f"zones unreachable from the entries: {unreachable}")
    return vg


def weidmann_speed(density: np.ndarray) -> np.ndarray:
    """Walking speed (m/s) at a density (people/m2): Weidmann (1993), free speed 1.34 m/s, jam at 5.4 p/m2.

    Floored at 0.3 m/s like the twin's dispatch, so a dense zone is slow but never frozen.
    """
    d = np.maximum(density, 1e-3)
    if _FD:  # festival crowd measured at Lyon: median speed per density bin
        bins = _FD["bins"]
        v = np.interp(d, [x["rho"] for x in bins], [x["v_p50"] for x in bins])
        return np.clip(v, 0.2, 1.34)
    v = 1.34 * (1 - np.exp(-1.913 * (1 / d - 1 / 5.4)))
    return np.clip(v, 0.3, 1.34)
