"""Calibrate the crowd physics on real data (run on a GPU machine; writes world/calibration.json).

There is no public dataset of zone occupancy over a music-festival day (the Bluetooth / Wi-Fi studies at
Ghent, Roskilde, Sonar or SAIL did not release their data). What is public, and what we use, is real
pedestrian data at the scale where the physics lives:

* Lyon, Fete des Lumieres 2022 (Madras project, Zenodo 10.5281/zenodo.13830435, CC-BY 4.0): ~7,000
  trajectories of a dense festival crowd from overhead and CCTV cameras.
  -> the speed-density relation (fundamental diagram) of a festival crowd, with p10/p50/p90.
* Juelich HERMES 2009 bottleneck (10.34735/ped.2009.6): flow through openings 2.4-5.0 m wide.
  -> specific flow (people per metre of width per second) of a saturated passage.
* Juelich BaSiGo 2013 entrance experiments (10.34735/ped.2013.1, 10.34735/ped.2013.2): a crowd entering
  through a concert-style entrance, with and without guiding barriers.
  -> throughput of an unscanned entrance (used for exit lanes, where nobody scans tickets).

Usage: python -m octa_models.world.realdata --lyon DIR --juelich DIR [--device cuda]
"""

from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import numpy as np
import torch

OUT = Path(__file__).with_name("calibration.json")
K_NEIGHBOURS = 6  # local density from the distance to the 6th neighbour
BORDER_M = 2.0  # ignore people this close to the edge of the camera field (their density is undercounted)


def read_traj(path: Path, cols: dict[str, int], unit: float) -> np.ndarray:
    """-> [m, 4] (id, frame, x m, y m) from a PeTrack-style text file (comments start with #)."""
    raw = np.loadtxt(path, comments="#", usecols=(cols["id"], cols["frame"], cols["x"], cols["y"]), ndmin=2)
    raw[:, 2:] *= unit
    return raw


