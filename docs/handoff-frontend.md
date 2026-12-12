# Handoff: frontend (tichete + Octa)

Starea la 12 decembrie 2026, pe branch-ul `frontend`. Ce s-a construit, unde e, cum se rulează și ce a rămas deschis. Se citește împreună cu `CLAUDE.md` (contractul), `docs/handoff-integrare.md` (planul de integrare) și cele două DESIGN.md.

## Pe scurt

| Ce | Unde | Stare |
|---|---|---|
| Tabela de tichete (React) | `web/` → build în `app/static/` | deployed pe hack.alexmicu.site, merge |
| Aplicația de tichete în Docker, port 6767 | `Dockerfile`, `Dockerfile.dockerignore`, `docker-compose.yml` | merge pe Docker de Linux |
| Puntea tichete → twin (contractul Octa) | `app/octa.py` | publică și ascultă evenimente din `CLAUDE.md` |
| **Octa: dashboard-ul twin-ului** (Înainte + Live) | `frontend/src/features/octa/`, ruta `/octa` | nou; testat local pe twin + models reale |
| Legături între suprafețe | pagina de start, meniul consolei | Start → „The twin”, consola → „Map”, toate → „Tickets ↗” |

## 1. Tabela de tichete (`web/`)

- Direcția „Tabela”: panou de plecări pe fundal negru (web/DESIGN.md). Negru, alb la 100/66/48 %, un singur verde (#00FF00) pentru acțiunea principală, selecție și „acum”. Urgent = alb inversat + puls + dungi de avertizare.
- Login pentru manageri, invitații pe email, cozi (queues), triaj, voluntari, tichet nou, fișa tichetului. Statusurile de pe `main`: backlog / todo / in_progress / done / canceled.
- A trecut prin două runde de „unslop” (conținut de umplutură scos, ierarhie, contrast, tastatură, ținte de atingere).
- Build: `cd web && npm run build` scrie în `app/static/`, servit de FastAPI.

## 2. Aplicația de tichete în Docker (port 6767)

```
cp .env.example .env      # INTAKE_TOKEN, PUBLIC_URL, cheia AI
docker compose up -d --build
docker compose exec tickets python -m app.cli create-manager email@exemplu.ro "Nume Prenume"
```

Baza de date stă în volumul `tickets-data` (`DB_PATH=/data/tickets.db`). `Dockerfile.dockerignore` ține ignorările imaginii de tichete; `.dockerignore` din rădăcină rămâne al twin-ului.

## 3. Puntea tichete → twin (`app/octa.py`)

Aplicația de tichete vorbește contractul din `CLAUDE.md` când `TWIN_URL` e setat (dacă twin-ul e oprit, tichetele merg oricum):

- publică `incident.reported` (tichet nou din WhatsApp), `incident.updated` (status), `task.assigned` (asignare);
- ascultă `task.acknowledged` și arată pe tichet „acceptat · ETA X min”;
- id-uri ULID, plic v1, `GET /health`; orele afișate în ora României.

## 4. Octa: dashboard-ul twin-ului (`/octa`, `/octa/live`)

Pentru Selly și coordonatori, pe laptop sau proiector; interfața e în română. Paleta și stilul sunt cele ale tabelei de tichete. Regula de compoziție: **tabelul spune ce, harta spune unde.** Tabelul ocupă ~40 % (stânga), harta ~60 % (dreapta). Un clic pe o zonă aprinde rândul ei și invers. Zonele au opacitatea după aglomerare și procentul scris pe ele; peste capacitate sunt hașurate. Detaliile sunt în `frontend/DESIGN.md` §0.

### Ce expune din backend

| Backend | Unde în Octa |
|---|---|
| twin `GET /map` | harta: 28 de zone, sponsori, porți, context OSM; proiecție WGS84 → metri |
| twin `GET /registry` | meniul de straturi: orice tip cu `display.layer: heatmap` colorează zonele, orice `points` pune puncte (fără nume hard-codate) |
| twin `GET /state/batch` | zonele pe zi/oră/scenariu (Înainte) și starea inițială live |
| twin `WS /ws` | ocupare, incidente, task-uri, confirmări, staff, mesaje, live, cu reconectare |
| twin `GET /timeseries` | curba unei zone în fișa ei; curba vânzărilor; mesajele WhatsApp din spatele unui incident |
| twin `GET /dispatch/candidates` | „Cine e aproape” în fișa incidentului |
| twin `POST /events` | „Trimite” (`task.assigned` + `incident.updated`), „Rezolvat”, „Redeschide”, „Raportează un incident” (`incident.reported`) |
| twin `GET /entities?kind=staff` | numele oamenilor, tab-ul Oameni (căutare, „doar liberi”) |
| twin `/sim/*` | butonul „Pornește scenariul”, doar unde twin-ul îl permite (pe site e blocat, deci butonul nu apare) |
| models `POST /scenarios/sales` | Înainte · Scenarii · „Simulează”, cu pași de progres până la gata |
| models `GET /scenarios`, `/scenarios/{id}` | lista scenariilor cu nume lizibil („1+1 · Joi · 1–3 mar.”), încasări, p10–p90, delta față de bază, pe tip de bilet, oameni pe zi |
| models `?layers=all` | Energie: kW pe ore, vârful zilei, cine consumă cel mai mult |
| `procurement.recommendation` | Achiziții: ce, cât, până când, cost acum vs. dacă întârzii, motivul |
| brain `POST /chat` | **nu există încă**; panoul Asistent spune asta deschis și arată unde e fiecare răspuns pe ecran |

### Fișiere

- `api.ts`: clienții twin + models, plicul, ULID, WebSocket-ul cu reconectare. Un răspuns care nu e JSON (fallback-ul SPA din producție) e tratat ca „nu există”.
- `world.ts`: harta proiectată, aliasuri, `unmangle` (repară textul UTF-8 citit greșit ca Windows-1252).
- `layers.ts`: straturile din registru și citirea unei valori (procent din capacitate, scor 0–1 sau relativ la maxim).
- `route.ts`: starea e în URL (`?zi=3&ora=21&scenariu=…&strat=…&sel=…&tab=…`), deci un link arată exact același ecran.
- `store.ts`: starea live (zustand) și acțiunile care publică în twin.
- `OctaApp.tsx`, `OctaMap.tsx`, `ui.tsx`, `plan.tsx`, `live.tsx`, `octa.css`.
- Montat în `frontend/src/main.tsx` ca aplicație separată (bundle propriu, fără login-ul consolei).
- Prototipurile celor trei direcții explorate (A harta, B firul, C tabela): `frontend/explore/octa/`.

### Rulare locală

```
# twin (port 8000)
python -m uvicorn twin.main:app --app-dir twin --port 8000
python -m twin.seed                                  # baseline + staff

# models (port 8001); pe Windows e nevoie de PYTHONUTF8=1
PYTHONUTF8=1 TWIN_URL=http://127.0.0.1:8000 python -m octa_models.seed --backtest   # din models/
TWIN_URL=http://127.0.0.1:8000 python -m uvicorn octa_models.api:app --app-dir models --port 8001

# frontend (port 5173); Vite trimite /twin/ → :8000 și /models/ → :8001
cd frontend && npm run dev        # http://localhost:5173/octa
```

Pentru ocupare live: `curl -X POST localhost:8000/sim/play -d '{"scenario":"saturday-headliner","speed":60}' -H 'Content-Type: application/json'` (sau butonul din Octa · Live).

### În producție (`frontend/nginx.conf`)

- `/twin/` → containerul `twin:8000` (GET, WebSocket, `POST /events` limitat la 30/min de om; `/sim` și `/debug` → 403).
- `/models/` → containerul `models:8001`, **nou**: GET și `POST /models/scenarios/sales` (limitat). Dacă containerul `models` nu rulează, Octa arată „Modelele nu răspund” în tab-urile Scenarii, Vânzări, Achiziții și Energie, fără să cadă.

## 5. Verificat (12 decembrie, local, browserul din aplicație)

- Laptop 1440×900 și telefon 375×812, ambele emulate; fără overflow orizontal, fără erori în consolă.
- Live: deschis incidentul urgent → „Trimite” la primul medic → „Ana Pop · așteaptă”; o confirmare de test publicată în twin a apărut live ca „Ana Pop vine · ~3 min”.
- Înainte: „1+1 pe Joi, 1–3 martie” → gata în ~12 s → +31.556 € și +719 bilete, curba cu interval; Achiziții și Energie (vârf 3.633 kW la 23:00) pentru același scenariu.
- Straturi: ocupare, risc, energie, cerere de mâncare, cozi la porți, trafic la sponsori.
- `tsc -b` și `vite build` trec; Octa are bundle separat (~59 KB).

**Neverificat:** mesajul WhatsApp real după „Trimite” (local nu rulează gateway-ul/SeiiBot) și Octa pe site-ul public cu models deployat.

## 6. Deschis / pentru echipă

- **Models nu e deployat** lângă twin. Până atunci, partea „Înainte” merge doar local. (`docs/handoff-integrare.md`, D2.)
- **Brain `/chat` lipsește**; panoul Asistent e o trimitere onestă spre ecranele unde e răspunsul.
- **Date cu diacritice stricate:** câteva aliasuri din `data/map/festival.geojson` („principalÄƒ”) și, pe Windows, unitățile din registru. Frontend-ul le repară la afișare, dar sursa trebuie salvată în UTF-8 (owner: twin).
- **Seed-ul modelelor crapă pe Windows** la scrierea `baseline_summary.json` fără `PYTHONUTF8=1` (lipsește `encoding="utf-8"`; owner: models).
- Categoriile din formularul „Raportează” sunt exact enum-ul din `contracts/types/incident.reported.yaml`; twin-ul refuză `null` pe câmpuri opționale (de aceea `task.assigned` nu trimite `due`).
- Octa nu are încă vederea 3D a unei zone (componenta Zone3D din consolă se poate refolosi pe geometria proiectată din `world.ts`).
