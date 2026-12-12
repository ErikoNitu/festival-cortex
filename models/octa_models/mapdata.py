"""Map (zones, sponsors, adjacency) and lineup access.

The map is owned by the twin (`data/map/festival.geojson`). Until it exists we use a fallback with
the same ids the twin is expected to publish (see docs/contract-requests.md). Readers are
tolerant: unknown kinds/properties are ignored, missing fields get defaults.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field

import numpy as np

from .config import LINEUP_PATH, MAP_PATH, SEED


@dataclass
class Zone:
    id: str
    kind: str
    name: str
    capacity: int
    lon: float
    lat: float
    neighbors: dict[str, float] = field(default_factory=dict)  # zone id -> metres
    parent: str | None = None  # e.g. golden-circle -> main-stage (front pit of the same stage)
    density_limit: float | None = None  # people / m2 (twin map v2)
    usable_m2: float | None = None


@dataclass
class Sponsor:
    id: str
    name: str
    lon: float
    lat: float
    zones: list[str]  # zones whose people walk past this placement


# id, kind, name, capacity, lon, lat
_FALLBACK_ZONES = [
    ("zone:main-stage", "stage", "Main Stage", 25000, 28.6440, 43.9530),
    ("zone:second-stage", "stage", "Second Stage", 10000, 28.6405, 43.9505),
    ("zone:third-stage", "stage", "Third Stage", 5000, 28.6470, 43.9490),
    ("zone:gate-north", "gate", "Gate North", 4000, 28.6420, 43.9565),
    ("zone:gate-south", "gate", "Gate South", 3000, 28.6450, 43.9465),
    ("zone:gate-west", "gate", "Gate West", 2000, 28.6375, 43.9520),
    ("zone:food-court-1", "food", "Food Court 1", 3000, 28.6425, 43.9518),
    ("zone:food-court-2", "food", "Food Court 2", 2500, 28.6460, 43.9505),
    ("zone:bar-beach", "bar", "Beach Bar", 2500, 28.6485, 43.9520),
    ("zone:camping", "camping", "Camping", 15000, 28.6390, 43.9555),
    ("zone:backstage", "backstage", "Backstage", 500, 28.6452, 43.9540),
    ("zone:medical-1", "medical", "Medical Point 1", 100, 28.6432, 43.9545),
    ("zone:medical-2", "medical", "Medical Point 2", 100, 28.6448, 43.9480),
    ("zone:path-main", "path", "Main Alley", 8000, 28.6430, 43.9525),
    ("zone:path-beach", "path", "Beach Alley", 5000, 28.6465, 43.9515),
]
_FALLBACK_EDGES = [
    ("zone:gate-north", "zone:path-main", 250),
    ("zone:gate-north", "zone:camping", 300),
    ("zone:gate-north", "zone:medical-1", 200),
    ("zone:gate-west", "zone:path-main", 450),
    ("zone:gate-west", "zone:camping", 400),
    ("zone:gate-south", "zone:path-beach", 400),
    ("zone:gate-south", "zone:medical-2", 150),
    ("zone:path-main", "zone:main-stage", 150),
    ("zone:path-main", "zone:second-stage", 300),
    ("zone:path-main", "zone:food-court-1", 80),
    ("zone:path-main", "zone:path-beach", 300),
    ("zone:path-main", "zone:medical-1", 220),
    ("zone:path-beach", "zone:third-stage", 280),
    ("zone:path-beach", "zone:food-court-2", 100),
    ("zone:path-beach", "zone:bar-beach", 180),
    ("zone:path-beach", "zone:main-stage", 200),
    ("zone:main-stage", "zone:backstage", 120),
    ("zone:main-stage", "zone:food-court-1", 180),
    ("zone:food-court-2", "zone:third-stage", 220),
    ("zone:medical-2", "zone:third-stage", 200),
]
_FALLBACK_SPONSORS = [
    ("sponsor:energy-drink-1", "Energy drink tent", 28.6436, 43.9524,
     ["zone:path-main", "zone:main-stage"]),
    ("sponsor:telecom-1", "Telecom lounge", 28.6422, 43.9560,
     ["zone:gate-north", "zone:path-main"]),
    ("sponsor:beer-1", "Beer garden", 28.6478, 43.9518,
     ["zone:bar-beach", "zone:path-beach"]),
    ("sponsor:bank-1", "Bank charging station", 28.6458, 43.9508,
     ["zone:food-court-2", "zone:path-beach"]),
]


def _centroid(geom: dict) -> tuple[float, float]:
    try:
        t = geom.get("type")
        if t == "Point":
            return float(geom["coordinates"][0]), float(geom["coordinates"][1])
        ring = geom["coordinates"][0] if t == "Polygon" else geom["coordinates"][0][0]
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        return float(np.mean(xs)), float(np.mean(ys))
    except Exception:
        return 0.0, 0.0


def _haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(
        (lon2 - lon1) / 2
    ) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def _fallback() -> tuple[dict[str, Zone], dict[str, Sponsor]]:
    zones = {
        zid: Zone(zid, kind, name, cap, lon, lat)
        for zid, kind, name, cap, lon, lat in _FALLBACK_ZONES
    }
    for a, b, d in _FALLBACK_EDGES:
        zones[a].neighbors[b] = d
        zones[b].neighbors[a] = d
    sponsors = {sid: Sponsor(sid, name, lon, lat, zs) for sid, name, lon, lat, zs in
                _FALLBACK_SPONSORS}
    return zones, sponsors


def _from_geojson(gj: dict) -> tuple[dict[str, Zone], dict[str, Sponsor]]:
    zones: dict[str, Zone] = {}
    sponsors: dict[str, Sponsor] = {}
    for f in gj.get("features", []):
        props = f.get("properties") or {}
        fid = str(props.get("id") or f.get("id") or "")
        lon, lat = _centroid(f.get("geometry") or {})
        if fid.startswith("sponsor:") or props.get("kind") == "sponsor" and not fid.startswith(
            "zone:"
        ):
            zs = list(props.get("zones") or props.get("adjacent") or [])
            if props.get("zone") and props["zone"] not in zs:
                zs.insert(0, str(props["zone"]))
            if "centroid" in props and not (lon or lat):
                lon, lat = map(float, props["centroid"])
            sponsors[fid] = Sponsor(fid, str(props.get("name", fid)), lon, lat, zs)
        elif fid.startswith("zone:"):
            if "centroid" in props:
                lon, lat = map(float, props["centroid"])
            dl = props.get("density_limit")
            zones[fid] = Zone(fid, str(props.get("kind", "path")), str(props.get("name", fid)),
                              int(props.get("capacity") or 1000), lon, lat,
                              parent=props.get("parent"),
                              density_limit=float(dl) if dl is not None else None,
                              usable_m2=props.get("usable_m2"))
    # adjacency: tolerate a few plausible encodings
    edges = gj.get("adjacency") or gj.get("edges") or []
    for e in edges:
        try:
            a, b = e.get("from") or e.get("a"), e.get("to") or e.get("b")
            d = float(e.get("distance_m") or e.get("distance") or e.get("m") or 0) or None
        except AttributeError:
            a, b, *rest = e
            d = float(rest[0]) if rest else None
        if a in sponsors and b in zones or b in sponsors and a in zones:
            sid, zid = (a, b) if a in sponsors else (b, a)
            if (d or 0) <= 60 and zid not in sponsors[sid].zones and len(sponsors[sid].zones) < 3:
                sponsors[sid].zones.append(zid)
            continue
        if a in zones and b in zones:
            d = d or _haversine_m((zones[a].lon, zones[a].lat), (zones[b].lon, zones[b].lat))
            zones[a].neighbors[b] = d
            zones[b].neighbors[a] = d
    for f in gj.get("features", []):
        props = f.get("properties") or {}
        z = zones.get(str(props.get("id")))
        if z:
            for nb in props.get("neighbors") or props.get("adjacent") or []:
                nid = nb if isinstance(nb, str) else nb.get("id")
                if nid in zones:
                    d = _haversine_m((z.lon, z.lat), (zones[nid].lon, zones[nid].lat))
                    z.neighbors.setdefault(nid, d)
                    zones[nid].neighbors.setdefault(z.id, d)
    # sponsors without explicit zones: two nearest zones
    for s in sponsors.values():
        if not s.zones and zones:
            s.zones = sorted(zones, key=lambda zid: _haversine_m(
                (s.lon, s.lat), (zones[zid].lon, zones[zid].lat)))[:2]
    return zones, sponsors


_MAP_CACHE: dict = {}
# stage-front pits (kind stage with a parent stage) share the parent's lineup
STAGE_ALIAS: dict[str, str] = {}


def load_assets() -> list[dict]:
    """Properties of the twin's `asset:*` features (fences, toilets, generators ...). [] if none."""
    if not MAP_PATH.exists():
        return []
    try:
        gj = json.loads(MAP_PATH.read_text())
    except Exception:
        return []
    return [dict(f.get("properties") or {}) for f in gj.get("features", [])
            if str((f.get("properties") or {}).get("id", "")).startswith("asset:")]


