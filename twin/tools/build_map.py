#!/usr/bin/env python3
"""Build data/map/festival.geojson from OSM extracts (data/map/osm/*.json) and data/map/features.yaml.

Deterministic, stdlib + pyyaml only. Usage: .venv/bin/python twin/tools/build_map.py
See data/map/README.md for sources and what is estimated.
"""

import heapq
import json
import math
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
MAP = ROOT / "data" / "map"
OUT = MAP / "festival.geojson"
LAT0, LON0 = 43.964, 28.642
KX = 111320 * math.cos(math.radians(LAT0))  # metres per degree lon
KY = 110950.0  # metres per degree lat
M_PER_PX_NOMINAL = 0.71

# kind -> (density p/m2, usable fraction of area after structures/trees/furniture, default surface)
KIND_DEFAULTS = {
    "stage": (2.5, 0.85, "grass"),
    "vip": (2.0, 0.7, "paving"),
    "food": (1.5, 0.6, "paving"),
    "bar": (1.5, 0.6, "grass"),
    "leisure": (1.5, 0.7, "paving"),
    "plaza": (1.5, 0.85, "paving"),
    "gate": (2.0, 0.8, "paving"),
    "camping": (0.15, 0.85, "grass"),
    "parking": (0.0, 0.9, "gravel"),
    "transport": (1.5, 0.7, "gravel"),
    "beach": (0.5, 0.9, "sand"),
    "backstage": (0.5, 0.6, "grass"),
    "medical": (1.0, 0.6, "paving"),
    "path": (1.2, 0.9, "paving"),
    "sponsor": (1.5, 0.8, "paving"),
}
ID_OVERRIDES = {  # (density, usable fraction)
    "zone:golden-circle": (3.0, 0.9),
    "zone:main-stage": (2.5, 0.8),
    "zone:arena": (2.5, 0.8),
    "zone:sports-court": (1.0, 0.6),
}
M2_PER_PARKING_SPACE = 25.0
PEOPLE_PER_CAR = 2.5
SPEC_ZONES = """main-stage golden-circle vip-main arena essence-stage hype-stage beach-stage food-court-1 food-court-2
food-court-3 bar-main fun-park sports-court plaza-central gate-north gate-beach gate-camping camping parking
bus-terminal beach backstage-main backstage-south medical-1 medical-2 path-west path-central path-beach""".split()
SPEC_SPONSORS = "energy-drink-1 telecom-1 beer-1 bank-1 retail-1 soft-drink-1".split()
ASSET_KINDS = """gate stage_structure screen bar food_stall toilet_block water_point medical_point security_post
video_dispatch cctv info_point topup_point atm charging lockers generator power_board fence emergency_exit
ambulance_access fire_point helipad level_crossing bus_bay""".split()
# keys of a features.yaml asset entry that are build instructions, not properties
ASSET_CONTROL = {
    "kind",
    "id",
    "name",
    "zone",
    "n",
    "px",
    "ll",
    "osm",
    "source",
    "ptz_n",
    "perimeter_n",
    "ring_of",
    "line_px",
    "line_ll",
}


# ---------- geometry helpers (local equirectangular metres) ----------
def to_xy(lon, lat):
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def to_ll(x, y):
    return (LON0 + x / KX, LAT0 + y / KY)


def dist_m(a, b):
    return math.dist(to_xy(*a), to_xy(*b))


def ring_area_m2(ring):
    pts = [to_xy(*p) for p in ring]
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]))) / 2


def signed_area(ring):
    pts = [to_xy(*p) for p in ring]
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1])) / 2


def line_len_m(pts):
    return sum(dist_m(a, b) for a, b in zip(pts, pts[1:]))


def in_poly(pt, ring):
    x, y = pt
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def seg_dist_m(p, a, b):
    px, py = to_xy(*p)
    ax, ay = to_xy(*a)
    bx, by = to_xy(*b)
    dx, dy = bx - ax, by - ay
    t = 0 if dx == dy == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def pole(ring):
    """Point inside the polygon far from its edges (grid search); used as anchor/label point."""
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    best, best_d = None, -1
    n = 40
    for i in range(n + 1):
        for j in range(n + 1):
            pt = (min(xs) + (max(xs) - min(xs)) * i / n, min(ys) + (max(ys) - min(ys)) * j / n)
            if in_poly(pt, ring):
                d = min(seg_dist_m(pt, a, b) for a, b in zip(ring, ring[1:] + ring[:1]))
                if d > best_d:
                    best, best_d = pt, d
    return best


