# Octa: digital twin pentru festivaluri

Citește tot fișierul înainte să scrii cod. Aici e contractul comun pe care se bazează toate componentele. Dacă ceva din promptul tău contrazice acest fișier, câștigă acest fișier.

## Ce construim

Un **digital twin** al unui festival (cazul de studiu: Beach, Please! 2027, Costinești). Twin-ul știe tot ce se știe până acum (bilete, hartă, scene, program, oameni, logistică), învață din edițiile trecute (date sintetice) și e folosit în două moduri:

1. **Înainte de eveniment: prognoză și simulare.** Răspunde la "ce se întâmplă dacă...": campanii de bilete, ce trebuie cumpărat și până când (garduri, toalete, generatoare), consum de energie pe zone și ore, cerere la food, trafic pe lângă sponsori, risc de incidente.
2. **În timpul festivalului: coordonare live.** Incidentele apar pe hartă, coordonatorul vede cine e disponibil în apropiere și îl contactează. Conducerea vorbește cu un asistent AI care are acces la tot knowledge graph-ul evenimentului.

WhatsApp e una dintre sursele principale de informație: voluntarii și angajații raportează incidente, își anunță disponibilitatea și primesc task-uri acolo.

## Echipa și componentele

| # | Componentă | Folder | Port | Owner |
|---|---|---|---|---|
| 1 | Frontend: dashboard și hartă | `frontend/` | 5173 | frontend |
| 2 | Nucleul twin-ului: stare, bus, simulare flux, feed live | `twin/` | 8000 | digital twin |
| 3 | WhatsApp gateway: transport, identitate, voce | `whatsapp/gateway/` | 8002 | WhatsApp 1 |
| 4 | WhatsApp brain: extragere AI, knowledge graph, asistent | `whatsapp/brain/` | 8003 | WhatsApp 2 |
| 5 | Modele de prognoză și date istorice sintetice | `models/` | 8001 | modele |

## Arhitectură

```
 WhatsApp ──► gateway ──message.received──┐
    ▲                                     │
    └──── outbound.message / task ◄────┐  ▼
                                      [ twin :8000 ]  ◄── POST /events (oricine publică)
 brain ◄── WS /ws (oricine ascultă) ──┤   stare = straturi pe entități
   │   publică incident.*, staff.*    │   registru de tipuri, hartă, simulare flux
   └── scrie knowledge/*.md           │
                                      ├──► frontend (REST + WS)
 models ◄── attendance / occupancy ───┘
   publică sales.*, zone.power, zone.risk, procurement.* ...
```

Regula de bază: **componentele nu se apelează direct pentru a schimba starea**. Publică evenimente în twin (`POST /events`) și ascultă evenimente din twin (`WS /ws`). Apelurile REST directe sunt permise doar pentru interogări (de exemplu frontend către models pentru un scenariu, frontend către brain pentru chat).

## Structura repo-ului

```
octa/
  CLAUDE.md
  contracts/            registrul de tipuri (sursa de adevăr pentru formate)
    types/*.yaml        un fișier per tip de eveniment
    examples/*.json     un exemplu valid per tip (folosit pentru mock-uri)
    py/octa_contracts/  envelope + modele Pydantic generate sau scrise de mână
    ts/                 tipuri TypeScript pentru frontend
  data/
    map/festival.geojson    harta: zone, scene, porți, food, sponsori (owner: twin)
    people/staff.yaml       angajați și voluntari (owner: twin)
    history/                ediții trecute sintetice (owner: models)
    scenarios/              scenarii de demo pentru feed-ul live (owner: twin)
  twin/
  models/
  whatsapp/gateway/
  whatsapp/brain/
  knowledge/            knowledge graph în .md (owner: brain)
  frontend/
  docs/prompts/
```

## Contractul

### 1. Nucleul fix (nu se schimbă)

**Entități**: id-uri de forma `<kind>:<slug>`, stabile pe toată durata proiectului.

| kind | exemple | definit în |
|---|---|---|
| `festival` | `festival:bp2027` | fix |
| `zone` | `zone:main-stage`, `zone:gate-north`, `zone:food-court-1`, `zone:camping` | `data/map/festival.geojson` |
| `sponsor` | `sponsor:energy-drink-1` | `data/map/festival.geojson` |
| `staff` | `staff:ana-pop` | `data/people/staff.yaml` |
| `incident` | `incident:01JF...` (ULID) | creat la raportare |
| `task` | `task:01JF...` (ULID) | creat la asignare |
| `item` | `item:fences`, `item:toilets`, `item:generators` | `models/` |
| `doc` | `doc:procedures/medical` | `knowledge/` |
| `asset` | `asset:gate-north-1`, `asset:toilets-07`, `asset:cctv-042` | `data/map/festival.geojson` (porți, toalete, baruri, generatoare, garduri, camere...) |

