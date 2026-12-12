"""Train and evaluate the mass-conserving crowd WorldModel against the calibrated ABM.

Generates episodes from `abm.py` (spanning all 5 days, attendance levels, and random interventions:
closed walkways, closed gates, shifted stage slots), trains `WorldModel` with a multi-step rollout
curriculum + pushforward full-day chunks, and evaluates full-day (14 h / 840 min) rollouts on
held-out episodes and paired counterfactual interventions.

Usage:
    python -m octa_models.world.train [--episodes 240] [--epochs 120] [--device cuda]
"""

from __future__ import annotations

import argparse
import json
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import torch

from . import abm, graph
from .model import WorldModel

WEIGHTS_PATH = Path(__file__).with_name("weights.pt")
EVAL_PATH = Path(__file__).with_name("eval.json")


def _sim_one(args: tuple[int, str, int, bool, bool]) -> tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    seed, day, total, use_actions, use_rand_params = args
    g = graph.load()
    rng = np.random.default_rng(seed)
    actions = abm.random_actions(g, rng) if use_actions else abm.Actions()
    params = abm.random_params(rng) if use_rand_params else abm.Params()
    ep = abm.simulate(g, day, total, rng, actions=actions, params=params)
    return ep.occupancy, ep.popularity, ep.edge_open, ep.total


def generate_dataset(
    n_episodes: int, seed: int = 42, workers: int = 8
) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    """Generate (occ [N, T, n], pop [N, T, n], open [N, T, E], total [N]) from the ABM."""
    rng = np.random.default_rng(seed)
    all_days = abm.days()
    jobs = []
    for i in range(n_episodes):
        day = all_days[i % len(all_days)]
        total = int(rng.integers(55_000, 165_000))
        use_actions = bool(rng.random() < 0.70)
        use_rand_params = bool(rng.random() < 0.35)
        jobs.append((seed * 10_000 + i, day, total, use_actions, use_rand_params))

    if workers > 1:
        with ProcessPoolExecutor(max_workers=workers) as ex:
            rows = list(ex.map(_sim_one, jobs))
    else:
        rows = [_sim_one(j) for j in jobs]

    occ = torch.tensor(np.stack([r[0] for r in rows]), dtype=torch.float32)
    pop = torch.tensor(np.stack([r[1] for r in rows]), dtype=torch.float32)
    op = torch.tensor(np.stack([r[2] for r in rows]), dtype=torch.bool)
    tot = torch.tensor([r[3] for r in rows], dtype=torch.float32)
    return occ, pop, op, tot


def rollout_loss(
    model: WorldModel,
    pred: torch.Tensor,
    target: torch.Tensor,
    total: torch.Tensor,
) -> torch.Tensor:
    """Scale-balanced trajectory loss: capacity-normalized L1 + people-weighted L1."""
    scale = model._scale(total)[:, None, :].clamp(min=100.0)
    # 1. Capacity-normalized L1 (gives small zones equal voice; no Huber deadzone near 0)
    l_norm = (pred - target).abs().div(scale).mean()
    # 2. People-weighted L1 (normalized by total / n so large stages stay sharp)
    p_scale = (total[:, None, None] / model.n).clamp(min=1.0)
    l_ppl = (pred - target).abs().div(p_scale).mean()
    return l_norm + 0.75 * l_ppl


def _add_mass_noise(x: torch.Tensor, total: torch.Tensor, rel_std: float) -> torch.Tensor:
    """MeshGraphNets-style state perturbation on the mass-conserving simplex."""
    if rel_std <= 0:
        return x
    noise = torch.randn_like(x) * (rel_std * x.clamp(min=20.0))
    x_n = (x + noise).clamp(min=0.0)
    return x_n * (total / x_n.sum(dim=-1).clamp(min=1.0))[:, None]


