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

## Aplicația de tichete

Aplicație minimală de ticketing pentru echipa festivalului.

- **Managerii** au cont în aplicație, primit doar prin invitație pe email. Ei creează cozile
  (de exemplu Tehnic, Logistică), creează tichete și le asignează voluntarilor.
- **Voluntarii** nu au cont. Ei scriu botului de WhatsApp, iar Claude transformă mesajul în tichet
  (titlu, descriere, prioritate, categorie). Tichetul ajunge neasignat în coada **WhatsApp**, de unde
  un manager îl asignează și îl mută în coada potrivită.
- La asignare, „Automat” alege voluntarul activ cu cele mai puține tichete deschise.

Datele stau în SQLite (`data/tickets.db`). O bază de date din versiunea anterioară se actualizează
singură la pornire: tichetele de pe WhatsApp ajung în coada WhatsApp, iar restul în General.

### Pornire

```bash
./start.sh          # http://localhost:8000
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
| `GET` | `/api/me` | Managerul autentificat. |
| `GET` | `/api/managers` | Managerii și invitațiile în așteptare. |
| `POST` | `/api/invites` | Trimite o invitație (`email`). |
| `DELETE` | `/api/invites/{id}` | Anulează o invitație. |
| `PATCH` | `/api/managers/{id}` | Activează sau dezactivează un manager (`active`). |
| `GET/POST` | `/api/queues` | Listează cozile / creează o coadă (`name`). |
| `PATCH` | `/api/queues/{id}` | Redenumește o coadă. |
| `GET` | `/api/tickets?queue_id=` | Tichetele, opțional dintr-o singură coadă. |
| `POST` | `/api/tickets` | Creează un tichet (`queue_id`, `assignee_id`: id, `"auto"` sau `null`). |
| `PATCH` | `/api/tickets/{id}` | Schimbă status, coadă, asignare, prioritate etc. |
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
