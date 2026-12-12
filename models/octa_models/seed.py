"""`make seed`: regenerate synthetic history, calibrate, train, compute and publish the baseline.

    python -m octa_models.seed [--quick] [--no-train] [--no-publish] [--backtest]
"""

from __future__ import annotations

import argparse
import json
import logging
import time

import pandas as pd

from .config import ARTIFACTS_DIR, HISTORY_DIR, SEED

log = logging.getLogger("octa.models.seed")


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--quick", action="store_true", help="fast training (tests / CI)")
    ap.add_argument("--no-train", action="store_true", help="reuse existing sales weights")
    ap.add_argument("--no-publish", action="store_true", help="do not publish to the twin")
    ap.add_argument("--backtest", action="store_true", help="also run the 2026 backtest")
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()

    from . import calibrate, synth_onsite, synth_sales

    log.info("1/5 synthetic sales history -> %s", HISTORY_DIR)
    sales = synth_sales.generate_sales(seed=SEED, out_dir=HISTORY_DIR)
    att = sales.get("attendance_daily")
    if att is None:
        att = pd.read_csv(HISTORY_DIR / "attendance_daily.csv")
    log.info("2/5 synthetic on-site history (zones, power, food, incidents, procurement)")
    synth_onsite.generate_onsite(att, seed=SEED, out_dir=HISTORY_DIR)
    log.info("3/5 calibrating derived layers")
    calibrate.save(calibrate.fit(HISTORY_DIR), ARTIFACTS_DIR / "derived_calib.json")
    if not a.no_train:
        log.info("4/5 training sales UDE (quick=%s)", a.quick)
        from .sales_model import train

        train(out_dir=ARTIFACTS_DIR, quick=a.quick)
    if a.backtest:
        from . import backtest

        log.info("backtest 2026: %s", backtest.run())
    log.info("5/5 baseline")
    from .bus import TwinPublisher
    from .scenario import Engine

    eng = Engine(publisher=TwinPublisher(enabled=not a.no_publish))
    st = eng.run_full_sync("baseline")
    (ARTIFACTS_DIR / "baseline_summary.json").write_text(
        json.dumps(st.summary, indent=2, ensure_ascii=False, default=str))
    log.info("baseline: %s tickets, %.0f EUR, peak %s kW; published %d events (%d queued)",
             st.summary["tickets"], st.summary["revenue_eur"], st.summary["peak_power_kw"],
             eng.publisher.sent, len(eng.publisher.outbox))
    from . import learning
    from .config import MODELS_DIR

    base, _, price, mult, _ = eng.learning_inputs()
    rep = learning.simulate(base, price, mult, editions=4)
    (MODELS_DIR / "reports").mkdir(exist_ok=True)
    (MODELS_DIR / "reports" / "learning_loop.json").write_text(
        json.dumps(rep, indent=2, ensure_ascii=False))
    learning.plot(rep, MODELS_DIR / "reports" / "learning_loop.png")
    log.info("learning loop (fake world): emergency spend %s",
             [r["emergency_cost_eur"] for r in rep["editions"]])
    log.info("seed done in %.0fs", time.perf_counter() - t0)


if __name__ == "__main__":
    main()
