"""Shared constants for the models component.

Everything both the sales side and the on-site (derived layers) side need lives here so the two
halves stay consistent: editions, festival dates, ticket types, zone fallback, items, paths.
"""

from __future__ import annotations

import datetime as dt
import os
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo

REPO_ROOT = Path(__file__).resolve().parents[2]
MODELS_DIR = REPO_ROOT / "models"
HISTORY_DIR = REPO_ROOT / "data" / "history"
MAP_PATH = REPO_ROOT / "data" / "map" / "festival.geojson"
LINEUP_PATH = REPO_ROOT / "data" / "scenarios" / "lineup.yaml"
ARTIFACTS_DIR = MODELS_DIR / "artifacts"
CONTRACTS_DIR = REPO_ROOT / "contracts"

SEED = 2027
LOCAL_TZ = ZoneInfo("Europe/Bucharest")
FESTIVAL_ENTITY = "festival:bp2027"
SOURCE = "models"

TWIN_URL = os.environ.get("TWIN_URL", "http://localhost:8000")
# "Today" for the current edition (2027). Real sales of 2027 exist up to this date.
AS_OF = dt.date.fromisoformat(os.environ.get("OCTA_AS_OF", "2026-12-12"))


@dataclass(frozen=True)
class Edition:
    year: int
    sales_open: dt.date  # first day tickets are on sale
    fest_start: dt.date  # Wednesday, day 1 of 5

    @property
    def fest_days(self) -> list[dt.date]:
        return [self.fest_start + dt.timedelta(days=i) for i in range(5)]

    @property
    def sales_close(self) -> dt.date:
        """Last day of pre-sale (day before the festival). Gate sales are ignored."""
        return self.fest_start - dt.timedelta(days=1)

    @property
    def sales_days(self) -> list[dt.date]:
        n = (self.sales_close - self.sales_open).days + 1
        return [self.sales_open + dt.timedelta(days=i) for i in range(n)]


EDITIONS: dict[int, Edition] = {
    2023: Edition(2023, dt.date(2022, 10, 3), dt.date(2023, 7, 5)),
    2024: Edition(2024, dt.date(2023, 10, 2), dt.date(2024, 7, 3)),
    2025: Edition(2025, dt.date(2024, 10, 7), dt.date(2025, 7, 9)),
    2026: Edition(2026, dt.date(2025, 10, 6), dt.date(2026, 7, 8)),
    2027: Edition(2027, dt.date(2026, 10, 5), dt.date(2027, 7, 7)),
}
HISTORY_YEARS = [2023, 2024, 2025, 2026]
CURRENT_YEAR = 2027

# Ticket types. day-1..day-5 = Wed..Sun single-day tickets.
DAY_NAMES = ["wed", "thu", "fri", "sat", "sun"]
TICKET_TYPES = ["pass", "vip"] + [f"day-{d}" for d in DAY_NAMES]
# Base price (EUR) of each type at stage 0; stages multiply this.
# Stage-1 (early bird) prices; PRICE_STAGE_MULT takes them to the last stage. 2025 published prices: pass EUR 130 early,
# then 999-1,099 lei (~EUR 200-220); Golden Circle / VIP 1,499-1,999 lei; day tickets 449-699 lei (~EUR 90-140).
BASE_PRICE = {"pass": 120.0, "vip": 210.0, **{f"day-{d}": 75.0 for d in DAY_NAMES}}
PRICE_STAGE_MULT = [1.0, 1.25, 1.5, 1.75, 1.9]

# Festival hours: local 12:00 .. 05:00 next day are "festival hours"; we model 24 h per day anyway.
HOURS = list(range(24))


def local_hour_to_utc(day: dt.date, hour: int) -> dt.datetime:
    """Festival day `day`, local clock hour `hour` (0-23; hours 0-5 belong to the *next* calendar
    morning of the same festival night). Returns aware UTC datetime."""
    cal_day = day + dt.timedelta(days=1) if hour < 6 else day
    local = dt.datetime.combine(cal_day, dt.time(hour), tzinfo=LOCAL_TZ)
    return local.astimezone(dt.timezone.utc)


def iso_utc(t: dt.datetime | dt.date) -> str:
    if isinstance(t, dt.datetime):
        return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return dt.datetime.combine(t, dt.time(0), tzinfo=dt.timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )


# Procurement items owned by models.
ITEMS = ["item:fences", "item:toilets", "item:generators", "item:security-crews", "item:ambulances",
         # technical consumables usually bought at the last minute
         "item:power-cables", "item:extension-leads", "item:fiber-optic", "item:signal-cables",
         "item:cable-ties-plastic", "item:cable-ties-metal"]
