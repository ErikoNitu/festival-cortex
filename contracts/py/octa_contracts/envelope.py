import os
import time as _time
from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator

_B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def new_ulid() -> str:
    n = (int(_time.time() * 1000) << 80) | int.from_bytes(os.urandom(10), "big")
    return "".join(_B32[(n >> (5 * i)) & 31] for i in range(25, -1, -1))


class Envelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[0-9A-HJKMNP-TV-Z]{26}$")
    type: str = Field(pattern=r"^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$")
    version: int = 1
    source: str
    entity: str = Field(pattern=r"^[a-z]+:.+$")
    time: datetime
    emitted_at: datetime
    scenario: str
    payload: dict = {}

    @field_validator("time", "emitted_at")
    @classmethod
    def _utc(cls, v: datetime) -> datetime:
        # naive input is assumed UTC
        return v.replace(tzinfo=UTC) if v.tzinfo is None else v.astimezone(UTC)

    @field_serializer("time", "emitted_at")
    def _iso(self, v: datetime) -> str:
        return v.strftime("%Y-%m-%dT%H:%M:%S") + (f".{v.microsecond:06d}" if v.microsecond else "") + "Z"


def new_event(
    type: str,
    entity: str,
    payload: dict,
    source: str,
    scenario: str = "live",
    time: datetime | None = None,
    version: int = 1,
) -> Envelope:
    now = datetime.now(UTC)
    return Envelope(
        id=new_ulid(),
        type=type,
        version=version,
        source=source,
        entity=entity,
        time=time or now,
        emitted_at=now,
        scenario=scenario,
        payload=payload,
    )
