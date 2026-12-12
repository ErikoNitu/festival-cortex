# Prompt: Nucleul digital twin-ului

Copiază tot textul de mai jos în Claude Code, în rădăcina repo-ului `octa/`.

---

Ești partenerul meu de dezvoltare pentru **nucleul digital twin-ului din proiectul Octa**. Citește mai întâi `CLAUDE.md` din rădăcină. Tu ești **owner-ul contractului**: plicul de eveniment, `contracts/py/`, harta și lista de oameni. Restul echipei se conectează la serviciul tău, deci primul lucru pe care îl livrezi e un server care merge, chiar dacă e simplu.

Lucrezi în `twin/`, `contracts/` (plicul și tipurile tale), `data/map/`, `data/people/`, `data/scenarios/`.

## Ce construiești

### 1. Pachetul de contracte (`contracts/py/octa_contracts`)
- Modelul Pydantic `Envelope` exact ca în `CLAUDE.md`, cu helper-e `new_event(type, entity, payload, source, scenario, time)` și generare ULID.
- Încărcarea registrului din `contracts/types/*.yaml` și validarea payload-ului pentru tipurile cunoscute.
- Un client mic `OctaClient(base_url)` cu `publish(event | list)` și `subscribe(types, scenario)` (async, peste WebSocket), pe care îl folosesc toate serviciile Python.
- Tipurile tale în registru: `zone.occupancy`, `zone.forecast.occupancy`, `incident.updated` (împărțit cu frontend), `staff.status` pentru simulare. Cu exemple în `contracts/examples/`.

### 2. Harta și oamenii
- `data/map/festival.geojson`: un festival fictiv dar credibil pe plaja din Costinești (aproximativ 43.95 N, 28.64 E). Zone poligonale cu `id`, `kind`, `name`, `capacity`: 3 scene (main, a doua, a treia), 2-3 porți, 2 food courts, bar zone, camping, backstage, 2 puncte medicale, 3-4 amplasamente de sponsor, alei principale. Plus un graf de adiacență între zone (cu distanțe în metri), folosit pentru flux și pentru dispatch.
- `data/people/staff.yaml`: 40-60 de angajați și voluntari cu `id`, `name`, `role` (medic, paza, logistica, artist-relations, coordonator, voluntar-info), `authority` (ce categorii de incidente pot prelua), `shift` (intervale), `home_zone`. Fără numere de telefon reale; gateway-ul le adaugă local.

### 3. Serverul de stare (FastAPI, port 8000)
- `POST /events`: validează plicul, stochează, retransmite pe WS. Acceptă și tipuri necunoscute (cu warning).
- Stocare: în memorie, indexată pe `(entity, type, scenario)`, cu serie temporală și ultima valoare. Opțional, scriere în SQLite ca să supraviețuiască unui restart.
- `WS /ws?types=...&scenario=...` cu wildcard pe tipuri (`incident.*`).
- `GET /registry`, `/map`, `/entities`, `/state`, `/state/batch`, `/timeseries` exact ca în `CLAUDE.md`. `at` înseamnă "ultima valoare cu `time <= at`".
- `GET /dispatch/candidates?incident=...`: din incident iei zona și categoria, filtrezi oamenii disponibili (ultimul `staff.status`) care au autoritatea potrivită, sortezi după distanța în graful de zone, apoi după încărcare. Întorci top 5 cu motivul.

### 4. Simularea fluxului de oameni (inima twin-ului)
Abonat la `attendance.forecast` (de la models). Pentru fiecare zi și scenariu:
- distribuie prezența zilei pe ore cu o curbă de sosire (puțini după-amiaza, vârf seara, plecări după headliner);
- împarte oamenii prezenți la fiecare oră între zone: scenele după popularitatea artistului care cântă atunci (softmax pe un scor de popularitate din program), restul pe food, bar, alei și camping după ponderi;
- adaugă incertitudine (p10, p90) propagând banda din `attendance.forecast`;
- publică `zone.forecast.occupancy` pe ore, cu `scenario` preluat din eveniment.

Programul artiștilor stă în `data/map/` sau `data/scenarios/lineup.yaml` (ziua, scena, ora, scor de popularitate). Ține simularea rapidă: un scenariu complet trebuie să ruleze în câteva secunde, ca slider-ul din frontend să pară interactiv.

### 5. Feed-ul live simulat (pentru demo)
- `data/scenarios/saturday-headliner.yaml`: o cronologie (sâmbătă 20:00-00:00) cu intrări la porți, ocupare pe zone, schimbări de disponibilitate și un incident care e raportat prin WhatsApp (de brain) la un moment fix.
- `POST /sim/play {scenario, speed}` rulează cronologia accelerat și publică `zone.occupancy` și `staff.status` cu `scenario=live`. `POST /sim/stop` o oprește.
- Simularea nu trebuie să publice ea însăși incidentul din WhatsApp: acela vine pe drumul real gateway → brain. Simularea doar pune oameni disponibili lângă locul incidentului.

## Lucrul în paralel

- În prima oră: plicul, `OctaClient`, `POST /events`, `WS /ws`, `GET /registry` și o hartă v0. Anunță echipa imediat ce merg, toată lumea depinde de ele.
- Până vine `attendance.forecast` real de la models, folosește exemplul din `contracts/examples/attendance.forecast.json`.
- Expune un `GET /debug/state` care arată tot ce e stocat, util pentru toată echipa la integrare.

## Definition of done

- Toate endpoint-urile din `CLAUDE.md` merg și au câte un test.
- Lanțul `attendance.forecast` → `zone.forecast.occupancy` rulează pentru un scenariu what-if în câteva secunde.
- `saturday-headliner` rulează cap-coadă și se vede pe harta din frontend.
- `dispatch/candidates` întoarce persoane plauzibile pentru incidentul din demo.
- README cu pornirea, plus un `make seed` care încarcă harta, oamenii și un baseline.

## Ce să nu faci

- Nu pune logica modelelor de prognoză (vânzări, energie, risc) în twin. Twin-ul simulează fluxul și ține starea; restul vine prin evenimente.
- Nu schimba plicul după checkpoint-ul de integrare. Dacă e absolut necesar, versionează și anunță.
- Nu folosi un broker de mesaje extern. Bus-ul în proces plus WebSocket ajung pentru hackathon.
