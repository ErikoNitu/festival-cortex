"""Field feedback: closed tasks/tickets feed the model.

Every closed task leaves behind where (zone), when, what (category) and how long it took. This
module collects those records from three places, keeps them in a local log, and turns them into
`FieldStats`, which the derived layers use:

- `zone.risk`: a Poisson-Gamma update per zone. Zones with more closed tasks than history predicts
  get a higher incident rate (and a readable reason).
- `zone.staffing`: real resolution times per category replace the priors, so the responder load
  (tasks/h x minutes per task) comes from the field.
- next edition: `export_history()` writes the log in the history format (`data/history/`).

Sources:
1. the ticket app (`app/`, hack.alexmicu.site): GET /api/tickets with a manager/bot account,
   tickets with status `done` (resolution time = updated_at - created_at);
2. twin events: `incident.reported` + `incident.updated{status: resolved}`;
3. `POST /feedback/tasks` on the models API (anyone can push closed tasks).

Privacy: we keep no names, phone numbers or free text, only zone, category, priority and times.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import os
import re
import threading
import unicodedata
from dataclasses import asdict, dataclass, field
from pathlib import Path

import httpx

from .config import MAP_PATH, REPO_ROOT

log = logging.getLogger("octa.models.feedback")

FIELD_LOG = Path(os.environ.get("OCTA_FIELD_LOG", REPO_ROOT / "data" / "field" / "field_log.jsonl"))

CATEGORIES = ("medical", "crowd", "security", "tech", "sanitation", "logistics", "other")
# Prior minutes to resolve a task, per category (replaced by field medians once we have data).
PRIOR_RESOLUTION_MIN = {"medical": 25, "crowd": 20, "security": 30, "tech": 45,
                        "sanitation": 35, "logistics": 60, "other": 30}
_KEYWORDS = {
    "medical": ["lesin", "medic", "ranit", "sange", "ambulant", "rau", "insolat", "deshidrat",
                "first aid", "prim ajutor", "cazut", "faint", "injur"],
    "crowd": ["aglomer", "imbulzeal", "inghesu", "coada", "bariera", "gard", "crowd", "queue",
              "prea multi", "strivi"],
    "security": ["bataie", "furt", "agresiv", "scandal", "paza", "politie", "fight", "theft",
                 "droguri", "security"],
    "tech": ["sonor", "sunet", "lumin", "curent", "generator", "pos", "card", "plata", "wifi",
             "ecran", "tehnic", "nu merge", "power", "sound"],
    "sanitation": ["toalet", "wc", "gunoi", "curat", "mizerie", "apa", "toilet", "trash"],
    "logistics": ["livrare", "stoc", "transport", "marfa", "lipsa", "aprovizion", "delivery"],
}


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", s)


def classify(text: str, category_hint: str = "") -> str:
    hint = _norm(category_hint)
    for c in CATEGORIES:
        if c in hint:
            return c
    t = _norm(text) + " " + hint
    best, n = "other", 0
    for c, kws in _KEYWORDS.items():
        k = sum(kw in t for kw in kws)
        if k > n:
            best, n = c, k
    return best


class ZoneMatcher:
    """Finds the zone a text talks about, from the map's names and aliases (longest match wins)."""

    def __init__(self, map_path: Path = MAP_PATH):
        self.aliases: list[tuple[str, str]] = []
        try:
            gj = json.loads(map_path.read_text())
            for f in gj.get("features", []):
                p = f.get("properties") or {}
                zid = str(p.get("id") or "")
                if not zid.startswith("zone:"):
                    continue
                names = [p.get("name", ""), zid.split(":", 1)[1].replace("-", " ")]
                names += list(p.get("aliases") or [])
                for a in names:
                    a = _norm(str(a)).strip()
                    if len(a) >= 3:
                        self.aliases.append((a, zid))
        except Exception as e:  # tolerant: no map -> no zone matching
            log.warning("zone matcher without map (%s)", e)
        self.aliases.sort(key=lambda x: -len(x[0]))

    def match(self, text: str) -> str | None:
        t = " " + _norm(text) + " "
        for a, zid in self.aliases:
            if re.search(r"(?<![a-z0-9])" + re.escape(a) + r"(?![a-z0-9])", t):
                return zid
        return None


@dataclass
class FieldRecord:
    source: str  # tickets | twin | api
    ref: str  # ticket/incident id at the source (dedup key)
    category: str
    zone: str | None
    priority: str
    created_at: str  # ISO UTC
    resolved_at: str | None
    duration_min: float | None = None
    # learning signals parsed from the text (no text is stored): item -> units (0 = unknown)
    shortage: dict = field(default_factory=dict)
    overstock: dict = field(default_factory=dict)

    def key(self) -> str:
        return f"{self.source}:{self.ref}"


def _parse_ts(s: str | None) -> dt.datetime | None:
    if not s:
        return None
    try:
        t = dt.datetime.fromisoformat(str(s).replace("Z", "+00:00").replace(" ", "T"))
        return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)
    except ValueError:
        return None


