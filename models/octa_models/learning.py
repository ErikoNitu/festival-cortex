"""Post-event learning: tickets that signal missing equipment are negative reinforcement.

During the festival, people write things like "s-au terminat prelungitoarele la food court 2" or
"mai trebuie 200 m de cablu la arena". Each such ticket is a penalty for the procurement model:
it ordered too little of that item. After the event we turn the closed tickets into a correction
factor per item and the next edition's recommendation is sized with it:

    shortage  = units reported missing (parsed from the text, or a default per ticket)
    overstock = units reported left over / unused ("au rămas 300 m de cablu nefolosit")
    m_item <- m_item * exp(eta * (log(1 + shortage/ordered) - log(1 + overstock/ordered)))

clipped to [0.5, 3]. Shortage pushes the factor up (penalty for under-stocking), leftovers pull it
down (penalty for over-stocking). `derived/procurement.py` multiplies the need by the factor.

`simulate()` is the fake world used to show the loop: a synthetic "true need" that the base sizing
rules underestimate (cables, leads, ties ...). Each simulated edition: order -> true need ->
shortage/leftover -> tickets written as text -> the same text pipeline as real tickets -> update.
Shortages and emergency spend fall edition after edition.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import threading
from pathlib import Path

import numpy as np

from .config import ARTIFACTS_DIR, SEED

# Learned corrections must survive redeploys: in the container this points into the volume.
CORRECTIONS_PATH = Path(os.environ.get("OCTA_CORRECTIONS",
                                       ARTIFACTS_DIR / "sizing_corrections.json"))
ETA = 0.7  # < 1: smooths edition-to-edition noise
M_MIN, M_MAX = 0.5, 3.0

# item -> keywords (normalised, no diacritics). More specific items first.
ITEM_KEYWORDS: list[tuple[str, list[str]]] = [
    ("item:cable-ties-metal", ["bride metalice", "coliere metalice", "colier metalic",
                               "brida metalica", "cleme"]),
    ("item:cable-ties-plastic", ["bride", "brida", "coliere", "colier", "fasete", "zip tie"]),
    ("item:signal-cables", ["xlr", "dmx", "cablu de semnal", "cabluri de semnal", "ethernet",
                            "utp", "cablu de retea"]),
    ("item:fiber-optic", ["fibra", "fibra optica", "internet", "wifi", "retea pos"]),
    ("item:extension-leads", ["prelungitor", "prelungitoare", "multipriza", "prize", "priza"]),
    ("item:power-cables", ["cablu", "cabluri", "tambur", "alimentare"]),
    ("item:generators", ["generator", "generatoare", "kva", "pana de curent", "curent"]),
    ("item:fences", ["gard", "garduri", "bariera", "bariere", "mojo"]),
    ("item:toilets", ["toalet", "wc", "ecosan", "cabine"]),
    ("item:security-crews", ["agenti de paza", "paza", "agenti", "securitate", "stewarzi"]),
    ("item:ambulances", ["ambulanta", "ambulante", "echipaj smurd"]),
]
SHORTAGE_CUES = ["lips", "nu ajung", "nu ajunge", "nu avem", "s-a terminat", "s-au terminat",
                 "terminat", "mai trebuie", "insuficient", "nu sunt destul", "nu e destul",
                 "ne trebuie", "avem nevoie de", "mai avem nevoie", "epuizat", "am ramas fara",
                 "nu mai avem", "nu mai sunt", "cumparat de urgenta", "luat de urgenta"]
OVERSTOCK_CUES = ["au ramas", "a ramas", "ramase", "nefolosit", "nefolosite", "prea mult",
                  "prea multe", "surplus", "in plus", "returnat"]
# units implied by one ticket when the text has no number
UNITS_PER_TICKET = {"item:fences": 25, "item:toilets": 10, "item:generators": 1,
                    "item:power-cables": 100, "item:extension-leads": 10,
                    "item:fiber-optic": 100, "item:signal-cables": 50,
                    "item:cable-ties-plastic": 1000, "item:cable-ties-metal": 200,
                    "item:security-crews": 2, "item:ambulances": 1}
_ZONE_NUM = re.compile(r"\b(court|scena|stage|poarta|gate|zona|medical|punct|bar|camping|"
                       r"backstage|sector)\s+\d+\b")
_NUM = re.compile(r"(\d+(?:[.,]\d+)?)\s*(k|mii|m|buc|bucati|metri)?\b")


def _norm(s: str) -> str:
    from .feedback import _norm as n

    return n(s)


def extract_signals(text: str) -> tuple[dict[str, float], dict[str, float]]:
    """(shortage, overstock): item -> units (0 = "some, quantity not given")."""
    t = _norm(text)
    short = any(c in t for c in SHORTAGE_CUES)
    over = any(c in t for c in OVERSTOCK_CUES)
    if not (short or over):
        return {}, {}
    item = None
    for it, kws in ITEM_KEYWORDS:
        if any(re.search(r"(?<![a-z])" + re.escape(k), t) for k in kws):
            item = it
            break
    if item is None:
        return {}, {}
    # the quantity is the number after the last cue ("... food court 2, mai trebuie 30"); else a
    # number with an explicit unit; zone digits ("food court 2") are never taken alone
    t = _ZONE_NUM.sub(r"\1", t)  # "food court 2" -> "food court"
    cues = SHORTAGE_CUES + OVERSTOCK_CUES
    first = min((t.find(c) for c in cues if c in t), default=0)
    m = _NUM.search(t, first) or next((x for x in _NUM.finditer(t) if x.group(2)), None)
    qty = 0.0
    if m:
        qty = float(m.group(1).replace(",", "."))
        if m.group(2) in ("k", "mii"):
            qty *= 1000
    sig = {item: qty}
    return (sig, {}) if short and not over else ({}, sig)


# ----------------------------------------------------------------------------- corrections


_LOCK = threading.Lock()


def load_corrections(path: Path = CORRECTIONS_PATH) -> dict:
    try:
        return json.loads(Path(path).read_text())
    except Exception:
        return {"factors": {}, "history": []}


def save_corrections(c: dict, path: Path = CORRECTIONS_PATH) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with _LOCK:
        path.write_text(json.dumps(c, indent=2, ensure_ascii=False))


def evidence(records) -> dict[str, dict]:
    """Aggregate shortage/overstock units per item from field records."""
    ev: dict[str, dict] = {}
    for r in records:
        for kind in ("shortage", "overstock"):
            for item, q in (getattr(r, kind, None) or {}).items():
                e = ev.setdefault(item, {"shortage": 0.0, "overstock": 0.0,
                                         "shortage_tickets": 0, "overstock_tickets": 0})
                e[kind] += float(q) if q else UNITS_PER_TICKET.get(item, 1)
                e[f"{kind}_tickets"] += 1
    return ev


def update(factors: dict[str, float], ev: dict[str, dict], ordered: dict[str, float],
           predicted: dict[str, float] | None = None,
           eta: float | None = None) -> dict[str, float]:
    """One negative-reinforcement step. Items without evidence keep their factor.

    implied need = bought + reported missing - reported left over. The factor moves toward
    implied / predicted (the model's p50 need), so a deliberate safety margin in what was bought
    is not "learned away"; without `predicted` the bought quantity is the reference."""
    eta = ETA if eta is None else eta
    predicted = predicted or {}
    out = dict(factors)
    for item, e in ev.items():
        q = max(float(ordered.get(item) or 0), 1.0)
        ref = max(float(predicted.get(item) or q), 1.0)
        implied = max(q + e["shortage"] - e["overstock"], 0.2 * q)
        m = float(factors.get(item, 1.0))
        out[item] = float(np.clip(m * (implied / ref) ** eta, M_MIN, M_MAX))
    return out


def learn_post_event(records, ordered: dict[str, float], edition: int | str,
                     predicted: dict[str, float] | None = None,
                     path: Path = CORRECTIONS_PATH) -> dict:
    """After the event: closed tickets -> corrections saved for the next edition."""
    c = load_corrections(path)
    ev = evidence(records)
    before = dict(c.get("factors", {}))
    c["factors"] = update(before, ev, ordered, predicted)
    c.setdefault("history", []).append({
        "edition": edition, "at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "evidence": ev, "before": before, "after": c["factors"],
    })
    save_corrections(c, path)
    return c


# ----------------------------------------------------------------------------- fake world

# How much the base sizing rules underestimate reality in the synthetic world (hidden).
TRUE_FACTOR = {"item:power-cables": 1.35, "item:extension-leads": 1.5,
               "item:fiber-optic": 1.2, "item:signal-cables": 1.15,
               "item:cable-ties-plastic": 1.6, "item:cable-ties-metal": 1.3,
               "item:fences": 1.25, "item:toilets": 1.1, "item:generators": 1.0,
               "item:security-crews": 1.05, "item:ambulances": 1.0}
_TEMPLATES = {
    "item:power-cables": ["Mai trebuie {q} m de cablu de alimentare la {z}",
                          "Nu ajung cablurile la {z}, lipsesc {q} m"],
    "item:extension-leads": ["S-au terminat prelungitoarele la {z}, mai trebuie {q}",
                             "Nu mai avem prelungitoare la {z}"],
    "item:fiber-optic": ["Lipsă fibră optică spre {z}, mai trebuie {q} m"],
    "item:signal-cables": ["Nu ajung cablurile XLR la {z}, lipsesc {q} m"],
    "item:cable-ties-plastic": ["S-au terminat bridele la {z}, ne trebuie {q} bucăți"],
    "item:cable-ties-metal": ["Lipsă bride metalice la {z}, mai trebuie {q}"],
    "item:fences": ["Nu ajung gardurile la {z}, mai trebuie {q} m de bariere"],
    "item:toilets": ["Toaletele nu sunt destule la {z}, mai trebuie {q} cabine"],
    "item:generators": ["Lipsă generator la {z}, ne trebuie încă {q}"],
    "item:security-crews": ["Nu avem destui agenți de pază la {z}, mai trebuie {q} echipaje"],
    "item:ambulances": ["Lipsă ambulanță la {z}, mai trebuie {q}"],
}
_ZONES = ["main stage", "arena", "food court 1", "food court 2", "hype stage", "camping",
          "beach stage", "poarta nord"]


def _tickets_for(item: str, short: float, over: float, rng) -> list[str]:
    """What people would write: several tickets that together report the shortage, and one
    inventory ticket after teardown for leftovers."""
    out = []
    if short > 0:
        n = max(1, min(8, int(rng.poisson(1 + short / (UNITS_PER_TICKET[item] * 2)))))
        parts = rng.dirichlet(np.ones(n)) * short
        for p in parts:
            tpl = _TEMPLATES[item][int(rng.integers(len(_TEMPLATES[item])))]
            q = max(1, int(round(p)))
            out.append(tpl.format(q=q, z=_ZONES[int(rng.integers(len(_ZONES)))]))
    if over > 0.05 * UNITS_PER_TICKET[item]:
        from .derived.procurement import ITEM_RULES

        label = ITEM_RULES.get(item, {}).get("label") or dict(ITEM_KEYWORDS)[item][0]
        out.append(f"Inventar după demontare: au rămas {int(round(over))} {label} nefolosite")
    return out


SIM_NOISE = 0.04       # edition-to-edition noise of the true need
SIM_BUFFER = 1.064     # order ~p90 of a 5% forecast error, like the real newsvendor does


def simulate(base_need: dict[str, float], unit_price: dict[str, float],
             emergency_mult: dict[str, float], editions: int = 4, seed: int = SEED) -> dict:
    """Fake multi-edition loop. base_need = what the base rules predict (factor 1)."""
    from .feedback import FieldRecord

    rng = np.random.default_rng(seed)
    factors: dict[str, float] = {}
    rows = []
    for k in range(editions):
        year = 2027 + k
        predicted = {i: base_need[i] * factors.get(i, 1.0) for i in base_need}
        ordered = {i: predicted[i] * SIM_BUFFER for i in base_need}
        true = {i: base_need[i] * TRUE_FACTOR.get(i, 1.0) * float(rng.lognormal(0, SIM_NOISE))
                for i in base_need}
        recs, n_tickets, emergency, over_cost, short_units = [], 0, 0.0, 0.0, {}
        for i in base_need:
            short = max(0.0, true[i] - ordered[i])
            over = max(0.0, ordered[i] - true[i])
            emergency += short * unit_price[i] * emergency_mult[i]
            over_cost += over * unit_price[i]
            short_units[i] = short
            for j, text in enumerate(_tickets_for(i, short, over, rng)):
                s, o = extract_signals(text)
                if s or o:
                    recs.append(FieldRecord("sim", f"{year}-{i}-{j}", "logistics", None, "high",
                                            f"{year}-07-08T20:00:00Z", None, None, s, o))
                    n_tickets += bool(s)
        err = float(np.mean([abs(predicted[i] - true[i]) / true[i] for i in base_need]))
        rows.append({
            "edition": year,
            "shortage_tickets": n_tickets,
            "emergency_cost_eur": round(emergency),
            "overstock_cost_eur": round(over_cost),
            "mean_abs_error_pct": round(100 * err, 1),
            "factors": {i: round(factors.get(i, 1.0), 3) for i in base_need},
            "shortage_units": {i: round(v) for i, v in short_units.items() if v > 0},
        })
        factors = update(factors, evidence(recs), ordered, predicted)
    return {"editions": rows, "true_factor": TRUE_FACTOR, "learned_factors":
            {i: round(v, 3) for i, v in factors.items()}}


def plot(report: dict, out: Path) -> Path:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    eds = [r["edition"] for r in report["editions"]]
    fig, ax = plt.subplots(1, 2, figsize=(12, 4.5))
    ax[0].bar([str(e) for e in eds], [r["emergency_cost_eur"] / 1000 for r in report["editions"]],
              color="#d1495b")
    ax[0].set_title("Cheltuieli de urgență (k EUR)")
    ax[1].plot([str(e) for e in eds], [r["shortage_tickets"] for r in report["editions"]],
               marker="o", color="#00798c", label="tichete „lipsă”")
    ax2 = ax[1].twinx()
    ax2.plot([str(e) for e in eds], [r["mean_abs_error_pct"] for r in report["editions"]],
             marker="s", color="#edae49", label="eroare medie %")
    ax[1].set_title("Tichete de lipsă și eroarea de dimensionare")
    ax[1].legend(loc="upper right")
    ax2.legend(loc="center right")
    fig.suptitle("Tichetele de lipsă învață modelul: ediție după ediție")
    fig.tight_layout()
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=130)
    plt.close(fig)
    return out
