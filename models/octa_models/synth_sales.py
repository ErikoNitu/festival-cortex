"""Deterministic synthetic ticket-sales history (editions 2023-2026 + 2027 up to AS_OF).

True generating process (what the models must rediscover), per edition e and sales day t:

    p(t) = (P0 + A_ANN * ann(t) + A_CAMP * camp(t) + A_RUSH * rush(t) + A_LATE * late(t))
           * exp(-ELAST * (price_mult(t) - 1))
    n(t) = (p(t) + Q * N/M_e) * (M_e - N) * noise,     N += n(t)

    ann(t)   = sum over announced artists of popularity^2 * exp(-(t - t_a) / 4)
    camp(t)  = discount * sqrt(sum of base shares of targeted ticket types)
    rush(t)  = exp(-days_until_next_price_increase / 2) in the 10 days before an increase
    late(t)  = exp(-days_to_festival / 30)

Daily sales are split into ticket types with log-linear shares: base share, a drift toward passes
early in the season, and an uplift of exp(SHARE_BETA * discount) for campaign-targeted types.
See data/history/README.sales.md.
"""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import numpy as np
import pandas as pd

from .config import (
    AS_OF,
    BASE_PRICE,
    CURRENT_YEAR,
    EDITIONS,
    HISTORY_DIR,
    PRICE_STAGE_MULT,
    SEED,
    TICKET_TYPES,
)
from .mapdata import generate_lineup

# ---- true process constants (hidden from the model) ----
# scaled to the twin's Nibiru venue (~100-155k people/day in 2027)
# Calibrated to the real Beach, Please! 2025 (data/history/README.md, "Calibrare"): ~120k tickets (organizers: >100k a
# month before, "98% sold"), ~EUR 16-17M gross from tickets next to a ~EUR 17.6M edition (Selly: EUR 16M cost + ~10%
# profit), so final sales ~0.93 of M; 2026 = 1.2 x 2025 (600k vs 500k declared participants).
MARKET = {2023: 95_000, 2024: 112_000, 2025: 128_000, 2026: 154_000, 2027: 166_000}
P0 = 0.0005
Q = 0.012
A_ANN = 0.003
A_CAMP = 0.06
A_RUSH = 0.0035
A_LATE = 0.012
ELAST = 0.4
NOISE_SD = 0.07
LATE_TAU = 30.0

# Beach, Please! sells mostly 5-day passes (General Access / Under25 / Plus); day tickets are few and Saturday-heavy.
BASE_SHARE = {
    "pass": 0.70,
    "vip": 0.05,
    "day-wed": 0.03,
    "day-thu": 0.04,
    "day-fri": 0.05,
    "day-sat": 0.09,
    "day-sun": 0.04,
}
EARLY_PASS_DRIFT = {"pass": 0.6, "vip": 0.4}  # log-share bonus * (1 - tfrac)
SHARE_BETA = 2.5
PASS_RATE = [0.82, 0.86, 0.90, 0.95, 0.85]
VIP_RATE = [0.85, 0.88, 0.92, 0.96, 0.88]
DAY_RATE = 0.97


# --------------------------------------------------------------------------- calendar


def _last_friday_of_november(year: int) -> dt.date:
    d = dt.date(year, 11, 30)
    while d.weekday() != 4:
        d -= dt.timedelta(days=1)
    return d


def make_calendar(year: int, seed: int = SEED) -> dict[str, pd.DataFrame]:
    """Announcements, campaigns and price changes for one edition (full, planned)."""
    ed = EDITIONS[year]
    rng = np.random.default_rng(seed * 7 + year)
    lineup = generate_lineup(year)
    heads = [s for s in lineup if s.headliner]
    others = [s for s in lineup if not s.headliner]
    rng.shuffle(heads)
    # only the 50 best-known acts are announced in waves; the rest of the lineup is filler
    others = sorted(others, key=lambda s: -s.popularity)[:50]
    # waves: (day offset, number of headliners, number of others)
    waves = [(0, 2, 4), (35, 1, 6), (90, 1, 8), (130, 1, 10), (170, 0, 12), (205, 0, 10)]
    ann_rows = []
    hi = oi = 0
    for off, nh, no in waves:
        date = ed.sales_open + dt.timedelta(days=int(off + (rng.integers(-4, 5) if off else 0)))
        for s in heads[hi : hi + nh] + others[oi : oi + no]:
            ann_rows.append((year, date, s.artist, round(s.popularity, 3), s.headliner))
        hi += nh
        oi += no
    for s in others[oi:]:  # leftovers in the last wave
        ann_rows.append((year, ann_rows[-1][1], s.artist, round(s.popularity, 3), s.headliner))
    ann = pd.DataFrame(ann_rows, columns=["edition", "date", "artist", "popularity", "headliner"])

    # price increases ~10 days after headliner waves (2nd, 3rd, 4th) and one in late spring
    head_dates = sorted(ann.loc[ann.headliner, "date"].unique())
    inc_dates = [d + dt.timedelta(days=10) for d in head_dates[2:5]]
    inc_dates.append(ed.sales_open + dt.timedelta(days=225))
    pc_rows = [(year, ed.sales_open, 0, PRICE_STAGE_MULT[0])]
    for i, d in enumerate(sorted(inc_dates)[:4], start=1):
        pc_rows.append((year, d, i, PRICE_STAGE_MULT[i]))
    prices = pd.DataFrame(pc_rows, columns=["edition", "date", "stage", "multiplier"])

    bf = _last_friday_of_november(ed.sales_open.year)
    camps = [
        (year, "discount", "black-friday", bf, bf + dt.timedelta(days=3), 25.0, "pass;vip"),
        (year, "1+1", "valentines", dt.date(year, 2, 13), dt.date(year, 2, 14), 50.0, "pass"),
    ]
    day_types = [t for t in TICKET_TYPES if t.startswith("day-")]
    for k in range(int(rng.integers(1, 3))):
        start = dt.date(year, 3, 1) + dt.timedelta(days=int(rng.integers(0, 80)))
        tt = rng.choice(day_types, size=int(rng.integers(1, 3)), replace=False)
        camps.append(
            (
                year,
                "flash",
                f"flash-{k + 1}",
                start,
                start + dt.timedelta(days=1),
                30.0,
                ";".join(sorted(tt)),
            )
        )
    camp = pd.DataFrame(
        camps, columns=["edition", "kind", "name", "start", "end", "discount_pct", "ticket_types"]
    )
    return {"announcements": ann, "campaigns": camp, "price_changes": prices}


