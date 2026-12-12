"""Scenario orchestration: sales forecast -> attendance -> (twin occupancy | fallback) -> derived
layers -> scenario.completed. Pure computation is in sales_model.py and derived/*; this module only
wires them, builds envelopes and keeps per-scenario state for GET /scenarios/{id}.
"""

from __future__ import annotations

import datetime as dt
import logging
import threading
import time
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from . import calibrate
from .bus import TwinPublisher, new_event, ulid
from .config import (
    ARTIFACTS_DIR,
    AS_OF,
    CURRENT_YEAR,
    EDITIONS,
    FESTIVAL_ENTITY,
    LOCAL_TZ,
    TICKET_TYPES,
    iso_utc,
)
from .derived import food, occupancy_fallback, power, procurement, risk, sponsor, weather
from .derived.budget import budget_proposal
from .derived.field_risk import adjust_risk
from .derived.staffing import staffing_summary, zone_staffing
from . import learning
from .feedback import FieldStore
from .mapdata import load_lineup_2027, load_map

log = logging.getLogger("octa.models.scenario")

ED = EDITIONS[CURRENT_YEAR]

# ----------------------------------------------------------------------------- input normalization

_KIND_ALIASES = {
    "1+1": "1+1", "bogo": "1+1", "one-plus-one": "1+1", "2for1": "1+1",
    "discount": "discount", "percent": "discount", "percentage": "discount", "reducere": "discount",
    "fixed_price": "fixed_price", "fixed": "fixed_price", "pret-fix": "fixed_price",
    "flash": "flash", "flash_sale": "flash",
}
_TYPE_ALIASES = {
    "pass": "pass", "abonament": "pass", "full": "pass", "festival": "pass",
    "vip": "vip",
    "wed": "day-wed", "wednesday": "day-wed", "miercuri": "day-wed",
    "thu": "day-thu", "thursday": "day-thu", "joi": "day-thu",
    "fri": "day-fri", "friday": "day-fri", "vineri": "day-fri",
    "sat": "day-sat", "saturday": "day-sat", "sambata": "day-sat", "sâmbătă": "day-sat",
    "sun": "day-sun", "sunday": "day-sun", "duminica": "day-sun", "duminică": "day-sun",
    "day": "day-*", "day-*": "day-*", "zi": "day-*",
}


def normalize_ticket_types(types: list[str] | None) -> list[str]:
    out: list[str] = []
    for t in types or []:
        k = str(t).strip().lower()
        if k in TICKET_TYPES:
            out.append(k)
            continue
        k = k.removeprefix("day-").removeprefix("day_")
        v = _TYPE_ALIASES.get(k)
        if v == "day-*":
            out += [x for x in TICKET_TYPES if x.startswith("day-")]
        elif v:
            out.append(v)
    return sorted(set(out)) or list(TICKET_TYPES)


def normalize_campaign(c: dict) -> dict:
    kind = _KIND_ALIASES.get(str(c.get("kind", "discount")).lower(), "discount")
    out = {
        "kind": kind,
        "start": str(c["start"])[:10],
        "end": str(c.get("end") or c["start"])[:10],
        "ticket_types": normalize_ticket_types(c.get("ticket_types")),
    }
    if kind == "1+1":
        out["discount_pct"] = 50.0
    elif c.get("discount_pct") is not None:
        out["discount_pct"] = float(c["discount_pct"])
    elif kind in ("discount", "flash"):
        out["discount_pct"] = 20.0
    if c.get("price_eur") is not None:
        out["price_eur"] = float(c["price_eur"])
    return out


# ----------------------------------------------------------------------------- helpers


def occupancy_events_to_df(events: list[dict]) -> pd.DataFrame:
    """zone.forecast.occupancy envelopes -> occ_df used by derived/*. Tolerant reader."""
    rows = []
    for ev in events:
        try:
            p = ev.get("payload") or {}
            t = dt.datetime.fromisoformat(str(ev["time"]).replace("Z", "+00:00"))
            loc = t.astimezone(LOCAL_TZ)
            night = loc.date() if loc.hour >= 6 else loc.date() - dt.timedelta(days=1)
            day_index = (night - ED.fest_start).days
            if not 0 <= day_index < 5:
                continue
            people = float(p.get("people", 0))
            rows.append({
                "zone": ev["entity"],
                "time": iso_utc(t),
                "date": night.isoformat(),
                "day_index": day_index,
                "hour": loc.hour,
                "people": people,
                "capacity": float(p.get("capacity") or 0),
                "p10": float(p.get("p10", people)),
                "p90": float(p.get("p90", people)),
                **({"density": float(p["density"])} if p.get("density") is not None else {}),
            })
        except Exception:
            continue
    cols = ["zone", "time", "date", "day_index", "hour", "people", "capacity", "p10", "p90"]
    if any("density" in r for r in rows):
        cols.append("density")
    df = pd.DataFrame(rows, columns=cols)
    # last value wins per (zone, time)
    return df.drop_duplicates(["zone", "time"], keep="last").reset_index(drop=True)


