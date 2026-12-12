# DESIGN.md — Festival Cortex

> Read this before writing or changing any UI. Concrete values only. The console follows Direction A, "Site plan", chosen from three built prototypes (`explore/`). The public festival app follows Direction G, "Signs and stickers" (section 2.1), chosen from six prototypes (`explore/portals/`).

## 0. Octa: the twin's dashboard (Înainte · Live)

> This section governs the Octa dashboard (`src/features/octa/`, routes `/plan` and `/live`) built on the real twin (`/twin/`) and models (`/models/`), per `1-frontend.md` and `CLAUDE.md`. It shares one visual system with the ticket board (`web/DESIGN.md`): same palette, type, urgent rule and row style, so moving between them feels like one product. The rest of this file (sections 1+) describes the older demo console and the festival app.

### 0.1 Product and audience
- **What it is:** the festival's digital twin, made usable. Before the festival it answers "what if" (a ticket campaign → sales, crowds per zone and hour, what to buy and by when, power); during it, it is the coordinator's live map: where people are, what broke, who is closest, and the one tap that sends them.
- **Who:** Selly (organiser) and the coordinators, on a laptop at the production desk and on the big screen in the control room (projector: nothing under 14px, contrast first). Managers on a phone between stages for the live part.
- **The one action per mode:** *Înainte*: run a scenario and read what it changes (money, crowds, purchases). *Live*: get the right person to an incident (Trimite) and see them accept.
- **Language:** Romanian in the interface (the team, the demo script and the ticket board are Romanian); code and this file in English. Times shown in Romania's time; stored and sent in UTC with `Z` (contract).

### 0.2 Every backend capability, and where a person uses it
Nothing in the backend is left without a screen; nothing on screen is fake when the backend has it.

| Backend | What it gives | Where in the UI | Control |
|---|---|---|---|
| twin `GET /map` | 28 zones (capacity, usable m², density limit, aliases), ~560 assets (gates, toilets, bars, generators, fences, CCTV…), walk graph, context | The map, both modes; zone and asset sheets | Click a zone or asset; search by name or alias (`/`) |
| twin `GET /registry` | 18 types; those with `display.layer` | **Layer menu, built from the registry** (never hard-coded): heatmaps (zone.occupancy, zone.forecast.occupancy, zone.risk, zone.power, zone.food_demand), points (gate.forecast.queue, sponsor.traffic, staff.status, incident.reported), timeseries (attendance, sales), table (procurement) | One active heatmap + any points; legend from `display.value/unit/relative_to` |
| twin `GET /state/batch?at&scenario` | Every layer for every zone at a moment, per scenario | Înainte: the map at the chosen day/hour | Day tabs (Mie–Dum) + hour scrubber; scenario picker |
| twin `GET /state?entity` | All layers of one entity | Zone / asset / person sheet | Click on the map or a list row |
| twin `GET /timeseries` | One layer over time | The sheet's curve (a zone's evening, a gate's queue, power by hour) | Opens with the sheet; hover reads a value |
| twin `GET /entities?kind=staff` + `staff.status` | 4.5k people, who is on shift, available, where | Live: people as small dots (available / busy); person sheet | Layer toggle "Oameni"; search a name |
| twin `WS /ws` | Everything live: occupancy, incidents, tasks, acks, messages | Live map and feed update in place; connection state in the header | Automatic; "Reconectez…" when lost |
| twin `GET /dispatch/candidates` | Top 5 people for an incident: role, distance, ETA, load, why | Incident sheet: "Cine e aproape" list | **Trimite** on a candidate; `tel:` link beside it |
| twin `POST /events` | Publish | Trimite → `task.assigned` + `incident.updated(assigned)`; Rezolvat → `incident.updated(resolved)`; Raportează → `incident.reported`; Mesaj → `outbound.message` | Buttons in the incident sheet; "Raportează incident" on the map |
| twin `task.acknowledged` (from SeiiBot) | The person's answer | Incident row and sheet: "acceptat · ETA 3 min" / "a refuzat" | — |
| twin `message.received` | What came in on WhatsApp | Incident sheet: source messages (`evidence`), voice transcripts | — |
| twin `GET/POST /sim/*` | Replay a scenario (dev and demo only; blocked on the public site) | Live header: "Pornește scenariul" | Shown only where `/sim/status` answers |
| models `POST /scenarios/sales` | A what-if: campaigns (discount, 1+1, fixed price, flash; dates; ticket types), announcements, line-up changes | Înainte: **scenario builder** | Form; **Simulează**; progress until `scenario.completed` |
| models `GET /scenarios` / `/{id}` | Revenue (p10–p90), tickets by type, attendance per day, deltas vs baseline, summary | Înainte: results, scenario list, compare to baseline | Pick a scenario; delta card |
| models → twin layers | zone.risk, zone.power, zone.food_demand, sponsor.traffic, procurement.recommendation, attendance & sales forecasts | Înainte: map layers, **Achiziții** (sorted by order-by date, cost now vs late), **Energie** (kW by hour, peak), **Vânzări** curve with band | Tabs in the side panel |
| models `GET /backtest` (+png) | How good the model was on 2026 | Înainte: "Cât de bun e modelul" | Link from the sales chart |
| brain `POST /chat` | The assistant (not built yet) | Header: **Asistent** panel; while brain is absent it says so and offers what works | Opens with `?` or the button |
| tickets (`hack.alexmicu.site`) | Incidents filed from WhatsApp as tickets (`source: tickets`, `ticket_id`) | Incident sheet: "Tichet GEN-12 ↗" | Link |