# --------------------------------------------------------------------------- daily drivers


def campaign_discounts(
    days: list[dt.date], campaigns: pd.DataFrame, price_mult: np.ndarray
) -> np.ndarray:
    """(T, K) discount fraction per day and ticket type (max over overlapping campaigns)."""
    disc = np.zeros((len(days), len(TICKET_TYPES)))
    d0 = days[0]
    for c in campaigns.itertuples():
        types = [t for t in str(c.ticket_types).split(";") if t in TICKET_TYPES]
        s = (pd.Timestamp(c.start).date() - d0).days
        e = (pd.Timestamp(c.end).date() - d0).days
        for t in range(max(s, 0), min(e, len(days) - 1) + 1):
            for tt in types:
                k = TICKET_TYPES.index(tt)
                pe = getattr(c, "price_eur", None)
                if c.kind == "fixed_price" and pe is not None and pd.notna(pe):
                    full = BASE_PRICE[tt] * price_mult[t]
                    f = max(0.0, 1 - float(pe) / full)
                elif c.kind == "1+1":
                    f = 0.5
                else:
                    f = float(c.discount_pct or 0) / 100.0
                disc[t, k] = max(disc[t, k], f)
    return disc


def drivers(year: int, cal: dict[str, pd.DataFrame]) -> dict[str, np.ndarray]:
    """Raw daily driver series derived from the calendar (shared by generator and model)."""
    ed = EDITIONS[year]
    days = ed.sales_days
    T = len(days)
    tt = np.arange(T, dtype=float)
    d0 = days[0]
    ann = np.zeros(T)
    ann_cum = np.zeros(T)
    for a in cal["announcements"].itertuples():
        ta = (pd.Timestamp(a.date).date() - d0).days
        if ta >= T:
            continue
        m = tt >= ta
        ann[m] += a.popularity**2 * np.exp(-(tt[m] - ta) / 4.0)
        ann_cum[m] += a.popularity
    pm = np.ones(T)
    inc_idx = []
    for p in cal["price_changes"].sort_values("date").itertuples():
        tp = (pd.Timestamp(p.date).date() - d0).days
        pm[max(tp, 0) :] = p.multiplier
        if tp > 0:
            inc_idx.append(tp)
    rush = np.zeros(T)
    for tp in inc_idx:
        for t in range(max(0, tp - 10), min(tp, T)):
            rush[t] = max(rush[t], np.exp(-(tp - t) / 2.0))
    disc = campaign_discounts(days, cal["campaigns"], pm)
    base = np.array([BASE_SHARE[k] for k in TICKET_TYPES])
    # campaign strength = discount * sqrt(reach), per day (max over types weighted by share)
    camp = np.zeros(T)
    for t in range(T):
        if disc[t].any():
            dmax = disc[t].max()
            reach = base[disc[t] > 0].sum()
            camp[t] = dmax * np.sqrt(reach)
    dtf = np.array([(ed.fest_start - d).days for d in days], dtype=float)
    return {
        "ann": ann,
        "ann_cum": ann_cum,
        "price_mult": pm,
        "rush": rush,
        "camp": camp,
        "disc": disc,
        "late": np.exp(-dtf / LATE_TAU),
        "tfrac": tt / max(T - 1, 1),
        "dtf": dtf,
    }


