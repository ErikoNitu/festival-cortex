import datetime as dt
import json
import math
import time

import numpy as np
import pandas as pd
import pytest
import torch

from octa_models.config import CONTRACTS_DIR, EDITIONS, TICKET_TYPES
from octa_models.sales_model import SalesForecaster, rk4_integrate, train
from octa_models.synth_sales import generate_sales

THU_1PLUS1 = [
    {"kind": "1+1", "start": "2027-03-10", "end": "2027-03-12", "ticket_types": ["day-thu"]}
]


@pytest.fixture(scope="session")
def forecaster(tmp_path_factory):
    root = tmp_path_factory.mktemp("sales")
    hist = root / "history"
    generate_sales(out_dir=hist)
    train(out_dir=root / "art", hist_dir=hist, quick=True, verbose=False)
    return SalesForecaster.load(root / "art", hist)


def test_generator_is_deterministic():
    a = generate_sales(out_dir=None)
    b = generate_sales(out_dir=None)
    for k in a:
        pd.testing.assert_frame_equal(a[k], b[k])
    s = a["sales_daily"]
    assert set(s.ticket_type) == set(TICKET_TYPES)
    totals = s.groupby("edition").sold.sum()
    assert totals[2023] < totals[2024] < totals[2025] < totals[2026]  # growing market
    assert s[s.edition == 2027].date.max() <= dt.date(2026, 12, 12)
    att = a["attendance_daily"]
    assert len(att) == 20 and att.people.min() > 10_000
    sat = att[att.day_index == 3].people.to_numpy()
    assert (sat == att.groupby("edition").people.max().to_numpy()).all()  # Saturday biggest


def test_rk4_matches_closed_form_bass():
    p, q, M, T = 0.002, 0.03, 100_000.0, 200
    N = rk4_integrate(
        torch.full((1, T), p, dtype=torch.float64),
        torch.tensor([q], dtype=torch.float64),
        torch.tensor([M], dtype=torch.float64),
    )[0].numpy()
    t = np.arange(1, T + 1)
    e = np.exp(-(p + q) * t)
    exact = M * (1 - e) / (1 + q / p * e)
    assert np.max(np.abs(N - exact)) / M < 1e-6


def test_forecast_matches_contract_examples(forecaster):
    r = forecaster.forecast()
    sales_ex = json.loads((CONTRACTS_DIR / "examples/sales.forecast.json").read_text())["payload"]
    att_ex = json.loads((CONTRACTS_DIR / "examples/attendance.forecast.json").read_text())[
        "payload"
    ]
    for k in sales_ex:
        assert k in r, k
    assert set(sales_ex["curve"][0]) <= set(r["curve"][0])
    assert set(att_ex["days"][0]) <= set(r["attendance_days"][0])
    assert len(r["attendance_days"]) == 5
    assert [d["date"] for d in r["attendance_days"]] == [
        d.isoformat() for d in EDITIONS[2027].fest_days
    ]
    assert r["attendance_samples"].shape == (200, 5)
    for c in r["curve"]:
        assert c["p10"] <= c["sold"] <= c["p90"]
    for d in r["attendance_days"]:
        assert d["p10"] <= d["people"] <= d["p90"]
    json.dumps({k: v for k, v in r.items() if k != "attendance_samples"})  # JSON-ready


def test_band_narrows_with_more_data(forecaster):
    def width(ou):
        c = forecaster.forecast(observed_until=ou)["curve"][-1]
        return c["p90"] - c["p10"]

    assert width(None) > width(dt.date(2026, 10, 20)) > width(dt.date(2026, 12, 12))


def test_campaign_scenario_increases_sales(forecaster):
    base = forecaster.forecast()
    t = time.time()
    scn = forecaster.forecast(extra_campaigns=THU_1PLUS1)
    assert time.time() - t < 2.0
    assert scn["tickets_total"] > base["tickets_total"]
    assert scn["by_type"]["day-thu"] > base["by_type"]["day-thu"]
    assert scn["attendance_days"][1]["people"] > base["attendance_days"][1]["people"]
    again = forecaster.forecast(extra_campaigns=THU_1PLUS1)
    assert again["tickets_total"] == scn["tickets_total"]  # deterministic
    assert math.isfinite(scn["revenue_eur"])
