PY := .venv/bin/python
PIP := .venv/bin/pip

.PHONY: install dev twin seed demo test reset

install:
	python3 -m venv .venv
	$(PIP) install -e contracts/py -e 'twin[dev]'

# Other services (models, gateway, brain, frontend) add their own lines here.
dev:
	$(MAKE) -j twin

twin:
	.venv/bin/uvicorn twin.main:app --app-dir twin --port 8000 --reload

seed:
	$(PY) -m twin.seed

demo:
	curl -fsS -X POST localhost:8000/sim/play -H 'content-type: application/json' \
	  -d '{"scenario": "saturday-headliner", "speed": 60}'

test:
	.venv/bin/pytest twin contracts/py

reset:
	rm -f data/twin.db data/twin.db-wal data/twin.db-shm
