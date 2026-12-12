"""Synthetic on-site history: occupancy, weather, power, food, incidents, procurement.

Deterministic given (attendance_daily, seed). The ground-truth mechanisms below are what
calibrate.py is supposed to recover; see data/history/README.onsite.md.
"""

from __future__ import annotations

import datetime as dt
import math

import numpy as np
import pandas as pd

from .config import EDITIONS, HISTORY_DIR, HISTORY_YEARS, ITEMS, SEED, iso_utc, local_hour_to_utc
from .derived import procurement as proc
from .mapdata import STAGE_ALIAS, concert_at, generate_lineup, load_map

NIGHT_ORDER = list(range(6, 24)) + list(range(0, 6))  # hours of one festival night, in order

# Share of the day's attendance that is inside the festival area at each local hour.
PRESENCE = {6: .01, 7: .01, 8: .01, 9: .01, 10: .015, 11: .02, 12: .04, 13: .07, 14: .11,
            15: .16, 16: .24, 17: .34, 18: .46, 19: .59, 20: .73, 21: .86, 22: .95, 23: .96,
            0: .86, 1: .62, 2: .40, 3: .22, 4: .10, 5: .04}

# ---- ground truth used by the generator (calibration must recover these) ----
# Allocation: each zone attracts people in proportion to capacity x attraction(kind, hour).
STAGE_PULL = 4.5          # attraction of a stage = exp(STAGE_PULL * (popularity - 1)) when playing
STAGE_IDLE_W = 0.02       # attraction of a stage between acts
PIT_BOOST = 1.10          # stage-front pit (golden circle) fills faster than its parent lawn
OTHER_W = {"food": 0.38, "bar": 0.35, "path": 0.10, "plaza": 0.12, "leisure": 0.35,
           "beach": 0.30, "vip": 0.60, "backstage": 0.10, "medical": 0.04, "parking": 0.02,
           "sponsor": 0.30}
GATE_FLOW_W = 0.36        # gate / transport attraction per unit of |dPresence| (x10)
MEAL = {12: 1.3, 13: 1.6, 14: 1.4, 15: 1.0, 16: 0.9, 17: 1.1, 18: 1.5, 19: 1.8, 20: 1.6,
        21: 1.2, 22: 0.9, 23: 0.8, 0: 0.9, 1: 1.0, 2: 0.8, 3: 0.6}
DAYTIME = {h: (1.6 if 12 <= h <= 19 else 0.5) for h in range(24)}  # beach / leisure

POWER_BASE = {"stage": 110, "gate": 15, "food": 70, "bar": 55, "camping": 45, "backstage": 60,
              "medical": 12, "path": 6, "vip": 40, "leisure": 60, "plaza": 20, "beach": 10,
              "parking": 8, "transport": 12}
POWER_PER_PERSON = {"stage": 0.012, "gate": 0.006, "food": 0.05, "bar": 0.04, "camping": 0.02,
                    "backstage": 0.12, "medical": 0.06, "path": 0.002, "vip": 0.08,
                    "leisure": 0.03, "plaza": 0.004, "beach": 0.002, "transport": 0.004}
POWER_NIGHT_LIGHT = {"path": 25, "camping": 20, "gate": 10, "stage": 40, "plaza": 15,
                     "parking": 15, "beach": 10, "transport": 10}
# concert kW = stage structure PA power (twin assets) or a default, x (0.6 + 0.4 * popularity)
CONCERT_KW = {"zone:main-stage": 950, "zone:arena": 480, "zone:essence-stage": 420,
              "zone:hype-stage": 560, "zone:beach-stage": 260}

FOOD_RATE = {"food": 0.55, "bar": 0.75}  # portions per person-hour at MEAL == 1, 25C
FOOD_TEMP_COEF = 0.025                    # +2.5% per degree above 25C

# incidents: log lambda = b0 + b1*log1p(people/1000) + b2*occ_excess + b3*heat
#                         + b4*headliner + b5*night
INC_BETA = dict(b0=-4.6, b1=0.8, b2=4.0, b3=0.22, b4=0.55, b5=0.3)
OCC_THRESHOLD = 0.8
HEAT_THRESHOLD = 28.0
ATTENDANCE_INFLATION = 0.05  # yearly price inflation for procurement


def _is_night(h: int) -> bool:
    return h >= 22 or h < 5


def _rng(seed: int, *keys: int) -> np.random.Generator:
    return np.random.default_rng([seed, *keys])


def _attraction(z, h: int, p: float, prev_p: float, day_index: int, lineup) -> float:
    k = z.kind
    if k == "stage":
        s = concert_at(lineup, day_index, h, z.id)
        a = math.exp(STAGE_PULL * (s.popularity - 1.0)) if s else STAGE_IDLE_W
        return a * (PIT_BOOST if z.parent else 1.0)
    if k in ("gate", "transport"):
        return 0.01 + GATE_FLOW_W * 10 * abs(p - prev_p)
    if k == "food":
        return OTHER_W["food"] * MEAL.get(h, 0.5)
    if k == "bar":
        return OTHER_W["bar"] * (1.4 if _is_night(h) else 0.7)
    if k in ("beach", "leisure"):
        return OTHER_W[k] * DAYTIME[h]
    return OTHER_W.get(k, 0.1)


