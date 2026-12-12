"""zone.risk adjusted by field feedback (closed tasks). Pure function.

The base model gives lambda (expected incidents per zone-hour) from history. Closed tasks from
this edition update it per zone with a Poisson-Gamma ratio (FieldStats.zone_multipliers):
zones where the field reports more than history predicted get riskier, the others calmer.
"""

from __future__ import annotations

import math

import pandas as pd


def adjust_risk(risk_df: pd.DataFrame, stats, prior_strength: float = 10.0) -> pd.DataFrame:
    """Returns a copy of risk_df [entity, time, score, reasons] (+ lam column, always present)."""
    df = risk_df.copy()
    lam = -(1 - df["score"].clip(upper=0.999999)).map(math.log)
    df["lam"] = lam
    if stats is None or not getattr(stats, "by_zone", None):
        return df
    tot = lam.groupby(df["entity"]).sum()
    share = (tot / tot.sum()).to_dict() if tot.sum() > 0 else {}
    mult = stats.zone_multipliers(share, prior_strength)
    if not mult:
        return df
    m = df["entity"].map(mult).fillna(1.0)
    df["lam"] = lam * m
    df["score"] = 1 - (-df["lam"]).map(math.exp)
    n_by_zone = stats.by_zone

    def _reasons(row, factor):
        rs = list(row["reasons"])
        n = n_by_zone.get(row["entity"], 0)
        if n and factor >= 1.15:
            rs.append(f"{n} tichete închise aici (risc x{factor:.1f} față de istoric)")
        elif factor <= 0.85:
            rs.append(f"teren mai liniștit decât istoricul (x{factor:.1f})")
        return rs

    df["reasons"] = [_reasons(r, f) for (_, r), f in zip(df.iterrows(), m)]
    return df
