"""Learned world model of the crowd: a mass-conserving graph network over the venue.

State: people per node (zones + `pending` + `gone`). One step = one minute. A message-passing network
(4 rounds, GN-style) reads the state, the static zone attributes, the program (act popularity now, in the
next 15 and 30 minutes, ended in the last 10) and the time, and outputs for every node a split of its
people between staying and each open outgoing edge (softmax). The flow on an edge saturates smoothly at
the edge's throughput: F = thr * tanh(share * x / thr). Then x' = x - outflow + inflow, so the number of
people is conserved exactly, by construction, not through a loss term: the soft-constraint weakness of
physics-informed crowd models noted in the literature (e.g. arXiv:2508.03926).

Closed edges (what-if: a walkway or a gate shut) are masked out of the softmax, and the program is an
input, so interventions are expressed directly. Related work: NeCS (Minartz et al., Sci. Rep. 2025,
arXiv:2412.01491) and KGCS "forecaster as a simulator" (Zhang et al., 2024) learn crowd simulators with
message passing; this is the zone-level (mesoscopic) version, fast enough to run 64-member ensembles for
data assimilation (enkf.py) in well under a second.
"""

from __future__ import annotations

import math

import numpy as np
import torch
from torch import nn

from .graph import VenueGraph

HIDDEN = 96
ROUNDS = 4


def mlp(i: int, o: int, h: int = HIDDEN) -> nn.Sequential:
    return nn.Sequential(nn.Linear(i, h), nn.SiLU(), nn.Linear(h, h), nn.SiLU(), nn.Linear(h, o))


class WorldModel(nn.Module):
    def __init__(self, g: VenueGraph, minutes_per_day: int, t0_hour: int) -> None:
        super().__init__()
        self.n, self.minutes, self.t0_hour = g.n, minutes_per_day, t0_hour
        self.register_buffer("src", torch.as_tensor(g.src))
        self.register_buffer("dst", torch.as_tensor(g.dst))
        self.register_buffer("thr", torch.as_tensor(g.throughput, dtype=torch.float32))
        cap = torch.as_tensor(g.capacity, dtype=torch.float32)
        self.register_buffer("cap", cap)
        self.register_buffer("virtual", torch.as_tensor([k in ("pending", "gone") for k in g.kind]))
        static = np.concatenate(
            [g.kind_onehot(), np.log1p(g.capacity)[:, None] / 12, np.log1p(g.usable_m2)[:, None] / 12], 1
        )
        self.register_buffer("static", torch.as_tensor(static, dtype=torch.float32))
        efeat = np.stack([np.log(g.length_m) / 6, np.log(g.throughput) / 8, g.route_m / g.length_m - 1], 1)
        self.register_buffer("efeat", torch.as_tensor(efeat, dtype=torch.float32))
        n_dyn = 10
        self.enc = mlp(self.static.shape[1] + n_dyn, HIDDEN)
        self.msg = nn.ModuleList(mlp(2 * HIDDEN + 4, HIDDEN) for _ in range(ROUNDS))
        self.upd = nn.ModuleList(mlp(2 * HIDDEN, HIDDEN) for _ in range(ROUNDS))
        self.norm = nn.ModuleList(nn.LayerNorm(HIDDEN) for _ in range(ROUNDS))
        self.edge_out = mlp(2 * HIDDEN + 4, 1)
        self.stay_out = mlp(HIDDEN, 1)

    # --- features ---
    def _scale(self, total: torch.Tensor) -> torch.Tensor:
        """[B, n] normaliser: capacity for zones, the day's total for pending/gone."""
        return torch.where(self.virtual[None], total[:, None], self.cap[None].expand(len(total), -1))

    def _program(self, pop: torch.Tensor, t: int) -> torch.Tensor:
        """[B, n, 4] act popularity now, max over the next 15 and 30 min, and 'just ended' (last 10 min)."""
        T = pop.shape[1]
        now = pop[:, min(t, T - 1)]
        n15 = pop[:, t : min(t + 15, T)].amax(1) if t < T else now
        n30 = pop[:, t : min(t + 30, T)].amax(1) if t < T else now
        before = pop[:, max(t - 10, 0) : max(t, 1)].amax(1)
        ended = (before - now).clamp(min=0)
        return torch.stack([now, n15, n30, ended], -1)

    def step(self, x: torch.Tensor, t: int, pop: torch.Tensor, open_: torch.Tensor, total: torch.Tensor) -> torch.Tensor:
        """x [B, n] people at minute t -> people at t+1. pop [B, T, n]; open_ [B, E] bool; total [B]."""
        B = x.shape[0]
        ratio = x / self._scale(total)
        hour = self.t0_hour + t / 60
        tfeat = torch.tensor(
            [math.sin(2 * math.pi * hour / 24), math.cos(2 * math.pi * hour / 24), t / self.minutes],
            device=x.device,
        ).expand(B, self.n, 3)
        dyn = torch.cat(
            [ratio[..., None], torch.log1p(x)[..., None] / 12, self._program(pop, t), tfeat,
             (total / 1e5)[:, None, None].expand(B, self.n, 1)], -1)  # fmt: skip
        h = self.enc(torch.cat([self.static[None].expand(B, -1, -1), dyn], -1))
        ef = torch.cat([self.efeat[None].expand(B, -1, -1), open_[..., None].float()], -1)
        for msg, upd, norm in zip(self.msg, self.upd, self.norm):
            m = msg(torch.cat([h[:, self.src], h[:, self.dst], ef], -1))
            agg = torch.zeros_like(h).index_add_(1, self.dst, m)
            h = norm(h + upd(torch.cat([h, agg], -1)))
        e_logit = self.edge_out(torch.cat([h[:, self.src], h[:, self.dst], ef], -1)).squeeze(-1)
        e_logit = e_logit.masked_fill(~open_, -1e9)
        s_logit = self.stay_out(h).squeeze(-1)  # [B, n]
        # softmax over {stay} U {open outgoing edges} of each node
        mx = torch.maximum(
            s_logit, torch.full_like(s_logit, -1e9).scatter_reduce(1, self.src.expand(B, -1), e_logit, "amax")
        )
        ee = torch.exp(e_logit - mx[:, self.src])
        denom = torch.exp(s_logit - mx).index_add(1, self.src, ee)
        share = ee / denom[:, self.src]
        flow = self.thr * torch.tanh(share * x[:, self.src] / self.thr)
        out = torch.zeros_like(x).index_add(1, self.src, flow)
        inn = torch.zeros_like(x).index_add(1, self.dst, flow)
        return x - out + inn

    def rollout(self, x0, t0: int, minutes: int, pop, open_all, total) -> torch.Tensor:
        """[B, minutes + 1, n] from x0 at minute t0. open_all [B, T, E]."""
        xs = [x0]
        x = x0
        for k in range(minutes):
            t = t0 + k
            x = self.step(x, t, pop, open_all[:, min(t, open_all.shape[1] - 1)], total)
            xs.append(x)
        return torch.stack(xs, 1)