def halton(i, base):
    f, r = 1.0, 0.0
    while i > 0:
        f /= base
        r += f * (i % base)
        i //= base
    return r


def r6(v):
    if isinstance(v, float):
        return round(v, 6)
    if isinstance(v, (list, tuple)):
        return [r6(x) for x in v]
    if isinstance(v, dict):
        return {k: r6(x) for k, x in v.items()}
    return v


# ---------- georeference ----------
class Georef:
    """px = [[kr, ki], [ki, -kr]] @ (x, y) + (tu, tv): rotation + uniform scale, y flipped (image y is down)."""

    def __init__(self, cps):
        rows, rhs = [], []
        for c in cps:
            x, y = to_xy(*c["ll"])
            w = c.get("weight", 1.0) ** 0.5
            rows.append([w * x, w * y, w, 0])
            rhs.append(w * c["px"][0])
            rows.append([w * y * -1, w * x, 0, w])
            rhs.append(w * c["px"][1])
        # unknowns kr, ki, tu, tv: u = kr*x + ki*y + tu ; v = ki*x - kr*y + tv
        a = [[sum(r[i] * r[j] for r in rows) for j in range(4)] for i in range(4)]
        b = [sum(r[i] * v for r, v in zip(rows, rhs)) for i in range(4)]
        for i in range(4):
            p = max(range(i, 4), key=lambda k: abs(a[k][i]))
            a[i], a[p], b[i], b[p] = a[p], a[i], b[p], b[i]
            for k in range(i + 1, 4):
                f = a[k][i] / a[i][i]
                a[k] = [x - f * y for x, y in zip(a[k], a[i])]
                b[k] -= f * b[i]
        sol = [0.0] * 4
        for i in reversed(range(4)):
            sol[i] = (b[i] - sum(a[i][j] * sol[j] for j in range(i + 1, 4))) / a[i][i]
        self.kr, self.ki, self.tu, self.tv = sol
        self.m_per_px = 1 / math.hypot(self.kr, self.ki)
        self.residuals = []
        for c in cps:
            u, v = self.ll_to_px(*c["ll"])
            self.residuals.append((c["name"], math.hypot(u - c["px"][0], v - c["px"][1]) * self.m_per_px))
        self.rms = math.sqrt(sum(r * r for _, r in self.residuals) / len(self.residuals))

    def ll_to_px(self, lon, lat):
        x, y = to_xy(lon, lat)
        return (self.kr * x + self.ki * y + self.tu, self.ki * x - self.kr * y + self.tv)

    def px_to_ll(self, u, v):
        u, v = u - self.tu, v - self.tv
        s = self.kr**2 + self.ki**2
        return to_ll((self.kr * u + self.ki * v) / s, (self.ki * u - self.kr * v) / s)


# ---------- OSM ----------
def load_osm():
    venue = json.loads((MAP / "osm" / "nibiru-venue.json").read_text())["elements"]
    sur = json.loads((MAP / "osm" / "surroundings.json").read_text())["elements"]
    entrances = {e["tags"]["name"]: (e["lon"], e["lat"]) for e in venue if e["type"] == "node"}
    outline = next(e for e in venue if e["id"] == 1366545872)
    outline_ll = [(p["lon"], p["lat"]) for p in outline["geometry"]]
    ways = sorted(
        (e for e in venue if e["type"] == "way" and e["tags"].get("highway")), key=lambda e: e["id"]
    )
    return venue, sur, entrances, outline_ll, ways


def build_graph(ways):
    idx, nodes, edges = {}, [], {}
    for w in ways:
        for nid, g in zip(w["nodes"], w["geometry"]):
            if nid not in idx:
                idx[nid] = len(nodes)
                nodes.append((g["lon"], g["lat"]))
        for a, b in zip(w["nodes"], w["nodes"][1:]):
            i, j = sorted((idx[a], idx[b]))
            if i != j:
                edges[(i, j)] = dist_m(nodes[i], nodes[j])
    return nodes, edges


