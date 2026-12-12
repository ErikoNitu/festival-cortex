# festival-cortex

AI-powered operational coordination for festivals: a WhatsApp bot for staff, an AI orchestration backend, and a web command center for managers.

## Site-uri live

| Ce | Link |
| --- | --- |
| Pagina de start (creierul animat) | https://mountainthankyou.alexmicu.site/ |
| Octa, digital twin-ul: prognoze și scenarii (Înainte) | https://mountainthankyou.alexmicu.site/octa |
| Octa în timpul festivalului (Live) | https://mountainthankyou.alexmicu.site/octa/live |
| Aplicația de tichete (login de manager) | https://hack.alexmicu.site/ |
| API twin: health, registrul de tipuri | https://mountainthankyou.alexmicu.site/twin/health · https://mountainthankyou.alexmicu.site/twin/registry |
| API models: health, documentația API | https://mountainthankyou.alexmicu.site/models/health · https://mountainthankyou.alexmicu.site/models/docs |

Se actualizează singure la fiecare commit pe `main` (vezi [deploy/README.md](deploy/README.md)).

## Web frontend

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

## Aplicația de tichete

Aplicație minimală de ticketing pentru echipa festivalului.

- **Managerii** au cont în aplicație, primit doar prin invitație pe email. Ei creează cozile
  (de exemplu Tehnic, Logistică), creează tichete și le asignează voluntarilor.
- **Voluntarii** nu au cont. Ei scriu botului de WhatsApp, iar Claude transformă mesajul în tichet
  (titlu, descriere, prioritate, categorie). Tichetul ajunge neasignat în coada **WhatsApp**, de unde
  un manager îl asignează și îl mută în coada potrivită.
- La asignare, „Automat” alege voluntarul activ cu cele mai puține tichete deschise.
- Ca în Linear: fiecare coadă are un cod și își numerotează tichetele (`GEN-12`, `WA-3`); tichetele pot
  fi în Backlog sau Anulate, pot ține de un **proiect** (cu progres și termen), pot avea oricâte
  **etichete** și un **termen limită**. Board-ul are vederile Active / Backlog / Toate.

Datele stau în SQLite (`data/tickets.db`). O bază de date din versiunea anterioară se actualizează
singură la pornire: tichetele de pe WhatsApp ajung în coada WhatsApp, iar restul în General.

### Pornire

```bash
./start.sh          # http://localhost:6767
```

La prima pornire se creează `.venv` și `.env`. În `.env` setează:

- `INTAKE_TOKEN`: secretul pe care botul îl trimite la `/api/intake`.
- `PUBLIC_URL`: adresa la care se deschide aplicația. Apare în linkurile de invitație; cu `https://`, cookie-ul de login devine Secure.
- AI-ul care face tichetul din mesaj: `OPENROUTER_API_KEY` (același tip de cheie ca la bot; modelul
  se schimbă din `OPENROUTER_MODEL`, implicit `deepseek/deepseek-v4-flash`), sau Claude direct, prin
  `ANTHROPIC_API_KEY` sau `ant auth login`. Dacă e setată cheia OpenRouter, se folosește ea.
  Fără nicio cheie, aplicația merge în continuare: prima linie din mesaj devine titlul.
- `SMTP_*` pentru emailurile de invitație. Fără ele, aplicația îi arată managerului linkul de invitație, ca să-l trimită el.

### Primul manager

Primul cont se creează pe server, din linia de comandă. Comanda cere parola:

```bash
.venv/bin/python -m app.cli create-manager email@exemplu.ro "Nume Prenume"
```

De aici încolo, managerii își trimit invitații unii altora din aplicație, din meniul **Manageri**.
Linkul de invitație e valabil 7 zile și se poate folosi o singură dată.

### Board-ul (`web/`)

Pagina servită la `/` e construită din `web/` (React + Vite + TypeScript). Build-ul e deja în `app/static/`,
deci `./start.sh` merge fără Node. Designul și regulile de UX sunt în [`web/DESIGN.md`](web/DESIGN.md).

Ca să lucrezi pe el (Node 22):

```bash
./start.sh                      # API-ul pe :6767
cd web && npm install && npm run dev   # board-ul pe http://localhost:5174, cu /api trimis la :6767
npm run build                   # scrie build-ul în app/static/ (comite-l împreună cu sursele)
```

