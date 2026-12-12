# Contract requests

## From models (component 5)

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
