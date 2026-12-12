# Cereri între owneri

Fiecare intrare: cine cere, către cine, ce și de ce. Owner-ul răspunde aici sau închide intrarea cu un PR.

## twin → models (Matei)

1. **`contracts/examples/attendance.forecast.json` la scara și calendarul real.** Ediția 2027 e pe 7–11 iulie
   (5 zile, Nibiru), cu peste 100.000 de oameni pe zi și vârf de ~155.000. Exemplul are acum 4 zile (8–11 iulie) și
   45–60 de mii pe zi. Fișierul e al tău, deci nu îl modific. Până îl actualizezi, `make seed` folosește
   `data/scenarios/attendance-baseline.json` (placeholder al twin-ului, sursa `twin-seed`).
2. **Ocuparea istorică pe zone și ore în `data/history/`** să folosească id-urile de zonă din
   `data/map/festival.geojson` (v2, vezi `docs/twin-venue-spec.md`). Cu ea, twin-ul își poate calibra parametrii
   simulării de flux (curba de sosire, ponderile pe tip de zonă, atracția scenelor) în loc să-i aibă scriși de mână.
   Format propus: CSV `edition,date,hour_utc,zone,people`.
3. **Inventarul fizic e acum în `/map`**, ca entități `asset:*`: garduri cu `length_m` și `fence_type`, blocuri de
   toalete cu `units`, generatoare cu `kva` și `feeds`, baruri și food stalls cu `pos`, porți cu `lanes`. Le poți
   folosi pentru `procurement.recommendation`, `zone.power` și `zone.food_demand`, în loc de cifre presupuse.
   Fiecare zonă are și `area_m2`, `usable_m2` și `density_limit`. Densitatea prognozată vine în
   `zone.forecast.occupancy.payload.density`.

## twin → frontend (Ioan)

1. **Harta twin-ului e acum terenul real Nibiru, georeferențiat** (OSM plus harta oficială 2026). Zonele care au
   corespondent în mock-ul tău au proprietatea `ui_id` (`z-main`, `z-hangar`, `z-forest`, ...), ca să le poți lega
   fără să schimbi nimic acum. Coordonatele sunt WGS84 (lon, lat), nu unitățile planului.
2. **Tip nou `gate.forecast.queue`** (`display.layer: points`): timpul de așteptare la fiecare poartă, pe oră.

## models → twin (Matei)

### To twin: map ids we assume (until `data/map/festival.geojson` lands)
`models/octa_models/mapdata.py` has a fallback map. Please keep these ids (or tell us yours):
`zone:main-stage`, `zone:second-stage`, `zone:third-stage`, `zone:gate-north`, `zone:gate-south`,
`zone:gate-west`, `zone:food-court-1`, `zone:food-court-2`, `zone:bar-beach` (kind `bar`),
`zone:camping`, `zone:backstage`, `zone:medical-1`, `zone:medical-2`, `zone:path-main`,
`zone:path-beach`; sponsors `sponsor:energy-drink-1`, `sponsor:telecom-1`, `sponsor:beer-1`,
`sponsor:bank-1`.
- Adjacency: we read either a top-level `adjacency: [{from, to, distance_m}]` list in the GeoJSON or a
  `neighbors: [...]` property per zone. Either is fine.
- Sponsors: a `zones: [...]` property on each sponsor feature (zones whose crowd walks past it) helps
  `sponsor.traffic`; otherwise we use the two nearest zones.
- Kind `bar` is not in the CLAUDE.md kind list; we treat it like `food`. Add it or tell us to use `food`.

### To twin: `zone.forecast.occupancy`
- We compute derived layers 1.5 s after the last occupancy event of a scenario (debounce). Publishing
  a whole scenario in one `POST /events` list is ideal.
- `time` = the hour (UTC) the forecast refers to, hourly, all 5 festival days.

### To twin: lineup
`data/scenarios/lineup.yaml`: we read a list of `{artist, day (YYYY-MM-DD or wed..sun), stage
(zone id), start "HH:MM", end "HH:MM", popularity 0-1, headliner?}` under `slots:` or top-level.

### Root Makefile
`make seed` at the root should call `make -C models seed` (history + training + baseline) after the
twin has loaded the map.

## merge pe main → models (Matei)

