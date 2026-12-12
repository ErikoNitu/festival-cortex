"""Ensemble Kalman Filter (EnKF) for live crowd data assimilation over the WorldModel.

Runs a 64-member ensemble of `WorldModel` in a single batch. When noisy, partial zone counts arrive
(e.g. from gate turnstiles, CCTV counters, or staff reports on a few zones), the stochastic EnKF
updates both observed and unobserved zones via the ensemble cross-covariance, then projects back onto
the non-negative mass-conserving simplex (`sum(x) == total`).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import torch

from . import abm
from .graph import VenueGraph
from .model import WorldModel


def _project_mass(x: torch.Tensor, total: torch.Tensor) -> torch.Tensor:
    """Clamp to >= 0 and rescale each member so total people is conserved exactly."""
    x = x.clamp(min=0.0)
    s = x.sum(dim=-1, keepdim=True).clamp(min=1e-6)
    return x * (total[:, None] / s)


@dataclass
class AssimilationResult:
    t_now: int
    times_min: list[int]
    mean: np.ndarray  # [H+1, n]
    p10: np.ndarray  # [H+1, n]
    p50: np.ndarray  # [H+1, n]
    p90: np.ndarray  # [H+1, n]
    prior_mean_now: np.ndarray  # [n] before assimilation at t_now
    post_mean_now: np.ndarray  # [n] after assimilation at t_now


class CrowdEnKF:
    """Stochastic Ensemble Kalman Filter driven by a trained `WorldModel`."""

    def __init__(
        self,
        model: WorldModel,
        g: VenueGraph,
        day: str,
        total: float,
        actions: abm.Actions | None = None,
        n_members: int = 64,
        total_rel_std: float = 0.05,
        process_noise: float = 0.015,
        inflation: float = 1.05,
        seed: int = 0,
        device: str = "cpu",
    ) -> None:
        self.model = model
        self.g = g
        self.n_members = n_members
        self.process_noise = process_noise
        self.inflation = inflation
        self.device = device
        self.rng = np.random.default_rng(seed)
        self.t = 0

        act = actions or abm.Actions()
        pop_np = abm.popularity(g, day, act.shift)
        op_np = abm.edge_mask(g, act)
        self.pop = torch.tensor(pop_np[None], dtype=torch.float32, device=device).expand(n_members, -1, -1)
        self.edge_open = torch.tensor(op_np[None], dtype=torch.bool, device=device).expand(n_members, -1, -1)

        # Ensemble member totals have slight uncertainty around nominal total
        tot_samples = total * np.clip(self.rng.normal(1.0, total_rel_std, n_members), 0.75, 1.25)
        self.total = torch.tensor(tot_samples, dtype=torch.float32, device=device)

        # Everyone starts in `pending` at t=0
        self.X = torch.zeros((n_members, g.n), dtype=torch.float32, device=device)
        self.X[:, g.pending] = self.total

    @torch.no_grad()
    def forecast(self, minutes: int, add_noise: bool = True) -> torch.Tensor:
        """Advance all ensemble members by `minutes`; returns trajectory [M, minutes+1, n]."""
        self.model.eval()
        xs = [self.X]
        x = self.X
        T_op = self.edge_open.shape[1]
        for k in range(minutes):
            t_cur = self.t + k
            x = self.model.step(x, t_cur, self.pop, self.edge_open[:, min(t_cur, T_op - 1)], self.total)
            if add_noise and self.process_noise > 0 and (t_cur + 1) % 5 == 0:
                # Multiplicative + small additive jitter every 5 minutes to maintain spread
                noise = torch.randn_like(x) * (self.process_noise * x.clamp(min=20.0))
                x = _project_mass(x + noise, self.total)
            xs.append(x)
        self.X = x
        self.t += minutes
        return torch.stack(xs, dim=1)

    @torch.no_grad()
    def assimilate(
        self,
        observations: dict[str, float],
        obs_std: dict[str, float] | float | None = None,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Assimilate partial zone observations {zone_id: people}. Returns (prior_mean, post_mean)."""
        valid = [(self.g.index[z], float(v)) for z, v in observations.items() if z in self.g.index]
        prior_mean = self.X.mean(0).cpu().numpy()
        if not valid:
            return prior_mean, prior_mean.copy()

        obs_idx = torch.tensor([i for i, _ in valid], dtype=torch.long, device=self.device)
        y = torch.tensor([v for _, v in valid], dtype=torch.float32, device=self.device)  # [p]
        p = len(valid)

        if isinstance(obs_std, dict):
            stds = [max(float(obs_std.get(self.g.ids[i], max(0.08 * v, 50.0))), 1.0) for i, v in valid]
        elif isinstance(obs_std, (int, float)):
            stds = [max(float(obs_std), 1.0)] * p
        else:
            stds = [max(0.08 * v, 50.0) for _, v in valid]
        r_std = torch.tensor(stds, dtype=torch.float32, device=self.device)
        R = torch.diag(r_std**2)

        # Mild covariance inflation around the ensemble mean
        x_bar = self.X.mean(dim=0, keepdim=True)
        A = (self.X - x_bar) * self.inflation  # [M, n]
        X_inf = x_bar + A

        HX = X_inf[:, obs_idx]  # [M, p]
        HA = HX - HX.mean(dim=0, keepdim=True)  # [M, p]
        denom = max(self.n_members - 1, 1)

        S = (HA.T @ HA) / denom + R + 1e-4 * torch.eye(p, device=self.device)  # [p, p]
        P_xy = (A.T @ HA) / denom  # [n, p]
        K = torch.linalg.solve(S, P_xy.T).T  # [n, p]

        # Perturbed observations (stochastic EnKF)
        eps = torch.tensor(
            self.rng.normal(0.0, 1.0, size=(self.n_members, p)),
            dtype=torch.float32,
            device=self.device,
        ) * r_std[None, :]
        y_pert = y[None, :] + eps  # [M, p]
        innov = y_pert - HX  # [M, p]

        X_post = X_inf + innov @ K.T
        # Keep non-negative and mass-conserving (update total gently only if observed sum exceeds total)
        X_post = _project_mass(X_post, self.total)
        self.X = X_post
        return prior_mean, self.X.mean(0).cpu().numpy()

    def quantiles(self, traj: torch.Tensor) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        """traj [M, H, n] -> (mean, p10, p50, p90) each [H, n]."""
        arr = traj.cpu().numpy()
        return (
            arr.mean(axis=0),
            np.percentile(arr, 10, axis=0),
            np.percentile(arr, 50, axis=0),
            np.percentile(arr, 90, axis=0),
        )


