"""zone.staffing: how many people we need, per zone and hour, by role. Pure function.

Two terms, both explainable:

1. **Presence by ratio** (the crowd itself needs people around it). Planning ratios per zone kind,
   from common event-safety practice (stewards per crowd, first aiders per 1000, info at gates,
   cleaning at food), scaled up with occupancy over capacity and with risk:
       security  = people / SEC_RATIO[kind] * (1 + 1.5 * max(0, occ - 0.8)) * (1 + risk)
       medical   = people / 1000 * MED_PER_1000[kind] * (1 + risk)
       info      = people / INFO_RATIO[kind]
       cleaning  = people / CLEAN_RATIO[kind]
2. **Responders for the task load** (what the field actually asks for):
       responders = lambda(zone, hour) * minutes_per_task / 60 * TASK_TEAM
   lambda = expected incidents/tasks per hour (from zone.risk, already adjusted by field
   feedback); minutes_per_task = median resolution time from closed tasks (FieldStats), shrunk
   toward a prior. So every closed ticket changes this forecast.

p90 uses occupancy p90. Savings versus flat staffing (everyone everywhere for all open hours) are
computed in `staffing_summary`.
"""

from __future__ import annotations

import math

import pandas as pd

# people per steward/guard (lower = more staff)
SEC_RATIO = {"stage": 250, "gate": 150, "vip": 150, "bar": 300, "food": 400, "plaza": 400,
             "path": 600, "camping": 500, "leisure": 400, "beach": 500, "parking": 800,
             "transport": 400, "backstage": 200, "medical": 400, "sponsor": 500}
MED_PER_1000 = {"stage": 2.0, "gate": 1.0, "camping": 1.0, "beach": 1.5, "plaza": 1.0,
                "medical": 0.0}
INFO_RATIO = {"gate": 600, "plaza": 1500, "transport": 800, "parking": 1500, "camping": 1500}
CLEAN_RATIO = {"food": 400, "bar": 400, "plaza": 1500, "camping": 1200, "stage": 3000,
               "path": 3000, "beach": 2500, "leisure": 2000}
MIN_STAFF = {"stage": 4, "gate": 3, "medical": 2, "camping": 2}  # when anyone is there
TASK_TEAM = 2  # people per task (responders go in pairs)
# hourly cost (EUR) per role, for the savings estimate
COST_PER_H = {"security": 18.0, "medical": 35.0, "info": 10.0, "cleaning": 12.0,
              "responders": 18.0}
ROLES = list(COST_PER_H)


def zone_staffing(occ_df: pd.DataFrame, zones: dict, risk_df: pd.DataFrame | None = None,
                  stats=None) -> pd.DataFrame:
    """[entity, time, staff_needed, p90_staff_needed, by_role, reasons] per zone-hour."""
    risk = {}
    if risk_df is not None and len(risk_df):
        lam = risk_df["lam"] if "lam" in risk_df else -(1 - risk_df["score"].clip(
            upper=0.999999)).map(math.log)
        risk = {(e, t): (float(s), float(lv)) for e, t, s, lv in
                zip(risk_df["entity"], risk_df["time"], risk_df["score"], lam)}
    mpt = stats.mean_minutes() if stats is not None else 30.0
    out = []
    for r in occ_df.itertuples(index=False):
        z = zones.get(r.zone)
        kind = getattr(z, "kind", "path") if z else "path"
        score, lam = risk.get((r.zone, r.time), (0.0, 0.0))

        def need(people: float) -> dict:
            if people < 1:
                return {k: 0 for k in ROLES}
            occ = people / max(float(r.capacity), 1.0)
            crowd = 1 + 1.5 * max(0.0, occ - 0.8)
            roles = {
                "security": people / SEC_RATIO.get(kind, 500) * crowd * (1 + score),
                "medical": people / 1000 * MED_PER_1000.get(kind, 0.5) * (1 + score),
                "info": people / INFO_RATIO[kind] if kind in INFO_RATIO else 0.0,
                "cleaning": people / CLEAN_RATIO[kind] if kind in CLEAN_RATIO else 0.0,
                "responders": lam * mpt / 60 * TASK_TEAM,
            }
            roles = {k: math.ceil(v - 1e-9) for k, v in roles.items()}
            floor = MIN_STAFF.get(kind, 0)
            if sum(roles.values()) < floor:
                roles["security"] += floor - sum(roles.values())
            return roles

        p50, p90 = need(float(r.people)), need(float(r.p90))
        reasons = []
        occ = r.people / max(float(r.capacity), 1.0)
        if occ > 0.9:
            reasons.append(f"ocupare {occ:.0%} din capacitate")
        if score >= 0.5:
            reasons.append(f"risc {score:.2f}")
        if p50["responders"]:
            reasons.append(f"~{lam:.1f} tichete/h × {mpt:.0f} min")
        out.append((r.zone, r.time, sum(p50.values()), sum(p90.values()), p50, reasons))
    return pd.DataFrame(out, columns=["entity", "time", "staff_needed", "p90_staff_needed",
                                      "by_role", "reasons"])


def staffing_summary(st_df: pd.DataFrame) -> dict:
    """Staff-hours forecast vs flat staffing (each zone staffed at its daily peak for all its
    active hours), and the cost difference. Hours outside a zone's active window are left out
    of both, so the saving comes only from following the curve inside the day."""
    if not len(st_df):
        return {}
    roles = pd.DataFrame(list(st_df["by_role"]))
    roles["entity"] = st_df["entity"].values
    roles["time"] = st_df["time"].values
    roles["day"] = roles["time"].str[:10]
    # active hours of a zone = hours with at least 25% of that zone's daily peak staff
    roles["total"] = st_df["staff_needed"].values
    peak = roles.groupby(["entity", "day"])["total"].transform("max")
    open_ = (roles["total"] > 0) & (roles["total"] >= 0.25 * peak)
    fc_hours = {k: float(roles.loc[open_, k].sum()) for k in ROLES}
    flat_hours = {}
    for k in ROLES:
        per_zone = roles[open_].groupby(["entity", "day"])[k].agg(["max", "size"])
        flat_hours[k] = float((per_zone["max"] * per_zone["size"]).sum())
    fc_cost = sum(fc_hours[k] * COST_PER_H[k] for k in ROLES)
    flat_cost = sum(flat_hours[k] * COST_PER_H[k] for k in ROLES)
    by_hour = st_df.groupby("time")["staff_needed"].sum()
    return {
        "staff_hours": round(sum(fc_hours.values())),
        "flat_staff_hours": round(sum(flat_hours.values())),
        "peak_staff": int(by_hour.max()),
        "peak_time": str(by_hour.idxmax()),
        "by_role_hours": {k: round(v) for k, v in fc_hours.items()},
        "cost_eur": round(fc_cost),
        "flat_cost_eur": round(flat_cost),
        "savings_eur": round(flat_cost - fc_cost),
    }
