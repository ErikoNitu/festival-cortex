"""Demo: shortage tickets after the event correct the next edition's procurement.

    python -m octa_models.demo_learning [--url http://localhost:8001] [--keep]
    make -C models demo-learning URL=https://mountainthankyou.alexmicu.site/models

1. shows today's recommendation for extension leads, power cables and fences;
2. sends a few closed tickets like volunteers write them ("s-au terminat prelungitoarele ...");
3. runs the post-event learning (negative reinforcement on the items reported missing);
4. shows the recommendation again: higher quantities, and the rationale says why.
Without --keep, the demo tickets and the corrections are removed at the end.
"""

from __future__ import annotations

import argparse
import sys
import time

import httpx

ITEMS = ["item:extension-leads", "item:power-cables", "item:cable-ties-plastic", "item:fences"]
TICKETS = [
    "S-au terminat prelungitoarele la food court 2, mai trebuie 120",
    "Nu mai avem prelungitoare la arena, ne trebuie 90",
    "Nu ajung cablurile de alimentare la hype stage, lipsesc 2500 m",
    "Mai trebuie 3000 m de cablu la beach stage, am luat de urgență din Constanța",
    "S-au terminat bridele la main stage, ne trebuie 30000 bucăți",
    "Nu ajung gardurile la main stage, mai trebuie 80 m de bariere",
]


def _recs(c: httpx.Client) -> dict[str, dict]:
    s = c.get("/scenarios/baseline?layers=all", timeout=60).json()
    # procurement is in the twin; the models API keeps the last recommendation in the summary
    out = {p["item"]: p for p in s.get("summary", {}).get("procurement", [])}
    return out


def _show(title: str, recs: dict[str, dict]) -> None:
    print(f"\n== {title}")
    for i in ITEMS:
        r = recs.get(i)
        if r:
            print(f"  {i:26s} {r['quantity']:>10,.0f} {r.get('unit') or '':6s} până pe {r['order_by']}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--url", default="http://localhost:8001")
    ap.add_argument("--keep", action="store_true", help="keep demo tickets and corrections")
    a = ap.parse_args(argv)
    with httpx.Client(base_url=a.url.rstrip("/"), timeout=30) as c:
        h = c.get("/health").json()
        if h.get("status") != "ok":
            print("models not ready:", h)
            return 1
        saved = c.get("/learning").json()  # restored at the end: real learning is never lost
        before = _recs(c)
        _show("Înainte (ediția 2027, fără învățare)", before)

        now = time.strftime("%Y%m%d%H%M%S")
        tasks = [{"id": f"demo-{now}-{k}", "title": t, "created_at": "2027-07-09T20:00:00Z",
                  "resolved_at": "2027-07-09T20:40:00Z"} for k, t in enumerate(TICKETS)]
        print("\n== Tichete închise de pe teren")
        for t in TICKETS:
            print("  •", t)
        r = c.post("/feedback/tasks", json=tasks).json()
        print(f"  ({r['added']} tichete noi în jurnalul de teren)")

        r = c.post("/learning/post-event", json={"edition": 2027, "reset": True}).json()
        print("\n== Învățare după eveniment (negative reinforcement)")
        for item, e in r["evidence"].items():
            print(f"  {item:26s} lipsă {e['shortage']:>8,.0f}  rămas {e['overstock']:>6,.0f}"
                  f"  -> factor x{r['factors'][item]:.2f}")

        after = _recs(c)
        _show("După (recomandarea pentru ediția următoare)", after)
        x = after.get("item:extension-leads")
        if x and x.get("rationale"):
            print("\n  Motivul afișat organizatorului:\n  " + x["rationale"])

        if not a.keep:
            c.delete("/feedback/demo")
            c.put("/learning", json=saved)
            print("\n(demo curățat: tichetele demo șterse, corecțiile de dinainte restaurate)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
