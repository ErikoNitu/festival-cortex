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
