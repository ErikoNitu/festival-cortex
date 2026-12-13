"""GET /inventory: one searchable table of the map's assets and the models' procurement items."""

import unicodedata
from collections import Counter

from fastapi import APIRouter, Query, Request

DEPARTMENT = {
    **dict.fromkeys(
        ("gate", "security_post", "cctv", "fence", "emergency_exit", "video_dispatch", "level_crossing"),
        "d-sec",
    ),
    **dict.fromkeys(("medical_point", "ambulance_access", "helipad"), "d-med"),
    **dict.fromkeys(("food_stall", "bar", "water_point", "topup_point", "atm"), "d-fnb"),
    **dict.fromkeys(("toilet_block", "fire_point", "lockers", "charging", "info_point"), "d-fac"),
    **dict.fromkeys(("generator", "power_board", "screen", "stage_structure"), "d-tech"),
}
# Romanian words people search with (the map's names are English); the frontend keeps its own display labels.
KIND_RO = {
    "food_stall": "stand mancare",
    "cctv": "camera",
    "toilet_block": "toalete wc",
    "bar": "bar",
    "water_point": "apa",
    "fire_point": "psi extinctor incendiu",
    "generator": "generator curent",
    "medical_point": "punct medical",
    "security_post": "post paza securitate",
    "emergency_exit": "iesire urgenta",
    "power_board": "tablou electric",
    "fence": "gard garduri bariera",
    "topup_point": "incarcare bratari",
    "screen": "ecran led",
    "info_point": "informatii",
    "charging": "incarcare telefoane",
    "gate": "poarta intrare",
    "atm": "bancomat",
    "stage_structure": "scena structura",
    "ambulance_access": "ambulanta",
    "lockers": "vestiar",
    "bus_bay": "statie autobuz",
    "video_dispatch": "dispecerat video",
    "helipad": "heliport elicopter",
    "level_crossing": "trecere cale ferata",
}
NOT_ATTRS = {"id", "kind", "asset_kind", "name", "zone", "source"}
ITEM_FIELDS = (
    "quantity",
    "unit",
    "order_by",
    "cost_now_eur",
    "cost_late_eur",
    "savings_eur",
    "lead_time_days",
    "rationale",
)


def _plain(s) -> str:
    return unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()


def _asset_rows(world) -> list[dict]:
    zone_name = {z["id"]: z.get("name") for z in world.zones}
    return [
        {
            "id": a["id"],
            "group": "asset",
            "kind": a.get("asset_kind"),
            "name": a.get("name"),
            "zone": a.get("zone"),
            "zone_name": zone_name.get(a.get("zone")),
            "department": DEPARTMENT.get(a.get("asset_kind"), "d-ops"),
            "quantity": 1,
            "attrs": {
                k: v for k, v in a.items() if k not in NOT_ATTRS and isinstance(v, (str, int, float, bool))
            },
            "source": a.get("source"),
        }
        for a in world.assets
    ]


def _item_rows(store, scenario: str) -> list[dict]:
    keys = store.keys()
    if not any(t == "procurement.recommendation" and s == scenario for _, t, s in keys):
        scenario = "baseline"
    rows = []
    for ent, typ, sc in keys:
        if typ != "procurement.recommendation" or sc != scenario or not (e := store.latest(ent, typ, sc)):
            continue
        p = e.payload
        rows.append(
            {
                "id": ent,
                "group": "item",
                "kind": p.get("category") or "item",
                "name": p.get("label") or ent,
                "zone": None,
                "department": p.get("department"),
                **{f: p.get(f) for f in ITEM_FIELDS},
                "scenario": scenario,
            }
        )
    return rows


def _csv(v: str | None) -> set[str] | None:
    return {x for x in v.split(",") if x} if v else None


def _sort_key(v):
    return (0, v) if isinstance(v, (int, float)) else (1, _plain(v))  # numbers and strings never compared


def setup(app) -> None:
    world, store = app.state.world, app.state.store
    assets = _asset_rows(world)  # the map doesn't change at runtime
    router = APIRouter()

    @router.get("/inventory")
    def inventory(
        request: Request,
        q: str = "",
        group: str | None = None,
        kind: str | None = None,
        zone: str | None = None,
        department: str | None = None,
        scenario: str = "baseline",
        sort: str = "name",
        order: str = "asc",
        limit: int = Query(200, ge=1, le=1000),
        offset: int = Query(0, ge=0),
    ):
        rows = assets + _item_rows(store, scenario)
        needle = _plain(q)
        filters = {"group": _csv(group), "kind": _csv(kind), "zone": _csv(zone), "department": _csv(department)}

        def keep(r: dict, skip: str = "") -> bool:
            return all(not w or r.get(f) in w for f, w in filters.items() if f != skip)

        if needle:
            rows = [
                r
                for r in rows
                if needle
                in _plain(
                    " ".join(str(r.get(f) or "") for f in ("id", "name", "kind", "zone_name", "department"))
                    + " "
                    + KIND_RO.get(r.get("kind"), "")
                )
            ]
        # each facet counts with every filter except its own: picking a department keeps the other departments' counts
        facets = {
            f: dict(Counter(r[f] for r in rows if r.get(f) is not None and keep(r, f)))
            for f in ("group", "kind", "zone", "department")
        }
        rows = [r for r in rows if keep(r)]
        present = [r for r in rows if r.get(sort) is not None]
        missing = [r for r in rows if r.get(sort) is None]  # None always last
        present.sort(key=lambda r: _sort_key(r[sort]), reverse=order == "desc")
        rows = present + missing
        return {"total": len(rows), "rows": rows[offset : offset + limit], "facets": facets}

    app.include_router(router)