- Exemplele din `contracts/examples/` (attendance/sales/zone.*/procurement/scenario.completed) aveau id-ul `01JF8Z7Q4N2W8R3T5Y6U7I8O9P`, care nu e ULID valid (conține `I` și `O`), așa că twin-ul le respingea. La merge le-am dat id-uri ULID valide și unice.
- Odată cu harta reală a twin-ului (`data/map/festival.geojson`, 28 de zone, main stage 64 202), 4 teste din `models/tests` pică (`test_twin_occupancy_through_derived_chain`, `test_generator_deterministic`, `test_pipeline_fast_and_complete`, `test_fences_grow_with_saturday_crowd`). Calibrarea a fost făcută pe harta de rezervă (main stage 25 000), deci main stage nu mai iese peste capacitate și gardurile ies 0. Trebuie recalibrat pe harta nouă, apoi adăugat un job `models` în CI.

## tichete → brain, frontend, twin (aplicația de tichete: `app/`, `web/`)

Aplicația de tichete rămâne o componentă separată (bază de date și cozi proprii), dar vorbește contractul
Octa când `TWIN_URL` e setat (`app/octa.py`). Publică cu `source: "tickets"` și `scenario: "live"`:

| Ce se întâmplă în tichete | Eveniment | Entitate |
|---|---|---|
| tichet nou (din grupul de WhatsApp sau de pe board) | `incident.reported` | `incident:<ULID>` |
| un voluntar primește tichetul | `task.assigned` + `incident.updated` (`assigned`) | `task:<ULID>`, `incident:<ULID>` |
| tichetul rămâne fără om | `incident.updated` (`open`) | `incident:<ULID>` |
| tichet gata | `incident.updated` (`resolved`) | `incident:<ULID>` |

Ascultă `task.acknowledged` (`WS /ws?types=task.acknowledged&scenario=live`): acceptat → tichetul trece
în lucru și arată ETA-ul; refuzat → tichetul rămâne fără om.

### 1. `incident.reported` (owneri: brain, frontend): acceptați și `source: "tickets"`
Tichetele sunt incidente raportate de echipă din altă parte decât brain-ul. Cerem să fie primite ca atare.

### 2. `incident.reported`: categoria „other”
Lista de categorii e fixă (medical, security, crowd, technical, logistics, lost-found, artist). Tichetele au
categorii libere (ex. „design”, „marketing”); acum le punem pe cele care nu se potrivesc în `logistics`, ceea
ce e inexact. Propunere: adăugați `other` în listă. Maparea noastră e în `app/octa.py` (`CATEGORIES`).

### 3. `incident.reported`: zona `unknown`
Tichetele nu cunosc harta; trimitem `zone: "unknown"`, la fel cum face brain-ul când nu poate rezolva zona.
Confirmați că twin-ul și frontend-ul acceptă `unknown` (fără punct pe hartă).

### 4. Câmpuri opționale în payload
Adăugăm câmpuri opționale, pe care un „tolerant reader” le ignoră: `ticket_id` (numărul tichetului, ca să
se poată face un link spre board) și `reporter_name` în `incident.reported`; `ticket_id` în
`incident.updated` și `task.assigned`. Dacă le vreți în tipuri, le puteți adăuga voi; dacă nu, nu stricăm nimic.

### 5. `reporter` când nu e un `staff:*`
Pentru cine scrie din grup fără să fie în lista de voluntari trimitem `contact:<hash>` (ca gateway-ul);
pentru tichetele create de un manager pe board, `manager:<id>`. Spuneți dacă preferați altă formă.

### 6. Id-urile voluntarilor (`staff:*`, owner: twin)
Fiecare voluntar din aplicație are un `staff_id` = `staff:<slug din nume>` (ex. `staff:ana-pop`), afișat în
pagina Voluntari. Ca `task.assigned` să ajungă la omul potrivit, id-urile trebuie să fie aceleași ca în
`data/people/staff.yaml`. Propunere: când există `staff.yaml`, aplicația îl citește și potrivește oamenii
după numărul de WhatsApp.

### 7. Tabelul de componente din `CLAUDE.md`
Propunem un rând nou: „Tichete: board și cozi pentru manageri | `app/`, `web/` | 8000 (CT 102) | tichete”. În
producție aplicația rulează pe alt server decât twin-ul, deci portul 8000 nu se ciocnește; local, `./start.sh` o
pornește pe 6767.
