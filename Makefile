PY := .venv/bin/python
PIP := .venv/bin/pip

.PHONY: install dev ui twin models seed demo demo-learning test reset

install:
	python3 -m venv .venv
	$(PIP) install -e contracts/py -e 'twin[dev]'
	$(MAKE) -C models sync

# Other services (models, gateway, brain, frontend) add their own lines here.
dev:
	$(MAKE) -j twin models

# Twin + seed + models (if uv) + frontend on :5173, for trying the UI; Ctrl-C stops all.
ui:
	./scripts/ui-local.sh

twin:
	.venv/bin/uvicorn twin.main:app --app-dir twin --port 8000 --reload

models:
	TWIN_URL=http://localhost:8000 $(MAKE) -C models serve

# Twin first (map, staff, placeholder baseline), then models: synthetic history, training,
# baseline forecast published to the running twin (needs `make dev` in another terminal).
seed:
	$(PY) -m twin.seed
	$(MAKE) -C models seed

demo:
	curl -fsS -X POST localhost:8000/sim/play -H 'content-type: application/json' \
	  -d '{"scenario": "saturday-headliner", "speed": 60}'

# Shortage tickets -> post-event learning -> corrected procurement (models must be running).
demo-learning:
	$(MAKE) -C models demo-learning

test:
	.venv/bin/pytest twin contracts/py
	$(MAKE) -C models test

reset:
	rm -f data/twin.db data/twin.db-wal data/twin.db-shm