def type_shares(
    dr: dict[str, np.ndarray],
    beta: float = SHARE_BETA,
    base: dict = BASE_SHARE,
    drift: dict = EARLY_PASS_DRIFT,
) -> np.ndarray:
    logw = np.log(np.array([base[k] for k in TICKET_TYPES]))[None, :].repeat(len(dr["tfrac"]), 0)
    for k, b in drift.items():
        logw[:, TICKET_TYPES.index(k)] += b * (1 - dr["tfrac"])
    logw += beta * dr["disc"]
    w = np.exp(logw - logw.max(1, keepdims=True))
    return w / w.sum(1, keepdims=True)


# --------------------------------------------------------------------------- generator


def _simulate_edition(
    year: int, cal: dict[str, pd.DataFrame], rng: np.random.Generator, until: dt.date | None
) -> tuple[pd.DataFrame, pd.DataFrame | None]:
    ed = EDITIONS[year]
    days = ed.sales_days
    dr = drivers(year, cal)
    M = MARKET[year]
    p = (
        P0 + A_ANN * dr["ann"] + A_CAMP * dr["camp"] + A_RUSH * dr["rush"] + A_LATE * dr["late"]
    ) * np.exp(-ELAST * (dr["price_mult"] - 1))
    shares = type_shares(dr)
    N = 0.0
    rows = []
    for t, d in enumerate(days):
        if until is not None and d > until:
            break
        lam = (p[t] + Q * N / M) * (M - N) * np.exp(rng.normal(0, NOISE_SD))
        n = int(rng.poisson(max(lam, 0)))
        n = min(n, int(M - N))
        N += n
        split = rng.multinomial(n, shares[t])
        for k, tt in enumerate(TICKET_TYPES):
            price = BASE_PRICE[tt] * dr["price_mult"][t] * (1 - dr["disc"][t, k])
            rows.append((year, d, tt, int(split[k]), round(price, 2), round(price * split[k], 2)))
    sales = pd.DataFrame(
        rows, columns=["edition", "date", "ticket_type", "sold", "price_eur", "revenue_eur"]
    )
    att = None
    if until is None:
        tot = sales.groupby("ticket_type").sold.sum()
        arows = []
        for i, fd in enumerate(ed.fest_days):
            pa = rng.binomial(int(tot["pass"]), PASS_RATE[i])
            va = rng.binomial(int(tot["vip"]), VIP_RATE[i])
            da = rng.binomial(int(tot[f"day-{['wed', 'thu', 'fri', 'sat', 'sun'][i]}"]), DAY_RATE)
            arows.append((year, fd, i, pa + va + da, pa, va, da))
        att = pd.DataFrame(
            arows, columns=["edition", "date", "day_index", "people", "pass", "vip", "day"]
        )
    return sales, att


def generate_sales(
    seed: int = SEED, out_dir: Path | None = HISTORY_DIR, as_of: dt.date = AS_OF
) -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(seed)
    sales, att, anns, camps, pcs = [], [], [], [], []
    for year in sorted(EDITIONS):
        cal = make_calendar(year, seed)
        s, a = _simulate_edition(
            year,
            cal,
            np.random.default_rng(seed * 101 + year),
            as_of if year == CURRENT_YEAR else None,
        )
        sales.append(s)
        if a is not None:
            att.append(a)
        anns.append(cal["announcements"])
        camps.append(cal["campaigns"])
        pcs.append(cal["price_changes"])
    del rng
    out = {
        "sales_daily": pd.concat(sales, ignore_index=True),
        "announcements": pd.concat(anns, ignore_index=True),
        "campaigns": pd.concat(camps, ignore_index=True),
        "price_changes": pd.concat(pcs, ignore_index=True),
        "attendance_daily": pd.concat(att, ignore_index=True),
    }
    if out_dir is not None:
        out_dir = Path(out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        for name, df in out.items():
            df.to_csv(out_dir / f"{name}.csv", index=False)
    return out


def load_history(hist_dir: Path = HISTORY_DIR) -> dict[str, pd.DataFrame]:
    """Read the CSVs back (dates as datetime.date). Generates them if missing."""
    hist_dir = Path(hist_dir)
    names = ["sales_daily", "announcements", "campaigns", "price_changes", "attendance_daily"]
    if not all((hist_dir / f"{n}.csv").exists() for n in names):
        return generate_sales(out_dir=hist_dir)
    out = {}
    for n in names:
        df = pd.read_csv(hist_dir / f"{n}.csv")
        for col in ("date", "start", "end"):
            if col in df:
                df[col] = pd.to_datetime(df[col]).dt.date
        out[n] = df
    return out


def calendar_for(hist: dict[str, pd.DataFrame], year: int) -> dict[str, pd.DataFrame]:
    return {
        k: hist[k][hist[k].edition == year].reset_index(drop=True)
        for k in ("announcements", "campaigns", "price_changes")
    }


if __name__ == "__main__":
    o = generate_sales()
    s = o["sales_daily"]
    print(s.groupby("edition").agg(sold=("sold", "sum"), revenue=("revenue_eur", "sum")))
    print(o["attendance_daily"])
