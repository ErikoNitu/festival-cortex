"""Backtest: train on 2023-2025, forecast 2026 knowing only sales until 2026-03-31.

Outputs (slide-ready): models/reports/backtest_2026.png and models/reports/backtest_2026.json.
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import numpy as np

from .config import ARTIFACTS_DIR, EDITIONS, HISTORY_DIR, MODELS_DIR
from .sales_model import SalesForecaster, train
from .synth_sales import load_history

YEAR = 2026
CUTOFF = dt.date(2026, 3, 31)
EARLY = dt.date(2025, 11, 30)
REPORTS = MODELS_DIR / "reports"


def run(
    art_dir: Path = ARTIFACTS_DIR / "backtest",
    out_dir: Path = REPORTS,
    hist_dir: Path = HISTORY_DIR,
    retrain: bool = True,
    quick: bool = False,
) -> dict:
    if retrain or not (Path(art_dir) / "sales_model.pt").exists():
        train(
            out_dir=art_dir,
            editions=[2023, 2024, 2025],
            hist_dir=hist_dir,
            quick=quick,
            verbose=False,
        )
    f = SalesForecaster.load(art_dir, hist_dir)
    fc = f.forecast(year=YEAR, observed_until=CUTOFF, n_samples=400)
    early = f.forecast(year=YEAR, observed_until=EARLY, n_samples=400)

    hist = load_history(hist_dir)
    s = hist["sales_daily"]
    s = s[s.edition == YEAR]
    days = EDITIONS[YEAR].sales_days
    daily = s.groupby("date").sold.sum().reindex(days, fill_value=0).to_numpy()
    actual = np.cumsum(daily)
    actual_rev = float(s.revenue_eur.sum())
    att = hist["attendance_daily"]
    att = att[att.edition == YEAR].sort_values("day_index").people.to_numpy()

    p50 = np.array([c["sold"] for c in fc["curve"]])
    p10 = np.array([c["p10"] for c in fc["curve"]])
    p90 = np.array([c["p90"] for c in fc["curve"]])
    after = np.array([d > CUTOFF for d in days])
    mape = float(np.mean(np.abs(p50[after] - actual[after]) / actual[after]) * 100)
    cover = float(np.mean((actual[after] >= p10[after]) & (actual[after] <= p90[after])) * 100)
    final_err = float((p50[-1] - actual[-1]) / actual[-1] * 100)
    att_pred = np.array([d["people"] for d in fc["attendance_days"]])
    res = {
        "train_editions": [2023, 2024, 2025],
        "test_edition": YEAR,
        "observed_until": CUTOFF.isoformat(),
        "observed_share_of_final_pct": round(float(actual[~after][-1] / actual[-1] * 100), 1),
        "final_tickets_actual": int(actual[-1]),
        "final_tickets_forecast": int(p50[-1]),
        "final_tickets_p10": int(p10[-1]),
        "final_tickets_p90": int(p90[-1]),
        "final_error_pct": round(final_err, 2),
        "cumulative_mape_after_cutoff_pct": round(mape, 2),
        "band_coverage_after_cutoff_pct": round(cover, 1),
        "revenue_actual_eur": round(actual_rev),
        "revenue_forecast_eur": round(fc["revenue_eur"]),
        "revenue_error_pct": round((fc["revenue_eur"] - actual_rev) / actual_rev * 100, 2),
        "attendance_mape_pct": round(float(np.mean(np.abs(att_pred - att) / att) * 100), 2),
        "band_width_final_early": int(early["curve"][-1]["p90"] - early["curve"][-1]["p10"]),
        "band_width_final_cutoff": int(p90[-1] - p10[-1]),
    }

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    fig, ax = plt.subplots(figsize=(12, 6.2), dpi=150)
    e10 = np.array([c["p10"] for c in early["curve"]])
    e90 = np.array([c["p90"] for c in early["curve"]])
    ea = np.array([d > EARLY for d in days])
    ax.fill_between(
        np.array(days)[ea],
        e10[ea],
        e90[ea],
        color="#9aa5b1",
        alpha=0.25,
        label=f"p10–p90 cu date până la {EARLY:%d %b}",
    )
    ax.fill_between(
        np.array(days)[after],
        p10[after],
        p90[after],
        color="#2f80ed",
        alpha=0.3,
        label=f"p10–p90 cu date până la {CUTOFF:%d %b}",
    )
    ax.plot(
        np.array(days)[after], p50[after], color="#2f80ed", lw=2.2, ls="--", label="prognoză (p50)"
    )
    ax.plot(days, actual, color="#111", lw=2.2, label="vânzări reale 2026")
    ax.axvline(CUTOFF, color="#e5484d", lw=1.5)
    ax.text(CUTOFF, actual[-1] * 0.08, "  cut-off: 31 martie", color="#e5484d", fontsize=11)
    ax.set_title(
        f"Backtest 2026: antrenat pe 2023–2025, prognoză din 31 martie — eroare "
        f"finală {final_err:+.1f}%, MAPE {mape:.1f}%",
        fontsize=13,
    )
    ax.set_ylabel("bilete vândute cumulat")
    ax.yaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f"{v / 1000:.0f}k"))
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %Y"))
    ax.grid(alpha=0.3)
    ax.legend(loc="upper left", frameon=False)
    ax.annotate(
        f"real {actual[-1]:,}\nprognoză {p50[-1]:,}\n[{p10[-1]:,} – {p90[-1]:,}]".replace(",", "."),
        xy=(days[-1], actual[-1]),
        xytext=(-150, -90),
        textcoords="offset points",
        fontsize=10,
        arrowprops={"arrowstyle": "->", "color": "#555"},
    )
    fig.tight_layout()
    fig.savefig(out_dir / f"backtest_{YEAR}.png")
    plt.close(fig)
    (out_dir / f"backtest_{YEAR}.json").write_text(json.dumps(res, indent=2))
    return res


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))
