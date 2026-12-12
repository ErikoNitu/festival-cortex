"""procurement.recommendation: sizing rules + newsvendor with improving information.

Pure functions, no I/O. The same sizing rules are used by the synthetic history generator, so
history and recommendations agree on what "the need" is.

Decision model (per item):
- need D = sizing_rule(peak forecast). From the input we get the p50 need and the p90 need; at
  `as_of` the forecast error is sigma0 = (need_p90 - need_p50) / 1.2816.
- information improves:
      sigma(d) = sigma0 * sqrt((days_before(d) + FLOOR) / (days_before(as_of) + FLOOR)).
- price c(d) is flat until `flat_days` before the festival, then rises linearly; the last 7 days
  are emergency purchases at `emergency_mult` x base (no lead time; that is what you pay for).
- ordering on day d is feasible only if d + lead_time <= festival start - SETUP_DAYS.
- if ordered on d you order the critical-ratio quantile Q = mu + z*sigma(d), CR = (ce - c)/ce, and
  cover any shortfall in the last week at ce. Expected cost (seen from today):
      E[C(d)] = c(d) * (mu + z*sigma(d)) + ce * sigma(d) * L(z),  L(z) = phi(z) - z*(1 - Phi(z))
- recommend order_by = argmin_d E[C(d)] (latest such date on ties), quantity = Q at that date.
"""

from __future__ import annotations

import datetime as dt
import math

import numpy as np
import pandas as pd

SETUP_DAYS = 3
FLOOR_DAYS = 10
EMERGENCY_WINDOW = 7

# item -> rule parameters. base_price is the 2027 list price per unit (overridden by calibration).
ITEM_RULES: dict[str, dict] = {
    "item:fences": dict(unit="m", base_price=38.0, lead_time_days=14, flat_days=68,
                        emergency_mult=2.3, round_to=10, label="garduri"),
    "item:toilets": dict(unit="buc", base_price=85.0, lead_time_days=21, flat_days=60,
                         emergency_mult=2.0, round_to=5, label="toalete"),
    "item:generators": dict(unit="buc (500 kVA)", base_price=3400.0, lead_time_days=30,
                            flat_days=90, emergency_mult=2.4, round_to=1, label="generatoare"),
    "item:security-crews": dict(unit="echipaje (4 agenți)", base_price=1500.0,
                                lead_time_days=30, flat_days=90, emergency_mult=1.9, round_to=1,
                                label="echipaje de pază"),
    "item:ambulances": dict(unit="buc", base_price=2400.0, lead_time_days=21, flat_days=60,
                            emergency_mult=2.1, round_to=1, label="ambulanțe"),
    # technical consumables (sized from the map's layout, see derived/consumables.py)
    "item:power-cables": dict(unit="m", base_price=6.5, lead_time_days=10, flat_days=30,
                              emergency_mult=1.9, round_to=50, label="cabluri de alimentare"),
    "item:extension-leads": dict(unit="buc", base_price=22.0, lead_time_days=5, flat_days=21,
                                 emergency_mult=1.7, round_to=5, label="prelungitoare"),
    "item:fiber-optic": dict(unit="m", base_price=1.8, lead_time_days=21, flat_days=45,
                             emergency_mult=2.6, round_to=50, label="fibră optică"),
    "item:signal-cables": dict(unit="m", base_price=1.6, lead_time_days=7, flat_days=30,
                               emergency_mult=1.8, round_to=50, label="cabluri de semnal"),
    "item:cable-ties-plastic": dict(unit="buc", base_price=0.05, lead_time_days=5, flat_days=21,
                                    emergency_mult=2.2, round_to=500, label="bride de plastic"),
    "item:cable-ties-metal": dict(unit="buc", base_price=0.45, lead_time_days=7, flat_days=21,
                                  emergency_mult=2.0, round_to=100, label="bride metalice"),
}

