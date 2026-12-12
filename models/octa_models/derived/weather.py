"""Temperature forecast for the festival days: hourly climatology learned from history."""

from __future__ import annotations

import datetime as dt

import pandas as pd

from ..config import iso_utc, local_hour_to_utc


def forecast_weather(calib: dict, fest_days: list[dt.date]) -> pd.DataFrame:
    """[date, day_index, hour, time, temp_c, temp_p90_c] for each festival day and local hour."""
    w = calib["weather"]
    rows = []
    for d, day in enumerate(fest_days):
        for h in range(24):
            rows.append(dict(date=day.isoformat(), day_index=d, hour=h,
                             time=iso_utc(local_hour_to_utc(day, h)),
                             temp_c=round(w["mean"][h], 1), temp_p90_c=round(w["p90"][h], 1)))
    return pd.DataFrame(rows)
