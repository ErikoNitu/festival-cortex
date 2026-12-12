from bisect import bisect_right
from datetime import datetime

from octa_contracts import Envelope

Key = tuple[str, str, str]  # (entity, type, scenario)


class Store:
    def __init__(self) -> None:
        self._d: dict[Key, list[Envelope]] = {}

    def put(self, e: Envelope) -> None:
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
