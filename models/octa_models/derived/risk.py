"""zone.risk: probability of at least one incident in a zone-hour, with readable reasons.

Poisson regression fitted on historic incidents (calibrate._fit_risk):
    log lambda = b . [1, log1p(people/1000), max(0, occ/cap - 0.8), max(0, T - 28),
                      headliner, night]
               + lineup_change_prior * changed_headliner
score = 1 - exp(-lambda). Reasons = the features that add the most to log lambda, in Romanian.
"""

from __future__ import annotations

import math

import pandas as pd

from ..mapdata import concert_at

_MIN_CONTRIB = 0.15


def zone_risk(occ_df: pd.DataFrame, calib: dict, zones: dict, lineup,
              weather_df: pd.DataFrame | None = None,
              lineup_changes: set | None = None) -> pd.DataFrame:
    """[entity, time, score, reasons]. lineup_changes: {(day_index, stage_zone_id)}."""
    rc = calib["risk"]
    b = dict(zip(rc["features"], rc["beta"]))
    thr, heat_thr = rc["occ_threshold"], rc["heat_threshold"]
    temp = {}
    if weather_df is not None and len(weather_df):
        temp = dict(zip(zip(weather_df["date"], weather_df["hour"]), weather_df["temp_c"]))
    changes = lineup_changes or set()
    out = []
    for r in occ_df.itertuples(index=False):
        h = int(r.hour)
        t = float(temp.get((r.date, h), 25.0))
        ratio = r.people / max(r.capacity, 1)
        s = concert_at(lineup, int(r.day_index), h, r.zone) if lineup else None
        head = bool(s and s.headliner)
        changed = head and (int(r.day_index), r.zone) in changes
        contrib = {
            "occ": b["occ_excess"] * max(0.0, ratio - thr),
            "heat": b["heat"] * max(0.0, t - heat_thr),
            "headliner": b["headliner"] * head,
            "night": b["night"] * (h >= 22 or h < 5),
            "change": rc.get("lineup_change", 0.3) * changed,
        }
        eta = b["const"] + b["log_people_k"] * math.log1p(r.people / 1000) + sum(contrib.values())
        score = 1 - math.exp(-math.exp(min(eta, 5.0)))
        texts = {
            "occ": f"ocupare {100 * ratio:.0f}% din capacitate",
            "heat": f"{t:.0f}°C",
            "headliner": "headliner pe scenă",
            "night": "noapte târziu",
            "change": "schimbare de headliner",
        }
        reasons = [texts[k] for k, v in sorted(contrib.items(), key=lambda kv: -kv[1])
                   if v >= _MIN_CONTRIB]
        if ratio >= 0.9 and texts["occ"] not in reasons:
            reasons.insert(0, texts["occ"])
        dens = getattr(r, "density", None)
        lim = getattr(zones.get(r.zone), "density_limit", None) if zones else None
        if dens is not None and lim and dens == dens and dens >= 0.9 * lim:
            reasons.insert(0, f"densitate {dens:.1f} pers/m² (limită {lim:g})")
        if not reasons and r.people > 0:
            reasons = [f"{r.people:,.0f} oameni în zonă".replace(",", ".")]
        out.append((r.zone, r.time, round(score, 3), reasons))
    return pd.DataFrame(out, columns=["entity", "time", "score", "reasons"])
