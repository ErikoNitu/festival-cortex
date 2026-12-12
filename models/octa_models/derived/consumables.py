"""Last-minute technical consumables, sized from the map's layout. Pure functions.

Beyond fences, the money lost to emergency buying is often in small, numerous things bought in the
last days from local shops: power cables, extension leads, fibre optic, signal cables, and plastic
and metal cable ties. Their need follows from the physical layout in the twin's map (`asset:*`):

- power cables (m): every generator / power board -> each zone it feeds (centroid distance x 1.3
  routing + 15 m slack), plus a 25 m final run to every consumer (stall, bar, screen, camera, gate,
  POS point, medical point ...);
- extension leads (pcs): per consumer, by kind (a bar needs more than an ATM), +10% spare;
- fibre optic (m): from the video/network hub to every zone with cameras, screens, gates or POS;
- signal cables (m): stage snakes proportional to PA power, ethernet to cameras, POS and scanners;
- cable ties: plastic ~1.5 per metre of cable, metal on trusses and fence panels;
- plus daily loss/attrition over the 5 festival days (cut, lost, re-fixed), from history.
"""

from __future__ import annotations

import math

ROUTING = 1.3
SLACK_M = 15.0
FINAL_RUN_M = 25.0
FEST_DAYS = 5

# consumer assets: (final power runs, extension leads) per asset
CONSUMERS = {
    "food_stall": (1, 2), "bar": (1, 3), "screen": (1, 1), "cctv": (1, 0.5),
    "topup_point": (1, 1), "atm": (1, 1), "info_point": (1, 1), "medical_point": (2, 4),
    "security_post": (1, 1), "charging": (1, 0), "lockers": (1, 1), "gate": (2, 0),
    "water_point": (0, 0), "video_dispatch": (2, 6),
}
NETWORK_KINDS = ("cctv", "screen", "gate", "bar", "food_stall", "topup_point", "atm")
# daily attrition (share of the installed quantity lost/replaced per festival day)
DAILY_LOSS = {"item:power-cables": 0.015, "item:extension-leads": 0.04,
              "item:fiber-optic": 0.02, "item:signal-cables": 0.03,
              "item:cable-ties-plastic": 0.20, "item:cable-ties-metal": 0.05}
CONSUMABLE_ITEMS = list(DAILY_LOSS)


def _dist_m(a, b) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * 6371000 * math.asin(math.sqrt(h))


HEAVY_KINDS = ("stage", "backstage", "vip")  # 63A feeds; other zones get 32A, final runs 16A


def installed_detail(assets: list[dict], zones: dict) -> dict[str, dict]:
    """Installed quantity per consumable item, with a per-zone kit (`by_zone`) and, for power
    cables, the split by type (`by_type`: 63A / 32A / 16A)."""
    pos = {z: (zones[z].lon, zones[z].lat) for z in zones}
    kind = {z: zones[z].kind for z in zones}

    def run(a: str | None, b: str | None) -> float:
        if a in pos and b in pos:
            return _dist_m(pos[a], pos[b]) * ROUTING + SLACK_M
        return SLACK_M + 30.0  # unknown geometry: a short default run

    items = ("item:power-cables", "item:extension-leads", "item:fiber-optic",
             "item:signal-cables", "item:cable-ties-plastic", "item:cable-ties-metal")
    by_zone: dict[str, dict[str, float]] = {i: {} for i in items}
    by_type = {"63A": 0.0, "32A": 0.0, "16A": 0.0}

    def add(item: str, zone: str | None, q: float) -> None:
        z = zone or "zone:unknown"
        by_zone[item][z] = by_zone[item].get(z, 0.0) + q

    hub = next((a.get("zone") for a in assets if a.get("asset_kind") == "video_dispatch"),
               "zone:backstage-main")
    net_zones = set()
    for a in assets:
        k, z = a.get("asset_kind"), a.get("zone")
        if k in ("generator", "power_board"):
            for fz in a.get("feeds") or []:
                m = run(z, fz)
                add("item:power-cables", fz, m)
                by_type["63A" if kind.get(fz) in HEAVY_KINDS else "32A"] += m
                add("item:cable-ties-metal", fz, 0.25 * m)
        if k in CONSUMERS:
            runs, lead = CONSUMERS[k]
            n = max(1, int(a.get("lanes") or 1) // 5) if k == "gate" else 1
            if k == "charging":
                lead = (a.get("sockets") or 0) / 10
            m = runs * n * FINAL_RUN_M
            add("item:power-cables", z, m)
            by_type["16A"] += m
            add("item:cable-ties-metal", z, 0.25 * m)
            add("item:extension-leads", z, lead * n * 1.10)
        if k == "stage_structure":
            pa = float(a.get("pa_kw") or 0)
            m = pa / 25 * FINAL_RUN_M  # one 25 m feed per ~25 kW of PA
            add("item:power-cables", z, m)
            by_type["63A"] += m
            add("item:cable-ties-metal", z, 0.25 * m)
            add("item:signal-cables", z, pa * 1.0)  # XLR/DMX snakes ~1 m per kW of PA
        if k == "cctv":
            add("item:signal-cables", z, 40.0)
        if k in ("bar", "food_stall", "topup_point"):
            add("item:signal-cables", z, 8.0 * float(a.get("pos") or 1))
        if k == "gate":
            add("item:signal-cables", z, 10.0 * float(a.get("scanners") or 0))
        if k == "screen":
            add("item:cable-ties-metal", z, 40.0)
        if k == "fence":
            add("item:cable-ties-metal", z, 0.6 * float(a.get("length_m") or 0))
        if k in NETWORK_KINDS and z:
            net_zones.add(z)
    for z in net_zones:
        add("item:fiber-optic", z, run(hub, z) + 15.0)
    for item in ("item:power-cables", "item:fiber-optic", "item:signal-cables"):
        for z, q in by_zone[item].items():
            add("item:cable-ties-plastic", z, 1.5 * q)
    return {i: {"total": sum(by_zone[i].values()), "by_zone": by_zone[i],
                **({"by_type": by_type} if i == "item:power-cables" else {})} for i in items}


def installed(assets: list[dict], zones: dict) -> dict[str, float]:
    """Quantity installed at setup, per consumable item, from the layout."""
    return {i: d["total"] for i, d in installed_detail(assets, zones).items()}


def kits(assets: list[dict], zones: dict, days: int = FEST_DAYS) -> dict[str, dict]:
    """Per-zone kits and cable types, including the daily loss, for the procurement payload."""
    out = {}
    for i, d in installed_detail(assets, zones).items():
        f = 1 + DAILY_LOSS[i] * days
        out[i] = {"by_zone": {z: round(q * f) for z, q in sorted(d["by_zone"].items(),
                                                                  key=lambda x: -x[1])}}
        if "by_type" in d:
            out[i]["by_type"] = {t: round(q * f) for t, q in d["by_type"].items()}
    return out


def needs(assets: list[dict], zones: dict, days: int = FEST_DAYS) -> dict[str, float]:
    """Total need = installed at setup + daily loss over the festival days."""
    inst = installed(assets, zones)
    return {k: v * (1 + DAILY_LOSS[k] * days) for k, v in inst.items()}
