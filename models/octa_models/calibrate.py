"""Learn the coefficients of the derived layers from data/history (numpy only).

    uv run python -m octa_models.calibrate      # fit + save artifacts/derived_calib.json
"""

from __future__ import annotations

import datetime as dt
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

from .config import ARTIFACTS_DIR, EDITIONS, HISTORY_DIR
from .derived import procurement as proc
from .mapdata import concert_at, generate_lineup, load_map

CALIB_PATH = ARTIFACTS_DIR / "derived_calib.json"
OCC_THRESHOLD = 0.8
HEAT_THRESHOLD = 28.0
RISK_FEATURES = ["const", "log_people_k", "occ_excess", "heat", "headliner", "night"]
LINEUP_CHANGE_PRIOR = 0.3  # log-rate bump for a headliner change; no history -> expert prior


def _is_night(h) -> np.ndarray:
    h = np.asarray(h)
    return (h >= 22) | (h < 5)


def _concert_cols(df: pd.DataFrame) -> pd.DataFrame:
    """Add concert (0/1), pop and headliner columns for stage rows (by edition lineup)."""
    lineups = {y: generate_lineup(int(y)) for y in df["edition"].unique()}
    con, pop, head = [], [], []
    for y, d, h, z in zip(df["edition"], df["day_index"], df["hour"], df["zone"]):
        s = concert_at(lineups[y], int(d), int(h), z) if z.startswith("zone:") else None
        con.append(1.0 if s else 0.0)
        pop.append(s.popularity if s else 0.0)
        head.append(1.0 if (s and s.headliner) else 0.0)
    return df.assign(concert=con, pop=pop, headliner=head)


def _fit_occupancy(occ: pd.DataFrame, att: pd.Series) -> dict:
    occ = occ.copy()
    occ["share"] = occ["people"] / occ.set_index(["edition", "day_index"]).index.map(att).values
    zones = sorted(occ["zone"].unique())
    g = occ.groupby(["zone", "day_index", "hour"])["share"]
    mean, cv = g.mean(), (g.std() / g.mean()).fillna(0)
    share = [[[float(mean.get((z, d, h), 0.0)) for h in range(24)] for d in range(5)]
             for z in zones]
    return dict(zones=zones, share=share, share_cv=float(np.nanmedian(cv.values)))


def _fit_power(pw: pd.DataFrame, occ: pd.DataFrame) -> dict:
    df = pw.merge(occ[["edition", "date", "hour", "zone", "people"]],
                  on=["edition", "date", "hour", "zone"])
    df = _concert_cols(df)
    out = {}
    for z, g in df.groupby("zone"):
        light = ((g["hour"] >= 21) | _is_night(g["hour"])).astype(float)
        X = np.column_stack([np.ones(len(g)), g["people"], light, g["concert"],
                             g["concert"] * g["pop"]])
        y = g["kw"].to_numpy(float)
        coef, *_ = np.linalg.lstsq(X, y, rcond=None)
        rel = y / np.maximum(X @ coef, 1.0) - 1
        out[z] = dict(base=float(coef[0]), per_person=float(coef[1]), night=float(coef[2]),
                      concert=float(coef[3]), concert_pop=float(coef[4]),
                      resid_q90=float(np.quantile(rel, 0.9)))
    return out


def _fit_food(food: pd.DataFrame, occ: pd.DataFrame, wx: pd.DataFrame, kinds: dict) -> dict:
    df = food.merge(occ[["edition", "date", "hour", "zone", "people"]],
                    on=["edition", "date", "hour", "zone"]).merge(
        wx[["edition", "date", "hour", "temp_c"]], on=["edition", "date", "hour"])
    df = df[df["people"] > 100]
    df["kind"] = df["zone"].map(kinds)
    out = {}
    for k, g in df.groupby("kind"):
        H = np.zeros((len(g), 24))
        H[np.arange(len(g)), g["hour"].to_numpy()] = 1
        X = np.column_stack([H, g["temp_c"] - 25])
        y = np.log((g["portions"] + 0.5) / g["people"])
        coef, *_ = np.linalg.lstsq(X, y, rcond=None)
        seen = set(g["hour"])
        rate = [float(math.exp(coef[h])) if h in seen else 0.0 for h in range(24)]
        resid = y - X @ coef
        out[k] = dict(rate_by_hour=rate, temp_coef=float(coef[24]),
                      resid_q90=float(math.exp(np.quantile(resid, 0.9)) - 1))
    return out


def _poisson_irls(X: np.ndarray, y: np.ndarray, iters: int = 100, ridge: float = 0.5):
    """Poisson regression by damped Newton; ridge on all coefficients except the intercept."""
    R = ridge * np.eye(X.shape[1])
    R[0, 0] = 0.0
    beta = np.zeros(X.shape[1])
    beta[0] = math.log(max(y.mean(), 1e-6))

    def nll(b):
        eta = np.clip(X @ b, -30, 10)
        return float(np.sum(np.exp(eta) - y * eta) + 0.5 * b @ R @ b)

    cur = nll(beta)
    for _ in range(iters):
        mu = np.exp(np.clip(X @ beta, -30, 10))
        grad = X.T @ (y - mu) - R @ beta
        step = np.linalg.solve((X * mu[:, None]).T @ X + R + 1e-9 * np.eye(len(beta)), grad)
        t = 1.0
        while t > 1e-4 and nll(beta + t * step) > cur:
            t *= 0.5
        beta = beta + t * step
        new = nll(beta)
        if abs(cur - new) < 1e-9:
            break
        cur = new
    return beta


