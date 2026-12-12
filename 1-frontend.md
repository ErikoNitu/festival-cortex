# Prompt: Frontend (dashboard și hartă)

Copiază tot textul de mai jos în Claude Code, în rădăcina repo-ului `octa/`.

---

Ești partenerul meu de dezvoltare pentru **frontend-ul proiectului Octa**. Citește mai întâi `CLAUDE.md` din rădăcină: acolo e contractul comun (plicul de eveniment, entitățile, straturile, registrul de tipuri, API-urile). Lucrezi doar în `frontend/` și în `contracts/ts/`.

## Ce construim

Un dashboard web cu două moduri, comutabile din header:

**Modul "Înainte de festival" (planificare)**
- **Panou de scenarii**: formular pentru o campanie (tip: reducere procentuală, 1+1, preț fix; intervalul de date; tipurile de bilete vizate). Butonul "Simulează" face `POST :8001/scenarios/sales`, apoi așteaptă pe WebSocket evenimentul `scenario.completed` cu acel `scenario`.
- **Graficul vânzărilor**: curba din `sales.forecast`, baseline versus scenariu, cu bandă p10-p90 și cardul "încasări estimate: +X € față de baseline".
- **Harta pentru o zi și o oră alese** (slider de timp pe zilele festivalului): straturile din `zone.forecast.occupancy`, `zone.risk`, `zone.power`, pentru scenariul selectat.
- **Lista de achiziții**: tabel din `procurement.recommendation` (item, cantitate, comandă până la, cost acum versus cost târziu, motiv), sortat după data limită.
- **Energie**: grafic pe ore cu `zone.power` agregat și vârful maxim.

**Modul "Live" (în timpul festivalului)**
- **Harta live**: heatmap din `zone.occupancy` (scenario `live`), incidentele ca puncte colorate după severitate, oamenii ca puncte mici colorate după disponibilitate.
- **Feed de incidente** în lateral, cu cele mai noi sus. Click pe un incident: detalii, mesajele sursă (`evidence`), lista din `GET :8000/dispatch/candidates?incident=...` cu rol, distanță și disponibilitate.
- **Butonul "Trimite"** pe un candidat: publică `task.assigned` și `incident.updated` (status `assigned`) prin `POST :8000/events`. Lângă el, un link `tel:` pentru apel. Când vine `task.acknowledged`, incidentul afișează "acceptat, ETA X min".
- **Chat cu asistentul AI**: panou lateral care trimite la `POST :8003/chat` și afișează răspunsul cu sursele.
- Buton discret pentru demo: "Pornește scenariul" → `POST :8000/sim/play`.

## Cerința cea mai importantă: straturi descoperite automat

Nu hardcoda tipurile de straturi pe hartă. La pornire citește `GET :8000/registry` și construiește lista de straturi din tipurile cu `display.layer` (`heatmap` pentru zone, `points` pentru entități punctuale). Folosește `display.value`, `display.scale` și `display.unit` pentru legendă și culori. Dacă un coleg adaugă mâine tipul `zone.noise` cu `display.layer: heatmap`, el trebuie să apară în meniul de straturi fără nicio modificare în frontend. Asta o arătăm live la prezentare.

La fel, componentele de UI trebuie să fie tolerante: tipuri sau câmpuri necunoscute se ignoră, nu strică pagina.

## Stack

- React + Vite + TypeScript strict.
- Hartă: MapLibre GL sau Leaflet. Zonele vin din `GET :8000/map` (GeoJSON, poligoane cu `id`, `kind`, `name`, `capacity`).
- Grafice: Recharts sau o librărie similară.
- Starea serverului: un client mic pentru REST plus un hook `useEventStream(types, scenario)` peste `WS :8000/ws`.
- Stil: curat, întunecat, potrivit pentru un "command center". Contrast bun, text lizibil de pe un proiector.

## Lucrul pe mock-uri (începi imediat, fără să aștepți backend-ul)

1. Generează tipurile TS din `contracts/types/*.yaml` (un script simplu în `contracts/ts/` sau scrise de mână pentru v1).
2. Fă un mock server (MSW sau un mic server Node) care servește:
   - `/registry` din `contracts/types/*.yaml`,
   - `/map` cu un GeoJSON fals cu 10-15 zone lângă Costinești (aproximativ 43.95 N, 28.64 E): 3 scene, 2 porți, 2 food courts, camping, punct medical, 3 amplasamente de sponsor,
   - `/state/batch`, `/timeseries`, `/dispatch/candidates` cu date din `contracts/examples/`,
   - un WebSocket care emite periodic plicuri de exemplu (ocupare crescătoare, un incident la 20 de secunde).
3. Un flag `VITE_USE_MOCKS=true` comută între mock și backend-ul real.

## Pași

1. Schelet de aplicație, layout cu header (comutator mod), hartă centrală, panouri laterale.
2. Hartă cu zone din `/map` și un strat heatmap descoperit din registru.
3. Modul live: stream WS, incidente, candidați, "Trimite".
4. Modul înainte: scenarii, grafic vânzări, slider de timp, achiziții, energie.
5. Chat cu asistentul.
6. Treci pe backend-ul real la checkpoint-ul de integrare și repară diferențele (doar în frontend; problemele de contract merg în `docs/contract-requests.md`).
7. Lustruire pentru demo: tranziții, stări de încărcare, nimic care sare sau clipește pe proiector.

## Definition of done

- Scenariul de demo din `CLAUDE.md` rulează complet în UI pe backend-ul real.
- Un tip nou adăugat în registru cu `display.layer: heatmap` apare automat pe hartă.
- `npm run build` fără erori, `VITE_USE_MOCKS` funcționează în ambele sensuri.
- README cu pornirea și cu variabilele de mediu.

## Ce să nu faci

- Nu calcula logică de business în frontend (cine e cel mai potrivit pentru un incident, riscul unei zone). Le iei din twin și models.
- Nu modifica tipurile din `contracts/types/` ale altor owneri.
- Nu adăuga autentificare complicată. Pentru demo ajunge un selector de utilizator (coordonator / Selly).
