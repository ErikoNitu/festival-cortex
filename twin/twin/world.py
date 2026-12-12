import json
import os
from pathlib import Path

import yaml
from octa_contracts import Registry


def find_root() -> Path:
    if os.environ.get("OCTA_ROOT"):
        return Path(os.environ["OCTA_ROOT"])
    for p in Path(__file__).resolve().parents:
        if (p / "contracts" / "types").is_dir():
            return p
    raise RuntimeError("repo root not found; set OCTA_ROOT")


class World:
    """Registry, map and staff. Map and staff are read lazily; a missing file gives empty data."""

    def __init__(self, root: Path | None = None) -> None:
        self.root = root or find_root()
        self.registry = Registry.load(self.root / "contracts" / "types")
        self._map: dict | None = None
        self._staff: list[dict] | None = None

    @property
    def map(self) -> dict:
        if self._map is None:
            p = self.root / "data" / "map" / "festival.geojson"
            self._map = (
                json.loads(p.read_text()) if p.exists() else {"type": "FeatureCollection", "features": []}
            )
        return self._map

    @property
    def staff(self) -> list[dict]:
        if self._staff is None:
            p = self.root / "data" / "people" / "staff.yaml"
            self._staff = (yaml.safe_load(p.read_text()) or {}).get("staff", []) if p.exists() else []
        return self._staff

    def entities(self) -> list[dict]:
        out = [{**f.get("properties", {})} for f in self.map.get("features", [])]
        out += [dict(s) for s in self.staff]
        return out