def risk_features(people, capacity, temp, headliner, hour) -> np.ndarray:
    people = np.asarray(people, float)
    return np.column_stack([
        np.ones_like(people),
        np.log1p(people / 1000),
        np.maximum(0, people / np.maximum(np.asarray(capacity, float), 1) - OCC_THRESHOLD),
        np.maximum(0, np.asarray(temp, float) - HEAT_THRESHOLD),
        np.asarray(headliner, float),
        _is_night(hour).astype(float),
    ])


def _fit_risk(inc: pd.DataFrame, occ: pd.DataFrame, wx: pd.DataFrame) -> dict:
    df = occ.merge(wx[["edition", "date", "hour", "temp_c"]], on=["edition", "date", "hour"])
    cnt = inc.groupby(["edition", "date", "hour", "zone"]).size().rename("n")
    df = df.join(cnt, on=["edition", "date", "hour", "zone"]).fillna({"n": 0})
    df = _concert_cols(df)
    X = risk_features(df["people"], df["capacity"], df["temp_c"], df["headliner"], df["hour"])
    beta = _poisson_irls(X, df["n"].to_numpy(float))
    return dict(features=RISK_FEATURES, beta=[float(b) for b in beta],
                lineup_change=LINEUP_CHANGE_PRIOR, occ_threshold=OCC_THRESHOLD,
                heat_threshold=HEAT_THRESHOLD, n_incidents=int(df["n"].sum()))


def _fit_weather(wx: pd.DataFrame) -> dict:
    g = wx.groupby("hour")["temp_c"]
    return dict(mean=[float(g.mean()[h]) for h in range(24)],
                p90=[float(g.quantile(0.9)[h]) for h in range(24)])


def _fit_procurement(pr: pd.DataFrame) -> tuple[dict, dict]:
    out, loss = {}, {}
    for item, g in pr.groupby("item"):
        rule = proc.ITEM_RULES[item]
        normal = g[~g["emergency"]].copy()
        db = normal.apply(lambda r: (EDITIONS[int(r["edition"])].fest_start
                                     - dt.date.fromisoformat(r["ordered_date"])).days, axis=1)
        mult = proc.price_multiplier(db.to_numpy(), rule["flat_days"], rule["emergency_mult"])
        lp = np.log(normal["unit_price_eur"].to_numpy() / mult)
        yrs = normal["edition"].to_numpy(float) - 2027
        A = np.column_stack([np.ones_like(yrs), yrs])
        (a, infl), *_ = np.linalg.lstsq(A, lp, rcond=None)
        em = g[g["emergency"]]
        if len(em):
            base_y = np.exp(a + infl * (em["edition"].to_numpy(float) - 2027))
            emult = float(np.mean(em["unit_price_eur"].to_numpy() / base_y))
        else:
            emult = rule["emergency_mult"]
        out[item] = dict(base_price=float(math.exp(a)), emergency_mult=emult,
                         yearly_inflation=float(math.exp(infl) - 1))
        # money lost by buying in the last week vs the planned price
        extra = {}
        for y, ge in em.groupby("edition"):
            pn = normal[normal["edition"] == y]["unit_price_eur"].mean()
            extra[int(y)] = round(float(((ge["unit_price_eur"] - pn) * ge["quantity"]).sum()), 0)
        loss[item] = extra
    return out, loss


def fit(history_dir: Path = HISTORY_DIR) -> dict:
    rd = lambda n: pd.read_csv(history_dir / f"{n}.csv")  # noqa: E731
    occ, wx, pw = rd("occupancy_hourly"), rd("weather_hourly"), rd("power_hourly")
    food, inc, pr = rd("food_hourly"), rd("incidents"), rd("procurement")
    att = pd.read_csv(history_dir / "attendance_daily.csv").set_index(
        ["edition", "day_index"])["people"]
    zones, _ = load_map()
    kinds = {z: zones[z].kind for z in zones}
    kinds.update({z: kinds.get(z, "other") for z in occ["zone"].unique()})
    proc_cal, proc_loss = _fit_procurement(pr)
    return dict(
        version=1,
        zone_kinds=kinds,
        capacity=occ.groupby("zone")["capacity"].max().astype(int).to_dict(),
        occupancy=_fit_occupancy(occ, att),
        power=_fit_power(pw, occ),
        food=_fit_food(food, occ, wx, kinds),
        risk=_fit_risk(inc, occ, wx),
        weather=_fit_weather(wx),
        procurement=proc_cal,
        procurement_emergency_loss_eur=proc_loss,
        sponsor=dict(turnover={"path": 1.2, "gate": 1.5, "transport": 1.2, "plaza": 0.9,
                               "stage": 0.25, "food": 0.5, "bar": 0.4, "vip": 0.3,
                               "leisure": 0.6, "beach": 0.4, "camping": 0.1}, exposure=0.35),
    )


def save(calib: dict, path: Path = CALIB_PATH) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(calib, indent=1))
    return path


def load(path: Path = CALIB_PATH) -> dict:
    return json.loads(Path(path).read_text())


if __name__ == "__main__":
    c = fit()
    print("saved", save(c))
    print("risk beta", dict(zip(c["risk"]["features"], np.round(c["risk"]["beta"], 3))))