# What buying late costs beyond the unit price (assumptions, documented in models/README.md):
#   rush_logistics_eur: express delivery / night install / trips to Constanța, per item
#   p_stockout: chance the supplier has none left in peak season (July)
#   stockout_cost_per_unit: what a missing unit costs if we end up without it (area closed,
#     stage or bar down, licence condition broken), applied to STOCKOUT_SHORT of the need
#   rel_sigma: forecast uncertainty floor (layout-based consumables are fairly certain)
#   department / category: for the budget proposal
STOCKOUT_SHORT = 0.25
LATE_COSTS: dict[str, dict] = {
    "item:fences": dict(rush_logistics_eur=1200, p_stockout=0.30, stockout_cost_per_unit=60,
                        department="producție", category="închiriere"),
    "item:toilets": dict(rush_logistics_eur=1500, p_stockout=0.25, stockout_cost_per_unit=150,
                         department="logistică", category="închiriere"),
    "item:generators": dict(rush_logistics_eur=2500, p_stockout=0.35,
                            stockout_cost_per_unit=4000, department="tehnic",
                            category="închiriere"),
    "item:security-crews": dict(rush_logistics_eur=1000, p_stockout=0.30,
                                stockout_cost_per_unit=2500, department="securitate",
                                category="servicii"),
    "item:ambulances": dict(rush_logistics_eur=800, p_stockout=0.20, stockout_cost_per_unit=3000,
                            department="medical", category="servicii"),
    "item:power-cables": dict(rush_logistics_eur=400, p_stockout=0.10, stockout_cost_per_unit=8,
                              department="tehnic", category="consumabile", rel_sigma=0.10),
    "item:extension-leads": dict(rush_logistics_eur=250, p_stockout=0.05,
                                 stockout_cost_per_unit=40, department="tehnic",
                                 category="consumabile", rel_sigma=0.20),
    "item:fiber-optic": dict(rush_logistics_eur=600, p_stockout=0.30, stockout_cost_per_unit=20,
                             department="tehnic", category="consumabile", rel_sigma=0.10),
    "item:signal-cables": dict(rush_logistics_eur=300, p_stockout=0.10, stockout_cost_per_unit=6,
                               department="tehnic", category="consumabile", rel_sigma=0.15),
    "item:cable-ties-plastic": dict(rush_logistics_eur=120, p_stockout=0.02,
                                    stockout_cost_per_unit=0.2, department="tehnic",
                                    category="consumabile", rel_sigma=0.25),
    "item:cable-ties-metal": dict(rush_logistics_eur=150, p_stockout=0.05,
                                  stockout_cost_per_unit=1.5, department="tehnic",
                                  category="consumabile", rel_sigma=0.25),
}

# sizing constants
FENCE_THRESHOLD = 0.8          # fence the part of a crowd above 80% of zone capacity
FENCE_PEOPLE_PER_M = 43        # 1 m of crowd-control barrier per 43 people above threshold (beyond layout barriers); tuned on the twin's occupancy
FENCE_KINDS = ("stage", "gate")
TOILET_PEOPLE_PER_UNIT = 100
GENERATOR_KW_PER_UNIT = 400.0  # 500 kVA at pf 0.8
GENERATOR_RESERVE = 1.2
SECURITY_PEOPLE_PER_CREW = 1000
AMBULANCE_PEOPLE_PER_UNIT = 10000


CROWD_FENCE_TYPES = ("crowd-barrier", "front-of-stage")


def planned_layout() -> dict:
    """What the twin's map already plans (asset:* features): crowd barriers per zone (m), toilet
    units, generator kVA. Empty when the map has no assets."""
    try:
        from ..mapdata import load_assets

        assets = load_assets()
    except Exception:
        assets = []
    fences: dict[str, float] = {}
    for a in assets:
        if a.get("asset_kind") == "fence" and a.get("fence_type") in CROWD_FENCE_TYPES:
            fences[a.get("zone")] = fences.get(a.get("zone"), 0.0) + float(a.get("length_m") or 0)
    return dict(
        fences_by_zone=fences,
        toilet_units=sum(int(a.get("units") or 0) for a in assets
                         if a.get("asset_kind") == "toilet_block"),
        generator_kva=sum(float(a.get("kva") or 0) for a in assets
                          if a.get("asset_kind") == "generator"),
    )


def fence_metres(peak_by_zone: dict[str, float], caps: dict[str, float],
                 existing: dict[str, float] | None = None) -> float:
    """Extra crowd-control barrier (m) beyond the barriers already in the layout."""
    existing = existing or {}
    return sum(max(0.0, (peak_by_zone[z] - FENCE_THRESHOLD * caps[z]) / FENCE_PEOPLE_PER_M
                   - existing.get(z, 0.0)) for z in peak_by_zone)


_CONS_CACHE: dict = {}


def consumable_kits() -> dict[str, dict]:
    """Per-zone kits and cable types for consumables (cached with the needs)."""
    consumable_needs()
    return _CONS_CACHE["kits"]


