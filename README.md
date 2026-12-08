# festival-cortex

AI-powered operational coordination for festivals: a WhatsApp bot for staff, an AI orchestration backend, and a web command center for managers.

## Web frontend

Live demo (simulated backend, no login needed): **https://erikonitu.github.io/festival-cortex/**

Code, setup and the API contract the frontend expects are in [`frontend/`](frontend/README.md). It runs against an in-browser mock until the backend is ready; switch with `VITE_API_MODE=http`.

Publish a new version with `npm run deploy:pages` from `frontend/` (builds and pushes to the `gh-pages` branch).