def _rows_to_events(df: pd.DataFrame, type_: str, scenario: str,
                    fields: list[str]) -> list[dict]:
    evs = []
    for r in df.itertuples(index=False):
        d = r._asdict()
        payload = {}
        for f in fields:
            v = d[f]
            if isinstance(v, (np.floating, float)):
                v = round(float(v), 2)
            elif isinstance(v, np.integer):
                v = int(v)
            elif isinstance(v, np.ndarray):
                v = v.tolist()
            payload[f] = v
        evs.append(new_event(type_, d["entity"], payload, scenario=scenario, time=d["time"]))
    return evs


def _jsonable(x: Any) -> Any:
    if isinstance(x, dict):
        return {k: _jsonable(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_jsonable(v) for v in x]
    if isinstance(x, np.ndarray):
        return x.tolist()
    if isinstance(x, np.integer):
        return int(x)
    if isinstance(x, np.floating):
        return float(x)
    if isinstance(x, (dt.date, dt.datetime)):
        return x.isoformat()
    return x


# ----------------------------------------------------------------------------- state


@dataclass
class ScenarioState:
    id: str
    request: dict
    created_at: float = field(default_factory=time.time)
    status: str = "running"  # running -> waiting_occupancy -> completed | failed
    sales: dict | None = None
    summary: dict | None = None
    occupancy_source: str | None = None
    error: str | None = None
    layers: dict[str, pd.DataFrame] = field(default_factory=dict)
    budget: dict | None = None
    recs: list | None = None


class Engine:
    """Holds loaded models + calibration and runs scenarios. Thread-safe enough for a demo."""

    def __init__(self, publisher: TwinPublisher | None = None, as_of: dt.date = AS_OF):
        from .sales_model import SalesForecaster

        self.forecaster = SalesForecaster.load(ARTIFACTS_DIR)
        self.calib = calibrate.load(ARTIFACTS_DIR / "derived_calib.json")
        self.zones, self.sponsors = load_map()
        self.lineup = load_lineup_2027()
        self.weather = weather.forecast_weather(self.calib, ED.fest_days)
        self.publisher = publisher or TwinPublisher()
        self.as_of = as_of
        self.scenarios: dict[str, ScenarioState] = {}
        self.lock = threading.Lock()
        self.field = FieldStore()

    # -- step 1: sales + attendance
    def run_sales(self, scenario_id: str | None, campaigns: list[dict] | None = None,
                  announcements: list[dict] | None = None,
                  lineup_changes: list[dict] | None = None) -> ScenarioState:
        sid = scenario_id or f"scn-{ulid()}"
        req = {"campaigns": [normalize_campaign(c) for c in campaigns or []],
               "announcements": list(announcements or []),
               "lineup_changes": list(lineup_changes or [])}
        st = ScenarioState(sid, req)
        with self.lock:
            self.scenarios[sid] = st
        t0 = time.perf_counter()
        res = self.forecaster.forecast(CURRENT_YEAR, extra_campaigns=req["campaigns"],
                                       extra_announcements=req["announcements"],
                                       observed_until=self.as_of)
        st.sales = res
        log.info("scenario %s sales forecast in %.2fs", sid, time.perf_counter() - t0)
        sales_payload = {k: res[k] for k in ("curve", "revenue_eur", "revenue_p10_eur",
                                              "revenue_p90_eur", "tickets_total", "by_type",
                                              "observed_until") if k in res}
        att_payload = {"days": res["attendance_days"], "observed_until": res.get("observed_until")}
        evs = [
            new_event("sales.forecast", FESTIVAL_ENTITY, _jsonable(sales_payload), scenario=sid,
                      time=iso_utc(self.as_of)),
            new_event("attendance.forecast", FESTIVAL_ENTITY, _jsonable(att_payload),
                      scenario=sid, time=iso_utc(ED.fest_start)),
        ]
        self.publisher.publish(evs)
        st.status = "waiting_occupancy"
        return st

    def fallback_occupancy(self, st: ScenarioState) -> pd.DataFrame:
        return occupancy_fallback.fallback_occupancy(st.sales["attendance_days"], self.calib,
                                                     self.zones, self.lineup)

    # -- step 2: derived layers on occupancy
    def run_derived(self, sid: str, occ_df: pd.DataFrame, source: str) -> dict:
        st = self.scenarios.get(sid)
        if st is None:  # occupancy for a scenario we did not start (e.g. after restart)
            st = ScenarioState(sid, {})
            st.sales = self.forecaster.forecast(CURRENT_YEAR, observed_until=self.as_of)
            self.scenarios[sid] = st
        if st.status == "completed" and st.occupancy_source == "twin" and source != "twin":
            return st.summary or {}
        t0 = time.perf_counter()
        changes = {(int(c.get("day_index", 3)), str(c.get("stage", "zone:main-stage")))
                   for c in st.request.get("lineup_changes", [])}
        pw = power.zone_power(occ_df, self.calib, self.zones, self.lineup)
        fd = food.food_demand(occ_df, self.calib, self.zones, self.weather)
        sp = sponsor.sponsor_traffic(occ_df, self.calib, self.zones, self.sponsors)
        rk = risk.zone_risk(occ_df, self.calib, self.zones, self.lineup, self.weather,
                            changes or None)
        fstats = self.field.stats()
        rk = adjust_risk(rk, fstats)  # closed tasks from the field update the risk per zone
        stf = zone_staffing(occ_df, self.zones, rk, fstats)
        corr = learning.load_corrections().get("factors", {})
        recs = procurement.recommend(occ_df, pw, st.sales["attendance_days"], self.as_of,
                                     ED.fest_start, self.calib, self.zones, corr)
        st.recs = recs
        evs = (
            _rows_to_events(pw, "zone.power", sid, ["kw", "p90_kw"])
            + _rows_to_events(fd, "zone.food_demand", sid,
                              ["portions_per_hour", "p90_portions_per_hour"])
            + _rows_to_events(sp, "sponsor.traffic", sid,
                              ["passersby_per_hour", "p90_passersby_per_hour"])
            + _rows_to_events(rk, "zone.risk", sid, ["score", "reasons"])
            + _rows_to_events(stf, "zone.staffing", sid,
                              ["staff_needed", "p90_staff_needed", "by_role", "reasons"])
        )
        now = iso_utc(dt.datetime.now(dt.timezone.utc))
        for r in recs:
            payload = {k: v for k, v in r.items() if k != "entity"}
            evs.append(new_event("procurement.recommendation", r["entity"], _jsonable(payload),
                                 scenario=sid, time=now))
        st.layers = {"power": pw, "food": fd, "sponsor": sp, "risk": rk.drop(columns="lam"),
                     "staffing": stf, "occupancy": occ_df}
        st.occupancy_source = source
        summary = self.summarize(st, pw, rk, recs)
        summary["staffing"] = staffing_summary(stf)
        summary["field_feedback"] = {"closed_tasks": fstats.n,
                                     "tasks_by_zone": fstats.by_zone,
                                     "minutes_per_task": round(fstats.mean_minutes(), 1)}
        budget = budget_proposal(recs, summary["staffing"], procurement.ITEM_RULES, self.as_of)
        st.budget = budget
        evs.append(new_event("budget.proposal", FESTIVAL_ENTITY, _jsonable(budget),
                             scenario=sid, time=now))
        summary["sizing_corrections"] = {k: round(v, 3) for k, v in corr.items()}
        summary["budget"] = {k: budget[k] for k in ("total_eur", "contingency_eur",
                                                     "total_if_late_eur", "savings_eur",
                                                     "next_approval_by")}
        evs.append(new_event("scenario.completed", FESTIVAL_ENTITY,
                             {"scenario": sid, "summary": _jsonable(summary)}, scenario=sid,
                             time=now))
        self.publisher.publish(evs)
        st.summary = summary
        st.status = "completed"
        log.info("scenario %s derived layers (%s occupancy, %d events) in %.2fs", sid, source,
                 len(evs), time.perf_counter() - t0)
        return summary

    def summarize(self, st: ScenarioState, pw: pd.DataFrame, rk: pd.DataFrame,
                  recs: list[dict]) -> dict:
        s = st.sales
        base = self.scenarios.get("baseline")
        base_sales = base.sales if base and base.sales else None
        tot_kw = pw.groupby("time")["kw"].sum() if len(pw) else pd.Series(dtype=float)
        top = rk.sort_values("score", ascending=False).head(1)
        out = {
            "revenue_eur": round(float(s["revenue_eur"]), 0),
            "revenue_p10_eur": round(float(s.get("revenue_p10_eur", s["revenue_eur"])), 0),
            "revenue_p90_eur": round(float(s.get("revenue_p90_eur", s["revenue_eur"])), 0),
            "tickets": int(s["tickets_total"]),
            "delta_revenue_eur": round(float(s["revenue_eur"] - base_sales["revenue_eur"]), 0)
            if base_sales else 0.0,
            "delta_tickets": int(s["tickets_total"] - base_sales["tickets_total"])
            if base_sales else 0,
            "attendance": [{"date": d["date"], "people": d["people"]}
                           for d in s["attendance_days"]],
            "peak_attendance": int(max(d["people"] for d in s["attendance_days"])),
            "peak_power_kw": round(float(tot_kw.max()), 0) if len(tot_kw) else 0.0,
            "peak_power_time": str(tot_kw.idxmax()) if len(tot_kw) else None,
            "max_risk": {"zone": top.iloc[0]["entity"], "time": top.iloc[0]["time"],
                         "score": round(float(top.iloc[0]["score"]), 2),
                         "reasons": list(top.iloc[0]["reasons"])} if len(top) else None,
            "procurement": [{"item": r["entity"], "quantity": r["quantity"],
                             "unit": r.get("unit"), "order_by": r["order_by"],
                             "savings_eur": r.get("savings_eur"),
                             "sizing_correction": r.get("sizing_correction", 1.0),
                             "rationale": r.get("rationale")} for r in recs],
            "occupancy_source": st.occupancy_source,
        }
        return out

    def refresh_from_field(self) -> list[str]:
        """Recompute derived layers of every completed scenario with the latest field data."""
        done = []
        for st in list(self.scenarios.values()):
            occ = st.layers.get("occupancy")
            if st.status == "completed" and occ is not None and len(occ):
                self.run_derived(st.id, occ, st.occupancy_source or "fallback")
                done.append(st.id)
        return done

    def learning_inputs(self) -> tuple[dict, dict, dict, dict, dict]:
        """(base_need, ordered, unit_price, emergency_mult, predicted) from the baseline
        recommendation. base_need removes the current correction (raw rules, p50)."""
        st = self.scenarios.get("baseline")
        if st is None or not st.recs:
            st = self.run_full_sync("baseline")
        corr = learning.load_corrections().get("factors", {})
        ordered = {r["entity"]: float(r["quantity"]) for r in st.recs}
        predicted = {r["entity"]: float(r.get("need_p50") or r["quantity"]) for r in st.recs}
        base = {i: q / corr.get(i, 1.0) for i, q in predicted.items()}
        price = {r["entity"]: float(r["loss_breakdown"]["base_price_eur"]) / max(float(r["quantity"]), 1)
                 for r in st.recs}
        mult = {i: procurement.ITEM_RULES[i]["emergency_mult"] for i in ordered}
        return base, ordered, price, mult, predicted

    def run_full_sync(self, scenario_id: str | None = None, **kw) -> ScenarioState:
        """Sales + fallback occupancy + derived, synchronously (CLI / tests / no twin)."""
        st = self.run_sales(scenario_id, **kw)
        self.run_derived(st.id, self.fallback_occupancy(st), "fallback")
        return st

    def describe(self, sid: str) -> dict | None:
        st = self.scenarios.get(sid)
        if not st:
            return None
        base = self.scenarios.get("baseline")
        s = st.sales or {}
        out = {
            "scenario_id": st.id,
            "status": st.status,
            "request": st.request,
            "occupancy_source": st.occupancy_source,
            "revenue_eur": s.get("revenue_eur"),
            "revenue_p10_eur": s.get("revenue_p10_eur"),
            "revenue_p90_eur": s.get("revenue_p90_eur"),
            "tickets": s.get("tickets_total"),
            "by_type": s.get("by_type"),
            "attendance_days": s.get("attendance_days"),
            "summary": st.summary,
            "error": st.error,
        }
        if base and base.sales and s:
            out["delta_vs_baseline"] = {
                "revenue_eur": round(s["revenue_eur"] - base.sales["revenue_eur"], 0),
                "tickets": int(s["tickets_total"] - base.sales["tickets_total"]),
                "by_type": {k: int(v - base.sales["by_type"].get(k, 0))
                            for k, v in (s.get("by_type") or {}).items()},
                "attendance": [
                    {"date": a["date"], "people": int(a["people"] - b["people"])}
                    for a, b in zip(s["attendance_days"], base.sales["attendance_days"])
                ],
            }
        return _jsonable(out)
