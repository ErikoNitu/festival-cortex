"""Mesoscopic agent-based crowd simulator over the venue graph: the "ground truth" the world model learns.

Each agent is a cohort of `scale` people. Every minute:
  arrivals  pending agents whose arrival time has come queue at their entry gate (lane throughput),
  choices   agents done at their destination pick a new one by a logit over the zones: the act on stage
            (lineup popularity), the kind of zone and the time of day, walking distance, crowding,
  movement  agents walk one zone at a time along shortest paths; the time to cross an edge follows
            Weidmann's speed-density law in the zone they enter, and each edge lets through at most its
            throughput per minute (queues form at gates and narrow passages),
  departure agents leave after the headliner (most), earlier, or late; they walk to an exit and through it.
Interventions (`Actions`) close edges or gates for a time window or shift a stage slot.

It is deliberately simple and fast (numpy, ~1-3 s for a 140k-people day at scale 10). It is not
calibrated on real festival tracking data (we have none): it encodes the mechanisms (capacity, speed-
density, program-driven choice) that the hourly allocation in twin/flow.py lacks.
"""

from __future__ import annotations

import datetime as dt
import json
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
import yaml

from ..config import LINEUP_PATH, MAP_PATH
from .graph import CORRIDOR, VenueGraph, weidmann_speed

T0_HOUR = 12  # minute 0 = 12:00Z (15:00 local); gates open at 13:00Z
T_MIN = 14 * 60  # until 02:00Z next day
OPEN_MIN = 60
# Base utility by kind (before program, distance and crowding). Not destinations: paths, gates, parking...
BASE = {"stage": 0.0, "food": 0.7, "bar": 0.4, "leisure": 0.1, "plaza": -0.2, "beach": 0.3, "camping": -1.2,
        "vip": -0.6}  # fmt: skip
DWELL = {"stage": 25, "food": 22, "bar": 15, "leisure": 30, "plaza": 10, "beach": 35, "camping": 60, "vip": 30}
JAM = 4.0  # people/m2: a walkway takes nobody else in above this (spillback, as in cell transmission models)
OVERFILL = 1.15  # other zones: stewards stop letting people in a little above the map's safe capacity
ENTRY_SPLIT = {"zone:gate-north": 0.55, "zone:gate-beach": 0.35, "zone:gate-camping": 0.10}


@dataclass
class Actions:
    """Interventions in minutes from T0. `closed_edges`: (a, b, start, end), both directions.
    `closed_gates`: (zone, start, end) closes pending->zone and zone->gone. `shift`: stage -> minutes."""

    closed_edges: list[tuple[str, str, int, int]] = field(default_factory=list)
    closed_gates: list[tuple[str, int, int]] = field(default_factory=list)
    shift: dict[str, int] = field(default_factory=dict)


@dataclass
class Params:
    beta_pop: float = 6.0  # utility per unit of act popularity (6: ~85% of the main field at the headliner)
    gamma_dist: float = 1.2  # disutility per km
    delta_crowd: float = 3.0  # disutility per unit of density over 80% of the limit
    hazard: float = 0.004  # per minute, chance to leave a destination early
    leave_after_headliner: float = 0.65
    pull: float = 0.06  # per minute and unit of popularity gap: an act that just started draws people away
    rain: bool = False  # everyone ~10% slower, the beach empties


# What slows walking besides density (multipliers on the speed-density curve measured at Lyon):
TERRAIN = {"beach": 0.7, "camping": 0.85, "parking": 0.95, "leisure": 0.95}  # sand ~0.7 of paved speed
GROUP_SHARE, GROUP_SLOW = 0.6, 0.88  # most festival-goers walk in groups of 2-5, at the slowest member's pace
NIGHT_SLOW = 0.9  # after midnight local (21:00Z): tired, drunk, dark
RAIN_SLOW = 0.9
COUNTERFLOW = 0.15  # an edge loses up to 15% of its throughput to people walking the other way


@dataclass
class Episode:
    occupancy: np.ndarray  # [T, n] people per node per minute (last two: pending, gone)
    popularity: np.ndarray  # [T, n] popularity of the act on each node (0 = nothing / not a stage)
    edge_open: np.ndarray  # [T, E] bool
    total: int
    day: str


@lru_cache(maxsize=1)
def lineup() -> list[dict]:
    slots = yaml.safe_load(LINEUP_PATH.read_text())["slots"]
    return [
        {**s, "day": str(s["day"]), "start": _utc(s["start"]), "end": _utc(s["end"])} for s in slots
    ]


def _utc(v) -> dt.datetime:
    if isinstance(v, str):
        v = dt.datetime.fromisoformat(v)
    return v.replace(tzinfo=dt.UTC) if v.tzinfo is None else v.astimezone(dt.UTC)


