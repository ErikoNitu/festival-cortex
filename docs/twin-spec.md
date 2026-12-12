# Twin implementation spec (internal, owner: twin)

Concrete decisions that `CLAUDE.md` leaves open. All twin code follows this.

## Festival calendar
- Beach, Please! 2027: Thu 2027-07-08 .. Sun 2027-07-11. Romania is UTC+3 in July; all stored times are UTC.
- Gates open 16:00 local (13:00Z), music until 04:00 local next day (01:00Z).
- `saturday-headliner` live feed: Sat 20:00-00:00 local = `2027-07-10T17:00:00Z`..`2027-07-10T21:00:00Z`.

## Layout
```
contracts/py/pyproject.toml           package octa-contracts (import octa_contracts)
contracts/py/octa_contracts/__init__.py   re-exports Envelope, new_event, new_ulid, Registry, OctaClient
contracts/py/octa_contracts/envelope.py   Envelope, new_ulid, new_event
contracts/py/octa_contracts/registry.py   Registry (load contracts/types/*.yaml, validate payload)
contracts/py/octa_contracts/client.py     OctaClient
contracts/types/*.yaml, contracts/examples/*.json
data/map/festival.geojson             zones (Polygon features) + adjacency
data/people/staff.yaml
data/scenarios/lineup.yaml
data/scenarios/saturday-headliner.yaml
twin/pyproject.toml                   package octa-twin (import twin), depends on octa-contracts
twin/twin/...                         server code
```
Dev env: `python3.12 -m venv .venv` at repo root, `pip install -e contracts/py -e twin[dev]`. (uv is not installed here; pyproject works with uv too.)
Repo root discovery: env `OCTA_ROOT`, else walk up from the module file until a dir containing `contracts/types` is found.

## Envelope (`octa_contracts.envelope`)
Pydantic v2 model, `extra="forbid"`:
`id: str` (26-char Crockford ULID), `type: str` (regex `^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$`), `version: int = 1`, `source: str`, `entity: str` (regex `^[a-z]+:.+$`), `time: datetime`, `emitted_at: datetime`, `scenario: str`, `payload: dict = {}`.
Datetimes: naive input is assumed UTC; always normalized to UTC; serialized as `2027-07-10T19:00:00Z` (no micros if zero is fine, but must end in `Z`).
`new_ulid() -> str` (own ~10-line impl, no dependency). `new_event(type, entity, payload, source, scenario="live", time=None, version=1) -> Envelope` (time defaults to now).

## Registry (`octa_contracts.registry`)
`Registry.load(types_dir) -> Registry`; `.types: dict[str, dict]` (parsed yaml); `.get(type)`; `.validate(envelope) -> list[str]` (errors; empty = ok; unknown type -> `[]`).
Payload field spec keys: `type` (number|integer|string|boolean|array|object), `required`, `min`, `max`, `enum`, `items` (type name string or a field spec dict). Unknown payload fields are allowed (tolerant reader).

## OctaClient (`octa_contracts.client`)
`OctaClient(base_url="http://localhost:8000")`
- `async publish(event_or_list)` -> POST /events (httpx). `publish_sync(...)` same, sync.
- `async subscribe(types: list[str] | str | None = None, scenario: str | None = None)` -> async iterator of `Envelope` over `ws://.../ws?types=..&scenario=..` (websockets lib). Reconnects with 1s backoff on disconnect. Skips frames that fail to parse (log warning).