### 0.3 Palette and type: the ticket board's, exactly
Tokens are the ones in `web/DESIGN.md` §3–4: wall `#050505`, surfaces `#0C0D0C` / `#161816` / `#232523`, white at 100 / 66 / 48 %, hairline `rgb(255 255 255 / 0.09)`, one accent `#00FF00` (the primary action per area, selection, the "now" marker), Big Shoulders Display + Inter Tight, tabular numbers.

**Data on the map uses no hues.** The registry's `scale` hints (`green-red`, `blue-yellow`) are mapped onto the night palette:
- **Heatmaps are a white ramp**: zone fill = white at 4–60 % opacity by value (relative to capacity where `relative_to` is set), with the value printed in the zone. Above the limit (occupancy > 100 % of capacity, risk ≥ 0.8, density over `density_limit`) a zone gets **white hazard hatching** and its label inverts: that is the urgent rule, the same as the ticket board's.
- **Points are shapes**: incidents by severity like ticket priority (5 = inverted pill pulsing, 4 = white disc, 3 = ring, 1–2 = small dot); staff dots white (available) or hollow (busy); gates as squares sized by wait.
- **Green never encodes data.** It marks the selected thing, the primary action and the live "now".

### 0.5 Exploration (`explore/octa/`, on live twin data)
**The average we steer away from:** a dark "command center": sidebar nav, a row of KPI cards (people on site, incidents, revenue), a dark Mapbox map with red-yellow-green blobs, line and bar charts in cards on the right, a bell, neon glow.