def load_map() -> tuple[dict[str, Zone], dict[str, Sponsor]]:
    """Zones and sponsors (cached copy semantics: callers must not mutate)."""
    key = (MAP_PATH.exists() and MAP_PATH.stat().st_mtime)
    if _MAP_CACHE.get("key") != key:
        _MAP_CACHE["key"] = key
        _MAP_CACHE["val"] = _load_map()
        STAGE_ALIAS.clear()
        for z in _MAP_CACHE["val"][0].values():
            if z.parent and z.parent in _MAP_CACHE["val"][0]:
                STAGE_ALIAS[z.id] = z.parent
    return _MAP_CACHE["val"]


def stage_ids(zones: dict[str, Zone]) -> list[str]:
    """Stages with their own lineup (kind stage, no parent)."""
    return [z.id for z in zones.values() if z.kind == "stage" and not z.parent]


def _load_map() -> tuple[dict[str, Zone], dict[str, Sponsor]]:
    """Zones and sponsors from the twin's GeoJSON, or the fallback map."""
    if MAP_PATH.exists():
        try:
            zones, sponsors = _from_geojson(json.loads(MAP_PATH.read_text()))
            if zones:
                if not sponsors:
                    sponsors = _fallback()[1]
                    sponsors = {k: v for k, v in sponsors.items()
                                if all(z in zones for z in v.zones)}
                return zones, sponsors
        except Exception:  # tolerant reader: fall back rather than crash
            pass
    return _fallback()


