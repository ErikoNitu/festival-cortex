#!/usr/bin/env bash
# Starts the whole Festival Cortex frontend on Linux (and macOS):
#   ./start-frontend.sh [--lan] [--port 5173] [--prod] [--no-open]
set -euo pipefail

cd "$(dirname "$0")/frontend" || { echo "The frontend folder is missing next to this script." >&2; exit 1; }

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js is not installed. Install Node 22 LTS (https://nodejs.org, or your package manager)"
  echo "  and run this again."
  echo
  exit 1
fi

exec node scripts/start.mjs "$@"
