# Octa models (component 5). Run from repo root as `make -C models <target>`.
UV ?= uv
RUN = $(UV) run --python 3.12

.PHONY: sync seed seed-quick train backtest serve test lint demo-learning

sync:
	$(UV) sync --python 3.12

seed: sync            ## regenerate data/history, calibrate, train, compute + publish baseline
	$(RUN) python -m octa_models.seed --backtest

seed-quick: sync      ## same, fast training, no backtest
	$(RUN) python -m octa_models.seed --quick

train:
	$(RUN) python -m octa_models.sales_model train

backtest:
	$(RUN) python -m octa_models.backtest

serve:                ## scenario API on :8001
	$(RUN) uvicorn octa_models.api:app --host 0.0.0.0 --port $${PORT:-8001}

test:
	$(RUN) pytest -q

lint:
	$(RUN) ruff check octa_models tests

URL ?= http://localhost:8001
demo-learning:        ## tichete de lipsă -> învățare după eveniment -> recomandare corectată
	$(RUN) python -m octa_models.demo_learning --url $(URL)
