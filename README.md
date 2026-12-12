# festival-cortex

AI-powered operational coordination for festivals: a WhatsApp bot for staff, an AI orchestration backend, and a web command center for managers.

## Web frontend

Live demo (simulated backend, no login needed): **https://erikonitu.github.io/festival-cortex/**

### Run it locally

You need [Node.js](https://nodejs.org) 22 LTS (or 20.19+). Then, from this folder:

- **Windows:** double-click `start-frontend.cmd`, or run `start-frontend.cmd` in a terminal.
- **Linux / macOS:** `./start-frontend.sh`

The script installs the dependencies on the first run (and again whenever they change), starts the frontend and opens http://localhost:5173: the start page, the console and the festival app, all on a built-in demo backend. Stop it with Ctrl+C.

| Option | What it does |
| --- | --- |
| `--lan` | Also reachable from a phone on the same network; prints the address to open |
| `--port 5180` | Another port (default 5173) |
| `--prod` | Builds the production version and serves that |
| `--no-open` | Does not open a browser |

**Building the backend?** Start with [HANDOFF.md](HANDOFF.md): the endpoints, realtime events, permissions and rules the frontend relies on.

Code, setup and the API contract the frontend expects are in [`frontend/`](frontend/README.md). It runs against an in-browser mock until the backend is ready; switch with `VITE_API_MODE=http`.

Publish a new version with `npm run deploy:pages` from `frontend/` (builds and pushes to the `gh-pages` branch).