@torch.no_grad()
def assimilate_and_forecast(
    model: WorldModel,
    g: VenueGraph,
    day: str,
    total: float,
    t_now: int,
    observations: dict[str, float],
    horizon_min: int = 120,
    actions: abm.Actions | None = None,
    n_members: int = 64,
    obs_std: dict[str, float] | float | None = None,
    seed: int = 0,
    device: str = "cpu",
) -> AssimilationResult:
    """Roll out ensemble to `t_now`, assimilate live `observations`, and forecast `horizon_min` ahead."""
    t_now = max(0, min(int(t_now), abm.T_MIN - 2))
    horizon = max(1, min(int(horizon_min), abm.T_MIN - 1 - t_now))
    enkf = CrowdEnKF(model, g, day, total, actions=actions, n_members=n_members, seed=seed, device=device)
    if t_now > 0:
        enkf.forecast(t_now, add_noise=True)
    prior_now, post_now = enkf.assimilate(observations, obs_std=obs_std)
    traj = enkf.forecast(horizon, add_noise=True)
    mean, p10, p50, p90 = enkf.quantiles(traj)
    return AssimilationResult(
        t_now=t_now,
        times_min=list(range(t_now, t_now + horizon + 1)),
        mean=mean,
        p10=p10,
        p50=p50,
        p90=p90,
        prior_mean_now=prior_now,
        post_mean_now=post_now,
    )
