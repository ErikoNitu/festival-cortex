"""python -m twin.seed [--url http://localhost:8000]: baseline forecast + staff on shift at 19:00."""

import argparse
import json
from datetime import UTC, datetime

from octa_contracts import Envelope, OctaClient, new_ulid

from .livesim import _dt, shift_status_events
from .world import World


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8000")
    url = ap.parse_args().url
    w = World()
    ex = json.loads((w.root / "data" / "scenarios" / "attendance-baseline.json").read_text())
    fc = Envelope.model_validate(
        {**ex, "id": new_ulid(), "emitted_at": datetime.now(UTC), "scenario": "baseline"}
    )
    staff = shift_status_events(w.staff, _dt("2027-07-10T19:00:00Z"), source="twin")
    client = OctaClient(url)
    client.publish_sync(fc)
    for i in range(0, len(staff), 500):
        client.publish_sync(staff[i : i + 500])
    print(f"seeded {url}: 1 attendance.forecast (baseline), {len(staff)} staff.status (live)")


if __name__ == "__main__":
    main()