Ce face, pe scurt: un rând pe tichet (Nr · Ce · Cine · Stare · De când), grupate pe stări, cu cozile
deasupra (Toate · WhatsApp · General · …). Cifrele de sus sunt și filtre: deschise, *de triat* (venite din
grup, încă în coada WhatsApp), fără om, urgente. Un tichet din grup se triază din fișa lui într-un pas:
coada și voluntarul cel mai liber. Starea se schimbă dintr-un clic pe cuvântul ei, cu *Anulează*;
căutare (`/`) și filtre păstrate în link; `/#t12` deschide direct tichetul 12; se actualizează singur la
8 secunde. Paginile Voluntari, Manageri (invitații, cu link de copiat dacă nu e server de email) și Cozi
se deschid peste board. Login și invitație sunt tot în `web/` (`login.html`, `invite.html`). Scurtături: `?`.

### Docker (Linux), ca alternativă

În producție aplicația rulează cu systemd pe CT 102, pe portul 8000, și se actualizează singură din `main`
(`deploy/README.md`). Pentru alt server există și o imagine Docker: board-ul se construiește din `web/` în imagine
(nu e nevoie de Node pe server), serverul ascultă pe **6767**, datele stau în volumul `/data`. Merge pe orice
Docker de Linux (amd64 sau arm64). Atenție: 6767 e și portul frontend-ului Octa în Docker (CT 103); nu le pune
pe același server fără să schimbi unul dintre porturi (`PORT` și maparea din `docker-compose.yml`).

```bash
git clone … && cd festival-cortex          # branch-ul main
cp .env.example .env                       # setează INTAKE_TOKEN, PUBLIC_URL, o cheie AI (vezi mai sus)
docker compose up -d --build               # construiește și pornește pe portul 6767
docker compose exec tickets python -m app.cli create-manager email@exemplu.ro "Nume Prenume"
```

- **Primul manager** se face o dată, cu comanda de mai sus (cere parola). Restul se invită din aplicație.
- **`PUBLIC_URL`**: adresa la care intră oamenii (ex. `https://tichete.exemplu.ro`); apare în linkurile de
  invitație, iar cu `https://` cookie-ul de login devine Secure. Cu https, pune aplicația în spatele unui
  reverse proxy (Caddy, nginx) și setează `FORWARDED_ALLOW_IPS` la adresa proxy-ului.
- **Actualizare**: `git pull && docker compose up -d --build`. Baza de date rămâne în volumul `tickets-data`
  și se migrează singură la pornire. Descărcările de pachete rămân în cache-ul de build, deci reconstruirea
  e rapidă.
- **Stare**: `GET /health` (îl folosește și healthcheck-ul imaginii); `docker compose logs -f tickets`.
- **Copie de siguranță**: `docker compose exec tickets sh -c 'cat /data/tickets.db' > tickets-$(date +%F).db`
  (cu aplicația pornită e o copie de moment; pentru una sigură, oprește întâi containerul).
- **Botul (SeiiBot)** trimite la `TICKETS_URL=http://<server>:6767`, cu același `INTAKE_TOKEN`.

### Octa (digital twin)

Aplicația de tichete e o componentă separată, dar vorbește contractul din `CLAUDE.md` când setezi
`TWIN_URL` (ex. `http://twin:8000`); fără el merge singură. Detaliile sunt în `app/octa.py`, iar ce am cerut
ownerilor tipurilor în `docs/contract-requests.md`.

- Tichet nou → `incident.reported`; voluntar desemnat → `task.assigned` + `incident.updated`; tichet gata →
  `incident.updated` (`resolved`). Toate în plicul comun, cu `source: "tickets"`, id-uri ULID, timp UTC cu `Z`.
- Ascultă `task.acknowledged`: când voluntarul acceptă pe WhatsApp, tichetul trece în lucru și arată
  „acceptat · ETA 3 min”; dacă refuză, rămâne fără om.
- Fiecare voluntar are un `staff_id` (`staff:ana-pop`), afișat în pagina Voluntari; trebuie să fie același ca
  în `data/people/staff.yaml`.
- În Octa, portul 8000 e al twin-ului. Local, `./start.sh` pornește aplicația de tichete pe 6767; în producție
  (CT 102) ea rămâne pe 8000, iar twin-ul rulează pe alt server.

### API

| Metodă | Cale | Ce face |
|---|---|---|
| `POST` | `/api/intake` | Folosit de bot. Necesită `Authorization: Bearer $INTAKE_TOKEN`. Tichetul intră neasignat în coada WhatsApp. |
| `POST` | `/api/auth/login`, `/api/auth/logout` | Login și logout pentru manageri (cookie de sesiune). |
| `GET` | `/api/invites/lookup?token=` | Pentru pagina de invitație. |
| `POST` | `/api/invites/accept` | Creează contul din invitație (`token`, `name`, `password`). |