def _duration(a: str | None, b: str | None) -> float | None:
    ta, tb = _parse_ts(a), _parse_ts(b)
    if ta and tb and tb >= ta:
        return round((tb - ta).total_seconds() / 60, 1)
    return None


def _signals(text: str) -> tuple[dict, dict]:
    from .learning import extract_signals

    return extract_signals(text)


def record_from_ticket(t: dict, matcher: ZoneMatcher) -> FieldRecord | None:
    """Ticket from the ticket app (`GET /api/tickets`). Only closed (`done`) tickets count."""
    if t.get("status") != "done":
        return None
    text = f"{t.get('title', '')} {t.get('description', '')}"
    created, resolved = t.get("created_at"), t.get("updated_at")
    short, over = _signals(text)
    return FieldRecord("tickets", str(t.get("id")), classify(text, t.get("category", "")),
                       matcher.match(text), str(t.get("priority", "medium")), str(created),
                       str(resolved), _duration(created, resolved), short, over)


def record_from_task(d: dict, matcher: ZoneMatcher) -> FieldRecord:
    """Free-form closed task pushed to POST /feedback/tasks."""
    text = f"{d.get('title', '')} {d.get('description', '')}"
    zone = d.get("zone")
    if zone and not str(zone).startswith("zone:"):
        zone = matcher.match(str(zone)) or f"zone:{zone}"
    created = d.get("created_at")
    resolved = d.get("resolved_at")
    dur = d.get("duration_min")
    if dur is None:
        dur = _duration(created, resolved)
    zone = zone or matcher.match(text)
    short, over = _signals(text)
    # source "tickets" (pushed by the ticket app) dedups with the poller, which uses the same ids
    return FieldRecord(str(d.get("source") or "api"),
                       str(d.get("id") or f"{created}-{zone}-{text[:20]}"),
                       classify(text, d.get("category", "")), zone,
                       str(d.get("priority", "medium")), str(created), resolved,
                       None if dur is None else float(dur), short, over)