O zonă are în GeoJSON cel puțin: `id`, `kind` (`stage`, `gate`, `food`, `camping`, `medical`, `sponsor`, `backstage`, `path`), `name`, `capacity`.

**Timp**: ISO 8601 în UTC (`2027-07-10T19:00:00Z`). Afișarea în ora României e treaba frontend-ului. Rezoluție: zi cu zi înainte de festival, oră cu oră pentru prognozele din timpul festivalului, secunde pentru evenimentele live.

### 2. Plicul de eveniment (singurul format standard)

```json
{
  "id": "01JF8Z7Q4N2W8R3T5Y6U7I8O9P",
  "type": "zone.risk",
  "version": 1,
  "source": "models",
  "entity": "zone:main-stage",
  "time": "2027-07-10T21:00:00Z",
  "emitted_at": "2026-12-13T10:42:11Z",
  "scenario": "baseline",
  "payload": { "score": 0.82, "reasons": ["occupancy 123% of capacity", "temp 31C"] }
}
```

- `time` = momentul la care se referă faptul (pentru prognoze: ora prezisă). `emitted_at` = când a fost publicat.
- `scenario` = `live` pentru realitatea din timpul festivalului, `baseline` pentru prognoza implicită, sau un id de scenariu what-if (de exemplu `scn-01JF...`).
- `payload` aparține owner-ului tipului. Restul plicului e fix.

### 3. Starea = straturi pe entități

Twin-ul păstrează, pentru fiecare `(entity, type, scenario)`, seria de valori în timp și ultima valoare. Un tip nou de eveniment devine automat un strat nou. Nimeni nu are de modificat o schemă globală.

### 4. Registrul de tipuri

Fiecare tip are un fișier `contracts/types/<type>.yaml`:

```yaml
type: zone.risk
version: 1
owner: models
entity_kind: zone
description: Scor de risc de incident pe zonă și oră.
payload:
  score: { type: number, min: 0, max: 1, required: true }
  reasons: { type: array, items: string }
display:              # opțional, folosit de frontend pentru descoperire automată
  layer: heatmap      # heatmap | points | timeseries | table | none
  value: score
  scale: green-red
  unit: "0-1"
```

Plus un exemplu valid în `contracts/examples/<type>.json`. Twin-ul expune registrul la `GET /registry`, iar frontend-ul pune automat pe hartă orice tip cu `display.layer: heatmap`.

### 5. Reguli de evoluție

- **Tolerant reader**: ignoră tipurile pe care nu le cunoști și câmpurile necunoscute din payload. Nu da crash.
- Adăugarea de câmpuri opționale: liber, în aceeași versiune.
- Orice schimbare care strică un consumator: `version: 2`, iar o perioadă publici ambele versiuni.
- Fiecare tip are un singur owner. Doar owner-ul îi modifică fișierul din `contracts/`. Ai nevoie de altceva? Ceri owner-ului sau creezi un tip nou al tău.
- Twin-ul validează plicul strict și payload-ul doar dacă tipul există în registru. Tipuri necunoscute sunt acceptate și stocate (cu warning în log).

## Tipuri de evenimente v1

| type | owner | entity | payload (rezumat) |
|---|---|---|---|
| `message.received` | gateway | `staff:*` | `chat_id, text, transcript?, media[], role, lang` |
| `outbound.message` | oricine | `staff:*` | `text, reply_to?` |
| `staff.status` | brain (live), twin (sim) | `staff:*` | `available, zone?, note?` |
| `incident.reported` | brain, frontend | `incident:*` | `zone, category, severity 1-5, description, reporter, evidence[]` |
| `incident.updated` | frontend, twin | `incident:*` | `status open/assigned/resolved, assignee?` |
| `task.assigned` | frontend | `task:*` | `assignee, incident?, text, due?` |
| `task.acknowledged` | gateway (SeiiBot) | `task:*` | `by, eta_min?, accepted` |
| `zone.occupancy` | twin | `zone:*` | `people, capacity` (scenario `live`) |
| `zone.forecast.occupancy` | twin | `zone:*` | `people, capacity, p10, p90, density?` |
| `attendance.forecast` | models | `festival:bp2027` | `days[{date, people, p10, p90}]` |
| `sales.forecast` | models | `festival:bp2027` | `curve[{date, sold, p10, p90}], revenue_eur` |
| `zone.power` | models | `zone:*` | `kw, p90_kw` |
| `zone.food_demand` | models | `zone:*` | `portions_per_hour` |
| `sponsor.traffic` | models | `sponsor:*` | `passersby_per_hour` |
| `zone.risk` | models | `zone:*` | `score 0-1, reasons[]` |
| `procurement.recommendation` | models | `item:*` | `quantity, order_by, cost_now_eur, cost_late_eur, rationale, department?, loss_breakdown?` |
| `scenario.completed` | models | `festival:bp2027` | `scenario, summary` |
| `knowledge.updated` | brain | `doc:*` | `path, summary` |
| `gate.forecast.queue` | twin | `asset:gate-*` | `arrivals_per_hour, capacity_per_hour, queue_people, wait_min` |
| `zone.staffing` | models | `zone:*` | `staff_needed, p90_staff_needed, by_role{security, medical, info, cleaning, responders}, reasons[]` |
| `budget.proposal` | models | `festival:bp2027` | `lines[{item, department, cost_eur, contingency_eur, approve_by, cost_if_late_eur, loss_breakdown}], total_eur, savings_eur` |