| | Direction | Reference | Composition | Signature interaction |
|---|---|---|---|---|
| A | **Harta e ecranul** | radar and ground-control screens | full-bleed map; registry layers on the left edge, the open thing on the right, time along the bottom | one time strip for both modes: Înainte = any day/hour, Live = pinned to "acum"; incidents as pins, "Cine e aproape" + Trimite in the sheet |
| B | **Firul timpului** | a film editor's timeline, a tour's production schedule | the five days across the full width as lanes (people per day, each stage's evening, purchase deadlines) under a smaller map | click anywhere on the lanes: the playhead moves and the map shows that moment |
| C | **Tabela** | departure boards, stock tapes (the ticket board's own rule) | zones as rows sorted by load, a locator map beside; Live puts incidents on top as rows | hover a row, its zone lights on the map |

**Chosen: C, Tabela, with A's map** (December 2026). The board sits on the left, a little narrower (~40 %); the map gets the rest (~60 %). On the map, A's treatment: zone fill opacity by load and the value written in the zone (percent, score or kW), hatching over the limit. **Board and map are one selection, both ways:** clicking a zone selects and scrolls to its row; hovering or clicking a row lights its zone. The same holds for incidents (row ↔ pin) and people (row ↔ dot).

**Compositional rule (Octa):** *the board says what, the map says where.* Every list is departure-board rows on the left; every row that has a place is lit on the map on the right when pointed at; nothing on the map is clickable without a row it opens.

### 0.4 Rules carried over from the board
- One primary (green) button per area; urgent = inverted white + pulse + hazard stripes; nothing else pulses.
- Lists are departure-board rows (code/number · what · where · who · status · since).
- The link is the state: mode, scenario, day/hour, layer, selected entity in the URL.
- Live without reloading; say when the connection is lost; never block on the backend (show the last known state).
- Keyboard: `/` search, `J`/`K` move, `Enter` open, `Esc` close, `?` shortcuts.

## 1. Product and audience
- What it is: **one festival, everyone connected, one brain.** Cortex knows the official information (documents, rules, FAQs) and what is happening right now (incidents, services, schedule, WhatsApp), and everyone reaches it from the same engine: fans, parents, artists, partners, suppliers, staff, volunteers, managers and organizers.
- **Two surfaces, one engine.** Role decides the surface and what is visible, never a separate product.
  - **The console** (internal, laptop or tablet): organizers, executives, department managers, staff who prefer the web. The one action it drives: **make the next decision** (assign, merge, confirm, approve, answer). Everything else is handled by Cortex and the teams.
  - **The festival app** (external, phone first): fans, parents, artists and their teams, partners, suppliers. The one action it drives: **get the answer or the help you need, now**, and see it through (a report you made, a request, a delivery).
  - **WhatsApp** is the third way in, mostly for staff and volunteers; the console and the app show what came through it, never imitate it.
- Tone: plain, calm, specific. Never sounds like a SaaS dashboard ("Unlock insights", "AI-powered"). The public app may be warmer, never cuter than the information it carries.

### 1.1 Structure
**Console.** Main navigation, at most seven entries; each role sees only what it uses.

| Entry | Covers |
|---|---|
| Now | Command centre (organizer: the whole festival; manager: their department). The map with layers (incidents, heat, services, queues, transport, authorised staff positions). The experience of each group of people as one sentence each, never KPI tiles. |
| Needs you | Everything waiting for a human: AI decisions to approve (dispatch, merges, public messages, knowledge updates), escalations, unacknowledged tasks. |
| Incidents | Reports from every source in one incident, originals kept; correlation and root-cause guesses; *why this priority* with override; lifecycle; the update each affected group will receive. |
| Requests | What the app's people asked for (fans, parents, artists, partners, suppliers): status, deadline, SLA, and each group's experience. |
| Plan | Projects, subprojects, tasks, dependencies, blocked work, predicted lateness. |
| People | Organisation chart, shifts, skills, availability, workload, areas of responsibility. |
| Messages | WhatsApp: people and authorised groups, summaries, extracted decisions, tasks and open questions, search. |

Built in phase 5: **Requests** (one sentence per group: open, how fast it was picked up, anything with nobody on it; then every report and request from the app, newest first, each opening its incident or task), **Impact** on every open incident (people affected and why, the groups touched, health and safety, money, delays; *Why this priority* compares the priority with what the impact suggests, health and safety first and never critical on commercial grounds alone, with *Make it {priority}* as the human override), **Messages → Groups** (authorised groups only: Cortex's summary, what was decided, what was promised, with *Make it a task*, what is still unanswered, facts not in the official information yet, with *Add for the teams*), **People → Shifts** (a 12-hour time spine per department, breaks, a now line, the first gap with nobody on), **Reports** (attendee-minutes affected and the incidents behind them, a plain table of speed by team, where problems happen and what keeps coming back; the post-festival report is written when the festival ends) and **Setup → Personas** (turn a voice on or off; artists' voices cannot be turned on without written permission).

**Staff and volunteers** sign in to the console too (WhatsApp stays their main channel). Their navigation is only *Now* (the site plan and the 3D close-up, with their department's incidents) and *My work* (what is assigned to them, one button to move each on: *I'm on my way* → *I'm fixing it* → *It's fixed*, or *OK, I have it* → *Starting* → *Done* for tasks; *Report a problem*; their team's procedures; what they finished today). On *Now* the decision deck shows their own next job instead of managers' decisions. Permissions: anyone may report any kind of problem (`incident.create`); `work.own` lets a person change only the status of what is assigned to them; everything else stays with the team's managers. Team leads keep the full console and get *My work* as well.

Ctrl+K opens the copilot (questions and actions, confirmation for sensitive ones). The account menu holds **Reports** (live and post-festival) and **Setup** (roles and permissions, prioritisation and escalation rules, knowledge sources, notifications, personas, WhatsApp, audit log, festivals and editions).

**Festival app.** Home is the conversation with Cortex plus one card: the next thing that matters to you. Shared modules: *Ask* (answers with source and time, actions, hand-over to a person), *Map* (public layer), *Schedule*, *My requests* (report something, follow it to the end), *Alerts*. Each role adds its own:

| Role | Adds |
|---|---|
| Fan | Queues and services, lost and found, recommendations, accessibility help, personas. |
| Parent (also from outside the festival) | Official safety alerts, rules for minors, transport and pickup points, the child's status and location only with the child's consent. |
| Artist, manager, crew | Day sheet (set time, soundcheck, transport, hotel), riders as a checklist with readiness, requests. |
| Partner | Activation readiness, deliverables, SLA, accreditation, reports. |
| Supplier | Delivery slots, access instructions, delivery status, the responsible department. |
| (Staff and volunteers use the console, not the app: see below.) | |

### 1.2 Rules shared by both surfaces
- **One concierge, one map, one incident.** The app's *Ask*, the console's copilot and the WhatsApp bot are the same component and voice; the map is one component with layers per visibility; a fan's report and the incident it became are one record seen from two sides.
- **Visibility is always visible.** Anything in the console that will reach the public carries "Visible to fans" (or the group); internal-only stays unmarked. The app never shows internal data.
- **Where an answer comes from.** Official information shows its source and time; what Cortex proposes or guesses keeps the dashed border and confidence (see AI vs human); what a person confirmed is solid.
- **Personas change the voice, not the facts.** A persona alters wording and avatar only; it always says it is an AI. Safety and official messages drop the persona and appear in the neutral official voice with the *Official* mark. Personas based on real artists need their written permission; prototypes use the festival's own characters.
- **Signal stays signal.** `--signal` means "needs a human now" in the console and "act on this now" in the app (an official safety alert, a request waiting on you). Nothing decorative is orange or red, in either surface.
- **Phone first for the app, glance first for the console.** App targets 390px first (44px targets, 16px inputs); console targets 1280px first and holds at 768px.
- **Pinned to the screen.** No view scrolls the page: the console's header stays and only its main area scrolls; the festival app's header stays and only a module's wall scrolls; the sign home always fits (the arrow sizes itself to the room the sign has, a container query), down to 375×667.
- **The app is not a phone on a laptop.** From 900px the festival app runs edge to edge (the black wall to both sides, no bands): the sign (place, alert, arrow) on the left, the sticker stack beside it on the right, the ask bar across the foot; modules widen to 1100px, the map sits beside its label, the directory runs in two columns.

## 2. Direction
- **Compositional rule: the ground is the page.** Everything sits on one dark site plan, like a lit venue board at night. On *Now* the map is the full viewport. Decisions arrive as one raised dark card laid on top of the black (bottom-left). Details open as a raised sheet sliding in from the right. Other pages are a single column of white type on the same black, nothing boxed unless it is a decision.
- **One thing at a time.** Each screen leads with the single thing that needs a human; the rest is a count ("2 more need you"), not a list.
- Material: a night wall, the festival's own black (`#050505`), with a faint light grain; white lines at 1.4px. Pages stay black and white; the festival green is the only colour (§3).
- **Header.** A solid black bar with a 1px white hairline (9%) under it; the page body starts below the line, never fades into it.
- **Nothing is drawn under text.** On *Now* the map (plan and close-up) fits one free area: below the stats line and the map buttons, above the WhatsApp line, beside the decision card when that shows the map larger (else above it, measured from the card's real height), and left of the navigation rail. Text that sits over the map when the viewer pans or zooms (stats, WhatsApp line) has a black patch with feathered edges.
- **The map has two views.** The default is the clean site plan, seen from above: zone outlines in white on black, names you can read at a glance, pins on their spots, hatching (not fills) for trouble areas.
- **Choosing a zone flies down to it, and shows only that zone.** A WebGL view (`src/features/now/Zone3D.tsx`, three.js, loaded lazily) takes over from the SVG on a frame that matches the plan exactly, then the camera descends and tilts to a low over-the-shoulder close-up (24° above the ground, turned 22°, as if standing at the zone's corner), as close as the zone's ground allows. Other zones settle into flat coloured context around it; the chosen one rises as a floating island, like a diorama: turf, soil strata and a rocky underside, walkways and perimeter fencing, then its buildings popping up from the middle out, then the crowd at its measured occupancy, then incidents and places. Low-poly, flat-shaded, matte; the only texture is the banded soil on the island's sides. Models per kind: stage rig facing the middle of the zone (truss, roof, LED wall and side screens, line arrays, crowd barrier, delay towers, FOH tent), food trucks and market stalls, marquees, dome and ridge tents, cars, ribbed containers, gates with banner and turnstiles, umbrellas and loungers, trees; people are a body and a head. The zone's sheet opens at the same time. *Back to site plan* (top right of the map) or Esc plays it in reverse.
- **Close on a spot.** Choosing an incident pin or a place (security post, medical, gate, stage, FOH, network hub), in the plan or on the island, flies in on its spot: lower (30°) and tighter, about 38 units of context around it, the camera looking from the middle of the zone so the buildings at the island's edge stand behind the incident rather than in front. A faint ring on the ground marks the framed area; the zone's name steps aside. Its sheet opens at the same time. *Back to {zone}* (or Esc) returns to the whole island, then *Back to site plan* to the plan.
- **The decision card steps aside in a close-up.** Its body and buttons fold away first (opacity 120ms, height 300ms via grid rows), then the card narrows to 340px and its title steps down to 22px on one line; it becomes a compact strip with a chevron, and the whole strip opens it again. Back on the plan it returns to full size in reverse order. The map's free area follows the card's real size, and the camera eases to the new framing (200ms time constant) instead of jumping.
- **Both views can be moved.** Plan: wheel or +/− zooms at the pointer, drag pans (a drag never opens a zone), *Fit to screen* resets. Close-up, like a model viewer: drag orbits all the way round and tilts, right-drag or Shift-drag pans, wheel or pinch zooms at the pointer, two fingers also twist, double-click or *Reset view* returns to the framed shot. Keys: ← → turn, ↑ ↓ tilt, + − zoom, N north up, T tour, 0 reset, Esc back. All camera moves ease out with inertia.
- **Map tools.** Top right: *Back to site plan* and *Reset view* / *Fit to screen* (they drop below the stats line when there is no room beside it). Down the map's right edge, a rail of 36px pill icons: compass (its needle always points north; press to face north), turn left, turn right, tour (a slow 26-second turn around the island; pressed state is ink; any input stops it), then zoom in and out. The rail never sits under the decision card. The close-up is the one place with color. Everything is generated from data (`src/features/now/scenery.ts`), never from an image.
- References (principles, not layouts): printed venue site plans and wayfinding signage (condensed uppercase labels), airport departure boards (lit row = attention), newspaper front pages (one lead story).

### 2.1 The festival app: signs and stickers (Direction G)
- **Compositional rule: the sign points, the stickers are yours.** The base of every screen is the festival's wayfinding sign at night: a place name set huge in white, one big green arrow and wall labels. Everything about the visitor (the next set, a report, a request, an answer) is a die-cut sticker slapped onto that sign. **Every sticker is a place**: the arrow points at the sticker on top of the stack (and turns with the phone's compass), and flicking the top sticker away turns the arrow to the next one.
- **Material:** a black wall (`#050505`, a faint light grain) with the sign painted on it in white; the arrow is festival green with a faint white ghost 8px out of register. Stickers are vinyl slapped on the wall: 6px white die-cut border, radius 22, a soft shadow, 1.5–4° off straight in the stack. (Until December 2026 the app was a two-colour risograph on paper, blue and yellow; replaced by the festival's own night palette, §3.)
- **Inks have roles.** White: place names, numbers that count down, text, the plain stickers. Green `#00FF00`: the arrow, the route, the one highlighted word, the persona's stickers and the ask button, primary actions, progress (black text on it). Dark `#161816`: plain stickers and cards, with white text. Urgent: only the official alert, set as a strip of white hazard tape (black and white stripes top and bottom), with a pictogram and the word *Official*; an emergency sticker is white with a hazard-striped edge and pulses while it is on top. The API's sticker inks keep their names: `yellow` is drawn green, `blue` white, `white` dark, `signal` white with hazard stripes.
- **Type:** Big Shoulders Display 900 for place names (68px), times (58–88px) and sticker titles (34px), uppercase; Inter Tight for everything you read (14.5–17px). No serif in the app.
- **Asking:** a bar across the bottom, green square with the persona's face, then the field. The persona is named on the bar ("Ask Sunny · the festival's AI character · change voice"); an answer arrives as a green sticker slapped on top (520ms overshoot) with its source and time, and the arrow turns to the answer's place. Safety and official messages never come as a persona sticker; they stay on the tape.
- **One arrow, one sticker on top.** Never two arrows, never a grid of stickers; the rest of the stack shows only as edges and a dot count.

- **Where it lives:** `src/features/festival-app/` (screen and styles), `src/state/app.ts` (its own session; never the console's Snapshot), `api.app` (sign in, home, ask). The mock builds each home in `src/api/mock/guests.ts` from public places, the schedule, official alerts and the person's own records (the fan's report follows INC-2038, the artist's rider follows INC-2039). The sign-in screen offers *The console* and *The festival app* as two text tabs; the last surface used comes back after a reload.
- **The sign:** "You are at {place}", or for a parent at home "{child} is near · shared N min ago" with a target instead of an arrow. Walking minutes are plan distance ÷ 70; the arrow's bearing is plan north-up, minus the phone's compass heading where the phone gives one. When the sticker's place is where you are, the arrow becomes the target and the number reads *Here*.
- **The stack:** stickers in the order the server sends them; flick (more than 70px), the dots (22px buttons, one per sticker) or ← → on the focused stack change the top one. Asking puts the answer on top (yellow, with its source and time, *Done* to drop it); a question Cortex cannot answer yet comes back as a white sticker that says what it can do.

- **The concierge** (`src/api/mock/concierge.ts` stands in for the AI service; `api.app.ask` / `api.app.act`). It answers in the person's language (Romanian or English) and in this order: **safety** first (fainting, injury, a fight, fire, a lost child): always the neutral official voice, a *signal* sticker with the nearest medical point or security post, *Call 112* and *Alert the medical team / Security* to the place the person mentioned; then **a place** (where is…); **a set time** (when does … play); **published information** (only documents the festival has made public, quoted in two sentences with their page and age, never the organisers' internal notes); **a problem to report** (a statement, not a question): offered with *Send it* / *No*, never sent without the yes; **a person** when asked for; otherwise an honest *Not sure yet* that offers a person. Nothing is guessed.
- **Actions close the loop.** *Send it* becomes an incident in the console (or one more report on the same problem nearby: "Already on it"), *Alert* a critical one with the head of the team told on WhatsApp, *Ask a person* a WhatsApp message to whoever is on shift at the info point. Each follows the person on their home as a sticker ("Your report · Team on it", "Andrei will answer") until it is done; the console shows them as "Alex Dumitru (fan, festival app)".
- **Voices.** A guest with a persona (the fan: *Sunny, the festival's AI character*) can switch to Cortex's official voice from the ask bar (*use the official voice* / *talk to Sunny*). A persona changes the wording only; facts, sources and actions are the same, and safety answers always drop it.

- **The directory and the modules** (`AppShell.tsx`, `modules.tsx`). No tab bar: the *Directory* button opens the festival's wayfinding board, one line per module in riso blue (32px), a note under each, the account at the foot. A module is a wall of the same exhibition: the title plate, then wall labels separated by ink rules; things that are the person's own stay stickers, and anything sent from a module (a lost item, a request for help, a claim, Security asked to find a child) comes back to the sign as a sticker on top, so there is one place to follow it. *← Back to the sign* replaces the festival name in the header on every module.
  - Fan: **Map** (public layer only: no technical or back-of-house places; a filter of text tabs that scroll sideways on phones; tap a place for open/closed, queue estimate, step-free, a public note from any open incident there, the walk, *Point the arrow here*), **Tonight** (every stage in time order with a dashed now line, live changes marked *Changed*, follow/following pill; reminders 20 min before a followed set), **Lost and found** (report: the info point is told and a match among handed-in items is offered as *This might be yours*; claim: kept at Info, collect with ID), **Alerts** (official updates newest first; what you are told about, safety always on), **Accessibility** (a person sent to you for a need you pick or type; step-free places nearest first).
  - Parent: **Ana** (where she shares she is, with her consent and the right to stop; the last hour; *Ask Security to find Ana* goes through the safety path), **Pickup** (the pickup and the published bus and shuttle pages), **Rules for 15–17** (the published entry and ticket rules, with their source), Alerts (safety and transport only), Map.
  - **The map in 3D, and reporting on the spot.** A zone on the app's map (tap it, or *See it in 3D* on a place) flies into the same 3D close-up as the console's, public layer only: scenery and how busy it is, no incidents. Tap a place on the island to frame it closely. *Report a problem here* (also the Directory's *Report a problem*, which opens the map ready to choose) offers a few kinds as chips and a line of words, and sends it for that exact place: a new incident, or one more report on the same one. *Someone needs help* never becomes a ticket: it goes the safety way (official voice, the nearest help, 112).
  - The fan's sign also carries two **suggestions** (labelled *Suggestion*): a set playing now by someone they do not follow yet, and the shortest wait for a drink nearby.

- **Portals for professionals** (`portals.tsx`, mock `portals.ts`; the artist, partner and supplier are fictional). Built from the same records as the console, so the artist's rider shows the crackling wedge (INC-2039) as *On it* and the partner's terminals follow any payments outage.
  - Artist: **Day sheet** (readiness of the rider as a bar, then pickup, soundcheck, dinner, set, car back on the time spine), **Rider** (technical and hospitality, item by item), **Requests**, **Team and access** (wristbands issued or asked for; adding a person asks Security and Access), Map, Alerts.
  - Partner: **Today**, **Activation** (power, stock, staff, terminals, branding, cleaning), **Deliverables** (contract items with progress bars, then service levels marked *Met* or *At risk*), **Requests**, **Badges**, **Report** (live estimates; the full report after the festival), Map.
  - Supplier: **Deliveries** (slots on the time spine and today's load), **How to come in** (gate and code, route, unloading limit, vehicle limits), **Messages** (a thread with Facilities & Cleaning, who read and answer on WhatsApp), **Requests**, Map.
  - **Checklist rows**: a one-word state chip (*Ready* ink, *On it* blue outline, *Missing* yellow, *Waiting* grey outline), the item, what is happening with it; only rows that still need something get *Where*, which points the sign's arrow there. **A request** (a kind, picked as a chip, and a line of detail) becomes a task in the console for that team, assigned and sent on WhatsApp like any other; it comes back to the sign as "Your request · Received / On it / Done".

### 2.1b Pages, not panels
- **Every view is its own page, with its own address**, so back, forward, links and reloads land where you were: the start page `/` (the brain and the two ways in), `/sign-in/console`, `/sign-in/app`; in the console `/plan` and `/plan/tasks`, `/people` and `/people/shifts`, `/messages` and `/messages/groups`, `/settings/{section}`, `/requests`, `/reports`, `/work`; in the festival app `/directory` and each module. Tabs that switch views are links (`PageTabs`); tabs that only filter a list (open/closed, everything/following) stay filters on the same page.
- *Switch account* goes to the sign-in page of the surface you were on, not to the start page. Details of an incident or a person still open as a sheet beside the page, so the page behind stays in view.

### 2.2 The brain (the product's symbol)
- **What it is:** Cortex drawn as a brain of white dots on the black (`src/features/brain/`, three.js, loaded lazily). It lives on the start page beside "One operational brain." (large: up to 78% of the screen's height; on a phone above the headline); the component can be reused wherever the product introduces itself.
- **How it is drawn:** about 5,200 dots on a brain-shaped surface (two hemispheres with a fissure, temporal lobes, the lateral and central grooves left nearly empty, a striated cerebellum under the back). Dots gather on the crests of the folds, so the gyri read as meandering ink lines; dots fade towards the back. Starts almost in profile, slightly from above. White dots only; no fills, no glow.
- **Six regions, six groups:** left hemisphere front to back Fans, Parents, Artists; right hemisphere Partners, Suppliers, Staff. Each has a small pill label riding on its region (the far ones step back to 70%, still readable).
- **What it does:** thoughts (ink pulses with short trails) arc through the inside between regions every ~0.5s. Pointing at a region darkens it and makes it speak to the others; dots near the pointer swell. Choosing a region (tap or its label, Enter on keyboard) sends a report to the front of the brain, where it lights up bright with the caption "A person decides" (1.8s, the caption inverted: white with black type), then three updates go back out: the product's loop in one gesture. Drag turns it with inertia; it also turns slowly on its own (0.07 rad/s). Arrow keys turn it when focused.
- **Budgets and fallbacks:** stops drawing when offscreen or the tab is hidden; under reduced motion nothing moves on its own (only what the viewer points at or chooses); without WebGL the Cortex mark shows instead. Height clamp(280px, 44vh, 560px) on desktop, 230px on phones so the sign-in list stays on screen.

## 3. Color: the festival's night palette (two bases, one accent)
Taken from the festival's own site (beach-please.ro, December 2026): near-black surfaces, white type at three strengths and one neon green for what the festival wants you to do. Colours only: not its logo, photos or typefaces. The site also has a coral and a red, but only on its price countdown, and a magenta on one icon; we leave all three out, so the interface is black, white and green.

| Role | Token | Value | Allowed |
|---|---|---|---|
| Black (base) | `--paper` | `#050505` | page background, the app's wall (70%) |
| Surface | `--paper-2` | `#0C0D0C` | inspector sheet, inputs |
| Raised | `--island` | `#161816` | the decision card, the copilot, toasts, plain stickers, cards |
| Raised 2 | `--island-2` | `#232523` | inputs and bubbles on a raised surface |
| White (second base) | `--ink` | `#FFFFFF` | text, lines, filled pins, inverted controls (20%) |
| White 66% | `--ink-2` | `rgb(255 255 255 / 0.66)` | secondary text (8.9:1 on black) |
| White 48% | `--ink-3` | `rgb(255 255 255 / 0.48)` | faint labels, disabled, map paths (4.9:1; never text under 13px) |
| Hairline | `--rule` | `rgb(255 255 255 / 0.09)` | dividers, outlines |
| **Green (accent)** | `--accent` | `#00FF00` | the one primary button per area, the app's arrow and route, the highlighted word, selection, progress, the persona's stickers. Black text on it (15:1). Never for "done" or status. |
| **Urgent (white, inverted)** | `--signal` | `#FFFFFF` | ONLY "needs a human now": critical pins, hatched zones, the needs-you count, the official alert, "nobody on it". It has no colour of its own; it is told apart by **shape and motion**: inverted (white with black type), a pulse (a ring that fades out, 1.6s; a still second ring under reduced motion) and, on alerts and emergency stickers, hazard stripes. |
| On white | `--on-ink` | `#050505` | text on white and green fills |
| Done | `--done` | `rgb(255 255 255 / 0.48)` | resolved/done: a check in faint white, never green |

- **Green never means urgent.** Green: go, the festival talking, your next step. Urgent is white that pulses or wears stripes. A screen with no emergency has nothing pulsing and no stripes on it.
- **Inverted controls.** A pressed toggle, a chosen filter or a filled pin is white with black text; there is no third colour for state.

### Close-up art direction: festival illustration
The close-up reads like a festival poster in morning light: bright, warm, saturated, every kind of thing in its own family of colours so stalls, tents, cars and people tell apart at a glance. It lives in `src/features/now/look.ts` (the single source of these values). The page around it is the night palette: the canvas sky is solved to come out exactly as the page's black after tone mapping, so the island floats lit in the dark like a stage set, not in a box.

| Surface | Hex |
|---|---|
| Ground: stage lawn / camping | `#9BD45C` / `#8FD06A` |
| Ground: food / commercial | `#F3E3B5` / `#E8DDF7` |
| Ground: backstage / entrance / parking / beach | `#D6D2C8` / `#F0E6D2` / `#C8CBD3` / `#FFE7A8` |
| Food trucks and stalls | `#FFD23F` `#3BCEAC` `#5E60CE` `#48BFE3` `#FF6FB5`, trucks also `#F7F7F2` |
| Marquees | `#5E60CE` `#3BCEAC` `#FF6FB5` |
| Tents and umbrellas | `#3BCEAC` `#5E60CE` `#FFD23F` `#48BFE3` `#FF6FB5` `#7CDB5A` |
| Cars / containers | `#F7F7F2` `#48BFE3` `#5E60CE` `#2B2D42` / `#5E60CE` `#3BCEAC` `#48BFE3` |
| Trees | `#5DBB46` `#4CAF50` `#7CDB5A` |
| Crowd shirts | `#2B2D42` `#FFD23F` `#3BCEAC` `#5E60CE` `#48BFE3` `#FF6FB5` `#F7F7F2` |
| Stage rig | steel and ink (`#343E57`, roof `#2B3349`), LED `#8FD8EC`, lamps `#FFE3AA` |

- **No neon green in the scenery**: it stays the accent's. No orange or red either, so nothing in the scene reads as an alarm. Pink and violet are fine; they never read as "needs a human".
- **Light**: sky-blue hemisphere over warm ground (`#CFE6FF` / `#8A7A55`, 0.7), warm sun `#FFF0D6` at 2.3 with soft shadows, a faint pink rim; a morning sky as the environment at 0.5 (a studio environment until it loads); ACES, exposure 0.95.
- **Post**: ground-truth ambient occlusion (radius 7, blend 0.9), bloom only above threshold 2.6 (screens and lamps, which are unlit), saturation grade 1.18 after tone mapping.
- **Quality holds 60 fps.** The effects chain renders into a 4× MSAA half-float target (smooth edges). While frames come back to back (a flight, a turn, the tour) their spacing is measured; an average over ~19ms steps down a tier, a sustained average under 13ms steps back up. Tiers (pixel ratio cap / contact shadows / MSAA / shadow map): 2 / on / 4× / 4096 → 1.5 / on / 4× / 2048 → 1.25 / off / 4× / 2048 → 1 / off / 2× / 1024. Gaps over 100ms (a paused tab) are ignored. Effect shaders compile when the chain is built, never mid-flight. `?hud=1` shows the measured fps and tier.
- **Models**: people, cars, vans, ambulance, police, tents, trees, palms, bushes, flowers, barrels, crates, signposts and cones are real low-poly models from four Kenney kits (Car Kit, Mini Characters, Nature Kit, Survival Kit); the morning sky is Poly Haven's *Qwantani Morning (pure sky)*. All CC0; credit to Kenney (kenney.nl) and Poly Haven (polyhaven.com) is kept in `public/models/`. Stage rigs, towers, marquees, stalls, containers, umbrellas, loungers, gates and barriers stay drawn from shapes, in the palette above. `scripts/build-models.mjs` keeps only the models used and compresses them (about 1 MB in all, plus the 1.1 MB sky); they load with the first close-up (never with the page) and the close-up draws its own shapes until they arrive, or for good if they fail. Each model is merged into one shape, stood on its base and scaled by height, so the scenery code places it like any other piece. Kit colours stay as Kenney made them, except foliage (recoloured to `#5DBB46`) and tent canvas (painted per tent from the tent colours). People face the stage where there is one; one island shows at most 1,100 of them.
- **Context**: neighbouring zones stay as flat coloured ground at 30% around the island (on the black, 50% read as loud as the island), so the viewer keeps their bearings.
- **Rejected directions**, so they are not proposed again: a white architect's model (too white; objects lose their identity), a night show with dark scenery (the island stays in morning light: it is the one place with colour, and the dark is around it), a realistic diorama and a printed relief with ink outlines (outlines turn dense crowds into a dark mass).

Island: 14 units of turf and soil above ground (sides banded: turf 0.82× the ground colour, a dark line, two soils), then two tapering rock layers below; white outline on the top edge (signal when the zone is in trouble). The island casts a soft shadow on the black far below it. Ink lines, screens, lamps and incident marks are not tone-mapped, so they keep their exact colours. The zone name sits above the island's farthest edge in the display style (800, 34px) with a dark glow.

Contrast: white on black 20:1, white 66% 8.9:1, white 48% 4.9:1, black on green 15:1, black on white 20:1 (labels on green and on urgent white are black).

**Severity is shape first, color second** (works in grayscale):
critical = white disc + dashed ring that pulses · high = white disc · medium = white ring · low = small white dot · resolved = faint check.

**Map pins.** In the plan, the severity glyph sits flat on the reported spot, at its designed on-screen size however small the plan is drawn, with a click target of at least 32px (36px for glyphs in the close-up); place icons keep their size too. In the close-up it stands on an ink stem (critical 46, high/medium 34, low 24 units) above a footprint on the exact spot: a disc (ink at 20%, signal at 32% when critical) with an outline and a dot at the reported point. The critical ring pulses on the footprint. The glyph itself is HTML on top of the scene, so it stays crisp and clickable. Every kind of place has an icon (stage, gate, medical, security, tech, bar, food, shop, toilets, water, info; one lucide set, 1.75 stroke): flat in the plan, a post with the icon in a dark disc in the close-up. Stages, gates, medical and security always show; the others give way where they would overlap a pin or another icon, and return as the viewer zooms in.

**AI vs human:** anything Cortex proposes or guesses has a **1.5px dashed white border** and the Cortex mark (two concentric circles) with "78% sure". Confirmed facts and human decisions are solid. Auto-applied AI decisions read "by Cortex" with an Override link. No sparkles, no "AI" badges.

## 4. Typography
| Level | Family | Weight | Size desktop/mobile | Line height | Tracking |
|---|---|---|---|---|---|
| Display (situation headline) | Big Shoulders Display | 800, uppercase | 52 / 40 | 0.95 | 0.01em |
| H1 (page / sheet title) | Big Shoulders Display | 800, uppercase | 36 / 30 | 1.0 | 0.01em |
| Sign (zone labels, big numbers) | Big Shoulders Display | 700 | 22 / 18 | 1 | 0.06em |
| H2 | Inter Tight | 650 | 19 / 18 | 26 | -0.005em |
| Body | Inter Tight | 400 | 15 / 16 | 22 | normal |
| Small | Inter Tight | 450 | 13 / 14 | 18 | normal |

- Codes (INC-2041) are Inter Tight tabular, not mono. No mono anywhere.
- No uppercase small labels / eyebrows. Section names are H2 in sentence case.
- `tabular-nums` on every time, count and code. `text-wrap: balance` on headings, `pretty` on paragraphs.

## 5. Space and shape
- Spacing 4-based: 4 8 12 16 24 32 48 64. Group by space; hairline rules (1px `--ink` at 12% opacity) between rows, never boxes around lists.
- Pages use the width of the screen (up to 1600px), side padding clamp(24px, 4vw, 72px); reading text (intros, paragraphs) keeps a 760px measure. No empty bands beside the page.
- Radius: decision card / sheets 20, buttons pill 999, inputs 12, nested = outer − padding.
- Elevation: only the decision card and the inspector sheet cast a shadow (`0 30px 60px -20px rgb(29 36 51 / .45)`).
- Icons: lucide, 18px, stroke 1.75. Used only where a word would be slower (close, back, send).

## 6. Components
- Primary button: pill, 44px, signal bg, ink label, 600. One per decision area. Loading keeps label + `aria-busy`.
- Secondary: pill, 44px, 1.5px ink outline (on ink card: paper outline).
- Text action: ink, underline on hover; used for "More", "History", "Show all".
- Rows: 56px min, severity glyph · title (H2) + one line of context · big tabular age on the right.
- Inputs: 44px, paper-2 bg, 1.5px ink-3 border, focus = ink border + 3px signal 30% ring; 16px on mobile.

## 7. Motion
- **Signature: a report lands.** New report → its pin stamps onto the map (ring expands twice), correlation lines draw themselves from report to cause (stroke-dashoffset, 600ms), and a new decision card slides up onto the stack while the previous one tucks behind (one visible edge).
- **Camera flight** (plan → close-up 1600ms, back 1150ms). One progress value drives every element, each in its own window: SVG plan fades 0–26%, other zones fade 4–42%, slab rises 22–78% (ease-out), buildings pop 42–100% (ease-out-back, staggered from the middle out), crowd 68–96%, incidents, places and name 78–100%. Position and zoom ease in-out cubic; the tilt follows a beat later on the way in and leads on the way out. Back reverses from wherever the flight is. The clock starts after the first frame, which is pixel-matched to the plan, so the handover never jumps. The camera distance is solved so the whole zone, buildings included, fits the space beside or above the decision card.
- Sheets: 220ms `cubic-bezier(.2,.8,.2,1)` slide. State text swaps crossfade 120ms.
- **Ambient life, close-up only.** While a close-up is open the island moves a little, so it reads as a live place: crowds sway (on a stage island they bounce on a 124 bpm beat), trees, bushes and flowers bend in a light wind, and on a stage two light beams in the LED colours sweep slowly over the crowd. All of it is in the shaders (no per-frame work on the CPU) and small enough that nothing changes place: pins, icons and footprints never move. Shadows move with what casts them. It stops after 30 s without input (typing in a field elsewhere does not count) (the scene settles and stops drawing frames) and resumes on the next pointer move, key or flight; it never runs in the plan, in a hidden tab, or under reduced motion.
- Never animates: numbers in tables, text while reading, anything on a loop except the critical ring and the close-up's ambient life.
- Reduced motion: no rings, no line drawing, sheets appear instantly. The camera flight and the decision card stepping aside still play: the viewer starts them, and they are how they keep their bearings between plan and close-up.

## 8. Do / Don't
- Do: lead with one decision; name buttons by outcome ("Merge into one incident"); say who is on it and for how long; show counts instead of lists for anything that does not need the reader.
- Don't (map): color in the plan view, other zones in the close-up at more than context strength (flat, 30%), orange or red scenery, textures or gradients on materials beyond the island's soil bands and the model kits' own colour atlases, scenery that takes clicks (only zones, places and pins are interactive).
- Don't: green for status or "done", pulses or hazard stripes for anything that can wait, any colour besides black, white and green, KPI tiles, colored status pills, chips around every name, uppercase eyebrows, gradients, glass, emoji, mono, more than one accent, two buttons with the same outcome.

## 9. Prompt guide
- New page: a column on the black, H1 sign title, the one thing that needs a decision first, then a quiet list. Details open in the sheet.
- When unsure: make the decision bigger and the page quieter.