## Map: `data/map/festival.geojson`
FeatureCollection. Each zone = Feature with Polygon geometry and properties
`id` (`zone:<slug>`), `kind` (stage|gate|food|bar|camping|medical|sponsor|backstage|path), `name`, `capacity` (int, people), `aliases` (list of Romanian/English names people would say, e.g. "scena mare", "main stage"). Stages also `stage_order` (1..3). Sponsors use `id: sponsor:<slug>`, kind `sponsor`, plus `zone` property naming the zone they sit in/next to.
Top-level foreign member `"adjacency": [{"a": "zone:x", "b": "zone:y", "m": 120}, ...]` (undirected, meters walking distance). The graph must be connected and include sponsor ids.
Required zones (ids fixed, others free): `zone:main-stage`, `zone:stage-2`, `zone:stage-3`, `zone:gate-north`, `zone:gate-south`, `zone:gate-beach`, `zone:food-court-1`, `zone:food-court-2`, `zone:bar-main`, `zone:camping`, `zone:backstage`, `zone:medical-1`, `zone:medical-2`, `zone:path-central`, `zone:path-beach`, and 4 sponsors `sponsor:energy-drink-1`, `sponsor:telecom-1`, `sponsor:beer-1`, `sponsor:bank-1`. Main stage capacity 25000 (the demo puts ~30k there Saturday night). Total festival per-day attendance ~45-60k.
Location: Costinești beach, ~43.950 N, 28.640 E; sea is to the east. Polygons must not overlap grossly and should look plausible on a map (beach strip ~ 1.2 km N-S).

## People: `data/people/staff.yaml`
`staff: [ {id: staff:<slug>, name, role, authority: [categories], shift: [{start, end}] (UTC iso), home_zone: zone:...} ]`, 50 people.
Roles: medic, paza, logistica, artist-relations, coordonator, voluntar-info. Incident categories (shared with brain/frontend): `medical, security, crowd, fire, technical, lost-person, info, other`.
Authority defaults: medic [medical]; paza [security, crowd, fire, lost-person]; logistica [technical, fire, other]; artist-relations [other]; coordonator [all categories]; voluntar-info [info, lost-person, crowd].
Must include `staff:selly` (coordonator, conducere) and `staff:ana-pop`. At least 8 medics; at least 3 medics have shifts covering Sat 17:00Z-21:00Z with home zones near main stage (medical-1, main-stage). Romanian names.

## Lineup: `data/scenarios/lineup.yaml`
`slots: [{day: 2027-07-10, stage: zone:main-stage, artist, start: <iso Z>, end: <iso Z>, popularity: 0..1}]` for all 4 days x 3 stages, 13:00Z-01:00Z. Saturday headliner on main-stage 18:30Z-20:00Z popularity 1.0. Fictional artist names.

## Live scenario: `data/scenarios/saturday-headliner.yaml`
```yaml
name: saturday-headliner
start: 2027-07-10T17:00:00Z
end: 2027-07-10T21:00:00Z
tick_minutes: 5            # occupancy is interpolated between keyframes and published every tick
occupancy:                 # keyframes, people per zone
  - time: 2027-07-10T17:00:00Z
    zones: {zone:main-stage: 14000, ...}
  ...
staff:                     # timed staff.status changes
  - time: ...
    id: staff:...
    available: true
    zone: zone:...
    note: ...
notes:
  - "incident at 2027-07-10T19:10:00Z near zone:main-stage comes via WhatsApp, not from this file"
```
Before the incident (19:10Z), at least 3 medics become available at/near main-stage. Main stage peaks above capacity (~29-30k) around 18:30-20:00Z.

## Twin server (FastAPI, :8000)
- In-memory `Store`: `dict[(entity, type, scenario)] -> list[Envelope]` sorted by `time`; same `time` replaces. `latest`, `at(t)` = last with `time <= t`.
- Bus: in-process fan-out to WS subscribers (asyncio.Queue each) and internal handlers (`bus.on("attendance.forecast", handler)`).
- WS filter: `types` comma list with fnmatch wildcards (`incident.*`), missing = all; `scenario` exact, missing = all.
- `GET /state` default `scenario=live`; `at` missing = latest. Response `{entity, scenario, at, layers: {type: envelope}}`.
- `GET /state/batch` -> `{scenario, at, entities: {entity_id: {type: envelope}}}`; `types` optional (missing = all types).
- `GET /timeseries` -> `{entity, type, scenario, points: [envelope...]}`.
- `GET /registry` -> `{types: [typedef, ...]}`. `GET /map` -> the GeoJSON as-is. `GET /entities?kind=` -> `[{id, kind, name, ...}]` from map + staff + entities seen in store.
- `GET /debug/state` -> every stored key with count and latest envelope.
- `GET /health` -> `{ok: true}`.
