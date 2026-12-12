"""Ticket-sales model: Bass diffusion as a Universal Differential Equation, integrated with RK4.

    dN/dt = (p(t) + q * N / M) * (M - N)
    p(t)  = p0 + f_theta(x(t)),   f_theta(x) = p0 * (exp(g_theta(x)) - 1)   (keeps p > 0)

g_theta is a small MLP over calendar features x(t) (recent announcements, lineup announced so far,
campaign strength, relative price, rush before an announced price increase, closeness to the
festival, season progress). It is trained through a hand-written differentiable RK4 solver on all
past editions jointly (per-edition market size M_e, shared p0, q, theta), as an ensemble.

For the current edition an extended Kalman filter over the state (N, log M, log p0, log q) is run
day by day on the observed cumulative sales (Jacobians by autograd), so the p10-p90 band
shrinks as real sales come in. Ticket-type shares (log-linear, with campaign uplift) and per-day
attendance rates are fitted on history and turn total sales into attendance.forecast.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import time
from collections.abc import Iterable
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from torch import nn

from .config import (
    ARTIFACTS_DIR,
    AS_OF,
    BASE_PRICE,
    DAY_NAMES,
    EDITIONS,
    HISTORY_DIR,
    HISTORY_YEARS,
    TICKET_TYPES,
)
from .synth_sales import calendar_for, drivers, load_history

FEATURES = ["ann", "ann_cum", "camp", "price_rel", "rush", "late", "tfrac"]
N_MEMBERS = 5
# std floor added to the EKF posterior of (N, log M, log p0, log q)
DISCREPANCY = np.array([0.0, 0.015, 0.06, 0.02])
ART_NAME = "sales_model.pt"
torch.set_num_threads(min(8, torch.get_num_threads()))


# --------------------------------------------------------------------------- features


def feature_matrix(dr: dict[str, np.ndarray]) -> np.ndarray:
    return np.stack(
        [
            dr["ann"],
            dr["ann_cum"] / 10.0,
            dr["camp"],
            dr["price_mult"] - 1.0,
            dr["rush"],
            dr["late"],
            dr["tfrac"],
        ],
        axis=1,
    ).astype(np.float32)


def _campaign_rows(year: int, extra: Iterable[dict]) -> pd.DataFrame:
    rows = []
    for i, c in enumerate(extra):
        types = c.get("ticket_types") or TICKET_TYPES
        if isinstance(types, str):
            types = [types]
        kind = str(c.get("kind", "discount"))
        disc = c.get("discount_pct")
        if disc is None:
            disc = 50.0 if kind == "1+1" else 20.0
        rows.append(
            {
                "edition": year,
                "kind": kind,
                "name": c.get("name", f"scenario-{i + 1}"),
                "start": dt.date.fromisoformat(str(c["start"])[:10]),
                "end": dt.date.fromisoformat(str(c.get("end", c["start"]))[:10]),
                "discount_pct": float(disc),
                "ticket_types": ";".join(types),
                "price_eur": c.get("price_eur"),
            }
        )
    return pd.DataFrame(rows)


def build_calendar(
    hist: dict,
    year: int,
    extra_campaigns: Iterable[dict] = (),
    extra_announcements: Iterable[dict] = (),
) -> dict[str, pd.DataFrame]:
    cal = calendar_for(hist, year)
    ec = _campaign_rows(year, extra_campaigns)
    if len(ec):
        cal["campaigns"] = pd.concat([cal["campaigns"], ec], ignore_index=True)
    ea = [
        {
            "edition": year,
            "date": dt.date.fromisoformat(str(a["date"])[:10]),
            "artist": a.get("artist", "tba"),
            "popularity": float(a.get("popularity", 0.5)),
            "headliner": bool(a.get("headliner", float(a.get("popularity", 0.5)) >= 0.8)),
        }
        for a in extra_announcements
    ]
    if ea:
        cal["announcements"] = pd.concat(
            [cal["announcements"], pd.DataFrame(ea)], ignore_index=True
        )
    return cal


# --------------------------------------------------------------------------- RK4


def bass_rhs(N: torch.Tensor, p: torch.Tensor, q: torch.Tensor, M: torch.Tensor) -> torch.Tensor:
    return (p + q * N / M) * (M - N)


def rk4_step(N, p, q, M, h: float = 1.0):
    k1 = bass_rhs(N, p, q, M)
    k2 = bass_rhs(N + 0.5 * h * k1, p, q, M)
    k3 = bass_rhs(N + 0.5 * h * k2, p, q, M)
    k4 = bass_rhs(N + h * k3, p, q, M)
    return N + h / 6.0 * (k1 + 2 * k2 + 2 * k3 + k4)


def rk4_integrate(
    p: torch.Tensor, q: torch.Tensor, M: torch.Tensor, N0: torch.Tensor | None = None
) -> torch.Tensor:
    """p: [B, T] daily (piecewise-constant) innovation; q, M: [B]. Returns cumulative N at the
    end of each day, [B, T]. Differentiable."""
    B, T = p.shape
    N = torch.zeros(B, dtype=p.dtype) if N0 is None else N0
    out = []
    for t in range(T):
        N = rk4_step(N, p[:, t], q, M)
        out.append(N)
    return torch.stack(out, 1)


class GNet(nn.Module):
    def __init__(self, n_in: int = len(FEATURES), hidden: int = 16):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(n_in, hidden),
            nn.Tanh(),
            nn.Linear(hidden, hidden),
            nn.Tanh(),
            nn.Linear(hidden, 1),
        )
        nn.init.zeros_(self.net[-1].weight)
        nn.init.zeros_(self.net[-1].bias)

    def forward(self, x):
        return self.net(x).squeeze(-1)


# --------------------------------------------------------------------------- training


def _edition_arrays(hist: dict, years: list[int]):
    xs, cums, dailies = [], [], []
    for y in years:
        dr = drivers(y, calendar_for(hist, y))
        xs.append(feature_matrix(dr))
        s = hist["sales_daily"]
        s = s[s.edition == y].groupby("date").sold.sum()
        days = EDITIONS[y].sales_days
        n = np.array([s.get(d, 0) for d in days], dtype=np.float32)
        dailies.append(n)
        cums.append(np.cumsum(n))
    return xs, cums, dailies


def _fit_shares(hist: dict, years: list[int]) -> dict:
    """Multinomial log-linear: log w_k = a_k + b_k*(1 - tfrac) + beta * disc_k."""
    D, C, TF = [], [], []
    s = hist["sales_daily"]
    for y in years:
        dr = drivers(y, calendar_for(hist, y))
        days = EDITIONS[y].sales_days
        piv = (
            s[s.edition == y]
            .pivot_table(index="date", columns="ticket_type", values="sold", aggfunc="sum")
            .reindex(index=days, columns=TICKET_TYPES)
            .fillna(0)
            .to_numpy()
        )
        D.append(dr["disc"])
        C.append(piv)
        TF.append(dr["tfrac"])
    D = torch.tensor(np.concatenate(D), dtype=torch.float32)
    C = torch.tensor(np.concatenate(C), dtype=torch.float32)
    TF = torch.tensor(np.concatenate(TF), dtype=torch.float32)
    K = len(TICKET_TYPES)
    a = torch.zeros(K, requires_grad=True)
    b = torch.zeros(K, requires_grad=True)
    beta = torch.zeros(1, requires_grad=True)
    opt = torch.optim.Adam([a, b, beta], lr=0.05)
    for _ in range(400):
        logw = a + b * (1 - TF[:, None]) + beta * D
        loss = -(C * torch.log_softmax(logw, 1)).sum() / C.sum()
        opt.zero_grad()
        loss.backward()
        opt.step()
    return {"a": a.detach().tolist(), "b": b.detach().tolist(), "beta": float(beta.item())}


def shares_from(params: dict, dr: dict) -> np.ndarray:
    logw = (
        np.array(params["a"])[None, :]
        + np.array(params["b"])[None, :] * (1 - dr["tfrac"][:, None])
        + params["beta"] * dr["disc"]
    )
    w = np.exp(logw - logw.max(1, keepdims=True))
    return w / w.sum(1, keepdims=True)


def _fit_attendance(hist: dict, years: list[int]) -> dict:
    s = hist["sales_daily"]
    a = hist["attendance_daily"]
    rp, rv, rd = np.zeros(5), np.zeros(5), np.zeros(5)
    tp = tv = 0.0
    td = np.zeros(5)
    resid = []
    for y in years:
        tot = s[s.edition == y].groupby("ticket_type").sold.sum()
        ay = a[a.edition == y].sort_values("day_index")
        if len(ay) != 5:
            continue
        rp += ay["pass"].to_numpy()
        rv += ay["vip"].to_numpy()
        rd += ay["day"].to_numpy()
        tp += tot["pass"]
        tv += tot["vip"]
        td += np.array([tot[f"day-{d}"] for d in DAY_NAMES])
    rates = {"pass": (rp / tp).tolist(), "vip": (rv / tv).tolist(), "day": (rd / td).tolist()}
    for y in years:
        tot = s[s.edition == y].groupby("ticket_type").sold.sum()
        ay = a[a.edition == y].sort_values("day_index")
        if len(ay) != 5:
            continue
        pred = (
            np.array(rates["pass"]) * tot["pass"]
            + np.array(rates["vip"]) * tot["vip"]
            + np.array(rates["day"]) * np.array([tot[f"day-{d}"] for d in DAY_NAMES])
        )
        resid += list(ay.people.to_numpy() / pred - 1)
    rates["rel_sd"] = float(np.std(resid)) if resid else 0.02
    return rates


def train(
    out_dir: Path = ARTIFACTS_DIR,
    editions: list[int] = HISTORY_YEARS,
    quick: bool = False,
    hist_dir: Path = HISTORY_DIR,
    n_members: int = N_MEMBERS,
    iters: int | None = None,
    verbose: bool = True,
) -> dict:
    """Train the UDE ensemble + share and attendance models; save to out_dir/sales_model.pt."""
    t0 = time.time()
    hist = load_history(hist_dir)
    editions = list(editions)
    xs, cums, dailies = _edition_arrays(hist, editions)
    allx = np.concatenate(xs)
    mu, sd = allx.mean(0), allx.std(0) + 1e-6
    E = len(editions)
    Tm = max(len(x) for x in xs)
    X = np.zeros((E, Tm, len(FEATURES)), np.float32)
    Cm = np.zeros((E, Tm), np.float32)
    Dm = np.zeros((E, Tm), np.float32)
    mask = np.zeros((E, Tm), np.float32)
    for e in range(E):
        T = len(xs[e])
        X[e, :T] = (xs[e] - mu) / sd
        Cm[e, :T] = cums[e]
        Dm[e, :T] = dailies[e]
        mask[e, :T] = 1
    X, Cm, Dm, mask = map(torch.tensor, (X, Cm, Dm, mask))
    n_members = 2 if quick else n_members
    iters = iters or (120 if quick else 450)
    finals = torch.tensor([c[-1] for c in cums])
    c_scale = float(finals.mean())
    d_scale = float(Dm.sum() / mask.sum())

    members = []
    nets = []
    params = []
    for m in range(n_members):
        torch.manual_seed(1000 + m)
        net = GNet()
        lM = torch.log(finals * 1.05).clone().requires_grad_(True)
        lp0 = torch.tensor(math.log(0.0015)).requires_grad_(True)
        lq = torch.tensor(math.log(0.015)).requires_grad_(True)
        # bootstrap-ish: Dirichlet weights over editions per member
        w = torch.distributions.Dirichlet(torch.ones(E) * 4.0).sample() * E if m else torch.ones(E)
        nets.append(net)
        params.append((lM, lp0, lq, w))
    all_params = [p for net in nets for p in net.parameters()] + [
        t for (lM, lp0, lq, _) in params for t in (lM, lp0, lq)
    ]
    opt = torch.optim.Adam(all_params, lr=0.03)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, iters, eta_min=0.002)
    for it in range(iters):
        P, Q, M = [], [], []
        for net, (lM, lp0, lq, w) in zip(nets, params):
            g = net(X)  # [E, Tm]
            P.append(torch.exp(lp0 + g.clamp(-6, 6)))
            Q.append(torch.exp(lq).expand(E))
            M.append(torch.exp(lM))
        P, Q, M = torch.cat(P), torch.cat(Q), torch.cat(M)
        N = rk4_integrate(P, Q, M)  # [B, Tm]
        n = torch.diff(N, dim=1, prepend=torch.zeros(N.shape[0], 1))
        mk = mask.repeat(n_members, 1)
        W = torch.cat([w for (_, _, _, w) in params])[:, None]
        lc = (W * mk * ((N - Cm.repeat(n_members, 1)) / c_scale) ** 2).sum() / mk.sum()
        ld = (W * mk * ((n - Dm.repeat(n_members, 1)) / d_scale) ** 2).sum() / mk.sum()
        loss = lc * 50 + ld
        opt.zero_grad()
        loss.backward()
        opt.step()
        sched.step()
        if verbose and (it % 50 == 0 or it == iters - 1):
            print(
                f"  iter {it:4d}  loss {loss.item():.4f}  (cum {lc.item():.5f}, "
                f"daily {ld.item():.4f})  {time.time() - t0:.0f}s",
                flush=True,
            )
    for net, (lM, lp0, lq, _) in zip(nets, params):
        members.append(
            {
                "state": {k: v.detach().clone() for k, v in net.state_dict().items()},
                "log_M": dict(zip(editions, lM.detach().tolist())),
                "log_p0": float(lp0.item()),
                "log_q": float(lq.item()),
            }
        )
    art = {
        "editions": editions,
        "feat_mu": mu.tolist(),
        "feat_sd": sd.tolist(),
        "members": members,
        "shares": _fit_shares(hist, editions),
        "attendance": _fit_attendance(hist, editions),
        "hist_dir": str(hist_dir),
        "trained_s": round(time.time() - t0, 1),
    }
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    torch.save(art, out_dir / ART_NAME)
    summary = {
        "editions": editions,
        "trained_s": art["trained_s"],
        "M": {
            str(y): round(float(np.mean([math.exp(m["log_M"][y]) for m in members])))
            for y in editions
        },
        "p0": float(np.mean([math.exp(m["log_p0"]) for m in members])),
        "q": float(np.mean([math.exp(m["log_q"]) for m in members])),
        "shares": art["shares"],
        "attendance": art["attendance"],
    }
    (out_dir / "sales_model.json").write_text(json.dumps(summary, indent=2))
    if verbose:
        print(f"trained in {art['trained_s']}s -> {out_dir / ART_NAME}")
    return summary


# --------------------------------------------------------------------------- forecaster


class SalesForecaster:
    def __init__(self, art: dict, hist: dict):
        self.art = art
        self.hist = hist
        self.mu = np.array(art["feat_mu"], np.float32)
        self.sd = np.array(art["feat_sd"], np.float32)
        self.nets = []
        for m in art["members"]:
            net = GNet()
            net.load_state_dict(m["state"])
            net.eval()
            self.nets.append(net)
        self._ekf_cache: dict = {}

    @classmethod
    def load(cls, art_dir: Path = ARTIFACTS_DIR, hist_dir: Path | None = None) -> SalesForecaster:
        art = torch.load(Path(art_dir) / ART_NAME, weights_only=False)
        return cls(art, load_history(Path(hist_dir or art.get("hist_dir") or HISTORY_DIR)))

    # ---- priors
    def _prior(self, year: int, m: dict) -> tuple[np.ndarray, np.ndarray]:
        ys = np.array(self.art["editions"], float)
        lms = np.array([m["log_M"][y] for y in self.art["editions"]])
        if year in m["log_M"]:
            lM, sM = m["log_M"][year], 0.03
        elif len(ys) >= 2:
            k, b = np.polyfit(ys, lms, 1)
            lM = k * year + b
            resid = lms - (k * ys + b)
            sM = float(np.sqrt(np.mean(resid**2)) + 0.07)
        else:
            lM, sM = lms[-1], 0.12
        mean = np.array([0.0, lM, m["log_p0"], m["log_q"]])
        cov = np.diag([1e-6, sM**2, 0.15**2, 0.12**2])
        return mean, cov

    # ---- EKF over (N, logM, logp0, logq)
    def _ekf(self, year: int, g: torch.Tensor, obs: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """g: [members, T] (float64); obs: cumulative observed sales (len t_o+1).
        Returns posterior mean [members, 4] and cov [members, 4, 4] after the last observation."""
        key = (year, len(obs), hash(g[:, : len(obs)].numpy().tobytes()), hash(obs.tobytes()))
        if key in self._ekf_cache:
            return self._ekf_cache[key]
        Mm = len(self.nets)
        means, covs = zip(*[self._prior(year, m) for m in self.art["members"]])
        x = torch.tensor(np.stack(means), dtype=torch.float64)
        P = torch.tensor(np.stack(covs), dtype=torch.float64)

        def step(s, gt):
            N = rk4_step(s[0], torch.exp(s[2] + gt), torch.exp(s[3]), torch.exp(s[1]))
            return torch.stack([N, s[1], s[2], s[3]])

        jac = torch.func.vmap(torch.func.jacrev(step), in_dims=(0, 0))
        stepv = torch.func.vmap(step, in_dims=(0, 0))
        H = torch.tensor([1.0, 0, 0, 0], dtype=torch.float64)
        eye = torch.eye(4, dtype=torch.float64)
        for t, y in enumerate(obs):
            gt = g[:, t]
            F = jac(x, gt)
            xn = stepv(x, gt)
            n_pred = (xn[:, 0] - x[:, 0]).clamp(min=1.0)
            Qp = torch.zeros(Mm, 4, 4, dtype=torch.float64)
            Qp[:, 0, 0] = (0.12 * n_pred + 5.0) ** 2
            Qp[:, 1, 1] = 1e-6
            Qp[:, 2, 2] = 4e-5
            Qp[:, 3, 3] = 1e-6
            P = F @ P @ F.transpose(1, 2) + Qp
            x = xn
            S = P[:, 0, 0] + 25.0
            K = P[:, :, 0] / S[:, None]
            innov = float(y) - x[:, 0]
            x = x + K * innov[:, None]
            P = (eye - K[:, :, None] * H[None, None, :]) @ P
            P = 0.5 * (P + P.transpose(1, 2))
        res = (x.numpy(), P.numpy())
        if len(self._ekf_cache) > 64:
            self._ekf_cache.clear()
        self._ekf_cache[key] = res
        return res

    # ---- main entry
    def forecast(
        self,
        year: int = 2027,
        extra_campaigns: Iterable[dict] = (),
        extra_announcements: Iterable[dict] = (),
        observed_until: dt.date | None = AS_OF,
        n_samples: int = 200,
    ) -> dict:
        ed = EDITIONS[year]
        days = ed.sales_days
        T = len(days)
        cal = build_calendar(self.hist, year, extra_campaigns, extra_announcements)
        dr = drivers(year, cal)
        X = torch.tensor((feature_matrix(dr) - self.mu) / self.sd)
        with torch.no_grad():
            g = torch.stack([net(X) for net in self.nets]).double().clamp(-6, 6)  # [Mm, T]
        Mm = g.shape[0]

        # observed sales
        if isinstance(observed_until, str):
            observed_until = dt.date.fromisoformat(observed_until)
        s = self.hist["sales_daily"]
        s = s[s.edition == year]
        t_o = -1
        if observed_until is not None and len(s):
            last = min(observed_until, max(s.date), days[-1])
            t_o = (last - days[0]).days
        if t_o >= 0:
            obs_s = s[s.date <= days[t_o]]
            piv = (
                obs_s.pivot_table(index="date", columns="ticket_type", values="sold", aggfunc="sum")
                .reindex(index=days[: t_o + 1], columns=TICKET_TYPES)
                .fillna(0)
            )
            obs_by_type = piv.to_numpy()  # [t_o+1, K]
            obs_daily = obs_by_type.sum(1)
            obs_cum = np.cumsum(obs_daily)
            obs_rev = float(obs_s.revenue_eur.sum())
        else:
            obs_by_type = np.zeros((0, len(TICKET_TYPES)))
            obs_cum = np.zeros(0)
            obs_rev = 0.0

        if t_o >= 0:
            mean, cov = self._ekf(year, g, obs_cum.astype(np.float64))
            # model-discrepancy floor: the posterior never gets tighter than the structural error
            # the ensemble shows on held-out editions (calibrated on the 2026 backtest)
            cov = cov + np.diag(DISCREPANCY**2)[None]
        else:
            mean, cov = (
                np.stack(a) for a in zip(*[self._prior(year, m) for m in self.art["members"]])
            )
        # sample parameters per member
        gen = torch.Generator().manual_seed(12345)
        per = int(math.ceil(n_samples / Mm))
        samp, gs = [], []
        for k in range(Mm):
            L = np.linalg.cholesky(cov[k] + np.eye(4) * 1e-10)
            z = torch.randn(per, 4, generator=gen, dtype=torch.float64).numpy()
            samp.append(mean[k] + z @ L.T)
            gs.append(g[k].expand(per, T))
        samp = np.concatenate(samp)[:n_samples]
        G = torch.cat(gs)[:n_samples]
        st = torch.tensor(samp)
        N0 = torch.full((n_samples,), float(obs_cum[-1]) if t_o >= 0 else 0.0, dtype=torch.float64)
        if t_o + 1 < T:
            # Extra artist announcements expand the addressable market M (e.g. a surprise global
            # headliner draws ~+12% new festivalgoers, not just pull-forward within the old cap).
            extra_m = 1.0 + min(
                0.45,
                sum(
                    0.08
                    * float(a.get("popularity", 0.5))
                    * (1.5 if a.get("headliner", float(a.get("popularity", 0.5)) >= 0.8) else 1.0)
                    for a in (extra_announcements or ())
                ),
            )
            with torch.no_grad():
                P = torch.exp(st[:, 2:3] + G[:, t_o + 1 :])
                Nf = rk4_integrate(P, torch.exp(st[:, 3]), torch.exp(st[:, 1]) * extra_m, N0).numpy()
        else:
            Nf = np.zeros((n_samples, 0))
        Nf = np.maximum.accumulate(np.maximum(Nf, N0.numpy()[:, None]), axis=1)
        daily_f = np.diff(np.concatenate([N0.numpy()[:, None], Nf], 1), axis=1)  # [S, Tf]

        shares = shares_from(self.art["shares"], dr)  # [T, K]
        price = (
            np.array([[BASE_PRICE[k] for k in TICKET_TYPES]])
            * dr["price_mult"][:, None]
            * (1 - dr["disc"])
        )
        sh_f = shares[t_o + 1 :]
        by_type_s = obs_by_type.sum(0)[None, :] + daily_f @ sh_f  # [S, K]
        rev_s = obs_rev + daily_f @ (sh_f * price[t_o + 1 :]).sum(1)
        cum_s = np.concatenate([np.repeat(obs_cum[None, :], n_samples, 0), Nf], 1)  # [S, T]

        # attendance per sample
        r = self.art["attendance"]
        K = {k: i for i, k in enumerate(TICKET_TYPES)}
        day_tot = np.stack([by_type_s[:, K[f"day-{d}"]] for d in DAY_NAMES], 1)
        att_pass = by_type_s[:, [K["pass"]]] * np.array(r["pass"])[None]
        att_vip = by_type_s[:, [K["vip"]]] * np.array(r["vip"])[None]
        att_day = day_tot * np.array(r["day"])[None]
        noise = (
            1
            + r.get("rel_sd", 0.02)
            * torch.randn(n_samples, 5, generator=gen, dtype=torch.float64).numpy()
        )
        att = (att_pass + att_vip + att_day) * noise  # [S, 5]

        q = lambda a, pct: np.percentile(a, pct, axis=0)
        c50, c10, c90 = q(cum_s, 50), q(cum_s, 10), q(cum_s, 90)
        curve = []
        for t, d in enumerate(days):
            observed = t <= t_o
            curve.append(
                {
                    "date": d.isoformat(),
                    "sold": int(round(c50[t])),
                    "p10": int(round(c10[t])),
                    "p90": int(round(c90[t])),
                    "observed": bool(observed),
                }
            )
        a50, a10, a90 = q(att, 50), q(att, 10), q(att, 90)
        attendance_days = [
            {
                "date": fd.isoformat(),
                "people": int(round(a50[i])),
                "p10": int(round(a10[i])),
                "p90": int(round(a90[i])),
                "by_type": {
                    "pass": int(round(np.median(att_pass[:, i]))),
                    "vip": int(round(np.median(att_vip[:, i]))),
                    "day": int(round(np.median(att_day[:, i]))),
                },
            }
            for i, fd in enumerate(ed.fest_days)
        ]
        return {
            "curve": curve,
            "revenue_eur": round(float(np.median(rev_s)), 2),
            "revenue_p10_eur": round(float(np.percentile(rev_s, 10)), 2),
            "revenue_p90_eur": round(float(np.percentile(rev_s, 90)), 2),
            "tickets_total": int(round(c50[-1])),
            "by_type": {k: int(round(v)) for k, v in zip(TICKET_TYPES, np.median(by_type_s, 0))},
            "observed_until": days[t_o].isoformat() if t_o >= 0 else None,
            "attendance_days": attendance_days,
            "attendance_samples": att,
        }


def _main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["train", "forecast"])
    ap.add_argument("--quick", action="store_true")
    a = ap.parse_args()
    if a.cmd == "train":
        train(quick=a.quick)
    else:
        f = SalesForecaster.load()
        t = time.time()
        r = f.forecast()
        print(
            json.dumps(
                {k: v for k, v in r.items() if k not in ("curve", "attendance_samples")}, indent=2
            )
        )
        print(f"forecast in {time.time() - t:.2f}s")


if __name__ == "__main__":
    _main()