def simulate_occupancy(people: float, day_index: int, lineup, zones, rng=None) -> dict:
    """{hour: {zone: people}} for one festival day. rng=None -> noiseless expectation.
    People on site are shared between zones in proportion to capacity x attraction."""
    out = {}
    prev_p = PRESENCE[5]
    for h in NIGHT_ORDER:
        p = PRESENCE[h]
        on_site = people * p
        w = {zid: z.capacity * _attraction(z, h, p, prev_p, day_index, lineup)
             for zid, z in zones.items() if z.kind != "camping"}
        tot = sum(w.values()) or 1.0
        row = {zid: on_site * wi / tot for zid, wi in w.items()}
        for zid, z in zones.items():
            if z.kind == "camping":
                row[zid] = z.capacity * (0.95 - 0.7 * p)
        if rng is not None:
            row = {zid: v * float(rng.lognormal(0, 0.05)) for zid, v in row.items()}
        out[h] = row
        prev_p = p
    return out


def _temps(rng: np.random.Generator) -> np.ndarray:
    """24 hourly temps (index = local hour of the night's clock) for one day."""
    base = rng.normal(26.0, 2.2)
    if rng.random() < 0.3:  # heat wave day
        base += rng.uniform(2.0, 4.0)
    h = np.arange(24)
    t = base + 5.0 * np.cos(2 * np.pi * (h - 15) / 24)
    return t + rng.normal(0, 0.4, 24)


def generate_onsite(attendance_daily: pd.DataFrame, seed: int = SEED, out_dir=HISTORY_DIR,
                    write: bool = True) -> dict[str, pd.DataFrame]:
    zones, _sponsors = load_map()
    occ_rows, wx_rows, pw_rows, food_rows, inc_rows = [], [], [], [], []
    peaks_per_edition: dict[int, dict] = {}
    for year in HISTORY_YEARS:
        ed = EDITIONS[year]
        lineup = generate_lineup(year)
        att = attendance_daily[attendance_daily["edition"] == year].sort_values("day_index")
        peak_zone: dict[str, float] = {}
        peak_kw = 0.0
        for _, r in att.iterrows():
            d = int(r["day_index"])
            date = ed.fest_days[d]
            rng = _rng(seed, year, d)
            temps = _temps(rng)
            occ = simulate_occupancy(float(r["people"]), d, lineup, zones, rng)
            for h in NIGHT_ORDER:
                t_iso = iso_utc(local_hour_to_utc(date, h))
                temp = float(temps[h])
                common = dict(edition=year, date=date.isoformat(), day_index=d, hour=h,
                              time=t_iso)
                wx_rows.append({**common, "temp_c": round(temp, 1)})
                hour_kw = 0.0
                for zid, z in zones.items():
                    ppl = occ[h][zid]
                    occ_rows.append({**common, "hour_utc": int(t_iso[11:13]), "zone": zid,
                                     "people": int(round(ppl)), "capacity": z.capacity})
                    peak_zone[zid] = max(peak_zone.get(zid, 0.0), ppl)
                    # power
                    k = z.kind
                    kw = POWER_BASE.get(k, 10) + POWER_PER_PERSON.get(k, 0.005) * ppl
                    if _is_night(h) or h >= 21:
                        kw += POWER_NIGHT_LIGHT.get(k, 0)
                    s = concert_at(lineup, d, h, zid) if k == "stage" else None
                    if s:
                        kw += CONCERT_KW.get(STAGE_ALIAS.get(zid, zid), 200) * (
                            0.15 if zid in STAGE_ALIAS else 1.0) * (0.6 + 0.4 * s.popularity)
                    kw *= float(rng.lognormal(0, 0.04))
                    hour_kw += kw
                    pw_rows.append({**common, "zone": zid, "kw": round(kw, 1)})
                    # food
                    if k in FOOD_RATE:
                        rate = FOOD_RATE[k] * MEAL.get(h, 0.5) * (
                            1 + FOOD_TEMP_COEF * (temp - 25))
                        portions = rng.poisson(max(0.0, rate * ppl))
                        food_rows.append({**common, "zone": zid, "portions": int(portions)})
                    # incidents
                    occ_ratio = ppl / max(z.capacity, 1)
                    head = bool(s and s.headliner)
                    b = INC_BETA
                    lam = math.exp(b["b0"] + b["b1"] * math.log1p(ppl / 1000)
                                   + b["b2"] * max(0.0, occ_ratio - OCC_THRESHOLD)
                                   + b["b3"] * max(0.0, temp - HEAT_THRESHOLD)
                                   + b["b4"] * head + b["b5"] * _is_night(h))
                    for _ in range(rng.poisson(lam)):
                        weights = np.array([1.0, 0.3 + 3 * max(0, occ_ratio - OCC_THRESHOLD),
                                            0.6 + 0.6 * _is_night(h),
                                            0.1 + 0.5 * max(0, temp - HEAT_THRESHOLD)])
                        typ = rng.choice(["medical", "crowd", "security", "heat"],
                                         p=weights / weights.sum())
                        sev = int(np.clip(rng.poisson(1.2) + 1 + (occ_ratio > 1.1), 1, 5))
                        minute = int(rng.integers(0, 60))
                        t = local_hour_to_utc(date, h) + dt.timedelta(minutes=minute)
                        inc_rows.append({**common, "time": iso_utc(t), "zone": zid,
                                         "type": str(typ), "severity": sev})
                peak_kw = max(peak_kw, hour_kw)
        peaks_per_edition[year] = dict(zone=peak_zone, kw=peak_kw,
                                       attendance=float(att["people"].max()))
    proc_rows = _procurement_history(peaks_per_edition, zones, seed)
    dfs = {
        "occupancy_hourly": pd.DataFrame(occ_rows),
        "weather_hourly": pd.DataFrame(wx_rows),
        "power_hourly": pd.DataFrame(pw_rows),
        "food_hourly": pd.DataFrame(food_rows),
        "incidents": pd.DataFrame(inc_rows, columns=["edition", "date", "day_index", "hour",
                                                     "time", "zone", "type", "severity"]),
        "procurement": pd.DataFrame(proc_rows),
    }
    if write:
        out_dir.mkdir(parents=True, exist_ok=True)
        for name, df in dfs.items():
            df.to_csv(out_dir / f"{name}.csv", index=False)
    return dfs