# --------------------------------------------------------------------------- lineup

STAGES = ["zone:main-stage", "zone:second-stage", "zone:third-stage"]


@dataclass
class Slot:
    artist: str
    popularity: float  # 0-1
    day_index: int  # 0..4 (Wed..Sun)
    stage: str
    start_hour: int  # local hour 0-23 (0-5 = after midnight of the same festival night)
    end_hour: int
    headliner: bool


def _night_order(h: int) -> int:
    """Order hours of a festival night: 6..23 then 0..5."""
    return h if h >= 6 else h + 24


def _synthetic_template() -> list[Slot]:
    """Old 3-stage template (only used when the twin's lineup.yaml is absent)."""
    plan = {
        "zone:main-stage": [(18, 20), (20, 22), (22, 0), (0, 2)],
        "zone:second-stage": [(17, 19), (19, 21), (21, 23), (23, 1)],
        "zone:third-stage": [(19, 21), (21, 23), (23, 1)],
    }
    out = []
    for d in range(5):
        for stage, times in plan.items():
            for i, (s, e) in enumerate(times):
                head = stage == "zone:main-stage" and s == 22
                base = {"zone:main-stage": 0.45 + 0.1 * i, "zone:second-stage": 0.3 + 0.08 * i,
                        "zone:third-stage": 0.2 + 0.07 * i}[stage]
                out.append(Slot("tba", 0.85 if head else base, d, stage, s, e, head))
    return out


def _to_dt(v):
    import datetime as _dt

    if v is None:
        return None
    if isinstance(v, _dt.datetime):
        return v if v.tzinfo else v.replace(tzinfo=_dt.timezone.utc)
    sv = str(v)
    if "T" in sv or len(sv) > 10:
        t = _dt.datetime.fromisoformat(sv.replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=_dt.timezone.utc)
    return None