Lanțul unui scenariu what-if: frontend `POST models/scenarios/sales` → models publică `attendance.forecast` și `sales.forecast` cu `scenario=scn-...` → twin rulează simularea de flux și publică `zone.forecast.occupancy` → models calculează straturile derivate (`zone.power`, `zone.risk`, `procurement.recommendation`...) → models publică `scenario.completed` → frontend citește straturile din twin.

## API-uri

**twin :8000**
- `POST /events` (un plic sau o listă) → 202
- `WS /ws?types=incident.*,zone.*&scenario=live` → stream de plicuri
- `GET /registry` · `GET /map` · `GET /entities?kind=zone`
- `GET /state?entity=zone:main-stage&at=<iso>&scenario=baseline` → toate straturile entității
- `GET /state/batch?kind=zone&types=zone.occupancy,zone.risk&at=<iso>&scenario=...`
- `GET /timeseries?entity=&type=&from=&to=&scenario=`
- `GET /dispatch/candidates?incident=incident:...` → oameni disponibili, sortați după potrivirea rolului și distanță
- `POST /sim/play {"scenario": "saturday-headliner", "speed": 60}` · `POST /sim/stop`

**models :8001**
- `POST /scenarios/sales` → `{scenario_id}` (rezultatele vin ca evenimente)
- `GET /scenarios/{id}` → rezumat (încasări, bilete, delta față de baseline)

**brain :8003**
- `POST /chat {"user": "staff:selly", "message": "..."}` → `{answer, sources[]}`

**gateway :8002**
- `POST /webhook/whatsapp` (Meta) · `GET /sim-chat` (pagină web care simulează un telefon, pentru demo)

## Convenții

- Python 3.11+, FastAPI, Pydantic v2, `uv` pentru dependențe, `ruff` pentru format. Fiecare serviciu Python importă `contracts/py/octa_contracts` pentru plic.
- Frontend: React + Vite + TypeScript strict.
- Id-uri noi: ULID. Timpuri: UTC.
- Secrete (chei LLM, token WhatsApp) doar în `.env`, niciodată în git. Există `.env.example` la rădăcină.
- Fiecare serviciu are `README.md` cu cum se pornește și un endpoint `GET /health`.
- Lucrează pe mock-uri până e gata componenta de care depinzi: exemplele din `contracts/examples/` sunt sursa de mock-uri.

## Cum rulezi tot

```
cp .env.example .env
make dev        # pornește twin, models, gateway, brain și frontend (sau docker compose up)
make seed       # generează data/history și încarcă baseline-ul
make demo       # POST /sim/play saturday-headliner
```

## Scenariul de demo (toată lumea lucrează spre el)

1. **Înainte**: Selly mută un slider "1+1 pe biletele de joi, 3 zile în martie". Curba vânzărilor se schimbă, la fel și încasările estimate. Harta de sâmbătă seara arată zona din fața scenei principale în roșu (peste capacitate), iar lista de achiziții recomandă "300 m garduri până pe 1 mai", cu costul acum versus în iunie. Graficul de energie arată vârful pe zone.
2. **Live**: rulează `saturday-headliner`. Ocuparea crește pe hartă. Un voluntar trimite pe WhatsApp un mesaj vocal: "cineva a leșinat lângă bariera din stânga la main stage". Incidentul apare pe hartă în câteva secunde, cu severitate. Coordonatorul vede cei mai apropiați medici disponibili, apasă "Trimite", medicul primește task-ul pe WhatsApp și răspunde "ajung în 3 minute".
3. **Asistent**: Selly întreabă în chat "ce probleme avem acum la main stage și ce recomanzi?" și primește un răspuns cu surse din knowledge graph și din starea live.

## Reguli pentru Claude în acest repo

- Lucrează doar în folderul componentei tale și în fișierele din `contracts/` al căror owner ești.
- Nu schimba plicul și nici tipurile altor owneri. Dacă ai nevoie de un câmp nou la un tip străin, scrie o notă în `docs/contract-requests.md`.
- Orice tip nou: fișier în `contracts/types/`, exemplu în `contracts/examples/`, rând în tabelul de mai sus.
- Preferă soluții simple care merg în demo în locul celor elegante care nu sunt gata. Demo-ul trebuie să meargă de la cap la coadă oricând după primul checkpoint de integrare.
- Scrie cel puțin un test care trimite exemplul din `contracts/examples/` prin componenta ta.