def consumable_needs() -> dict[str, float]:
    """Layout-based need for technical consumables (cached per map file)."""
    from ..config import MAP_PATH
    from ..mapdata import load_assets, load_map
    from .consumables import needs as _cneeds

    key = MAP_PATH.exists() and MAP_PATH.stat().st_mtime
    if _CONS_CACHE.get("key") != key:
        zones, _ = load_map()
        from .consumables import kits as _ckits

        assets = load_assets()
        _CONS_CACHE.update(key=key, needs=_cneeds(assets, zones), kits=_ckits(assets, zones))
    return dict(_CONS_CACHE["needs"])


def needs(peak_by_zone: dict[str, float], caps: dict[str, float], kinds: dict[str, str],
          peak_attendance: float, peak_kw: float,
          existing_fences: dict[str, float] | None = None) -> dict[str, float]:
    """Raw (unrounded) need per item from peak quantities.

    peak_by_zone: peak hourly people per zone; kinds: zone -> kind.
    """
    fz = {z: v for z, v in peak_by_zone.items() if kinds.get(z) in FENCE_KINDS}
    stage_crowd = sum(v for z, v in peak_by_zone.items() if kinds.get(z) == "stage")
    return {
        **consumable_needs(),
        "item:fences": fence_metres(fz, caps, existing_fences),
        "item:toilets": peak_attendance / TOILET_PEOPLE_PER_UNIT,
        "item:generators": peak_kw * GENERATOR_RESERVE / GENERATOR_KW_PER_UNIT,
        "item:security-crews": stage_crowd / SECURITY_PEOPLE_PER_CREW,
        "item:ambulances": peak_attendance / AMBULANCE_PEOPLE_PER_UNIT + 1,
    }


def price_multiplier(days_before: np.ndarray | float, flat_days: int,
                     emergency_mult: float) -> np.ndarray:
    """Price multiplier vs base for an order placed `days_before` the festival start."""
    d = np.asarray(days_before, dtype=float)
    ramp_top = 1.0 + 0.55 * (emergency_mult - 1.0)  # price just before the emergency week
    lin = 1.0 + (ramp_top - 1.0) * (flat_days - d) / max(1, flat_days - EMERGENCY_WINDOW)
    m = np.where(d >= flat_days, 1.0, lin)
    return np.where(d <= EMERGENCY_WINDOW, emergency_mult, m)


def _phi(z):
    return np.exp(-0.5 * z * z) / math.sqrt(2 * math.pi)


def _Phi(z):
    return 0.5 * (1 + np.vectorize(math.erf)(z / math.sqrt(2)))