def _parse_twin_lineup() -> list[Slot]:
    """data/scenarios/lineup.yaml (owner: twin). Accepts UTC ISO start/end (current format) or
    local "HH:MM" / hour ints with a day (date or wed..sun). [] if absent/unreadable."""
    if not LINEUP_PATH.exists():
        return []
    import datetime as _dt

    import yaml

    from .config import EDITIONS, LOCAL_TZ

    fest_start = EDITIONS[2027].fest_start
    try:
        raw = yaml.safe_load(LINEUP_PATH.read_text())
    except Exception:
        return []
    items = (raw.get("slots") or raw.get("lineup") or []) if isinstance(raw, dict) else raw
    out: list[Slot] = []
    for it in items or []:
        try:
            stage = str(it.get("stage", "zone:main-stage"))
            if not stage.startswith("zone:"):
                stage = f"zone:{stage}"
            pop = float(it.get("popularity", it.get("score", 0.5)))
            st, en = _to_dt(it.get("start")), _to_dt(it.get("end"))
            if st is not None:
                ls = st.astimezone(LOCAL_TZ)
                night = ls.date() if ls.hour >= 6 else ls.date() - _dt.timedelta(days=1)
                day = (night - fest_start).days
                start_h = ls.hour
                if en is not None:
                    le = en.astimezone(LOCAL_TZ)
                    end_h = (le.hour + (1 if le.minute >= 30 else 0)) % 24
                else:
                    end_h = (start_h + 2) % 24
            else:
                day = it.get("day_index", it.get("day"))
                if isinstance(day, (_dt.date,)) or (isinstance(day, str) and day[:1].isdigit()):
                    day = (_dt.date.fromisoformat(str(day)[:10]) - fest_start).days
                elif isinstance(day, str):
                    day = {"wed": 0, "thu": 1, "fri": 2, "sat": 3, "sun": 4}[day[:3].lower()]
                start_h = int(str(it.get("start_hour", it.get("start", 20))).split(":")[0])
                end_h = int(str(it.get("end_hour", it.get("end", start_h + 2))).split(":")[0]) % 24
            if not 0 <= int(day) < 5:
                continue
            if end_h == start_h:
                end_h = (start_h + 1) % 24
            out.append(Slot(str(it.get("artist", it.get("name", "tba"))), pop, int(day), stage,
                            start_h, end_h, bool(it.get("headliner", False))))
        except Exception:
            continue
    # headliner = the most popular main-stage act of each night unless the file says otherwise
    if out and not any(s.headliner for s in out):
        main = next((s.stage for s in out if s.stage == "zone:main-stage"), out[0].stage)
        for d in range(5):
            day_slots = [s for s in out if s.day_index == d and s.stage == main]
            if day_slots:
                max(day_slots, key=lambda s: s.popularity).headliner = True
    return out


def _template() -> list[Slot]:
    return _parse_twin_lineup() or _synthetic_template()


def generate_lineup(year: int) -> list[Slot]:
    """Deterministic lineup for a past edition: same slot structure as the 2027 lineup (twin's
    lineup.yaml when present), popularity re-drawn per edition. Headliners stay headliners."""
    if year == 2027:
        return load_lineup_2027()
    rng = np.random.default_rng(SEED * 31 + year)
    out = []
    for n, s in enumerate(_template(), start=1):
        jitter = rng.uniform(-0.05, 0.05) if s.headliner else rng.uniform(-0.12, 0.12)
        out.append(Slot(f"artist-{year}-{n:03d}", float(np.clip(s.popularity + jitter, 0.05, 1.0)),
                        s.day_index, s.stage, s.start_hour, s.end_hour, s.headliner))
    return out


def load_lineup_2027() -> list[Slot]:
    """Lineup for the current edition: the twin's lineup.yaml if present, else synthetic."""
    slots = _parse_twin_lineup()
    if slots:
        return slots
    rng = np.random.default_rng(SEED * 31 + 2027)
    return [Slot(f"artist-2027-{n:03d}", float(np.clip(s.popularity + rng.uniform(-0.1, 0.1),
                                                          0.05, 1.0)),
                 s.day_index, s.stage, s.start_hour, s.end_hour, s.headliner)
            for n, s in enumerate(_synthetic_template(), start=1)]


def concert_at(lineup: list[Slot], day_index: int, hour: int, stage: str) -> Slot | None:
    """Slot playing on `stage` at local `hour` of festival night `day_index`."""
    stage = STAGE_ALIAS.get(stage, stage)
    ho = _night_order(hour)
    for s in lineup:
        if s.day_index == day_index and s.stage == stage:
            a, b = _night_order(s.start_hour), _night_order(s.end_hour)
            if b <= a:
                b += 24
            if a <= ho < b:
                return s
    return None