def dijkstra(adj, src):
    dist = {src: 0.0}
    pq = [(0.0, src)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]:
            continue
        for v, w in adj[u]:
            if d + w < dist.get(v, 1e18):
                dist[v] = d + w
                heapq.heappush(pq, (d + w, v))
    return dist


# ---------- build ----------
def build():
    feats = yaml.safe_load((MAP / "features.yaml").read_text())
    _venue, sur, entrances, outline_ll, ways = load_osm()
    geo = Georef(feats["georef"]["control_points"])
    px = lambda p: geo.px_to_ll(*p)  # noqa: E731

    # --- zones ---
    zones = {}
    for z in feats["zones"]:
        if "ll_ring" in z:  # WGS84 ring from the official vector map (see data/map/README.md)
            ring = [tuple(q) for q in z["ll_ring"]]
        elif "line_px" in z:
            ring = buffer_line([px(p) for p in z["line_px"]], z["width_m"])
        else:
            ring = [px(p) for p in z["px"]]
        if signed_area(ring) < 0:
            ring.reverse()
        zones[z["id"]] = {"spec": z, "ring": ring}
    parents = {zid: [] for zid in zones}
    for zid, z in zones.items():
        if z["spec"].get("parent"):
            parents[z["spec"]["parent"]].append(zid)

    features, props_by_id = [], {}
    for zid, z in zones.items():
        s = z["spec"]
        dens, frac, surface = KIND_DEFAULTS[s["kind"]]
        dens, frac = ID_OVERRIDES.get(zid, (dens, frac))
        frac = s.get("usable_factor", frac)
        area = ring_area_m2(z["ring"])
        free = area - sum(
            ring_area_m2(zones[c]["ring"]) for c in parents[zid]
        )  # children counted on their own
        usable = free * frac
        p = {
            "id": zid,
            "kind": s["kind"],
            "name": s["name"],
            "capacity": 0,
            "aliases": s.get("aliases", []),
            "area_m2": round(area),
            "usable_m2": round(usable),
            "density_limit": s.get("density_limit", dens),
            "surface": s.get("surface", surface),
            "covered": bool(s.get("covered", False)),
        }
        if s["kind"] == "parking":
            p["spaces"] = int(usable // M2_PER_PARKING_SPACE)
            p["people_per_car"] = PEOPLE_PER_CAR
            p["capacity"] = round(p["spaces"] * PEOPLE_PER_CAR)
        else:
            p["capacity"] = round(usable * p["density_limit"])
        if s.get("capacity"):  # declared figure wins
            p["capacity"], p["capacity_source"] = s["capacity"], "declared"
        for k in ("parent", "ui_id", "stage_order"):
            if k in s:
                p[k] = s[k]
        p["source"] = s.get("source", "official-map-2026")
        ctr = pole(z["ring"])
        p["centroid"] = r6(list(ctr))
        add_feature(features, props_by_id, p, polygon(z["ring"]))
        z["pole"] = ctr

    # --- sponsors ---
    sponsors = {}
    for s in feats["sponsors"]:
        if "ll_ring" in s:
            ring = [tuple(q) for q in s["ll_ring"]]
        else:
            cx, cy, w, h = s["box"]
            ring = [
                px(q)
                for q in [
                    (cx - w / 2, cy - h / 2),
                    (cx + w / 2, cy - h / 2),
                    (cx + w / 2, cy + h / 2),
                    (cx - w / 2, cy + h / 2),
                ]
            ]
        if signed_area(ring) < 0:
            ring.reverse()
        dens, frac, surface = KIND_DEFAULTS["sponsor"]
        area = ring_area_m2(ring)
        p = {
            "id": s["id"],
            "kind": "sponsor",
            "name": s["name"],
            "capacity": round(area * frac * dens),
            "aliases": s.get("aliases", []),
            "zone": s["zone"],
            "brand_category": s["brand_category"],
            "area_m2": round(area),
            "usable_m2": round(area * frac),
            "density_limit": dens,
            "surface": surface,
            "covered": False,
            "source": "estimate",
        }
        ctr = pole(ring)
        p["centroid"] = r6(list(ctr))
        add_feature(features, props_by_id, p, polygon(ring))
        sponsors[s["id"]] = {"pole": ctr, "ring": ring}

    # --- assets ---
    surround = {e["id"]: e for e in sur}
    osm_pts = {
        "parcare": entrances["General Access Parcare"],
        "faleza": entrances["General Access Faleza"],
        "level_crossing": (surround[14056681224]["lon"], surround[14056681224]["lat"]),
    }
    zone_counter, asset_feats, asset_props = {}, [], {}

    def zone_of(pt):
        for zid, z in zones.items():
            if z["spec"]["kind"] != "path" and in_poly(pt, z["ring"]):
                return zid
        return min(zones, key=lambda k: dist_m(pt, zones[k]["pole"]))

    def sample(zone, n):
        ring = zones[zone]["ring"]
        xs, ys = [q[0] for q in ring], [q[1] for q in ring]
        out, i = [], zone_counter.get(zone, 0)
        while len(out) < n:
            i += 1
            pt = (min(xs) + (max(xs) - min(xs)) * halton(i, 2), min(ys) + (max(ys) - min(ys)) * halton(i, 3))
            if in_poly(pt, ring):
                out.append(pt)
        zone_counter[zone] = i
        return out

    for a in feats["assets"]:
        kind = a["kind"]
        assert kind in ASSET_KINDS, kind
        zone = a.get("zone")
        assert zone is None or zone in zones, (a["id"], zone)
        attrs = {k: v for k, v in a.items() if k not in ASSET_CONTROL}
        src = a.get(
            "source", "official-map-2026" if ("px" in a or "ll" in a or "line_ll" in a) else "estimate"
        )
        geom_pts, line = [], None
        if kind == "fence":
            if a.get("ring_of") == "osm_outline":
                line = outline_ll
            elif "ring_of" in a:
                r = zones[a["ring_of"]]["ring"]
                line = r + [r[0]]
            elif "line_ll" in a:
                line = [tuple(q) for q in a["line_ll"]]
            else:
                line = [px(q) for q in a["line_px"]]
        elif kind == "emergency_exit":
            geom_pts = along_ring(outline_ll, a["perimeter_n"])
        elif "osm" in a:
            geom_pts = [osm_pts[a["osm"]]]
        elif "ll" in a:
            geom_pts = [tuple(a["ll"])]
        elif "px" in a:
            geom_pts = [px(a["px"])]
        else:
            geom_pts = sample(zone, a.get("n", 1))
        count = 1 if line else len(geom_pts)
        for i in range(count):
            aid = f"asset:{a['id']}" + (f"-{i + 1}" if count > 1 else "")
            pt = geom_pts[i] if geom_pts else None
            p = {
                "id": aid,
                "kind": "asset",
                "asset_kind": kind,
                "name": a["name"] + (f" {i + 1}" if count > 1 else ""),
                "zone": zone or zone_of(pt),
                "source": src,
            }
            for k, v in attrs.items():
                if kind == "cctv" and k == "covers":
                    v = list(v)
                p[k] = v
            if kind == "food_stall":
                p["menu"] = a["menu"][i % len(a["menu"])]
            if kind == "cctv":
                p["ptz"] = i < a.get("ptz_n", 0)
            if kind == "gate":
                p["throughput_per_lane_h"] = a.get("throughput_per_lane_h", 400)
                p["throughput_per_h"] = p["lanes"] * p["throughput_per_lane_h"]
            if kind == "fence":
                p["length_m"] = round(line_len_m(line))
                geom = {"type": "LineString", "coordinates": r6([list(q) for q in line])}
            else:
                geom = {"type": "Point", "coordinates": r6(list(pt))}
            if kind == "emergency_exit":
                p["zone"] = zone_of(pt)
            add_feature(asset_feats, asset_props, p, geom)
    features += asset_feats
    props_by_id.update(asset_props)

    # --- walking graph ---
    nodes, edges = build_graph(ways)
    est = set()
    anchors = {}

    def adj_of():
        adj = [[] for _ in nodes]
        for (i, j), m in edges.items():
            adj[i].append((j, m))
            adj[j].append((i, m))
        return adj

    def anchor(eid, pt, ring=None, thr=40.0, skip=None):  # skip: a parent's node (child must not share it)
        cands = [i for i, n in enumerate(nodes) if ring and in_poly(n, ring) and i < n_osm and i != skip]
        best = min(cands or [i for i in range(n_osm) if i != skip], key=lambda i: dist_m(nodes[i], pt))
        d = dist_m(nodes[best], pt)
        if d > thr and not cands:  # off-network: straight estimated connector from the zone's own point
            nodes.append(pt)
            j = len(nodes) - 1
            edges[(best, j)] = d
            est.add((best, j))
            best = j
        anchors[eid] = best

    n_osm = len(nodes)
    for zid, z in zones.items():
        anchor(zid, z["pole"], z["ring"], skip=anchors.get(z["spec"].get("parent")))
    for sid, s in sponsors.items():
        anchor(sid, s["pole"], s["ring"], thr=25.0)
    for pid, p in asset_props.items():
        if p["asset_kind"] in ("gate", "medical_point", "security_post", "video_dispatch"):
            pt = tuple(
                next(f for f in asset_feats if f["properties"]["id"] == pid)["geometry"]["coordinates"]
            )
            anchor(pid, pt, thr=25.0)

    adj = adj_of()
    ents = list(zones) + list(sponsors)
    d_from = {e: dijkstra(adj, anchors[e]) for e in ents}
    pair = {}
    for a_ in ents:
        for b_ in ents:
            if a_ < b_:
                pair[(a_, b_)] = d_from[a_].get(anchors[b_], 1e9)
    keep = set()
    for a_ in ents:  # 4 nearest neighbours each
        near = sorted((b_ for b_ in ents if b_ != a_), key=lambda b_: pair[tuple(sorted((a_, b_)))])[:4]
        keep |= {tuple(sorted((a_, b_))) for b_ in near}
    par = {e: e for e in ents}

    def find(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    for k in sorted(pair, key=pair.get):  # + minimum spanning tree so the entity graph is connected
        if find(k[0]) != find(k[1]):
            par[find(k[0])] = find(k[1])
            keep.add(k)
    est_ents = {e for e in ents if any(anchors[e] == j for _, j in est)}
    adjacency = []
    for a_, b_ in sorted(keep):
        e = {"a": a_, "b": b_, "m": max(1, round(pair[(a_, b_)]))}
        if a_ in est_ents or b_ in est_ents:
            e["estimated"] = True
        adjacency.append(e)

    ekeys = sorted(edges)
    walk_graph = {
        "nodes": r6([list(n) for n in nodes]),
        "edges": [[i, j, round(edges[(i, j)], 1)] for i, j in ekeys],
        "anchors": dict(sorted(anchors.items())),
        "estimated_edges": [k for k, e in enumerate(ekeys) if e in est],
    }

    # --- context lines (OSM) ---
    ctx = {"railway": [], "coastline": [], "osm_polygons": []}
    for e in sur:
        t = e.get("tags", {})
        g = [[p["lon"], p["lat"]] for p in e.get("geometry", [])]
        if t.get("railway") == "rail":
            ctx["railway"] = g
        elif t.get("natural") == "coastline":
            ctx["coastline"] = g
        elif t.get("tourism") == "camp_site" or t.get("amenity") == "parking":
            ctx["osm_polygons"].append(
                {"osm_id": e["id"], "name": t.get("name", t.get("amenity")), "ring": g}
            )
    # The town around (Costinesti): buildings and streets, for the 3D view.
    town = json.loads((MAP / "osm" / "town.json").read_text())
    ctx["buildings"] = [
        {k: b[k] for k in ("osm_id", "ring", "levels", "name") if k in b} for b in town["buildings"]
    ]
    ctx["roads"] = [{"osm_id": r["osm_id"], "kind": r["kind"], "line": r["line"]} for r in town["roads"]]

    gj = {
        "type": "FeatureCollection",
        "name": "beach-please-2027",
        "attribution": "Venue geometry (c) OpenStreetMap contributors, ODbL; layout from the official 2026 map; estimates marked in properties.source",
        "features": features,
        "adjacency": adjacency,
        "walk_graph": walk_graph,
        "context": r6(ctx),
    }
    selfcheck(gj, zones, sponsors, geo)
    write_json(OUT, gj)
    summary(gj, geo)


def polygon(ring):
    return {"type": "Polygon", "coordinates": [r6([list(q) for q in ring + [ring[0]]])]}


def add_feature(lst, props, p, geom):
    props[p["id"]] = p
    lst.append({"type": "Feature", "properties": p, "geometry": geom})


def buffer_line(pts, width_m):
    xy = [to_xy(*p) for p in pts]
    left, right = [], []
    for i, (x, y) in enumerate(xy):
        a, b = xy[max(i - 1, 0)], xy[min(i + 1, len(xy) - 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        n = math.hypot(dx, dy) or 1
        nx, ny = -dy / n * width_m / 2, dx / n * width_m / 2
        left.append(to_ll(x + nx, y + ny))
        right.append(to_ll(x - nx, y - ny))
    return left + right[::-1]


def along_ring(ring, n):
    total = line_len_m(ring)
    out, acc, step = [], 0.0, total / n
    target = step / 2
    for a, b in zip(ring, ring[1:]):
        seg = dist_m(a, b)
        while len(out) < n and acc + seg >= target:
            t = (target - acc) / seg
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
            target += step
        acc += seg
    return out


def write_json(path, obj):
    s = json.dumps(obj, indent=2, ensure_ascii=False)
    # keep [lon, lat] pairs and other flat number arrays on one line
    s = re.sub(
        r"\[\s*(-?\d[\d.e+-]*(?:,\s*-?\d[\d.e+-]*)+)\s*\]",
        lambda m: "[" + re.sub(r"\s+", " ", m.group(1)) + "]",
        s,
    )
    path.write_text(s + "\n")


# ---------- self-check ----------
def selfcheck(gj, zones, sponsors, geo):
    props = {f["properties"]["id"]: f["properties"] for f in gj["features"]}
    for z in SPEC_ZONES:
        assert f"zone:{z}" in props, f"missing zone:{z}"
    for s in SPEC_SPONSORS:
        assert f"sponsor:{s}" in props, f"missing sponsor:{s}"
    anchors = gj["walk_graph"]["anchors"]
    for pid, p in props.items():
        if p["kind"] in (
            "stage",
            "vip",
            "food",
            "bar",
            "leisure",
            "plaza",
            "gate",
            "camping",
            "parking",
            "transport",
            "beach",
            "backstage",
            "medical",
            "path",
            "sponsor",
        ):
            assert pid in anchors, f"no anchor for {pid}"
            assert p["capacity"] > 0, f"capacity {pid}"
            assert p["area_m2"] > 0 and p["usable_m2"] > 0, f"area {pid}"
        if p.get("asset_kind") == "gate":
            assert pid in anchors, f"no anchor for {pid}"
        if p.get("zone"):
            assert p["zone"] in props, (pid, p["zone"])
    # every zone inside a ~2 km box around the venue centre (checked on all geometries)
    for f in gj["features"]:
        g = f["geometry"]
        pts = (
            g["coordinates"][0]
            if g["type"] == "Polygon"
            else (g["coordinates"] if g["type"] == "LineString" else [g["coordinates"]])
        )
        for lon, lat in pts:
            assert dist_m((lon, lat), (LON0, LAT0)) < 2000, f"{f['properties']['id']} outside 2 km box"
    cov = venue_coverage(gj)
    assert cov >= 0.70, f"zones cover only {cov:.0%} of the venue polygon"
    big = sorted((p["capacity"], k) for k, p in props.items() if p.get("kind") == "stage")
    assert big[-1][1] == "zone:main-stage" and big[-1][0] >= 1.5 * big[-2][0], "main stage must dominate"
    # walking graph connected
    n = len(gj["walk_graph"]["nodes"])
    adj = [[] for _ in range(n)]
    for i, j, m in gj["walk_graph"]["edges"]:
        adj[i].append((j, m))
        adj[j].append((i, m))
    assert len(dijkstra(adj, 0)) == n, "walk graph not connected"
    # entity adjacency connected
    ents = {e for ed in gj["adjacency"] for e in (ed["a"], ed["b"])}
    assert ents >= {k for k, p in props.items() if p["kind"] != "asset"}, "entity missing from adjacency"
    gadj = {e: [] for e in ents}
    for ed in gj["adjacency"]:
        gadj[ed["a"]].append(ed["b"])
        gadj[ed["b"]].append(ed["a"])
    seen, st = set(), [next(iter(ents))]
    while st:
        u = st.pop()
        if u not in seen:
            seen.add(u)
            st += gadj[u]
    assert seen == ents, "adjacency not connected"
    thr = sum(
        p["throughput_per_h"]
        for p in props.values()
        if p.get("asset_kind") == "gate" and p["direction"] in ("entry", "both")
    )
    assert thr >= 25000, f"gate throughput {thr}/h < 25000"
    kinds = {p["asset_kind"] for p in props.values() if p.get("asset_kind")}
    assert kinds == set(ASSET_KINDS), f"asset kinds missing: {set(ASSET_KINDS) - kinds}"
    assert sum(1 for p in props.values() if p.get("asset_kind") == "cctv") == 100, "cctv count != 100"
    assert len(props) == len(gj["features"]), "duplicate ids"


def venue_coverage(gj):
    """Share of the OSM venue polygon (8 m grid samples) lying inside at least one zone polygon."""
    rings = [
        f["geometry"]["coordinates"][0]
        for f in gj["features"]
        if f["geometry"]["type"] == "Polygon"
        and f["properties"]["kind"] not in ("sponsor", "parking", "camping", "beach", "transport")
    ]
    outline = json.loads((MAP / "osm" / "nibiru-venue.json").read_text())["elements"]
    outline = [(q["lon"], q["lat"]) for e in outline if e["id"] == 1366545872 for q in e["geometry"]]
    xs, ys = [q[0] for q in outline], [q[1] for q in outline]
    tot = hit = 0
    for i in range(int((max(xs) - min(xs)) * KX / 8)):
        for j in range(int((max(ys) - min(ys)) * KY / 8)):
            pt = (min(xs) + i * 8 / KX, min(ys) + j * 8 / KY)
            if in_poly(pt, outline):
                tot += 1
                hit += any(in_poly(pt, r) for r in rings)
    return hit / tot


def summary(gj, geo):
    props = [f["properties"] for f in gj["features"]]
    print(
        "georef: m/px %.3f, residuals (m): %s, rms %.1f m"
        % (geo.m_per_px, ", ".join("%s %.1f" % r for r in geo.residuals), geo.rms)
    )
    print("venue coverage by zones: %.0f%%" % (100 * venue_coverage(gj)))
    print("\nzone                      area_m2  usable_m2  capacity")
    for p in props:
        if p["kind"] != "asset":
            print("%-24s %8d %10d %9d" % (p["id"], p["area_m2"], p["usable_m2"], p["capacity"]))
    print("\nassets per kind:")
    counts = {}
    for p in props:
        if p["kind"] == "asset":
            counts[p["asset_kind"]] = counts.get(p["asset_kind"], 0) + 1
    print(", ".join(f"{k}={v}" for k, v in sorted(counts.items())))
    gates = [p for p in props if p.get("asset_kind") == "gate" and p["direction"] in ("entry", "both")]
    print(
        "entry gate throughput: %d people/h (%d lanes)"
        % (sum(g["throughput_per_h"] for g in gates), sum(g["lanes"] for g in gates))
    )
    toilets = sum(p["units"] for p in props if p.get("asset_kind") == "toilet_block")
    fences = {}
    for p in props:
        if p.get("asset_kind") == "fence":
            fences[p["fence_type"]] = fences.get(p["fence_type"], 0) + p["length_m"]
    gen = sum(p["kva"] for p in props if p.get("asset_kind") == "generator")
    pos = sum(p.get("pos", 0) for p in props if p.get("asset_kind") in ("bar", "food_stall"))
    print("toilet units %d, generators %d kVA, F&B POS %d, fences m %s" % (toilets, gen, pos, fences))
    wg = gj["walk_graph"]
    print(
        "walk graph: %d nodes, %d edges (%d estimated); adjacency: %d edges; anchors %d"
        % (
            len(wg["nodes"]),
            len(wg["edges"]),
            len(wg["estimated_edges"]),
            len(gj["adjacency"]),
            len(wg["anchors"]),
        )
    )
    cap = sum(
        p["capacity"]
        for p in props
        if p["kind"] in ("stage", "vip", "food", "bar", "leisure", "plaza", "path")
    )
    print("sum of on-site capacities (stages, food, plaza, paths...): %d" % cap)


if __name__ == "__main__":
    build()