def train_model(
    n_train: int = 240,
    n_val: int = 24,
    epochs: int = 90,
    batch_size: int = 64,
    lr: float = 1.5e-3,
    device: str = "cuda",
    workers: int = 8,
    seed: int = 42,
    resample_every: int = 25,
    ema_decay: float = 0.985,
) -> tuple[WorldModel, dict]:
    t_start = time.perf_counter()
    torch.manual_seed(seed)
    np.random.seed(seed)
    g = graph.load()

    print(f"Generating {n_train} train + {n_val} val ABM episodes ({workers} workers)...", flush=True)
    t0 = time.perf_counter()
    tr_occ, tr_pop, tr_op, tr_tot = generate_dataset(n_train, seed=seed, workers=workers)
    va_occ, va_pop, va_op, va_tot = generate_dataset(n_val, seed=seed + 999, workers=workers)
    print(f"Dataset ready in {time.perf_counter() - t0:.1f}s: train={tuple(tr_occ.shape)}, val={tuple(va_occ.shape)}", flush=True)

    tr_occ, tr_pop, tr_op, tr_tot = (x.to(device) for x in (tr_occ, tr_pop, tr_op, tr_tot))
    va_occ, va_pop, va_op, va_tot = (x.to(device) for x in (va_occ, va_pop, va_op, va_tot))

    model = WorldModel(g, abm.T_MIN, abm.T0_HOUR).to(device)
    # Moderate negative bias on edge flow logits (~18% of throughput/min at init, healthy gradients)
    with torch.no_grad():
        model.edge_out[-1].bias.fill_(-1.5)

    # EMA weights (stabilizes long autoregressive rollouts, standard in GraphCast / MeshGraphNets)
    ema_state = {k: v.detach().clone() for k, v in model.state_dict().items()}

    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=2e-4)
    warmup = max(5, epochs // 15)

    def lr_lambda(ep_idx: int) -> float:
        if ep_idx < warmup:
            return (ep_idx + 1) / warmup
        prog = (ep_idx - warmup) / max(epochs - warmup, 1)
        return 0.03 + 0.97 * 0.5 * (1.0 + np.cos(np.pi * prog))

    sched = torch.optim.lr_scheduler.LambdaLR(opt, lr_lambda)

    T = abm.T_MIN
    chunk = 60
    n_chunks = (T - 1 + chunk - 1) // chunk
    best_val = float("inf")
    best_state = None

    # Full-day truncated BPTT from t=0 with:
    #   - gradient accumulation across all chunks before each step
    #   - mass-conserving state noise at chunk boundaries (pushforward robustness)
    #   - online ABM episode resampling every `resample_every` epochs (prevents memorization)
    #   - EMA weight tracking + best-val checkpointing
    for ep in range(1, epochs + 1):
        if resample_every > 0 and ep > 1 and (ep - 1) % resample_every == 0:
            tr_occ, tr_pop, tr_op, tr_tot = generate_dataset(n_train, seed=seed + ep, workers=workers)
            tr_occ, tr_pop, tr_op, tr_tot = (x.to(device) for x in (tr_occ, tr_pop, tr_op, tr_tot))
            print(f"  [epoch {ep}] resampled {n_train} fresh ABM episodes", flush=True)

        model.train()
        perm = torch.randperm(n_train, device=device)
        ep_loss = 0.0
        n_batches = 0

        for i in range(0, n_train, batch_size):
            idx = perm[i : i + batch_size]
            occ_b, pop_b, op_b, tot_b = tr_occ[idx], tr_pop[idx], tr_op[idx], tr_tot[idx]

            opt.zero_grad()
            x = occ_b[:, 0]
            batch_loss = 0.0
            for t0_m in range(0, T - 1, chunk):
                steps = min(chunk, T - 1 - t0_m)
                if t0_m > 0:
                    x = _add_mass_noise(x, tot_b, rel_std=0.005)
                pred = model.rollout(x, t0_m, steps, pop_b, op_b, tot_b)[:, 1:]
                target = occ_b[:, t0_m + 1 : t0_m + 1 + steps]
                loss = rollout_loss(model, pred, target, tot_b) / n_chunks
                loss.backward()
                batch_loss += float(loss.item())
                x = pred[:, -1].detach()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            with torch.no_grad():
                for k, v in model.state_dict().items():
                    if v.is_floating_point():
                        ema_state[k].mul_(ema_decay).add_(v, alpha=1.0 - ema_decay)
                    else:
                        ema_state[k].copy_(v)
            ep_loss += batch_loss
            n_batches += 1

        sched.step()

        if ep % 5 == 0 or ep == epochs:
            # Evaluate both live and EMA weights; keep whichever is better
            raw_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
            best_ep_val = float("inf")
            best_ep_tag = "raw"
            best_ep_metrics = (0.0, 0.0)
            for tag, st in (("raw", raw_state), ("ema", ema_state)):
                model.load_state_dict(st)
                model.eval()
                with torch.no_grad():
                    pred_va = model.rollout(va_occ[:, 0], 0, T - 1, va_pop, va_op, va_tot)
                    vl = float(rollout_loss(model, pred_va[:, 1:], va_occ[:, 1:], va_tot).item())
                    z_mae = float((pred_va[:, :, :-2] - va_occ[:, :, :-2]).abs().mean().item())
                    ms_idx = g.index["zone:main-stage"]
                    ms_mae = float((pred_va[:, :, ms_idx] - va_occ[:, :, ms_idx]).abs().mean().item())
                if vl < best_ep_val:
                    best_ep_val, best_ep_tag, best_ep_metrics = vl, tag, (z_mae, ms_mae)
                if vl < best_val:
                    best_val = vl
                    best_state = {k: v.detach().cpu().clone() for k, v in st.items()}
            model.load_state_dict(raw_state)
            print(
                f"epoch {ep:3d}/{epochs} [{best_ep_tag}] train={ep_loss/max(n_batches,1):.4f} "
                f"val={best_ep_val:.4f} zone_mae={best_ep_metrics[0]:6.1f} "
                f"main_stage_mae={best_ep_metrics[1]:6.1f} best={best_val:.4f} "
                f"({time.perf_counter() - t_start:.0f}s)",
                flush=True,
            )

    assert best_state is not None
    model.load_state_dict(best_state)
    model.eval()

    metrics = evaluate(model, g, device=device)
    metrics["train_episodes"] = n_train
    metrics["val_episodes"] = n_val
    metrics["epochs"] = epochs
    metrics["train_seconds"] = round(time.perf_counter() - t_start, 1)
    return model, metrics


@torch.no_grad()
def evaluate(model: WorldModel, g: graph.VenueGraph, device: str = "cpu") -> dict:
    """Evaluate full-day accuracy + counterfactual intervention fidelity on held-out scenarios."""
    model.eval()
    rng = np.random.default_rng(20270710)
    sat = abm.days()[3]  # Saturday
    total = 140_000

    scenarios = {
        "sat_baseline": abm.Actions(),
        "sat_closed_gate_north": abm.Actions(closed_gates=[("zone:gate-north", 120, 240)]),
        "sat_closed_main_path": abm.Actions(
            closed_edges=[("zone:main-stage", "zone:path-central", 390, 480)]  # main approach, at the headliner
            if _has_edge(g, "zone:main-stage", "zone:path-central")
            else [_first_walk_edge(g, 420, 540)]
        ),
        "sat_headliner_shift_60": abm.Actions(shift={"zone:main-stage": 60}),
    }

    results = {}
    base_abm = None
    base_wm = None
    for name, act in scenarios.items():
        ep = abm.simulate(g, sat, total, np.random.default_rng(100), actions=act)
        x0 = torch.tensor(ep.occupancy[0:1], dtype=torch.float32, device=device)
        pop = torch.tensor(ep.popularity[None], dtype=torch.float32, device=device)
        op = torch.tensor(ep.edge_open[None], dtype=torch.bool, device=device)
        tot = torch.tensor([float(ep.total)], dtype=torch.float32, device=device)

        t0 = time.perf_counter()
        pred = model.rollout(x0, 0, abm.T_MIN - 1, pop, op, tot)[0].cpu().numpy()
        elapsed_ms = (time.perf_counter() - t0) * 1000

        z_err = np.abs(pred[:, :-2] - ep.occupancy[:, :-2])
        ms = g.index["zone:main-stage"]
        peak_true = float(ep.occupancy[:, ms].max())
        peak_pred = float(pred[:, ms].max())
        mass_err = float(np.abs(pred.sum(1) - ep.total).max())

        r = {
            "zone_mae": round(float(z_err.mean()), 1),
            "zone_rmse": round(float(np.sqrt((z_err**2).mean())), 1),
            "main_stage_mae": round(float(np.abs(pred[:, ms] - ep.occupancy[:, ms]).mean()), 1),
            "main_stage_peak_true": round(peak_true),
            "main_stage_peak_pred": round(peak_pred),
            "mass_err_max": round(mass_err, 3),
            "rollout_ms": round(elapsed_ms, 1),
        }
        if name == "sat_baseline":
            base_abm, base_wm = ep.occupancy, pred
        elif base_abm is not None and base_wm is not None:
            # the simulator's effect of the intervention, averaged over seeds so its noise doesn't count
            d_true = np.mean(
                [abm.simulate(g, sat, total, np.random.default_rng(s), actions=act).occupancy[:, :-2]
                 - abm.simulate(g, sat, total, np.random.default_rng(s)).occupancy[:, :-2]
                 for s in (100, 101, 102, 103)], 0).ravel()  # fmt: skip
            d_pred = (pred[:, :-2] - base_wm[:, :-2]).ravel()
            corr = float(np.corrcoef(d_true, d_pred)[0, 1]) if d_true.std() > 1e-3 else 0.0
            r["intervention_delta_corr"] = round(corr, 3)
        results[name] = r

    # Multi-day test across all 5 days with varying totals
    day_maes = []
    for i, d in enumerate(abm.days()):
        tot_d = int(rng.integers(75_000, 150_000))
        ep = abm.simulate(g, d, tot_d, np.random.default_rng(500 + i))
        x0 = torch.tensor(ep.occupancy[0:1], dtype=torch.float32, device=device)
        pop = torch.tensor(ep.popularity[None], dtype=torch.float32, device=device)
        op = torch.tensor(ep.edge_open[None], dtype=torch.bool, device=device)
        tot = torch.tensor([float(ep.total)], dtype=torch.float32, device=device)
        pred = model.rollout(x0, 0, abm.T_MIN - 1, pop, op, tot)[0].cpu().numpy()
        day_maes.append(float(np.abs(pred[:, :-2] - ep.occupancy[:, :-2]).mean()))

    return {
        "scenarios": results,
        "five_day_mean_zone_mae": round(float(np.mean(day_maes)), 1),
        "params": int(sum(p.numel() for p in model.parameters())),
    }


def _has_edge(g: graph.VenueGraph, a: str, b: str) -> bool:
    try:
        g.edge(a, b)
        return True
    except KeyError:
        return False


def _first_walk_edge(g: graph.VenueGraph, start: int, end: int) -> tuple[str, str, int, int]:
    for s, d in zip(g.src, g.dst):
        if s < d and g.kind[s] in ("path", "plaza") and g.kind[d] not in ("pending", "gone"):
            return (g.ids[s], g.ids[d], start, end)
    return (g.ids[int(g.src[0])], g.ids[int(g.dst[0])], start, end)


def save_checkpoint(model: WorldModel, metrics: dict, path: Path = WEIGHTS_PATH) -> None:
    torch.save(
        {
            "state_dict": {k: v.cpu() for k, v in model.state_dict().items()},
            "minutes_per_day": model.minutes,
            "t0_hour": model.t0_hour,
            "n_nodes": model.n,
            "metrics": metrics,
        },
        path,
    )
    EVAL_PATH.write_text(json.dumps(metrics, indent=2))


def load_trained(g: graph.VenueGraph | None = None, path: Path = WEIGHTS_PATH, device: str = "cpu") -> WorldModel:
    g = g or graph.load()
    ckpt = torch.load(path, map_location=device, weights_only=False)
    m = WorldModel(g, ckpt["minutes_per_day"], ckpt["t0_hour"]).to(device)
    m.load_state_dict(ckpt["state_dict"])
    m.eval()
    return m


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--episodes", type=int, default=200)
    ap.add_argument("--val", type=int, default=24)
    ap.add_argument("--epochs", type=int, default=100)
    ap.add_argument("--batch-size", type=int, default=32)
    ap.add_argument("--lr", type=float, default=2e-3)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--out", type=Path, default=WEIGHTS_PATH)
    a = ap.parse_args()

    model, metrics = train_model(
        n_train=a.episodes,
        n_val=a.val,
        epochs=a.epochs,
        batch_size=a.batch_size,
        lr=a.lr,
        device=a.device,
        workers=a.workers,
    )
    save_checkpoint(model, metrics, a.out)
    print("Saved checkpoint:", a.out)
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
