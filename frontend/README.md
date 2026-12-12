# Festival Cortex · Web frontend

Command interface for festival managers and organizers. React 19 + TypeScript + Vite, Zustand for state, a hand-drawn SVG map driven by data. Runs fully in the browser against a simulated backend until the real one is ready.

```
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
```

## Demo script (about 1 minute)

1. Sign in as **Elena Marin** (organizer). **Now** shows the festival map with one dark card: the single thing that needs a decision.
2. Account menu (top right) → **Play the payments outage**. Watch the map and the line at the bottom right:
   - Teodora reports failing card terminals at Food Court B. Cortex opens an incident and assigns Mihai, who is in that zone.
   - Oana's voice note from Food Court A is transcribed and linked to the same incident. Luca's photo from the merch tent becomes a second incident that Cortex suspects is the same fault. The zones get hatched, dashed lines draw themselves to *probably Network Hub East*, and the card becomes **Card payments failing in 3 places → Merge into one incident**.
   - Mihai confirms, then reports the fix. Everything closes, and Luca confirms it works at his tent.
3. **Needs you** lists every pending decision. Cortex's guesses are in dashed boxes, and the measured facts sit below them.
4. **Ask Cortex** (Ctrl+K): "Why is the Main Stage preparation delayed?" → confirm the reassignment it proposes.
5. Sign in as **Radu Ionescu** (Tech). He sees his department by default (switch with the text toggle in the top bar) and is refused on other departments, by the server as well as the screen.

**Reset demo data** in the account menu starts over. In **Messages**, tick "as {name}" to type as an employee on WhatsApp.

## Structure

```
DESIGN.md            the design system every screen follows (read it before changing UI)
explore/             the three prototyped directions; A, the site plan, was chosen
src/
  api/               domain types, the CortexApi interface, mock backend (AI pipeline, copilot), HTTP adapter
  state/store.ts     snapshot + realtime events, details-sheet stack, permission helpers
  lib/               derivations, and queue.ts: what needs a human, in order
  components/ui.tsx  severity glyphs, Cortex mark, inline links, dialog, tabs
  features/
    now/             full-screen map, decision card, live WhatsApp line, shift report
    needs/           every pending decision plus measured facts (the insights view)
    incidents/       incident list; filters live in the URL
    plan/            projects drawn as dependency chains, plus live tasks
    people/          organization, teams, availability (Cortex's routing context)
    messages/        WhatsApp conversations
    sheet/           the details sheet for any incident, task, person, place or suggestion
    copilot/         Ask Cortex
    settings/        kinds of problem, targets, rules, roles, WhatsApp, procedures
```

## Connecting the real backend

Set in `.env.local`:

```
VITE_API_MODE=http
VITE_API_URL=https://…
VITE_WS_URL=wss://…/ws
```

`src/api/http.ts` expects:

| Call | Endpoint |
|---|---|
| sign in | `POST /auth/session {personId}` → `{token, snapshot: Snapshot}` |
| realtime | `WS ?token=` streaming `ServerEvent` JSON (`upsert` / `remove` / `config`) |
| incidents | `POST /incidents`, `PATCH /incidents/:id {patch, reason}`, `POST /incidents/:id/assign·escalate·resolve·merge·notes` |
| tasks | `POST /tasks`, `PATCH /tasks/:id` |
| org | `PUT /people/:id` |
| messages | `POST /messages {personId, text, incidentId?, taskId?}` (delivered via WhatsApp), `POST /messages/:id/handled` |
| insights | `POST /insights/:id/decision {decision}` |
| config | `PATCH /config` |
| copilot | `POST /copilot/ask {question}` → `CopilotAnswer`, `POST /copilot/execute` → `{message}` |

Errors: non-2xx with `{message}`. 403s are shown to the user as is. The shapes live in `src/api/types.ts`. Copilot answers use `[[type:id]]` tokens for clickable references.

## Not done yet

- Festival zones and places are shown in Settings but are loaded through data import, not drawn in the UI.
- "Cortex's read" in the shift report is composed on the client from live data. Swap it for the backend's summary when there is one.

## Publishing to GitHub Pages

```
npm run deploy:pages
```

Builds with base `/festival-cortex/` and force-pushes the result to the `gh-pages` branch. Pages must be set once by a repo admin: Settings → Pages → Build and deployment → Deploy from a branch → `gh-pages` / `(root)`.