class FieldStore:
    """Append-only JSONL log of closed tasks, deduplicated by source+ref."""

    def __init__(self, path: Path = FIELD_LOG):
        self.path = Path(path)
        self.lock = threading.Lock()
        self.records: dict[str, FieldRecord] = {}
        self.matcher = ZoneMatcher()
        self._open_incidents: dict[str, dict] = {}  # twin incident id -> reported payload
        if self.path.exists():
            for line in self.path.read_text().splitlines():
                try:
                    r = FieldRecord(**json.loads(line))
                    self.records[r.key()] = r
                except Exception:
                    continue

    def add(self, recs: list[FieldRecord]) -> int:
        new = []
        with self.lock:
            for r in recs:
                if r and r.key() not in self.records:
                    self.records[r.key()] = r
                    new.append(r)
            if new:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with self.path.open("a") as f:
                    for r in new:
                        f.write(json.dumps(asdict(r), ensure_ascii=False) + "\n")
        return len(new)

    # -- source 1: the ticket app
    def pull_tickets(self, url: str, email: str, password: str) -> int:
        with httpx.Client(base_url=url.rstrip("/"), timeout=15) as c:
            r = c.post("/api/auth/login", json={"email": email, "password": password})
            r.raise_for_status()
            r = c.get("/api/tickets")
            r.raise_for_status()
            recs = [record_from_ticket(t, self.matcher) for t in r.json()]
        return self.add([x for x in recs if x])

    # -- source 2: twin incident events
    def on_twin_event(self, ev: dict) -> int:
        t, ent, p = ev.get("type"), ev.get("entity", ""), ev.get("payload") or {}
        if t == "incident.reported":
            self._open_incidents[ent] = {**p, "time": ev.get("time")}
            return 0
        if t == "incident.updated" and p.get("status") == "resolved":
            rep = self._open_incidents.pop(ent, None)
            if rep is None:  # reported before we started listening: ask the twin
                rep = self._reported_from_twin(ent) or {}
            return self._resolved(ent, rep, p, ev.get("time"))
        return 0

    def _resolved(self, ent: str, rep: dict, p: dict, resolved_at: str | None) -> int:
        desc = rep.get("description", "")
        zone = rep.get("zone") or p.get("zone")
        if not zone or not str(zone).startswith("zone:"):  # the ticket app sends "unknown"
            zone = self.matcher.match(desc)
        sev = rep.get("severity")
        prio = {5: "urgent", 4: "high", 3: "medium"}.get(sev, "low") if sev else "medium"
        created = rep.get("time") or resolved_at
        short, over = _signals(desc)
        rec = FieldRecord("twin", ent, classify(desc, rep.get("category", "")), zone, prio,
                          str(created), resolved_at, _duration(created, resolved_at), short, over)
        return self.add([rec])

    def _twin_get(self, path: str, params: dict) -> dict | None:
        from .config import TWIN_URL

        try:
            r = httpx.get(TWIN_URL.rstrip("/") + path, params=params, timeout=10)
            r.raise_for_status()
            return r.json()
        except Exception as e:
            log.info("twin %s unavailable: %s", path, e)
            return None

    @staticmethod
    def _payload_time(env: dict | None) -> tuple[dict, str | None]:
        if not isinstance(env, dict):
            return {}, None
        return dict(env.get("payload") or {}), env.get("time")

    def _reported_from_twin(self, ent: str) -> dict | None:
        d = self._twin_get("/state", {"entity": ent, "scenario": "live"})
        p, t = self._payload_time(((d or {}).get("layers") or {}).get("incident.reported"))
        return {**p, "time": t} if p else None

    def backfill_from_twin(self) -> int:
        """Incidents resolved while we were not listening (restart, first deploy)."""
        d = self._twin_get("/state/batch", {"kind": "incident", "types": "incident.*",
                                            "scenario": "live"})
        n = 0
        for ent, layers in ((d or {}).get("entities") or {}).items():
            if f"twin:{ent}" in self.records:
                continue
            up, up_t = self._payload_time(layers.get("incident.updated"))
            if up.get("status") != "resolved":
                continue
            rp, rp_t = self._payload_time(layers.get("incident.reported"))
            n += self._resolved(ent, {**rp, "time": rp_t}, up, up_t)
        return n

    def remove(self, ref_prefix: str) -> int:
        """Drop records whose ref starts with ref_prefix (demo cleanup) and rewrite the log."""
        with self.lock:
            gone = [k for k, r in self.records.items() if r.ref.startswith(ref_prefix)]
            for k in gone:
                del self.records[k]
            if gone:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                self.path.write_text("".join(json.dumps(asdict(r), ensure_ascii=False) + "\n"
                                             for r in self.records.values()))
        return len(gone)

    def stats(self) -> "FieldStats":
        return FieldStats.from_records(list(self.records.values()))

    def export_history(self, out: Path, edition: int) -> int:
        """The log in history format, so the next edition trains on it."""
        import csv

        rows = list(self.records.values())
        out.parent.mkdir(parents=True, exist_ok=True)
        with out.open("w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["edition", "time", "zone", "type", "priority", "duration_min", "source"])
            for r in rows:
                w.writerow([edition, r.created_at, r.zone or "", r.category, r.priority,
                            r.duration_min if r.duration_min is not None else "", r.source])
        return len(rows)


@dataclass
class FieldStats:
    n: int = 0
    by_zone: dict[str, int] = field(default_factory=dict)
    by_category: dict[str, int] = field(default_factory=dict)
    resolution_min: dict[str, float] = field(default_factory=dict)  # median per category
    resolution_n: dict[str, int] = field(default_factory=dict)

    @classmethod
    def from_records(cls, recs: list[FieldRecord]) -> "FieldStats":
        import statistics

        s = cls(n=len(recs))
        durs: dict[str, list[float]] = {}
        for r in recs:
            if r.zone:
                s.by_zone[r.zone] = s.by_zone.get(r.zone, 0) + 1
            s.by_category[r.category] = s.by_category.get(r.category, 0) + 1
            if r.duration_min is not None and 0 < r.duration_min < 24 * 60:
                durs.setdefault(r.category, []).append(r.duration_min)
        for c, xs in durs.items():
            s.resolution_min[c] = round(statistics.median(xs), 1)
            s.resolution_n[c] = len(xs)
        return s

    def minutes_per_task(self, category: str, k_prior: float = 3.0) -> float:
        """Shrink the field median toward the prior (k_prior pseudo-observations)."""
        prior = PRIOR_RESOLUTION_MIN.get(category, 30)
        n = self.resolution_n.get(category, 0)
        if not n:
            return float(prior)
        return (k_prior * prior + n * self.resolution_min[category]) / (k_prior + n)

    def mean_minutes(self) -> float:
        """Average minutes per task across categories, weighted by field mix (or uniform)."""
        tot = sum(self.by_category.values())
        if not tot:
            return sum(PRIOR_RESOLUTION_MIN.values()) / len(PRIOR_RESOLUTION_MIN)
        return sum(self.minutes_per_task(c) * k for c, k in self.by_category.items()) / tot

    def zone_multipliers(self, expected_share: dict[str, float],
                         prior_strength: float = 10.0) -> dict[str, float]:
        """Poisson-Gamma posterior/prior ratio per zone: (a + observed) / (a + expected), where
        expected = total field tasks x the zone's share of predicted incidents."""
        tot = sum(self.by_zone.values())
        if not tot:
            return {}
        out = {}
        for z, share in expected_share.items():
            exp_n = tot * share
            out[z] = (prior_strength + self.by_zone.get(z, 0)) / (prior_strength + exp_n)
        return out

    def summary(self) -> dict:
        return {"closed_tasks": self.n, "by_zone": self.by_zone, "by_category": self.by_category,
                "resolution_min_median": self.resolution_min}
