import sqlite3
from bisect import bisect_right
from datetime import UTC, datetime
from pathlib import Path

from octa_contracts import Envelope

Key = tuple[str, str, str]  # (entity, type, scenario)


SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
    entity        TEXT NOT NULL,
    type          TEXT NOT NULL,
    scenario      TEXT NOT NULL,
    time          TEXT NOT NULL,
    envelope_json TEXT NOT NULL,
    PRIMARY KEY (entity, type, scenario, time)
);
"""


def _ts(e: Envelope) -> str:
    return e.time.astimezone(UTC).isoformat(timespec="microseconds")  # fixed width, sorts as text


class Store:
    """In-memory index (read path) with optional SQLite write-through. db_path None or ':memory:' = no file."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        self._d: dict[Key, list[Envelope]] = {}
        self._db: sqlite3.Connection | None = None
        if db_path is None or str(db_path) == ":memory:":
            return
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(db_path, check_same_thread=False)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(SCHEMA)
        for (raw,) in self._db.execute("SELECT envelope_json FROM events ORDER BY time"):
            e = Envelope.model_validate_json(raw)
            self._d.setdefault((e.entity, e.type, e.scenario), []).append(e)  # ordered by time already

    def put_many(self, envs: list[Envelope]) -> None:
        """One SQLite transaction for the whole batch."""
        for e in envs:
            self.put(e)
        if self._db and envs:
            with self._db:
                self._db.executemany(
                    "INSERT OR REPLACE INTO events VALUES (?, ?, ?, ?, ?)",
                    [(e.entity, e.type, e.scenario, _ts(e), e.model_dump_json()) for e in envs],
                )

    def put(self, e: Envelope) -> None:
        """In-memory only; use put_many to persist."""
        series = self._d.setdefault((e.entity, e.type, e.scenario), [])
        i = bisect_right([x.time for x in series], e.time)  # shortcut: O(n) per put, fine for demo sizes
        if i and series[i - 1].time == e.time:
            series[i - 1] = e
        else:
            series.insert(i, e)

    def series(self, entity: str, type: str, scenario: str) -> list[Envelope]:
        return self._d.get((entity, type, scenario), [])

    def latest(self, entity: str, type: str, scenario: str) -> Envelope | None:
        s = self.series(entity, type, scenario)
        return s[-1] if s else None

    def at(self, entity: str, type: str, scenario: str, t: datetime | None) -> Envelope | None:
        if t is None:
            return self.latest(entity, type, scenario)
        s = self.series(entity, type, scenario)
        i = bisect_right([x.time for x in s], t)
        return s[i - 1] if i else None

    def keys(self) -> list[Key]:
        return list(self._d)

    def entities(self) -> set[str]:
        return {k[0] for k in self._d}
