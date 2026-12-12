# twin (port 8000)

Twin state server: layered store (in-memory index, SQLite write-through), event bus, REST + WS.

    .venv/bin/pip install -e contracts/py -e 'twin[dev]'
    .venv/bin/uvicorn twin.main:app --port 8000 --reload   # from repo root, or cd twin
    .venv/bin/pytest twin

Endpoints: `GET /health`, `POST /events` (envelope or list, 202; 422 on bad envelope/payload), `WS /ws?types=a.*,b&scenario=live`,
`GET /registry`, `/map`, `/entities?kind=`, `/state?entity=&at=&scenario=live`,
`/state/batch?kind=&types=&at=&scenario=`, `/timeseries?entity=&type=&from=&to=&scenario=`, `/debug/state`,
`GET /inventory?q=&kind=&zone=&department=&scenario=baseline&sort=name&order=asc&limit=200&offset=0` (assets from the map + procurement items; rows, total, facets).

Plug-ins (`flow.py`, `gates.py`, `dispatch.py`, `livesim.py`): each exposes `setup(app)`, auto-loaded if present.
`app.state` has `store`, `bus`, `world`, `publish` (`async publish(env | list[env])`), `startup`/`shutdown` lists of async callables.

## Dispatch, live sim, seed

- `GET /dispatch/candidates?incident=incident:...` -> `{incident, zone, category, candidates[{id,name,role,zone,distance_m,eta_min,load,available,reason}]}`
  (404 if no `incident.reported`). Candidates: staff whose latest live `staff.status` is available and whose `authority`
  includes the category; sorted by (primary role for category first, Dijkstra distance over the map `walk_graph` from zone anchors, active task load); top 5.
  `eta_min` = distance / Weidmann walking speed (+ an intra-zone approach leg of 0.5*sqrt(usable m2 of the incident zone) m at that zone's speed; crowd density = mean of latest live `zone.occupancy` over usable m2 of the
  staff's and the incident's zone; free speed 1.34 m/s below 0.2 p/m2, floor 0.3 m/s).
- `POST /sim/play {"scenario": "saturday-headliner", "speed": 60}`, `POST /sim/stop`, `GET /sim/status` -> `{running, scenario, speed, sim_time}`.
  Replays `data/scenarios/<name>.yaml`: `zone.occupancy` (interpolated, extra `sim_time` field) and `staff.status`. Never publishes incidents.
- **Wall-clock decision**: live events carry `time` = now (UTC), scenario `live`, so they do not shadow brain's updates in the
  store (latest = by time). The 2027 scenario clock is internal and only visible in `/sim/status` and `payload.sim_time`.
- `python -m twin.seed [--url ...]`: publishes the baseline `attendance.forecast` and `staff.status` for staff on shift at 2027-07-10T19:00Z.
- `flow.py`: `attendance.forecast` -> hourly `zone.forecast.occupancy` (now with `density` = people / usable m2). Capacities and kinds come
  from the map; golden-circle shares main-stage's slot and splits by capacity; parking and bus terminal only have people at arrival/departure hours.
  `STAGE_SHARE` is calibrated so baseline Saturday (140k) fills main-stage to ~100% at the headliner.
- `gates.py`: same event -> `gate.forecast.queue` (`arrivals_per_hour, capacity_per_hour, queue_people, wait_min`) per entry `asset:gate-*` per hour.
  Arrivals = rise of the presence curve (+ everyone on site at opening), split north 55% / beach 35% / camping 10%, then by lane throughput.
- `/entities?kind=asset` lists the map assets; `World` exposes `zones`, `assets`, `walk_graph`.
- `data/people/staff.yaml` is YAML-compatible JSON (one person per line, written by `twin/tools/gen_staff.py`) so it loads in ~20 ms
  with `json.loads`; `yaml.safe_load` still reads it (slowly, ~4 s).
- Make targets: `install`, `dev`, `twin`, `seed`, `demo`, `test`.

## Persistence

State survives restarts: every published envelope is written to SQLite (`events` table, WAL) and reloaded on startup.
File: `TWIN_DB_PATH`, default `<repo root>/data/twin.db` (gitignored). `:memory:` disables the file.
To reset state, stop the twin and delete the file, or run `make reset` from the repo root.
`create_app(db_path=...)` defaults to no file, so tests stay in memory (`tests/conftest.py` sets `TWIN_DB_PATH=:memory:`).
