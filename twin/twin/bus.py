import asyncio
import logging
from collections.abc import Awaitable, Callable
from fnmatch import fnmatchcase

from octa_contracts import Envelope

log = logging.getLogger("twin.bus")
Handler = Callable[[Envelope], Awaitable[None]]


def _match(patterns: list[str] | None, type: str) -> bool:
    return not patterns or any(fnmatchcase(type, p) for p in patterns)


class Bus:
    def __init__(self) -> None:
        self._subs: list[tuple[asyncio.Queue, list[str] | None, str | None]] = []
        self._handlers: list[tuple[str, Handler]] = []
        self._tasks: set[asyncio.Task] = set()

    def subscribe(self, types: list[str] | None = None, scenario: str | None = None) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        self._subs.append((q, types, scenario))
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self._subs = [s for s in self._subs if s[0] is not q]

    def on(self, type_pattern: str, handler: Handler) -> None:
        self._handlers.append((type_pattern, handler))

    def emit(self, e: Envelope) -> None:
        for q, types, scenario in self._subs:
            if _match(types, e.type) and scenario in (None, e.scenario):
                q.put_nowait(e)
        for pat, h in self._handlers:
            if _match([pat], e.type):
                t = asyncio.get_running_loop().create_task(self._run(h, e))
                self._tasks.add(t)
                t.add_done_callback(self._tasks.discard)

    async def _run(self, h: Handler, e: Envelope) -> None:
        try:
            await h(e)
        except Exception:
            log.exception("handler %s failed on %s", getattr(h, "__name__", h), e.type)