def _z_of(p: np.ndarray) -> np.ndarray:
    """Inverse standard normal CDF (Acklam approximation), vectorised."""
    p = np.clip(np.asarray(p, dtype=float), 1e-6, 1 - 1e-6)
    a = [-3.969683028665376e01, 2.209460984245205e02, -2.759285104469687e02,
         1.383577518672690e02, -3.066479806614716e01, 2.506628277459239e00]
    b = [-5.447609879822406e01, 1.615858368580409e02, -1.556989798598866e02,
         6.680131188771972e01, -1.328068155288572e01]
    c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e00,
         -2.549671010139109e00, 4.374664141464968e00, 2.938163982698783e00]
    d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e00,
         3.754408661907416e00]
    out = np.empty_like(p)
    lo, hi = p < 0.02425, p > 1 - 0.02425
    mid = ~(lo | hi)
    q = np.sqrt(-2 * np.log(p[lo]))
    out[lo] = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / (
        (((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    q = p[mid] - 0.5
    r = q * q
    out[mid] = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (
        ((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    q = np.sqrt(-2 * np.log(1 - p[hi]))
    out[hi] = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / (
        (((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    return out


def _round_up(x: float, step: int) -> float:
    return float(math.ceil(max(0.0, x) / step) * step)


def _peaks(occ_df: pd.DataFrame, col: str) -> dict[str, float]:
    return occ_df.groupby("zone")[col].max().to_dict()


def _fmt_eur(x: float) -> str:
    return f"{x:,.0f}".replace(",", ".") + " EUR"


_RO_MONTHS = ["", "ianuarie", "februarie", "martie", "aprilie", "mai", "iunie", "iulie",
              "august", "septembrie", "octombrie", "noiembrie", "decembrie"]


def _fmt_date(d: dt.date) -> str:
    return f"{d.day} {_RO_MONTHS[d.month]}"


def recommend(occ_df: pd.DataFrame, power_df: pd.DataFrame | None, attendance_days: list[dict],
              as_of: dt.date, fest_start: dt.date, calib: dict | None = None,
              zones: dict | None = None, corrections: dict | None = None) -> list[dict]:
    """One recommendation per item. Returns payload dicts with an extra "entity" key.

    occ_df: occupancy rows [zone, time, ..., people, capacity, p10, p90]; zone kinds come from
    `zones` (mapdata.Zone) when given, otherwise from calib["zone_kinds"] or the zone id.
    power_df: [entity, time, kw, p90_kw] or None.
    """
    calib = calib or {}
    kinds = {}
    if zones:
        kinds = {z: zones[z].kind for z in zones}
    kinds = {**calib.get("zone_kinds", {}), **kinds}
    for z in occ_df["zone"].unique():
        kinds.setdefault(z, next((k for k in ("stage", "gate", "food", "camping", "path")
                                  if k in z), "other"))
    caps = occ_df.groupby("zone")["capacity"].max().astype(float).to_dict()
    peak50, peak90 = _peaks(occ_df, "people"), _peaks(occ_df, "p90")
    att50 = max((float(d["people"]) for d in attendance_days), default=0.0)
    att90 = max((float(d.get("p90", d["people"])) for d in attendance_days), default=att50)
    if power_df is not None and len(power_df):
        tot = power_df.groupby("time")[["kw", "p90_kw"]].sum()
        kw50, kw90 = float(tot["kw"].max()), float(tot["p90_kw"].max())
    else:
        kw50 = kw90 = 0.0
    layout = planned_layout()
    n50 = needs(peak50, caps, kinds, att50, kw50, layout["fences_by_zone"])
    n90 = needs(peak90, caps, kinds, att90, kw90, layout["fences_by_zone"])
    # post-event learning: shortage tickets from past editions scale the need (learning.py)
    corrections = corrections or {}
    for item, f in corrections.items():
        if item in n50:
            n50[item] *= f
            n90[item] *= f

    days_now = (fest_start - as_of).days
    cal_items = calib.get("procurement", {})
    out = []
    for item, rule in ITEM_RULES.items():
        rule = {**rule, **{k: v for k, v in cal_items.get(item, {}).items() if k in rule}}
        lc = LATE_COSTS.get(item, {})
        mu = n50[item]
        sigma0 = max((n90[item] - mu) / 1.2816, lc.get("rel_sigma", 0.03) * mu, 1e-6)
        if lc.get("rel_sigma"):
            n90[item] = max(n90[item], mu + 1.2816 * sigma0)
        base, ce_mult = rule["base_price"], rule["emergency_mult"]
        # effective unit cost of covering a shortfall at the last minute: emergency price, plus
        # rush logistics spread over the need, plus expected stock-out damage
        stockout_unit = lc.get("p_stockout", 0) * STOCKOUT_SHORT * lc.get(
            "stockout_cost_per_unit", 0)
        ce = base * ce_mult + lc.get("rush_logistics_eur", 0) / max(mu, 1.0) + stockout_unit
        last_feasible = fest_start - dt.timedelta(days=SETUP_DAYS + rule["lead_time_days"])
        n_cand = (last_feasible - as_of).days + 1
        q_late = _round_up(mu, rule["round_to"])
        breakdown = {
            "base_price_eur": round(q_late * base, 0),
            "rush_price_eur": round(q_late * base * (ce_mult - 1), 0),
            "rush_logistics_eur": round(float(lc.get("rush_logistics_eur", 0)), 0),
            "stockout_risk_eur": round(q_late * stockout_unit, 0),
        }
        late_cost = float(sum(breakdown.values()))
        meta = {"department": lc.get("department", "logistică"),
                "category": lc.get("category", "închiriere"), "label": rule["label"],
                "loss_breakdown": breakdown}
        if n_cand <= 0:  # too late for a normal order: everything is an emergency buy
            q = _round_up(mu + sigma0 * 1.2816, rule["round_to"])
            out.append(dict(entity=item, quantity=q, unit=rule["unit"],
                            order_by=as_of.isoformat(), cost_now_eur=round(q * ce, 0),
                            cost_late_eur=round(late_cost, 0), cost_at_order_by_eur=round(q * ce),
                            savings_eur=0.0, quantity_p90=_round_up(n90[item], rule["round_to"]),
                            lead_time_days=rule["lead_time_days"], **meta,
                            rationale=f"Prea târziu pentru o comandă normală la {rule['label']}: "
                                      f"cumpărare de urgență, {_fmt_eur(q * ce)}."))
            continue
        offs = np.arange(n_cand)
        days_before = days_now - offs
        c = base * price_multiplier(days_before, rule["flat_days"], ce_mult)
        sig = sigma0 * np.sqrt((days_before + FLOOR_DAYS) / (days_now + FLOOR_DAYS))
        cr = np.clip((ce - c) / ce, 1e-4, 1 - 1e-4)
        z = _z_of(cr)
        L = _phi(z) - z * (1 - _Phi(z))
        q = np.maximum(mu + z * sig, 0)
        cost = c * q + ce * sig * L
        best = int(np.flatnonzero(cost <= cost.min() * (1 + 1e-9))[-1])
        order_by = as_of + dt.timedelta(days=best)
        qty = _round_up(q[best], rule["round_to"])
        cost_by, cost_now = float(cost[best]), float(cost[0])
        savings = late_cost - cost_by
        rationale = (
            f"Necesar estimat {mu:.0f} {rule['unit']} (p90 {n90[item]:.0f}); comandă "
            f"{qty:.0f} {rule['unit']} până pe {_fmt_date(order_by)}: prețul e stabil până "
            f"cu {rule['flat_days']} zile înainte de festival, iar până atunci incertitudinea "
            f"scade cu {100 * (1 - sig[best] / sig[0]):.0f}%. Cumpărat în ultima săptămână "
            f"(preț de urgență x{ce_mult:.1f}, transport urgent, risc de stoc epuizat) ar "
            f"costa {_fmt_eur(late_cost)}, adică {_fmt_eur(savings)} în plus."
        )
        f = corrections.get(item, 1.0)
        if abs(f - 1.0) >= 0.02:
            rationale += (f" Corectat x{f:.2f} după tichetele de "
                          f"{'lipsă' if f > 1 else 'surplus'} de la ediția trecută.")
        meta["sizing_correction"] = round(f, 3)
        meta["need_p50"] = round(mu, 1)
        if meta["category"] == "consumabile" and item in consumable_kits():
            kit = consumable_kits()[item]
            tot = sum(kit["by_zone"].values()) or 1.0
            scale = qty / tot  # kits add up to the recommended quantity
            meta["kit_by_zone"] = {z: _round_up(q * scale, max(1, rule["round_to"] // 10))
                                   for z, q in kit["by_zone"].items() if q * scale >= 1}
            if "by_type" in kit:
                meta["by_type"] = {t: _round_up(q * scale, 10) for t, q in kit["by_type"].items()}
            top = list(meta["kit_by_zone"].items())[:2]
            rationale += " Kit pe zone: " + ", ".join(
                f"{z.split(':', 1)[1]} {q:,.0f} {rule['unit']}".replace(",", ".") for z, q in top)
            if "by_type" in meta:
                rationale += " (" + ", ".join(f"{t}: {q:,.0f} m".replace(",", ".")
                                              for t, q in meta["by_type"].items()) + ")"
            rationale += "."
        if meta["category"] == "consumabile":
            rationale += " Dimensionat din planul hărții (generatoare, tablouri, standuri, " \
                         "camere, ecrane), plus pierderile zilnice din cele 5 zile."
        if item == "item:fences" and layout["fences_by_zone"]:
            rationale += (f" Peste cei {sum(layout['fences_by_zone'].values()):.0f} m de bariere "
                          "deja în planul hărții.")
        elif item == "item:toilets" and layout["toilet_units"]:
            rationale += f" Planul hărții are acum {layout['toilet_units']} cabine."
        elif item == "item:generators" and layout["generator_kva"]:
            rationale += f" Planul hărții are {layout['generator_kva']:.0f} kVA instalați."
        out.append(dict(
            entity=item, quantity=qty, unit=rule["unit"], order_by=order_by.isoformat(),
            cost_now_eur=round(cost_now, 0), cost_late_eur=round(late_cost, 0),
            cost_at_order_by_eur=round(cost_by, 0), savings_eur=round(savings, 0),
            quantity_p90=_round_up(n90[item], rule["round_to"]),
            lead_time_days=int(rule["lead_time_days"]), rationale=rationale, **meta,
        ))
    return out
