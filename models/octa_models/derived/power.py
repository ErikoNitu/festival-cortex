"""zone.power: kW per zone and hour = base + per-person term + night lighting + concert profile."""

from __future__ import annotations

import pandas as pd

from ..mapdata import concert_at


def zone_power(occ_df: pd.DataFrame, calib: dict, zones: dict, lineup) -> pd.DataFrame:
    """[entity, time, kw, p90_kw]. Zones without calibration fall back to a generic small load."""
    pc = calib["power"]
    generic = dict(base=10.0, per_person=0.005, night=5.0, concert=0.0, concert_pop=0.0,
                   resid_q90=0.08)
    out = []
    hours = occ_df["hour"].to_numpy()
    night = ((hours >= 21) | (hours < 5)).astype(float)
    for i, r in enumerate(occ_df.itertuples(index=False)):
        c = pc.get(r.zone, generic)
        s = concert_at(lineup, int(r.day_index), int(r.hour), r.zone) if lineup else None
        con, pop = (1.0, s.popularity) if s else (0.0, 0.0)
        fixed = (c["base"] + c["night"] * night[i] + c["concert"] * con
                 + c["concert_pop"] * con * pop)
        kw = max(0.0, fixed + c["per_person"] * r.people)
        kw90 = max(kw, fixed + c["per_person"] * r.p90) * (1 + max(c["resid_q90"], 0.0))
        out.append((r.zone, r.time, round(kw, 1), round(kw90, 1)))
    return pd.DataFrame(out, columns=["entity", "time", "kw", "p90_kw"])
