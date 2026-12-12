# twin (port 8000)

Twin state server: in-memory layered store, event bus, REST + WS.

    .venv/bin/pip install -e contracts/py -e 'twin[dev]'
    .venv/bin/uvicorn twin.main:app --port 8000 --reload   # from repo root, or cd twin
    .venv/bin/pytest twin

Endpoints: `GET /health`, `POST /events` (envelope or list, 202; 422 on bad envelope/payload), `WS /ws?types=a.*,b&scenario=live`,
`GET /registry`, `/map`, `/entities?kind=`, `/state?entity=&at=&scenario=live`,
`/state/batch?kind=&types=&at=&scenario=`, `/timeseries?entity=&type=&from=&to=&scenario=`, `/debug/state`.

Plug-ins (`flow.py`, `dispatch.py`, `livesim.py`): each exposes `setup(app)`, auto-loaded if present.
`app.state` has `store`, `bus`, `world`, `publish` (`async publish(env | list[env])`), `startup`/`shutdown` lists of async callables.