def _procurement_history(peaks: dict, zones, seed: int) -> list[dict]:
    """Planned orders ~3-5 months ahead sized on last year's need; shortfall bought in the last
    week at emergency price. Fences are systematically under-planned (Selly's story)."""
    rows = []
    caps = {z: zones[z].capacity for z in zones}
    kinds = {z: zones[z].kind for z in zones}
    prev_need = None
    for year in HISTORY_YEARS:
        ed = EDITIONS[year]
        pk = peaks[year]
        need = proc.needs(pk["zone"], caps, kinds, pk["attendance"], pk["kw"],
                          proc.planned_layout()["fences_by_zone"])
        rng = _rng(seed, year, 99)
        infl = (1 + ATTENDANCE_INFLATION) ** (year - 2027)
        for item in ITEMS:
            rule = proc.ITEM_RULES[item]
            actual = proc._round_up(need[item], rule["round_to"])
            plan_base = prev_need[item] if prev_need else need[item] * 0.85
            if item == "item:fences":
                under = rng.uniform(0.45, 0.65)
            elif proc.LATE_COSTS.get(item, {}).get("category") == "consumabile":
                # consumables are planned by gut feeling and topped up in the last days
                under = rng.uniform(0.55, 0.80)
            else:
                under = rng.uniform(0.85, 1.0)
            planned = proc._round_up(plan_base * under, rule["round_to"])
            days_before = int(rng.integers(95, 150))
            mult = float(proc.price_multiplier(days_before, rule["flat_days"],
                                               rule["emergency_mult"]))
            price = rule["base_price"] * infl * mult * float(rng.lognormal(0, 0.03))
            od = ed.fest_start - dt.timedelta(days=days_before)
            rows.append(dict(edition=year, item=item, ordered_date=od.isoformat(),
                             quantity=planned, unit=rule["unit"],
                             unit_price_eur=round(price, 2),
                             total_eur=round(price * planned, 2), emergency=False))
            short = actual - planned
            if short > 0:
                db = int(rng.integers(2, 7))
                eprice = rule["base_price"] * infl * rule["emergency_mult"] * float(
                    rng.lognormal(0, 0.04))
                od = ed.fest_start - dt.timedelta(days=db)
                rows.append(dict(edition=year, item=item, ordered_date=od.isoformat(),
                                 quantity=short, unit=rule["unit"],
                                 unit_price_eur=round(eprice, 2),
                                 total_eur=round(eprice * short, 2), emergency=True))
        prev_need = need
    return rows


def fake_attendance(seed: int = SEED) -> pd.DataFrame:
    """Stand-in for fork A's attendance_daily.csv (development / tests only)."""
    rows = []
    shape = [0.66, 0.72, 0.82, 1.0, 0.79]  # matches synth_sales scale (Saturday ~120-150k)
    for year in HISTORY_YEARS:
        rng = _rng(seed, year, 7)
        sat = 121000 * (1 + 0.055 * (year - 2023)) * rng.uniform(0.95, 1.05)
        for d in range(5):
            ppl = int(sat * shape[d] * rng.uniform(0.97, 1.03))
            pas, vip = int(ppl * 0.5), int(ppl * 0.035)
            rows.append(dict(edition=year, date=EDITIONS[year].fest_days[d].isoformat(),
                             day_index=d, people=ppl, **{"pass": pas}, vip=vip,
                             day=ppl - pas - vip))
    return pd.DataFrame(rows)
