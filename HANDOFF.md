# Frontend → backend handoff

What the Festival Cortex frontend expects from the backend, and the rules it relies on. Written for the people building the API, the WhatsApp side and the AI.

**Read this with the code open:**

- `frontend/src/api/types.ts`: every shape below, field by field.
- `frontend/src/api/client.ts`: the `CortexApi` interface. One method per endpoint.
- `frontend/src/api/http.ts`: the HTTP/WebSocket adapter. The exact URLs and bodies.
- `frontend/src/api/mock/`: an in-browser backend that already behaves the way the UI expects. **Treat it as the executable spec.** When this document and the mock disagree, the mock is what the UI was tested against; tell us and we fix one of them.
- `frontend/DESIGN.md`: the design system and product rules, if you want the why.

Run the frontend with `start-frontend.cmd` (Windows) or `./start-frontend.sh` (Linux/macOS) from the repo root. It runs on the mock until you point it at your API (see [Connecting](#1-connecting)).

---

## 0. The product in one page

Two surfaces, one backend:

| Surface | Who | Signs in as | Sees |
|---|---|---|---|
| **The console** | Organizers, department managers, team leads, employees, volunteers | a `Person` (`personId`) | The operational picture: incidents, tasks, projects, people, WhatsApp, AI suggestions, setup. Scoped by role and department. |
| **The festival app** | Fans, parents, artists, partners, suppliers (and staff, as guests) | a `Guest` (`guestId`) | Only public information plus **their own** reports, requests and deliveries. **Never** the console's data. |

Both feed the same operational records. A fan's report on the map becomes an incident in the console, or one more report on an incident that already exists. An artist's request becomes a task. Staff work those, and the fan or artist sees the status move.

Pages (each has its own URL; the frontend owns routing, the backend only serves the API):

- **Start and sign-in:** `/`, `/sign-in/console`, `/sign-in/app`.
- **Console:** `/` (Now), `/incidents`, `/incidents/:id`, `/requests`, `/work`, `/plan`, `/plan/tasks`, `/people`, `/people/shifts`, `/messages`, `/messages/groups`, `/reports`, `/settings/:section`.
- **App:** `/` (the sign), `/directory`, `/map`, `/tonight`, `/alerts`, `/lost`, `/access`, `/pickup`, `/rules`, and the portal pages `/day`, `/rider`, `/activation`, `/deliverables`, `/requests`, `/team`, `/badges`, `/report`, `/messages`.

---

## 1. Connecting

`frontend/.env.local`:

```
VITE_API_MODE=http
VITE_API_URL=https://api.example.com
VITE_WS_URL=wss://api.example.com/ws
```

- **JSON.** Every request and response is JSON (`Content-Type: application/json`).
- **Auth.** Console calls carry `Authorization: Bearer <token>`.
- **Responses.** `204` for "done, nothing to return". Otherwise `200` with JSON.
- **Errors.** Any non-2xx response with a body `{ "message": "…" }`. The UI shows `message` **to the user as is**, so write it for a person ("Security is outside your departments."), not for a log. Status codes the UI relies on:
  - `403`: not allowed. The UI already hides most controls by permission, but that is cosmetic; **the server is the authority.**
  - `410`: an offer in the app has expired (see [§4.3](#43-actions-offered-on-an-answer)).
- **CORS.** Allow the frontend's origin: `http://localhost:5173` in development, and the GitHub Pages origin for the demo.
- **Data conventions.**
  - Times are **epoch milliseconds**.
  - IDs are opaque strings.
  - Human codes are separate fields: `INC-2043`, `TSK-315`.
  - Coordinates `x, y` are in the **site plan's own units**, `0…festival.grounds.width/height`. They are not GPS. Zones are polygons in the same units. The map and the 3D view draw from these.

---

## 2. The console

### 2.1 Session and the snapshot

```
POST /auth/session        { personId }        →  { token, snapshot: Snapshot }
```

The demo signs in by picking a seeded person. Replace that with real auth, but keep the response shape: the UI needs the token **and** the full `Snapshot` in one go.

`Snapshot` is the person's whole working set:

```
festival, zones, points, departments, teams, people,
incidents, tasks, projects, messages, insights, activity,
config, groups?
```

**Scope it on the server.** A manager without `scope.all_departments` should get their departments' incidents and tasks, not everyone's. The UI filters too, but it must never receive what it should not show.

### 2.2 Realtime

```
WS  {VITE_WS_URL}?token=<token>
```

The server pushes `ServerEvent` JSON, one per message:

```ts
{ type: 'upsert', collection, items }   // full objects, not diffs; the UI replaces by id
{ type: 'remove', collection, ids }
{ type: 'config', config }              // the whole Config
```

- `collection` is one of `incidents | tasks | projects | messages | insights | people | teams | departments | activity`.
- **Push the full, updated object** after every change: yours, another user's, the AI's, or a WhatsApp reply.
- **Do not wait for the frontend to refetch.** The UI applies its own mutations only when the event arrives back, so every mutation must produce an `upsert`.
- The client reconnects with backoff (0.5 s → 10 s) and shows `connecting / live / offline` in the header.
- **Reconnects lose events today.** After a reconnect the UI does not refetch the snapshot. Either replay missed events, or tell us and we will refetch on reconnect.

### 2.3 Endpoints

| Call (client.ts) | HTTP | Body | Returns |
|---|---|---|---|
| `incidents.create` | `POST /incidents` | `NewIncident` | `{ id }` |
| `incidents.update` | `PATCH /incidents/:id` | `{ patch: IncidentPatch, reason? }` | 204 |
| `incidents.assign` | `POST /incidents/:id/assign` | `{ personId, reason? }` | 204 |
| `incidents.escalate` | `POST /incidents/:id/escalate` | `{ reason }` | 204 |
| `incidents.resolve` | `POST /incidents/:id/resolve` | `{ note }` | 204 |
| `incidents.merge` | `POST /incidents/:targetId/merge` | `{ sourceIds }` | 204 |
| `incidents.addNote` | `POST /incidents/:id/notes` | `{ text }` | 204 |
| `tasks.create` | `POST /tasks` | `NewTask` | `{ id }` |
| `tasks.update` | `PATCH /tasks/:id` | `TaskPatch` | 204 |
| `org.upsertPerson` | `PUT /people/:id` | `Person` | 204 |
| `messages.send` | `POST /messages` | `{ personId, text, incidentId?, taskId? }` | 204 |
| `messages.markHandled` | `POST /messages/:id/handled` | none | 204 |
| `insights.decide` | `POST /insights/:id/decision` | `{ decision: 'accepted' \| 'dismissed' }` | 204 |
| `config.update` | `PATCH /config` | `Partial<Config>` | 204 |
| `copilot.ask` | `POST /copilot/ask` | `{ question }` | `CopilotAnswer` |
| `copilot.execute` | `POST /copilot/execute` | `CopilotAction` | `{ message }` |

`simulation.*` (scenarios, background chatter, reset, switching venue) are demo controls. The HTTP adapter makes them no-ops; you do not implement them.

### 2.4 Permissions

Roles map to permissions in `config.roles`, which organizers edit in Setup → Roles. **Read them from config, do not hard-code them.** The defaults:

| Role | Permissions |
|---|---|
| organizer | everything, including `org.edit`, `config.edit`, `scope.all_departments` |
| manager | `incident.*`, `task.create`, `task.edit`, `message.send`, `insight.decide` (own departments) |
| lead | `incident.create`, `task.edit`, `message.send`, `work.own` |
| employee | `incident.create`, `work.own` |
| volunteer | `incident.create`, `work.own` |

How the mock checks them, and the server should too:

1. **The permission.** Does the role have the permission for this action? If not, `403 "Your role can't do this (incident.assign)."`
2. **The department scope.** Without `scope.all_departments`, the item's `departmentId` must be the user's department. If not, `403 "<Department> is outside your departments."`
3. **`work.own`.** If the item's `assigneeId` is the current user and the role has `work.own`, they may **change its status**: confirm, start, done. Nothing else on it. This is how staff and volunteers work from My work and the 3D map.
4. **Reporting.** Anyone with `incident.create` may report any kind of problem, in any department.

### 2.5 Behaviour the UI expects

- **Status flows.**
  - Incidents: `new → assigned → acknowledged → in_progress → resolved` (or `merged`). `OPEN_STATUSES` are the first four.
  - Tasks: `pending → assigned → acknowledged → in_progress → (blocked) → done`.
- **Timestamps.** Setting `status: 'acknowledged'` sets `acknowledgedAt`, the first time only. Resolving sets `resolvedAt`, finishing a task sets `completedAt`, and every change sets `updatedAt`.
- **History.** Every change appends a `HistoryEntry` with its `actor`: `ai`, `system`, or `person` + id. The incident sheet is a timeline of these, so a missing entry is a gap in the story.
- **AI overrides.** When a person changes something the AI set (category, priority, location, assignee), add the field to `ai.overridden` and write an `override` history entry with the reason. The UI shows "changed by a person" next to that field.
- **Assigning sends WhatsApp.** The assignee gets a message like `HIGH incident INC-2043: <title>. <description> Reply OK to confirm.`
  - An "OK" reply acknowledges the incident and links the message.
  - Outbound messages track `delivery`: `queued → sent → delivered → read`, or `failed`.
- **Inbound WhatsApp.** Each message becomes a `Message` with `ai: { state, intent }`, where intent is one of `report | ack | update | resolve | question | other`.
  - A report is classified (category, priority, place), correlated (see the next item), assigned and confirmed back to the sender.
  - `needsHuman: true` puts the message in front of a person.
  - Voice notes carry a `transcript`; images carry an `attachmentLabel`.
- **Correlation.** A new report of the same family of problem, near an open incident (in plan units) and created within the last 45 minutes, joins that incident instead of opening a new one: its reporter goes into `reporterIds`, or into `publicReports` for the app. The mock uses a radius of 260 for staff and 120 for app reports (`brain.ts`, `findCorrelated`). Larger clusters show up as `correlation` insights the manager accepts or dismisses.
- **SLA nudges.** Defaults per priority are critical 2/20 min, high 5/45, medium 10/90, low 30/240 (acknowledge/resolve), in `config.slaMinutes`. When an assignee has not confirmed within the acknowledge time, the server raises an `unacknowledged` insight with evidence.
- **Insights.**
  - Kinds: `correlation | recurring | unacknowledged | overload | delay | dependency_risk`.
  - Each has `refs`, `evidence` (short strings the UI lists as "why") and an optional one-click `action`.
  - Accepting a suggestion **executes** its action and records who decided.
- **Copilot.**
  - `text` is light markdown with entity references written as `[[incident:i-123]]`, which the UI turns into links.
  - `basis` says what data the answer used.
  - `actions` are proposals. Nothing runs until the user presses one, which calls `/copilot/execute`; check the action's `permission` on the server.
- **Activity.** A human-readable feed (`ActivityItem`) of what happened, with refs. "Cortex assigned INC-2043 to Radu" is an entry.

### 2.6 Things the console computes itself today, which you may want to own

| What | Where now | Note |
|---|---|---|
| Impact and "why this priority": people affected, groups, safety-first | `src/lib/impact.ts` | Built from zone occupancy and the category. **Health and safety always outrank money; commercial reasons never raise an incident to critical.** Move it server-side when you have better data. |
| "Needs you" queue and My work | `src/lib/queue.ts` | Ordering of decisions per person. Fine on the client unless you want it for notifications. |
| "Cortex's read" in Reports | `features/reports/Reports.tsx` | Composed from live data; swap for an AI summary. |
| WhatsApp group digests | `snapshot.groups` (seeded) | **Backend-only.** Summary, decisions, to-dos, unanswered questions and new facts per authorised group, and only for groups where every member consented. |

---

## 3. The festival app: privacy first

The app **never** receives a `Snapshot` or any internal object. The server builds each guest's view from:

- public places;
- the schedule;
- official alerts;
- published documents (`KnowledgeDoc.public === true`);
- **their own** records: the reports they made, their requests, their deliveries.

Live problems reach the public only as **public wording**. A payments incident becomes "Cards are down here: pay with cash or top up at the Info point." on that bar. Never the incident's title, description, assignee or internal notes. See `publicNote` in `mock/public.ts`.

### 3.1 Session

```
POST /app/session    { guestId }    →  AppHome
```

> ⚠️ **Open item.** The HTTP adapter currently sends `guestId` in the body of every app call and keeps no token. That is fine for the demo and **not** for production. Return a token here, as the console does, and identify the guest from it. We will change `http.ts` to send it; say which header you want.

### 3.2 Endpoints

| Call | HTTP | Body / query | Returns |
|---|---|---|---|
| `app.home` | `GET /app/home?guest=` | | `AppHome` |
| `app.guide` | `GET /app/guide?guest=` | | `AppGuide` |
| `app.ask` | `POST /app/ask` | `{ guestId, question, voice? }` | `AppAnswer` |
| `app.act` | `POST /app/act` | `{ guestId, actionId }` | `AppAnswer` |
| `app.report` | `POST /app/reports` | `{ guestId, text, placeId }` | `AppAnswer` |
| `app.reportLost` | `POST /app/lost` | `{ guestId, what, where }` | `AppAnswer` |
| `app.claim` | `POST /app/found/claim` | `{ guestId, itemId }` | `AppAnswer` |
| `app.requestAssistance` | `POST /app/assistance` | `{ guestId, need }` | `AppAnswer` |
| `app.request` | `POST /app/requests` | `{ guestId, kindId, detail }` | `AppAnswer` |
| `app.follow` | `POST /app/follow` | `{ guestId, artist, on }` | 204 |
| `app.subscribe` | `POST /app/subscriptions` | `{ guestId, kind, on }` | 204 |
| `app.addPerson` | `POST /app/people` | `{ guestId, name, role }` | 204 |
| `app.message` | `POST /app/messages` | `{ guestId, text }` | 204 |

**Freshness.** The app has no WebSocket. It refetches `home` and `guide` every 20 s, after every action, and once more 9 s after a report so the "Received → Team on it" step shows. A push channel (WS or SSE) would be welcome later; the shapes would not change.

### 3.3 What the main shapes mean

- **`AppHome`.** The guest, where they are (`where.placeId`), an optional top `alert`, the public `places` and a deck of **stickers**.
- **`Sticker`.** One thing about this person tied to a place. The home screen's big arrow points at the top sticker's `placeId`, and walking time is computed on the client.
  - `label`: a short heading such as "Next for you" or "Your report · 6 min ago". `title` and `body` hold the content.
  - `time`: big clock digits, for a moment.
  - `status`: `{ text, done }` follows a live record. "Received → Team on it → Fixed" for a report; "Asked → On it → Done" for a request.
  - `source`: **required on every answer.** Where it comes from and when, e.g. `INC-2043, 21:14` or `Festival rules, updated 2 Jul`.
  - `ink`: `blue | yellow | white | signal`. The names are kept for compatibility; the app draws them in the festival's palette: `yellow` green (the persona, answers, "for you"), `blue` white, `white` dark, `signal` white with hazard stripes and a pulse. **`signal` means "act now / a person is needed": emergencies only.** Use it for nothing else, or it stops meaning anything.
  - `actions`: see [§4.3](#43-actions-offered-on-an-answer).
- **`AppAnswer`.** The `question`, a `sticker` (or a `fallback` when Cortex cannot answer) and a `source`.
- **`AppGuide`.** Everything the modules need, already filtered for this guest:
  - `zones` (public only, with occupancy) and `paths` (walkways, used by the 3D view);
  - `services`, with `open`, `queueMin`, a public `note` and `accessible`;
  - the `schedule`, with live `change` entries (delays, cancellations) and `following`;
  - `alerts` and `found` items;
  - `subscriptions` (safety cannot be turned off);
  - `docs`, with their source;
  - `childTrail`: a parent sees the places their child shared;
  - `portal`, for artists, partners and suppliers.
- **`Portal`.** Built from the same operational records:
  - `timeline`, the day sheet;
  - checklist `sections`, where each item is `ready | on_it | missing | waiting`;
  - `readiness`;
  - `people` (badges);
  - for partners, `sla` and `report`;
  - for suppliers, the `thread` with their department;
  - `requestKinds`, what can be asked for, and `requests`, their asks with live status.

  A crackling monitor at the artist's stage shows up on the artist's rider; a payments outage shows on the partner's SLA.

---

## 4. Rules the app depends on

### 4.1 The concierge (`/app/ask`)

Today's stand-in is deterministic (`mock/concierge.ts`), and the AI version should keep its **order of precedence**:

1. **Safety.** Lost child, violence, fire, someone hurt.
   - Answer in the **official voice**, never a persona, in the `signal` ink.
   - Show the nearest help, a `Call 112` action (`href: 'tel:112'`) and an action that alerts the medical or security team in one tap.
2. **A place.** "Where is…", or just a place name: point at it.
3. **A problem stated, not asked.** Offer to report it. **Never send a report without the person's yes.**
4. **A set time.** When does someone play.
5. **Published information.** RAG over `KnowledgeDoc`s where `public: true` only, quoted with their source.
6. **Asked for a person**, or
7. **Unknown.** Say so honestly and offer a person. Never invent.

**Other rules:**
- A place the person mentions counts over where they are.
- Questions arrive in Romanian or English; answer in the language asked.
- **Voice.** `voice: 'official'` drops the persona.
  - Personas (`config.personas`) change the tone only; facts and actions never change with them.
  - An artist or sponsor persona can be switched on only when `authorised: true`, which needs their written permission.

### 4.2 Reports, requests and help become operational records

| From the app | Becomes | Notes |
|---|---|---|
| `report` (problem on a place, from the 2D or 3D map) | An `Incident` with `source: 'app'`, or one more entry in `publicReports` of an open incident nearby (correlation, §2.5) | Classify and route as for WhatsApp. The console counts `reporterIds` + `publicReports` as "N reports". |
| Safety alert action | An incident at **critical**, category medical or crowd & safety | Skip the queue; this is the urgent path (white, hazard stripes, pulse). |
| `request` (artist, partner, supplier) | A `Task` with `requestedBy` set, in the department `kindId` maps to | Shows in the console under Requests; status flows back to the portal. |
| `requestAssistance` | A WhatsApp message to a person who goes to the guest's place, with the need | The mock sends it to whoever is on shift at the info point; route it to the access team when you have one. |
| `reportLost` | A lost item record; the info point is told on WhatsApp | If something similar was handed in, the answer offers it with an "It's mine" action (`claim:<itemId>`). |
| `claim` | A claim on a found item | Hand-over happens at the info point. |
| Hand-over to a person | A WhatsApp message to whoever is on shift at the info point (volunteer or employee first, else the organizer on call) | Their reply goes back to the app. |
| `message` (supplier) | A WhatsApp message to the responsible department | Shows in the supplier's `thread`. |

Each of these must appear in that guest's home as a sticker with a live `status`. **One sticker per record**, with a stable id such as `rec-<incidentId>`, however many times they report the same thing.

### 4.3 Actions offered on an answer

A sticker can offer `actions: { id, label, primary?, href? }[]`:

- **`href`:** a plain link the client opens, e.g. `tel:112`. The server is not called.
- **Otherwise:** the client calls `POST /app/act { guestId, actionId }`.
  - The server **remembers what each offered id means** (report this text at this place; alert medical; hand over) until the person chooses, then carries it out and returns the result as a new `AppAnswer`.
  - An unknown, used or expired id → `410 "That offer has expired. Ask again."`
  - Ids of the form `claim:<itemId>` are shortcuts for `claim`.
  - `dismiss` simply closes the offer.

---

## 5. Seed data you can mirror

`mock/seed.ts` and `mock/venues.ts` hold three sites: Northline (fictional), Beach, Please! and NIBIRU. They include zones, points with aliases (how staff name places in WhatsApp: "scena mare", "promenada"), departments, teams, people, projects and a running day. `mock/guests.ts` has the six demo guests (`g-fan`, `g-parent`, `g-artist`, `g-partner`, `g-supplier`, `g-staff`).

Categories and their default routing:

| id | Name | Department | Default priority |
|---|---|---|---|
| `c-payments` | Payments | `d-tech` | high |
| `c-network` | Network & Wi-Fi | `d-tech` | medium |
| `c-power` | Power | `d-tech` | high |
| `c-stage` | Stage & Production | `d-prod` | high |
| `c-crowd` | Crowd & Safety | `d-sec` | high |
| `c-access` | Gates & Access | `d-sec` | medium |
| `c-transport` | Transport & Shuttles | `d-sec` | medium |
| `c-medical` | Medical | `d-med` | critical |
| `c-stock` | Stock & Vendors | `d-fnb` | medium |
| `c-sanitation` | Sanitation | `d-fac` | medium |
| `c-maintenance` | Maintenance | `d-fac` | low |

The artists, partners and suppliers in the app are fictional on purpose (Luna Vega, Wave Energy, Frost Logistics). **A real artist or sponsor's name or persona needs their written permission.**

---

## 6. Not covered yet

- **App authentication** (see §3.1) and a push channel for the app.
- **Snapshot refetch on WebSocket reconnect** (see §2.2).
- **Attachments.** `Incident.attachments` and `Message.attachmentLabel` are labels only. There is no upload or download endpoint yet; tell us the URL scheme and we will show the media.
- **Zones and places** are loaded as data. There is no editor in the UI.
- **Pagination.** The snapshot holds everything for the day. If a festival gets large, propose a window, e.g. open items plus the last N hours, and we will adapt.
- **Language.** The UI is in English. Concierge answers follow the guest's language.

## 7. Integration checklist

- [ ] `POST /auth/session` returns `{ token, snapshot }`, scoped to the person.
- [ ] WebSocket pushes a full-object `upsert` after **every** change, including the user's own.
- [ ] Every mutation enforces the permission, the department scope and the `work.own` rules, with readable `403` messages.
- [ ] Status changes set `acknowledgedAt`, `resolvedAt` and `completedAt` as in §2.5, and write `history`.
- [ ] Assigning sends WhatsApp; an "OK" reply acknowledges.
- [ ] App endpoints never return internal fields; live problems appear only as public notes.
- [ ] App reports correlate into existing incidents (`publicReports`). Requests create tasks with `requestedBy`.
- [ ] Every app answer has a `source`. `signal` ink only for emergencies.
- [ ] Offered actions are stored server-side; expired ids return `410`.
- [ ] Safety answers use the official voice and alert the team in one tap.
- [ ] Concierge quotes only `public: true` documents.
