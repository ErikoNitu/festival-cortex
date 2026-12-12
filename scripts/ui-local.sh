#!/usr/bin/env bash
# Everything the Octa dashboard needs, on this machine, for trying the UI:
#   twin :8000 (fresh throwaway DB, seeded) · models :8001 (only if `uv` is installed) · frontend :5173.
# Ctrl-C stops all of it. Usage: ./scripts/ui-local.sh   (or: make ui)
set -euo pipefail
cd "$(dirname "$0")/.."

[ -x .venv/bin/uvicorn ] || make install
[ -x frontend/node_modules/.bin/vite ] || (cd frontend && npm ci)

for port in 8000 5173; do
  if ss -ltn "sport = :$port" | grep -q LISTEN; then
    echo "Port $port is already in use (another twin or vite?). Stop it first: ss -ltnp 'sport = :$port'" >&2
    exit 1
  fi
done

export TWIN_DB_PATH="${TWIN_DB_PATH:-$(mktemp -d)/twin.db}"
pids=()
trap 'kill "${pids[@]}" 2>/dev/null; wait 2>/dev/null' EXIT INT TERM

.venv/bin/uvicorn twin.main:app --app-dir twin --port 8000 --log-level warning & pids+=($!)
until curl -fsS localhost:8000/health >/dev/null 2>&1; do sleep 0.3; done
.venv/bin/python -m twin.seed

if command -v uv >/dev/null; then
  TWIN_URL=http://localhost:8000 make -C models serve & pids+=($!)
  until curl -fsS localhost:8001/health >/dev/null 2>&1; do sleep 0.5; done
  TWIN_URL=http://localhost:8000 make -C models seed-quick || echo "models seed failed; the dashboard works without it"
else
  echo "uv is not installed: running without models (scenarios, Achiziții, Buget stay empty)"
fi

echo
echo "  Octa:  http://localhost:5173/octa        (Înainte)"
echo "         http://localhost:5173/octa/live   (Live: pins, sim)"
echo "  Twin DB: $TWIN_DB_PATH   ·   Ctrl-C stops everything"
echo
(cd frontend && npx vite --port 5173 --strictPort) & pids+=($!)
wait
