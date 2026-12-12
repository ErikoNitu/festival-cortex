from pathlib import Path

import yaml

from .envelope import Envelope

_PY = {
    "number": (int, float),
    "integer": (int,),
    "string": (str,),
    "boolean": (bool,),
    "array": (list,),
    "object": (dict,),
}


def _check(name: str, spec: dict, v, errs: list[str]) -> None:
    t = spec.get("type")
    ok = isinstance(v, _PY[t]) if t in _PY else True
    if t in ("number", "integer") and isinstance(v, bool):
        ok = False
    if not ok:
        errs.append(f"{name}: expected {t}, got {type(v).__name__}")
        return
    if t in ("number", "integer"):
        if "min" in spec and v < spec["min"]:
            errs.append(f"{name}: {v} < min {spec['min']}")
        if "max" in spec and v > spec["max"]:
            errs.append(f"{name}: {v} > max {spec['max']}")
    if "enum" in spec and v not in spec["enum"]:
        errs.append(f"{name}: {v!r} not in {spec['enum']}")
    if t == "array" and "items" in spec:
        it = spec["items"]
        it = {"type": it} if isinstance(it, str) else it
        for i, x in enumerate(v):
            _check(f"{name}[{i}]", it, x, errs)


class Registry:
    def __init__(self, types: dict[str, dict]):
        self.types = types

    @classmethod
    def load(cls, types_dir: str | Path) -> "Registry":
        defs = (yaml.safe_load(p.read_text()) for p in sorted(Path(types_dir).glob("*.yaml")))
        return cls({d["type"]: d for d in defs})

    def get(self, type: str) -> dict | None:
        return self.types.get(type)

    def validate(self, env: Envelope) -> list[str]:
        d = self.types.get(env.type)
        if d is None:
            return []  # unknown types are accepted
        errs: list[str] = []
        for name, spec in (d.get("payload") or {}).items():
            if name not in env.payload:
                if spec.get("required"):
                    errs.append(f"{name}: required")
                continue
            _check(name, spec, env.payload[name], errs)
        return errs