Toate rutele de mai jos cer un manager autentificat:

| Metodă | Cale | Ce face |
|---|---|---|
| `GET` | `/health` | Starea serviciului (fără login). |
| `GET` | `/api/me` | Managerul autentificat. |
| `GET` | `/api/managers` | Managerii și invitațiile în așteptare. |
| `POST` | `/api/invites` | Trimite o invitație (`email`). |
| `DELETE` | `/api/invites/{id}` | Anulează o invitație. |
| `PATCH` | `/api/managers/{id}` | Activează sau dezactivează un manager (`active`). |
| `GET/POST` | `/api/queues` | Listează cozile / creează o coadă (`name`). |
| `PATCH` | `/api/queues/{id}` | Redenumește o coadă sau îi schimbă codul (`key`, ex. `TEH`). |
| `GET` | `/api/tickets?queue_id=` | Tichetele, opțional dintr-o singură coadă. |
| `POST` | `/api/tickets` | Creează un tichet (`queue_id`, `assignee_id`: id, `"auto"` sau `null`, `status`: `todo` sau `backlog`, `project_id`, `label_ids`, `due_date`). |
| `PATCH` | `/api/tickets/{id}` | Schimbă status (`backlog`, `todo`, `in_progress`, `done`, `canceled`), coadă, asignare, proiect, etichete, termen etc. |
| `GET/POST` | `/api/projects` | Listează proiectele (cu progres) / creează un proiect (`name`, `description`, `status`, `target_date`). |
| `PATCH/DELETE` | `/api/projects/{id}` | Schimbă un proiect / îl șterge (tichetele rămân, fără proiect). |
| `GET/POST` | `/api/labels` | Listează etichetele / creează una (`name`). |
| `PATCH/DELETE` | `/api/labels/{id}` | Redenumește / șterge o etichetă (dispare de pe tichete). |
| `GET/POST` | `/api/volunteers` | Listează voluntarii / adaugă un voluntar (`name`, `whatsapp_jid`). |
| `PATCH` | `/api/volunteers/{id}` | Redenumește un voluntar sau îl activează/dezactivează (`active`). |

`POST /api/intake`:

```json
{
  "text": "nu merge sonorizarea la scena 2, trebuie rezolvat pana diseara",
  "sender_name": "Mihai",
  "sender_jid": "40700000000@s.whatsapp.net",
  "context": [{ "from": "Ioana", "text": "cine se ocupa de scena 2?" }]
}
```

Răspunsul conține `ticket` și `reply`, un mesaj gata de trimis în grup.

### Legarea de SeiiBot

Codul botului nu e în repo-ul ăsta. Botul are nevoie de două variabile în `.env`: `TICKETS_URL`
(adresa aplicației, accesibilă din CT 102) și `TICKETS_TOKEN` (aceeași valoare ca `INTAKE_TOKEN`).
Apoi adaugă comanda `/tichet` în `src/index.ts`, lângă `/ping` și `/whoami`:

- `/tichet <descriere>` creează tichetul din text;
- `/tichet` trimis ca reply la un mesaj creează tichetul din mesajul citat.

```ts
// src/tickets.ts
export async function createTicket(opts: {
  text: string; senderName: string; senderJid: string;
  context: { from: string; text: string }[];
}): Promise<string> {
  const res = await fetch(`${process.env.TICKETS_URL}/api/intake`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.TICKETS_TOKEN}`,
    },
    body: JSON.stringify({
      text: opts.text, sender_name: opts.senderName,
      sender_jid: opts.senderJid, context: opts.context,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`tickets ${res.status}`);
  return (await res.json()).reply as string;
}
```

```ts
// în rutarea din src/index.ts
const body = text.replace(/^\/tichet\b/i, "").trim();
const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
const quotedText = quoted?.conversation ?? quoted?.extendedTextMessage?.text ?? "";
const ticketText = body || quotedText;
if (!ticketText) return reply("Scrie `/tichet <ce trebuie făcut>` sau răspunde cu `/tichet` la un mesaj.");
const answer = await createTicket({
  text: ticketText,
  senderName: msg.pushName ?? "",
  senderJid: msg.key.participant ?? "",
  context: lastMessages, // ultimele 20 de mesaje pe care botul le ține deja în memorie
}).catch(() => "Nu am putut crea tichetul acum, încearcă din nou.");
await reply(answer);
```

Adaptează `reply`, `text` și `lastMessages` la numele din codul botului; pune comanda sub cooldown-ul existent.

### Teste

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```
