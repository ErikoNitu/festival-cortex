"""sponsor.traffic: passers-by per hour at each sponsor placement.

Calibrated formula (no sponsor counts in history): passers-by = exposure x sum over the zones next
to the placement of people_in_zone x turnover(kind), where turnover is how many times per hour a
zone's crowd renews (alleys and gates move fast, stage crowds stay put).
"""

from __future__ import annotations

import pandas as pd


def sponsor_traffic(occ_df: pd.DataFrame, calib: dict, zones: dict, sponsors: dict) -> pd.DataFrame:
    """[entity, time, passersby_per_hour, p90_passersby_per_hour]."""
    sc = calib.get("sponsor", {})
    turnover = sc.get("turnover", {})
    exposure = float(sc.get("exposure", 0.35))
    kinds = calib.get("zone_kinds", {})
    by_zone = occ_df.set_index(["zone", "time"])[["people", "p90"]]
    times = occ_df["time"].unique()
    out = []
    for sid, s in sponsors.items():
        zs = [z for z in s.zones if z in set(occ_df["zone"])]
        if not zs:
            continue
        sub = by_zone.loc[zs]
        for t in times:
            p50 = p90 = 0.0
            for z in zs:
                if (z, t) not in sub.index:
                    continue
                k = getattr(zones.get(z), "kind", None) or kinds.get(z, "path")
                tr = float(turnover.get(k, 0.3))
                row = sub.loc[(z, t)]
                p50 += tr * float(row["people"])
                p90 += tr * float(row["p90"])
            out.append((sid, t, round(exposure * p50, 0), round(exposure * p90, 0)))
    return pd.DataFrame(out, columns=["entity", "time", "passersby_per_hour",
                                      "p90_passersby_per_hour"])
