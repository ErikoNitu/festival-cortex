"""zone.food_demand: portions/hour in food and bar zones = people x hourly rate x temperature."""

from __future__ import annotations

import math

import pandas as pd


def food_demand(occ_df: pd.DataFrame, calib: dict, zones: dict,
                weather_df: pd.DataFrame | None = None) -> pd.DataFrame:
    """[entity, time, portions_per_hour, p90_portions_per_hour] for zones of a calibrated kind."""
    fc = calib["food"]
    kinds = calib.get("zone_kinds", {})
    temp = {}
    if weather_df is not None and len(weather_df):
        temp = dict(zip(zip(weather_df["date"], weather_df["hour"]), weather_df["temp_c"]))
    out = []
    for r in occ_df.itertuples(index=False):
        kind = getattr(zones.get(r.zone), "kind", None) or kinds.get(r.zone)
        c = fc.get(kind)
        if c is None:
            continue
        t = float(temp.get((r.date, int(r.hour)), 25.0))
        f = c["rate_by_hour"][int(r.hour)] * math.exp(c["temp_coef"] * (t - 25))
        p50 = f * r.people
        p90 = f * r.p90 * (1 + c["resid_q90"])
        out.append((r.zone, r.time, round(p50, 0), round(max(p50, p90), 0)))
    return pd.DataFrame(out, columns=["entity", "time", "portions_per_hour",
                                      "p90_portions_per_hour"])
