# festival-cortex: tichete

Aplicație minimală de ticketing. Oamenii scriu în grupul de WhatsApp, botul trimite mesajul aici,
Claude îl transformă în tichet (titlu, descriere, prioritate, categorie), iar tichetul se asignează
automat membrului activ cu cele mai puține tichete deschise. La egalitate, merge la cel care a primit
un tichet cel mai demult.

## Pornire

```bash
./start.sh          # http://localhost:8000
```

La prima pornire se creează `.venv` și `.env`. În `.env` setează:

- `INTAKE_TOKEN`: secretul pe care botul îl trimite la `/api/intake`.
- Credențiale Claude: `ant auth login` pe mașina asta, sau `ANTHROPIC_API_KEY`.
  Fără ele, aplicația merge în continuare: prima linie din mesaj devine titlul.
- `PUBLIC_URL` (opțional): adresa la care e accesibilă aplicația, ca să apară link în răspunsul din grup.

Apoi deschide pagina, apasă **Echipa** și adaugă oamenii. Fără membri activi, tichetele rămân neasignate.

## Board-ul (`web/`)

Pagina servită la `/` e construită din `web/` (React + Vite + TypeScript). Build-ul e deja în `app/static/`,
deci `./start.sh` merge fără Node. Designul și regulile de UX sunt în [`web/DESIGN.md`](web/DESIGN.md).

Ca să lucrezi pe el (Node 22):

```bash
./start.sh                      # API-ul pe :8000
cd web && npm install && npm run dev   # board-ul pe http://localhost:5174, cu /api trimis la :8000
npm run build                   # scrie build-ul în app/static/ (comite-l împreună cu sursele)
```

Ce face, pe scurt: un rând pe tichet (Nr · Ce · Cine · Stare · De când), grupate pe stări; starea se
schimbă dintr-un clic pe cuvântul ei, cu *Anulează*; căutare (`/`) și filtre păstrate în link; „Cine ești?”
o dată pe dispozitiv pentru *Ale mele* și *Iau eu*; `/#t12` deschide direct tichetul 12 (linkul din
răspunsul botului); se actualizează singur la 8 secunde. Scurtături: `?` în pagină.

## API

| Metodă | Cale | Ce face |
|---|---|---|
| `POST` | `/api/intake` | Folosit de bot. Necesită `Authorization: Bearer $INTAKE_TOKEN`. |
| `GET/POST` | `/api/tickets` | Listează tichetele / creează un tichet manual (asignat automat). |
| `PATCH` | `/api/tickets/{id}` | Schimbă status, prioritate, asignare etc. |
| `GET/POST` | `/api/members` | Membrii echipei. |
| `PATCH` | `/api/members/{id}` | Redenumește membrul sau îl activează/dezactivează (`active`). |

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

## Legarea de SeiiBot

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

## Teste

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```
