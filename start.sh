#!/usr/bin/env bash
# Start the ticketing app on http://localhost:6767 (8000 belongs to the Octa twin) (creates the virtualenv on first run).
set -euo pipefail
cd "$(dirname "$0")"
PY=${PYTHON:-$(command -v python3.12 || command -v python3)}
[ -d .venv ] || "$PY" -m venv .venv
.venv/bin/pip install -q -r requirements.txt
[ -f .env ] || { cp .env.example .env; echo "Created .env from .env.example: set INTAKE_TOKEN in it."; }
exec .venv/bin/uvicorn app.main:app --env-file .env --host "${HOST:-0.0.0.0}" --port "${PORT:-6767}"
