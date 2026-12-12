"""Tests for the crowd world model: venue graph, ABM, mass-conserving GNN, EnKF, and HTTP API."""

from __future__ import annotations

import numpy as np
import pytest
import torch

from octa_models.world import (
    WEIGHTS_PATH,
    Actions,
    CrowdEnKF,
    WorldEngine,
    WorldModel,
    abm,
    assimilate_and_forecast,
    graph,
    load_trained,
)


def test_graph_and_calibration():
    g = graph.load()
    assert g.n > 10
    assert len(g.zones) == g.n - 2
    assert g.ids[g.pending] == "pending"
    assert g.ids[g.gone] == "gone"
    assert graph._FD is not None
    assert 0.5 < graph._FD["max_specific_flow"] < 1.2  # Lyon calibrated (~0.919), not textbook 1.3
    speeds = graph.weidmann_speed(np.array([0.8, 2.0, 4.0]))
    assert speeds[0] > speeds[1] > speeds[2] >= 0.2


def test_abm_conservation_and_interventions():
    g = graph.load()
    sat = abm.days()[3]
    base = abm.simulate(g, sat, 40_000, np.random.default_rng(7), scale=20)
    assert np.all(base.occupancy >= 0)
    assert np.allclose(base.occupancy.sum(axis=1), base.total, atol=1e-3)

    # Shifting main-stage headliner by +60 min keeps main-stage busier later in the night
    shifted = abm.simulate(
        g, sat, 40_000, np.random.default_rng(7), actions=Actions(shift={"zone:main-stage": 60}), scale=20
    )
    ms = g.index["zone:main-stage"]
    assert shifted.occupancy[600:, ms].mean() > base.occupancy[600:, ms].mean()

    # Closing gate-north during early arrivals should reduce gate-north occupancy in that window
    closed = abm.simulate(
        g,
        sat,
        40_000,
        np.random.default_rng(7),
        actions=Actions(closed_gates=[("zone:gate-north", 60, 240)]),
        scale=20,
    )
    gn = g.index["zone:gate-north"]
    assert closed.occupancy[60:240, gn].mean() < base.occupancy[60:240, gn].mean()


def test_world_model_invariants():
    g = graph.load()
    m = WorldModel(g, abm.T_MIN, abm.T0_HOUR)
    m.eval()
    B = 4
    total = torch.tensor([80_000.0, 100_000.0, 120_000.0, 140_000.0])
    x0 = torch.zeros((B, g.n))
    x0[:, g.pending] = total
    pop = torch.tensor(abm.popularity(g, abm.days()[3])[None]).expand(B, -1, -1)
    op = torch.ones((B, abm.T_MIN, len(g.src)), dtype=torch.bool)
    # Close all pending -> gate-north edges
    e_gn = g.edge("pending", "zone:gate-north")
    op[:, :, e_gn] = False

    with torch.no_grad():
        traj = m.rollout(x0, 0, 15, pop, op, total)
    assert traj.shape == (B, 16, g.n)
    assert (traj >= -1e-4).all()
    # Exact mass conservation (within float32 rounding)
    assert (traj.sum(-1) - total[:, None]).abs().max().item() < 1.0
    # With pending -> gate-north closed at t=0, first step puts 0 people in gate-north
    assert traj[:, 1, g.index["zone:gate-north"]].max().item() == 0.0


@pytest.mark.skipif(not WEIGHTS_PATH.exists(), reason="trained weights.pt not present")
def test_trained_world_model_accuracy():
    g = graph.load()
    m = load_trained(g)
    sat = abm.days()[3]
    ep = abm.simulate(g, sat, 140_000, np.random.default_rng(123))
    x0 = torch.tensor(ep.occupancy[0:1], dtype=torch.float32)
    pop = torch.tensor(ep.popularity[None], dtype=torch.float32)
    op = torch.tensor(ep.edge_open[None], dtype=torch.bool)
    tot = torch.tensor([float(ep.total)], dtype=torch.float32)
    with torch.no_grad():
        pred = m.rollout(x0, 0, abm.T_MIN - 1, pop, op, tot)[0].numpy()
    assert np.abs(pred.sum(1) - ep.total).max() < 2.0
    zone_mae = float(np.abs(pred[:, :-2] - ep.occupancy[:, :-2]).mean())
    assert zone_mae < 600.0, f"full-day zone MAE too high: {zone_mae:.1f}"


def test_enkf_assimilation():
    g = graph.load()
    m = load_trained(g) if WEIGHTS_PATH.exists() else WorldModel(g, abm.T_MIN, abm.T0_HOUR)
    sat = abm.days()[3]
    enkf = CrowdEnKF(m, g, sat, total=100_000, n_members=32, seed=42)
    enkf.forecast(30, add_noise=True)

    ms = g.index["zone:main-stage"]
    target_ms = float(enkf.X[:, ms].mean().item()) + 4000.0
    prior_mean, post_mean = enkf.assimilate({"zone:main-stage": target_ms}, obs_std=200.0)
    assert abs(post_mean[ms] - target_ms) < abs(prior_mean[ms] - target_ms)
    assert (enkf.X >= 0).all()
    assert torch.allclose(enkf.X.sum(dim=-1), enkf.total, rtol=1e-4, atol=1.0)

    res = assimilate_and_forecast(
        m,
        g,
        sat,
        total=100_000,
        t_now=30,
        observations={"zone:main-stage": target_ms},
        horizon_min=20,
        n_members=16,
        seed=42,
    )
    assert res.p10.shape == (21, g.n)
    assert np.all(res.p10 <= res.p50 + 1e-3)
    assert np.all(res.p50 <= res.p90 + 1e-3)


@pytest.mark.skipif(not WEIGHTS_PATH.exists(), reason="trained weights.pt not present")
def test_world_http_api(monkeypatch):
    monkeypatch.setenv("OCTA_SUBSCRIBE", "0")
    from fastapi.testclient import TestClient

    from octa_models import api

    api.rt.world = WorldEngine()
    c = TestClient(api.app)

    info = c.get("/world")
    assert info.status_code == 200
    assert info.json()["ready"] is True

    sim = c.post(
        "/world/simulate",
        json={
            "day": "2027-07-10",
            "total": 140_000,
            "closed_gates": [{"zone": "zone:gate-north", "start_min": 120, "end_min": 240}],
            "stride_min": 30,
        },
    )
    assert sim.status_code == 200
    body = sim.json()
    assert body["mass_err_max"] < 2.0
    assert "zone:main-stage" in body["zones"]
    assert "delta_people" in body["zones"]["zone:main-stage"]

    assim = c.post(
        "/world/assimilate",
        json={
            "day": "2027-07-10",
            "total": 140_000,
            "t_now": 180,
            "observations": {"zone:main-stage": 12_000, "zone:gate-north": 800},
            "horizon_min": 60,
            "n_members": 16,
            "stride_min": 15,
        },
    )
    assert assim.status_code == 200
    abody = assim.json()
    assert abody["observed_zones"] == ["zone:gate-north", "zone:main-stage"]
    assert len(abody["times"]) == 5
