import asyncio
import logging
from collections.abc import AsyncIterator

import httpx
import websockets

from .envelope import Envelope

log = logging.getLogger("octa_contracts")


def _body(ev: Envelope | list[Envelope]):
    return [e.model_dump(mode="json") for e in ev] if isinstance(ev, list) else ev.model_dump(mode="json")


class OctaClient:
    def __init__(self, base_url: str = "http://localhost:8000"):
        self.base_url = base_url.rstrip("/")

    async def publish(self, event_or_list: Envelope | list[Envelope]) -> None:
        async with httpx.AsyncClient() as c:
            (await c.post(f"{self.base_url}/events", json=_body(event_or_list))).raise_for_status()

    def publish_sync(self, event_or_list: Envelope | list[Envelope]) -> None:
        httpx.post(f"{self.base_url}/events", json=_body(event_or_list)).raise_for_status()

    async def subscribe(
        self, types: list[str] | str | None = None, scenario: str | None = None
    ) -> AsyncIterator[Envelope]:
        params = {}
        if types:
            params["types"] = types if isinstance(types, str) else ",".join(types)
        if scenario:
            params["scenario"] = scenario
        url = httpx.URL(self.base_url.replace("http", "ws", 1) + "/ws", params=params)
        while True:
            try:
                async with websockets.connect(str(url)) as ws:
                    async for frame in ws:
                        try:
                            yield Envelope.model_validate_json(frame)
                        except Exception as e:
                            log.warning("skipping bad frame: %s", e)
            except (OSError, websockets.ConnectionClosed):
                pass
            await asyncio.sleep(1)