def days() -> list[str]:
    return sorted({s["day"] for s in lineup()})


def popularity(g: VenueGraph, day: str, shift: dict[str, int] | None = None) -> np.ndarray:
    """[T, n] popularity of what plays on each node; zones with a `parent` stage (golden circle) share it."""
    parents = {
        f["properties"]["id"]: f["properties"]["parent"]
        for f in json.loads(MAP_PATH.read_text())["features"]
        if f["properties"].get("parent")
    }
    t0 = dt.datetime.fromisoformat(day).replace(tzinfo=dt.UTC) + dt.timedelta(hours=T0_HOUR)
    pop = np.zeros((T_MIN, g.n), np.float32)
    shift = shift or {}
    for s in lineup():
        if s["day"] != day:
            continue
        a = int((s["start"] - t0).total_seconds() // 60) + shift.get(s["stage"], 0)
        b = int((s["end"] - t0).total_seconds() // 60) + shift.get(s["stage"], 0)
        a, b = max(a, 0), min(b, T_MIN)
        for z in [s["stage"], *(c for c, p in parents.items() if p == s["stage"])]:
            if z in g.index and a < b:
                pop[a:b, g.index[z]] = np.maximum(pop[a:b, g.index[z]], s["popularity"])
    return pop


def edge_mask(g: VenueGraph, actions: Actions) -> np.ndarray:
    mask = np.ones((T_MIN, len(g.src)), bool)
    for a, b, s, e in actions.closed_edges:
        for x, y in ((a, b), (b, a)):
            mask[max(s, 0) : min(e, T_MIN), g.edge(x, y)] = False
    for z, s, e in actions.closed_gates:
        for x, y in (("pending", z), (z, "gone")):
            mask[max(s, 0) : min(e, T_MIN), g.edge(x, y)] = False
    return mask


def simulate(
    g: VenueGraph,
    day: str,
    total: int,
    rng: np.random.Generator,
    actions: Actions | None = None,
    params: Params | None = None,
    scale: int = 10,
) -> Episode:
    actions, p = actions or Actions(), params or Params()
    n, P, G = g.n, g.pending, g.gone
    pop = popularity(g, day, actions.shift)
    emask = edge_mask(g, actions)
    A = max(total // scale, 1)

    kinds = np.array(g.kind)
    dest_ok = np.array([k in BASE for k in g.kind])
    base = np.array([BASE.get(k, -99.0) for k in g.kind])
    dwell_mean = np.array([DWELL.get(k, 10) for k in g.kind], float)
    is_stage = kinds == "stage"
    limit_people = g.capacity  # the map's safe capacity (its density limit x usable area)
    max_people = np.where([k in CORRIDOR for k in g.kind], JAM * g.usable_m2, OVERFILL * g.capacity)

    terrain = np.array([TERRAIN.get(k, 1.0) for k in g.kind])
    edge_index = {(int(s), int(d)): i for i, (s, d) in enumerate(zip(g.src, g.dst))}
    reverse = np.array([edge_index.get((int(d), int(s)), i) for i, (s, d) in enumerate(zip(g.src, g.dst))])
    if p.rain:
        base = base + np.where(kinds == "beach", -1.5, 0)

    # --- agents ---
    # arrivals: most in the afternoon/evening (minute 60 = 13:00Z), a few late
    arrive = np.clip(rng.normal(270, 110, A), OPEN_MIN, 600).astype(np.int64)
    # own pace: individual spread around the crowd curve, slower if walking with a group
    pace = np.clip(rng.lognormal(0, 0.15, A), 0.6, 1.5) * np.where(rng.random(A) < GROUP_SHARE, GROUP_SLOW, 1.0)
    entry_ids = list(ENTRY_SPLIT)
    entry = rng.choice([g.index[z] for z in entry_ids], A, p=list(ENTRY_SPLIT.values()))
    camper = entry == g.index["zone:gate-camping"]
    # departures: after the main-stage headliner, earlier, or at the end of the night
    main = g.index.get("zone:main-stage")
    playing_main = np.nonzero(pop[:, main] >= pop[:, main].max() - 1e-6)[0] if main is not None else []
    head_end = int(playing_main[-1]) if len(playing_main) else 600
    u = rng.random(A)
    leave = np.where(
        u < p.leave_after_headliner,
        head_end + rng.gamma(2.0, 20.0, A) - 10,  # most within ~1 h after the last song
        np.where(u < 0.85, arrive + 90 + rng.random(A) * np.maximum(head_end - arrive - 90, 0), rng.uniform(head_end + 60, T_MIN - 20, A)),
    )
    leave = np.clip(np.maximum(leave, arrive + 60), 0, T_MIN - 1).astype(np.int64)

    zone = np.full(A, P, np.int64)
    dest = entry.copy()
    busy = np.zeros(A, np.int64)  # walking (crossing an edge) until this minute
    dwell_until = np.zeros(A, np.int64)
    dwell_len = np.zeros(A, np.int64)
    leaving = np.zeros(A, bool)

    occ = np.zeros((T_MIN, n), np.float32)
    nh_cache: dict[bytes, np.ndarray] = {}
    edge_of = {(int(s), int(d)): i for i, (s, d) in enumerate(zip(g.src, g.dst))}
    edge_lookup = np.full((n, n), -1, np.int64)
    for (s, d), i in edge_of.items():
        edge_lookup[s, d] = i

    for t in range(T_MIN):
        key = emask[t].tobytes()
        if key not in nh_cache:
            nh_cache[key] = g.shortest(emask[t])
        dist, nxt = nh_cache[key]
        count = np.bincount(zone, minlength=n)
        density = count * scale / g.usable_m2
        inside = (zone != P) & (zone != G)

        # departures: head for an exit (campers through the camping gate, to their tents outside)
        go = inside & ~leaving & (leave <= t)
        if go.any():
            leaving[go] = True
            dest[go] = G
            dwell_until[go] = T_MIN

        # choices: agents at their destination whose stay is over (or who got restless)
        at = inside & ~leaving & (zone == dest)
        # an act that started in the last 15 min pulls people whose current spot is less attractive
        started = (pop[t] > pop[max(t - 15, 0)]) & (pop[t] > 0)
        draw = pop[t][started].max() if started.any() else 0.0
        gap = np.maximum(draw - pop[t, zone], 0)
        restless = at & (rng.random(A) < p.hazard + p.pull * gap)
        choose = at & ((dwell_until <= t) | restless)
        idx = np.nonzero(choose)[0]
        if len(idx):
            crowd = np.maximum(count * scale / limit_people - 0.8, 0)
            hour = T0_HOUR + t / 60
            food_boost = 0.8 if 15.5 <= hour <= 19 else 0.0  # dinner (local 18:30-22:00)
            beach_pen = -0.8 if hour >= 19 else 0.0
            util_z = base + p.beta_pop * pop[t] - p.delta_crowd * crowd
            util_z = util_z + np.where(kinds == "food", food_boost, 0) + np.where(kinds == "beach", beach_pen, 0)
            util_z = np.where(dest_ok, util_z, -np.inf)
            d_km = dist[zone[idx]] / 1000  # [k, n]
            util = util_z[None, :] - p.gamma_dist * d_km + rng.gumbel(size=(len(idx), n))
            util[:, g.index["zone:camping"]] += np.where(camper[idx], 1.5, 0)
            util[~np.isfinite(d_km)] = -np.inf
            new = util.argmax(1)
            dest[idx] = new
            # stay at a stage until the act ends (or a while if nothing plays), elsewhere a random while
            playing_end = _slot_end(pop, t, new)
            stay = np.where(
                is_stage[new] & (pop[t, new] > 0),
                np.maximum(playing_end - t, 5) + rng.normal(0, 8, len(idx)),
                rng.exponential(dwell_mean[new]),
            )
            dwell_len[idx] = np.clip(stay, 3, 240).astype(np.int64)

        # arrivals become walkers toward their entry gate
        # movement: everyone not at destination and not mid-edge takes the next hop
        movers = (zone != dest) & (busy <= t) & ((zone != P) | (arrive <= t))
        mi = np.nonzero(movers)[0]
        if len(mi):
            cur = zone[mi]
            nh = np.where(cur == P, dest[mi], nxt[cur, dest[mi]])
            # pending agents whose gate is closed: try another open entry next minute
            e = np.where(nh >= 0, edge_lookup[cur, np.maximum(nh, 0)], -1)
            ok = (e >= 0) & emask[t, np.maximum(e, 0)]
            # entry agents re-route if their gate is shut
            reroute = (cur == P) & ~ok
            if reroute.any():
                ri = mi[reroute]
                open_entries = [g.index[z] for z in entry_ids if emask[t, edge_lookup[P, g.index[z]]]]
                if open_entries:
                    dest[ri] = rng.choice(open_entries, len(ri))
            mi, cur, nh, e = mi[ok], cur[ok], nh[ok], e[ok]
            # throughput: at most `throughput` people per edge per minute, random order
            order = rng.permutation(len(mi))
            mi, cur, nh, e = mi[order], cur[order], nh[order], e[order]
            rank = _rank_within(e)
            # counterflow: people heading the other way on the same link take part of its capacity
            want = np.bincount(e, minlength=len(g.src)).astype(float)
            opp = want[reverse]
            frac = np.divide(opp, want + opp, out=np.zeros_like(want), where=(want + opp) > 0)
            thr = g.throughput * (1 - COUNTERFLOW * 2 * np.minimum(frac, 1 - frac))
            cap = np.maximum(np.round(thr[e] / scale), 1)
            go_now = rank < cap
            mi, nh, e = mi[go_now], nh[go_now], e[go_now]
            # spillback: a zone admits people only while it has room under the jam density
            room = np.floor(np.maximum(max_people - count * scale, 0) / scale)
            room[[P, G]] = np.inf
            fits = _rank_within(nh) < room[nh]
            mi, nh, e = mi[fits], nh[fits], e[fits]
            speed = weidmann_speed(density[nh]) * terrain[nh] * pace[mi]
            speed = speed * (NIGHT_SLOW if t >= 540 else 1.0) * (RAIN_SLOW if p.rain else 1.0)
            walk = np.ceil(g.length_m[e] / speed / 60).astype(np.int64)
            zone[mi] = nh
            busy[mi] = t + np.maximum(walk, 1)
            arrived = zone[mi] == dest[mi]
            dwell_until[mi[arrived]] = t + walk[arrived] + dwell_len[mi[arrived]]
        # entering a gate from pending: they first choose a real destination
        just_in = (zone != P) & (zone != G) & ~leaving & (zone == dest) & (dwell_len == 0)
        if just_in.any():
            dwell_until[just_in] = t
            dwell_len[just_in] = 1
        occ[t] = np.bincount(zone, minlength=n) * scale

    return Episode(occupancy=occ, popularity=pop, edge_open=emask, total=A * scale, day=day)


def _rank_within(groups: np.ndarray) -> np.ndarray:
    """Position of each element among the elements with the same group value (stable)."""
    order = np.argsort(groups, kind="stable")
    g_sorted = groups[order]
    starts = np.r_[0, np.nonzero(np.diff(g_sorted))[0] + 1]
    rank_sorted = np.arange(len(groups)) - np.repeat(starts, np.diff(np.r_[starts, len(groups)]))
    rank = np.empty_like(rank_sorted)
    rank[order] = rank_sorted
    return rank


def _slot_end(pop: np.ndarray, t: int, nodes: np.ndarray) -> np.ndarray:
    """Minute the current act on each node ends (popularity changes or drops to 0)."""
    out = np.full(len(nodes), t, np.int64)
    for i, z in enumerate(np.unique(nodes)):
        col = pop[t:, z]
        change = np.nonzero(col != col[0])[0]
        end = t + (int(change[0]) if len(change) else len(col))
        out[nodes == z] = end
    return out


def random_actions(g: VenueGraph, rng: np.random.Generator) -> Actions:
    """Random interventions for training: closed walkways (any zone-zone link, stage entries included),
    a closed gate, moved acts on any stage (mostly the main one)."""
    a = Actions()
    links = [
        (g.ids[s], g.ids[d])
        for s, d in zip(g.src, g.dst)
        if s < d and g.kind[s] not in ("pending", "gone") and g.kind[d] not in ("pending", "gone")
    ]
    if rng.random() < 0.55:
        for _ in range(1 + int(rng.random() < 0.3)):
            x, y = links[rng.integers(len(links))]
            s = int(rng.integers(60, 720))
            a.closed_edges.append((x, y, s, s + int(rng.integers(20, 180))))
    if rng.random() < 0.25:
        z = ["zone:gate-north", "zone:gate-beach", "zone:gate-camping"][rng.integers(3)]
        s = int(rng.integers(60, 700))
        a.closed_gates.append((z, s, s + int(rng.integers(20, 90))))
    if rng.random() < 0.45:
        stages = [z for z, k in zip(g.ids, g.kind) if k == "stage" and z != "zone:golden-circle"]
        z = "zone:main-stage" if rng.random() < 0.6 else stages[rng.integers(len(stages))]
        a.shift[z] = int(rng.choice([-1, 1]) * rng.choice([15, 30, 45, 60, 90]))
    return a


def random_params(rng: np.random.Generator) -> Params:
    return Params(
        beta_pop=float(rng.uniform(5.0, 7.0)),
        gamma_dist=float(rng.uniform(0.8, 1.6)),
        delta_crowd=float(rng.uniform(2.0, 4.0)),
        hazard=float(rng.uniform(0.002, 0.006)),
        leave_after_headliner=float(rng.uniform(0.55, 0.75)),
        pull=float(rng.uniform(0.03, 0.09)),
        rain=bool(rng.random() < 0.15),
    )
