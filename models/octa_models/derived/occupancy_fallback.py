"""Zone occupancy forecast used until the twin publishes `zone.forecast.occupancy`.

Not a flow simulation (that is the twin's job): the day's attendance is spread over zones and
hours with the average share profile learned from past editions.
"""

from __future__ import annotations

import datetime as dt

import pandas as pd

from ..config import iso_utc, local_hour_to_utc


def fallback_occupancy(attendance_days: list[dict], calib: dict, zones: dict,
                       lineup=None) -> pd.DataFrame:
    """attendance_days: [{date, people, p10, p90}] (5 festival days, any order).

    Returns [zone, time, date, day_index, hour, people, capacity, p10, p90].
    """
    oc = calib["occupancy"]
    zidx = {z: i for i, z in enumerate(oc["zones"])}
    cv = oc.get("share_cv", 0.05)
    caps = calib.get("capacity", {})
    rows = []
    for d, day in enumerate(sorted(attendance_days, key=lambda x: x["date"])):
        date = dt.date.fromisoformat(str(day["date"])[:10])
        p50, p10, p90 = float(day["people"]), float(day.get("p10", day["people"])), float(
            day.get("p90", day["people"]))
        di = min(d, 4)
        for h in range(24):
            t = iso_utc(local_hour_to_utc(date, h))
            for z in zones:
                if z not in zidx:
                    continue
                s = oc["share"][zidx[z]][di][h]
                cap = int(getattr(zones[z], "capacity", caps.get(z, 1000)))
                rows.append(dict(zone=z, time=t, date=date.isoformat(), day_index=d, hour=h,
                                 people=round(p50 * s), capacity=cap,
                                 p10=round(p10 * s * (1 - 1.2816 * cv)),
                                 p90=round(p90 * s * (1 + 1.2816 * cv))))
    return pd.DataFrame(rows)
