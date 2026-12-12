# twin (port 8000)

Twin state server: layered store (in-memory index, SQLite write-through), event bus, REST + WS.

    .venv/bin/pip install -e contracts/py -e 'twin[dev]'
    .venv/bin/uvicorn twin.main:app --port 8000 --reload   # from repo root, or cd twin
    .venv/bin/pytest twin

Endpoints: `GET /health`, `POST /events` (envelope or list, 202; 422 on bad envelope/payload), `WS /ws?types=a.*,b&scenario=live`,
`GET /registry`, `/map`, `/entities?kind=`, `/state?entity=&at=&scenario=live`,
`/state/batch?kind=&types=&at=&scenario=`, `/timeseries?entity=&type=&from=&to=&scenario=`, `/debug/state`.

Plug-ins (`flow.py`, `dispatch.py`, `livesim.py`): each exposes `setup(app)`, auto-loaded if present.
`app.state` has `store`, `bus`, `world`, `publish` (`async publish(env | list[env])`), `startup`/`shutdown` lists of async callables.

## Dispatch, live sim, seed

- `GET /dispatch/candidates?incident=incident:...` -> `{incident, zone, category, candidates[{id,name,role,zone,distance_m,load,available,reason}]}`
  (404 if no `incident.reported`). Candidates: staff whose latest live `staff.status` is available and whose `authority`
  includes the category; sorted by (primary role for category first, Dijkstra distance over map `adjacency`, active task load); top 5.
- `POST /sim/play {"scenario": "saturday-headliner", "speed": 60}`, `POST /sim/stop`, `GET /sim/status` -> `{running, scenario, speed, sim_time}`.
  Replays `data/scenarios/<name>.yaml`: `zone.occupancy` (interpolated, extra `sim_time` field) and `staff.status`. Never publishes incidents.
- **Wall-clock decision**: live events carry `time` = now (UTC), scenario `live`, so they do not shadow brain's updates in the
  store (latest = by time). The 2027 scenario clock is internal and only visible in `/sim/status` and `payload.sim_time`.
- `python -m twin.seed [--url ...]`: publishes the baseline `attendance.forecast` and `staff.status` for staff on shift at 2027-07-10T19:00Z.
- Make targets: `install`, `dev`, `twin`, `seed`, `demo`, `test`.

## Persistence

State survives restarts: every published envelope is written to SQLite (`events` table, WAL) and reloaded on startup.
File: `TWIN_DB_PATH`, default `<repo root>/data/twin.db` (gitignored). `:memory:` disables the file.
To reset state, stop the twin and delete the file, or run `make reset` from the repo root.
`create_app(db_path=...)` defaults to no file, so tests stay in memory (`tests/conftest.py` sets `TWIN_DB_PATH=:memory:`).
