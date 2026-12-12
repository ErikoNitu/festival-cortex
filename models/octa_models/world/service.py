"""High-level serving interface for the crowd WorldModel (simulation, what-if, EnKF assimilation)."""

from __future__ import annotations

import datetime as dt
import json
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch

from . import abm, enkf, graph
from .model import WorldModel
from .train import EVAL_PATH, WEIGHTS_PATH, load_trained


def _minute_to_iso(day: str, minute: int) -> str:
    t0 = dt.datetime.fromisoformat(day).replace(tzinfo=dt.UTC) + dt.timedelta(hours=abm.T0_HOUR)
    t = t0 + dt.timedelta(minutes=int(minute))
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


class WorldEngine:
    """Loads the VenueGraph + trained WorldModel and serves counterfactuals & EnKF assimilation."""

    def __init__(self, weights_path: Path = WEIGHTS_PATH, device: str = "cpu") -> None:
        self.g = graph.load()
        self.device = device
        self.weights_path = Path(weights_path)
        self.model: WorldModel | None = None
        if self.weights_path.exists():
            self.model = load_trained(self.g, self.weights_path, device=device)

    @property
    def ready(self) -> bool:
        return self.model is not None

    def info(self) -> dict[str, Any]:
        cal_path = Path(__file__).with_name("calibration.json")
        cal = json.loads(cal_path.read_text()) if cal_path.exists() else None
        ev = json.loads(EVAL_PATH.read_text()) if EVAL_PATH.exists() else None
        return {
            "ready": self.ready,
            "nodes": self.g.n,
            "zones": [self.g.ids[i] for i in self.g.zones],
            "edges": len(self.g.src),
            "days": abm.days(),
            "t0_hour_utc": abm.T0_HOUR,
            "minutes_per_day": abm.T_MIN,
            "calibration": {
                "max_specific_flow_p_m_s": cal["fundamental_diagram"]["max_specific_flow"],
                "bottleneck_specific_flow_p_m_s": cal["bottleneck_specific_flow"]["mean"],
                "samples": cal["samples"],
                "sources": cal["sources"],
            }
            if cal
            else None,
            "evaluation": ev,
        }

    @torch.no_grad()
    def simulate(
        self,
        day: str,
        total: int,
        actions: abm.Actions | None = None,
        stride_min: int = 15,
        compare_baseline: bool = True,
    ) -> dict[str, Any]:
        if self.model is None:
            raise RuntimeError(f"world model weights missing at {self.weights_path}")
        if day not in abm.days():
            raise ValueError(f"unknown day {day!r}; expected one of {abm.days()}")
        stride = max(1, min(int(stride_min), 60))
        act = actions or abm.Actions()
        has_act = bool(act.closed_edges or act.closed_gates or act.shift)

        t0 = time.perf_counter()
        pop_a = abm.popularity(self.g, day, act.shift)
        op_a = abm.edge_mask(self.g, act)

        if compare_baseline and has_act:
            pop_b = abm.popularity(self.g, day)
            op_b = abm.edge_mask(self.g, abm.Actions())
            pop = torch.tensor(np.stack([pop_a, pop_b]), dtype=torch.float32, device=self.device)
            op = torch.tensor(np.stack([op_a, op_b]), dtype=torch.bool, device=self.device)
            B = 2
        else:
            pop = torch.tensor(pop_a[None], dtype=torch.float32, device=self.device)
            op = torch.tensor(op_a[None], dtype=torch.bool, device=self.device)
            B = 1

        x0 = torch.zeros((B, self.g.n), dtype=torch.float32, device=self.device)
        x0[:, self.g.pending] = float(total)
        tot = torch.full((B,), float(total), dtype=torch.float32, device=self.device)

        traj = self.model.rollout(x0, 0, abm.T_MIN - 1, pop, op, tot).cpu().numpy()  # [B, T, n]
        occ = traj[0]
        base = traj[1] if B == 2 else None
        elapsed_ms = (time.perf_counter() - t0) * 1000

        steps = list(range(0, abm.T_MIN, stride))
        times = [_minute_to_iso(day, m) for m in steps]
        zones_out: dict[str, dict[str, Any]] = {}
        peaks = []
        for i in self.g.zones:
            zid = self.g.ids[i]
            series = occ[steps, i]
            cap = float(self.g.capacity[i])
            area = float(self.g.usable_m2[i])
            peak_m = int(np.argmax(occ[:, i]))
            peak_p = float(occ[peak_m, i])
            peak_d = peak_p / max(area, 1.0)
            entry: dict[str, Any] = {
                "kind": self.g.kind[i],
                "capacity": round(cap),
                "usable_m2": round(area, 1),
                "people": [round(float(v)) for v in series],
                "density": [round(float(v / max(area, 1.0)), 3) for v in series],
                "peak_people": round(peak_p),
                "peak_density": round(peak_d, 3),
                "peak_pct_capacity": round(100.0 * peak_p / max(cap, 1.0), 1),
                "peak_time": _minute_to_iso(day, peak_m),
            }
            if base is not None:
                delta = occ[steps, i] - base[steps, i]
                entry["delta_people"] = [round(float(v)) for v in delta]
                entry["peak_delta"] = round(float(peak_p - base[:, i].max()))
            zones_out[zid] = entry
            peaks.append({
                "zone": zid,
                "peak_people": entry["peak_people"],
                "peak_density": entry["peak_density"],
                "peak_pct_capacity": entry["peak_pct_capacity"],
                "peak_time": entry["peak_time"],
                **({"peak_delta": entry["peak_delta"]} if base is not None else {}),
            })

        peaks.sort(key=lambda r: r["peak_density"], reverse=True)
        return {
            "day": day,
            "total": int(total),
            "stride_min": stride,
            "times": times,
            "pending": [round(float(v)) for v in occ[steps, self.g.pending]],
            "gone": [round(float(v)) for v in occ[steps, self.g.gone]],
            "zones": zones_out,
            "top_crowded": peaks[:8],
            "mass_err_max": round(float(np.abs(occ.sum(1) - total).max()), 3),
            "elapsed_ms": round(elapsed_ms, 1),
        }

    def assimilate(
        self,
        day: str,
        total: int,
        t_now: int,
        observations: dict[str, float],
        horizon_min: int = 120,
        actions: abm.Actions | None = None,
        n_members: int = 64,
        stride_min: int = 15,
        obs_std: dict[str, float] | float | None = None,
    ) -> dict[str, Any]:
        if self.model is None:
            raise RuntimeError(f"world model weights missing at {self.weights_path}")
        if day not in abm.days():
            raise ValueError(f"unknown day {day!r}; expected one of {abm.days()}")
        stride = max(1, min(int(stride_min), 60))
        t0 = time.perf_counter()
        res = enkf.assimilate_and_forecast(
            self.model,
            self.g,
            day=day,
            total=float(total),
            t_now=t_now,
            observations=observations,
            horizon_min=horizon_min,
            actions=actions,
            n_members=max(8, min(int(n_members), 128)),
            obs_std=obs_std,
            device=self.device,
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000

        idx_steps = list(range(0, len(res.times_min), stride))
        if idx_steps[-1] != len(res.times_min) - 1:
            idx_steps.append(len(res.times_min) - 1)
        times = [_minute_to_iso(day, res.times_min[k]) for k in idx_steps]

        zones_out = {}
        for i in self.g.zones:
            zid = self.g.ids[i]
            area = float(self.g.usable_m2[i])
            zones_out[zid] = {
                "observed": zid in observations,
                "prior_now": round(float(res.prior_mean_now[i])),
                "post_now": round(float(res.post_mean_now[i])),
                "p10": [round(float(res.p10[k, i])) for k in idx_steps],
                "p50": [round(float(res.p50[k, i])) for k in idx_steps],
                "p90": [round(float(res.p90[k, i])) for k in idx_steps],
                "density_p50": [round(float(res.p50[k, i] / max(area, 1.0)), 3) for k in idx_steps],
                "density_p90": [round(float(res.p90[k, i] / max(area, 1.0)), 3) for k in idx_steps],
            }

        return {
            "day": day,
            "total": int(total),
            "t_now_min": res.t_now,
            "t_now_time": _minute_to_iso(day, res.t_now),
            "horizon_min": res.times_min[-1] - res.t_now,
            "n_members": n_members,
            "observed_zones": sorted(z for z in observations if z in self.g.index),
            "times": times,
            "zones": zones_out,
            "elapsed_ms": round(elapsed_ms, 1),
        }