def density_speed(traj: np.ndarray, fps: float, device: str, every_s: float = 0.5, dt_s: float = 0.5):
    """Per person and sampled frame: (local density p/m2, speed m/s). kNN density on the GPU."""
    ids, frames = traj[:, 0].astype(np.int64), traj[:, 1].astype(np.int64)
    step, lag = max(round(fps * every_s), 1), max(round(fps * dt_s), 1)
    # index (id, frame) -> position, to difference positions over +-lag frames
    key = ids * 10_000_000 + frames
    order = np.argsort(key)
    key_s, pos_s = key[order], traj[order, 2:4]

    def at(k: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        i = np.clip(np.searchsorted(key_s, k), 0, len(key_s) - 1)
        return key_s[i] == k, pos_s[i]

    lo, hi = traj[:, 2:4].min(0) + BORDER_M, traj[:, 2:4].max(0) - BORDER_M
    rho_all, v_all = [], []
    for f in range(int(frames.min()), int(frames.max()) + 1, step):
        sel = frames == f
        if sel.sum() < K_NEIGHBOURS + 2:
            continue
        p = torch.as_tensor(traj[sel, 2:4], device=device, dtype=torch.float32)
        d = torch.cdist(p, p)
        r = d.topk(K_NEIGHBOURS + 1, largest=False).values[:, -1]  # +1: distance to self is 0
        rho = (K_NEIGHBOURS / (np.pi * r.clamp(min=0.15) ** 2)).cpu().numpy()
        k = ids[sel] * 10_000_000 + f
        ok_a, a = at(k - lag)
        ok_b, b = at(k + lag)
        xy = traj[sel, 2:4]
        inner = np.all((xy > lo) & (xy < hi), 1)
        ok = ok_a & ok_b & inner
        v = np.linalg.norm(b - a, axis=1) / (2 * lag / fps)
        rho_all.append(rho[ok])
        v_all.append(v[ok])
    return np.concatenate(rho_all), np.concatenate(v_all)


def fit_weidmann(rho: np.ndarray, v: np.ndarray, device: str) -> dict:
    """v(rho) = v0 * (1 - exp(-gamma * (1/rho - 1/rho_max))), least squares on density-bin medians."""
    bins = np.arange(0.2, 6.01, 0.2)
    mid, med, q10, q90, n = [], [], [], [], []
    for a, b in itertools.pairwise(bins):
        s = (rho >= a) & (rho < b)
        if s.sum() >= 200:
            mid.append((a + b) / 2), med.append(np.median(v[s])), n.append(int(s.sum()))
            q10.append(np.quantile(v[s], 0.1)), q90.append(np.quantile(v[s], 0.9))
    x, y = torch.tensor(mid, device=device), torch.tensor(med, device=device)
    w = torch.tensor(n, device=device, dtype=torch.float32).sqrt()
    # parameters through softplus so they stay positive; start at Weidmann's values
    raw = torch.tensor([1.34, 1.913, 5.4], device=device).log().expm1().log().requires_grad_(True)
    opt = torch.optim.Adam([raw], lr=0.03)
    for _ in range(3000):
        v0, gamma, rmax = torch.nn.functional.softplus(raw)
        pred = v0 * (1 - torch.exp(-gamma * (1 / x - 1 / rmax)))
        loss = (w * (pred - y) ** 2).sum() / w.sum()
        opt.zero_grad(), loss.backward(), opt.step()
    v0, gamma, rmax = (float(t) for t in torch.nn.functional.softplus(raw))
    flow = np.array(mid) * np.array(med)
    return {
        "v0": round(v0, 3), "gamma": round(gamma, 3), "rho_max": round(rmax, 2),
        "rmse": round(float(loss.sqrt()), 4),
        "bins": [{"rho": round(m, 2), "v_p10": round(a, 3), "v_p50": round(b, 3), "v_p90": round(c, 3), "n": k}
                 for m, a, b, c, k in zip(mid, q10, med, q90, n)],
        "max_specific_flow": round(float(flow.max()), 3),  # p/m/s at the density of maximum flow
        "rho_at_max_flow": round(float(np.array(mid)[flow.argmax()]), 2),
    }  # fmt: skip


def bottleneck_flow(path: Path, width_m: float, fps: float) -> float:
    """Steady-state specific flow (p/m/s) through the opening at y = 0 (HERMES: people walk towards -y)."""
    t = read_traj(path, {"id": 0, "frame": 1, "x": 2, "y": 3}, 0.01)
    cross = []
    for pid in np.unique(t[:, 0]):
        tr = t[t[:, 0] == pid]
        tr = tr[np.argsort(tr[:, 1])]
        s = np.nonzero((tr[:-1, 3] > 0) & (tr[1:, 3] <= 0))[0]
        if len(s):
            cross.append(tr[s[0], 1] / fps)
    cross = np.sort(cross)
    # steady state: drop the first and last 15% of crossings (start-up and emptying)
    a, b = int(len(cross) * 0.15), int(len(cross) * 0.85)
    flow = (b - a) / max(cross[b - 1] - cross[a], 1e-6)
    return flow / width_m


def entrance_flow(path: Path, fps: float) -> dict:
    """People per second through an entrance: trajectories end when people pass it."""
    t = read_traj(path, {"id": 0, "frame": 1, "x": 2, "y": 3}, 0.01)
    ends = np.array([t[t[:, 0] == pid, 1].max() for pid in np.unique(t[:, 0])]) / fps
    ends = np.sort(ends)
    a, b = int(len(ends) * 0.15), int(len(ends) * 0.85)
    return {"people": len(ends), "per_s": round((b - a) / max(ends[b - 1] - ends[a], 1e-6), 3)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lyon", type=Path, required=True)
    ap.add_argument("--juelich", type=Path, required=True)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    a = ap.parse_args()

    rho, v = [], []
    for f in sorted((a.lyon / "TopView_trajectories").glob("*.txt")):
        r, s = density_speed(read_traj(f, {"id": 0, "frame": 1, "x": 2, "y": 3}, 1.0), 30, a.device)
        rho.append(r), v.append(s)
        print(f"{f.name}: {len(r)} samples, median density {np.median(r):.2f} p/m2, median speed {np.median(s):.2f} m/s")
    for f in sorted((a.lyon / "LargeView_trajectories").glob("LargeView_zoom_*.txt")):
        r, s = density_speed(read_traj(f, {"id": 0, "frame": 1, "x": 2, "y": 3}, 1.0), 10, a.device)
        rho.append(r), v.append(s)
        print(f"{f.name}: {len(r)} samples, median density {np.median(r):.2f} p/m2, median speed {np.median(s):.2f} m/s")
    rho, v = np.concatenate(rho), np.concatenate(v)
    keep = (v < 3.0) & (rho > 0.05)  # drop tracking glitches
    fd = fit_weidmann(rho[keep], v[keep], a.device)
    print("fundamental diagram:", {k: fd[k] for k in ("v0", "gamma", "rho_max", "rmse", "max_specific_flow")})

    js = {}
    for f in sorted((a.juelich / "2009bottleneck_trajectories_txt").glob("ao-*-400.txt")):
        width = int(f.stem.split("-")[1]) / 100
        js[width] = round(bottleneck_flow(f, width, fps=16), 3)
    print("bottleneck specific flow p/m/s by width:", js)
    ent = {}
    for f in sorted(a.juelich.glob("2013entrance_*_trajectories_txt/*.txt")):
        ent[f"{f.parent.name.split('_')[0].replace('2013', '')}/{f.stem}"] = entrance_flow(f, fps=25)
    print("entrance throughput:", ent)

    out = {
        "fundamental_diagram": fd,
        "bottleneck_specific_flow": {"by_width_m": js, "mean": round(float(np.mean(list(js.values()))), 3)},
        "entrance": ent,
        "samples": int(keep.sum()),
        "sources": {
            "lyon": "Madras / Fete des Lumieres 2022, doi:10.5281/zenodo.13830435 (CC-BY 4.0)",
            "hermes_bottleneck": "Juelich HERMES 2009, doi:10.34735/ped.2009.6",
            "basigo_entrance": "Juelich BaSiGo 2013, doi:10.34735/ped.2013.1 and doi:10.34735/ped.2013.2",
        },
    }
    OUT.write_text(json.dumps(out, indent=1))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
