# data/map: the real venue (owner: twin)

`festival.geojson` is generated. Do not edit it by hand: edit `features.yaml` and run

```
.venv/bin/python twin/tools/build_map.py
```

The builder is deterministic (same inputs, same bytes), needs only the standard library and PyYAML, and ends with an
assert-based self-check (all spec zone ids, anchors, connected walking graph, capacities > 0, 100 CCTV,
entry throughput >= 25,000 people/h, everything inside a 2 km box). It prints a summary table.

## Sources

- OpenStreetMap, (c) OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright):
  - `osm/nibiru-venue.json`: venue way 1366545872 (https://www.openstreetmap.org/way/1366545872), the two named
    entrances "General Access Parcare" and "General Access Faleza", and the paved pedestrian/service ways inside it
    (the walking network). Trimmed from an Overpass `out geom` dump.
  - `osm/surroundings.json`: Overpass extract of bbox 43.958,28.630,43.972,28.652 (railway and coastline clipped to
    the box, the railway crossing node, the OSM "Beach Please Camping" polygon and two parking polygons).
    Used for the level crossing asset and the `context` layer.
- Official 2026 map, vector model (https://www.beach-please.ro/ interactive map; the festival's copyright, private repo only):
  real WGS84 polygons for surfaces (grass, alleys, plazas, sand), buildings (stages, bars, vendors, gates) and props.
  `twin/tools/extract_official_map.py` extracts it into `data/map/basemap.geojson`, served as
  `GET /map/basemap` and drawn as the base layer of the Octa map (2D and 3D). Zone and sponsor outlines in `features.yaml` (`ll_ring`) were cut from it: each zone is the
  union of the official surfaces/buildings that make it up, clipped by a hand-drawn mask where the map has no explicit
  boundary, neighbours subtracted in priority order, simplified to ~1 m. Points (`ll`) and polylines (`line_ll`) of the
  stage structures, gates, medical points and barriers sit on the matching official building or inside their zone.
  The generating script is a one-off and is not kept; edit `features.yaml` rings directly, or re-derive from the extract.
- Facts (scale, staff, medical, CCTV, dates): beach-please.ro and Wikipedia (https://en.wikipedia.org/wiki/Beach,_Please!),
  as summarised in `docs/twin-venue-spec.md`.

## Georeference

Zones, sponsors and most assets are already in WGS84 (official vector map, see above), so no transform applies to them.
The fitted similarity transform in `features.yaml` (`georef`, 0.70 m per pixel, rms 12 m) is only kept for any remaining
`px` entries (none today). The OSM parts (venue outline, entrances, walking network, railway) and the official vector agree
to a few metres inside the venue; the official ground covers about 178,000 m2 of the 204,000 m2 OSM venue polygon.

## What is estimated

Every feature has `source`: `osm`, `official-map-2026` or `estimate`.

- Zones: outlines come from the official vector map (not surveyed). Which official area each zone stands for is a
  judgement: Main Stage = Nibiru Arena (A, legend) field with its stage Scena 02 and the pit in front (Golden Circle), Arena =
  Central Stage (B) in the NE with its plaza, Essence = Beraria (Scena 01), Hype = Hype Play,
  Fun Park = rides area plus the planets (convex hull of the planet props), the rest of the lawn goes to path-west, Food Court 1 = the vendor oval, Plaza = the round plaza with Kent/Mina Square,
  paths = bands of promenade, Beach = the sand strip on the sea side. `estimate`: beach-stage name and extent,
  food-court-3, bar-main, gate-camping, backstage-south, medical-2, and the small vip-main platform.
  Camping, parking and the bus terminal are the official "Camping", "Parking 1" (Parking 2 is left out: one ring per zone) and "Bus Stop" areas, not OSM: the OSM "Beach Please Camping" polygon is a 55 x 500 m strip
  about 140 m north of the venue and the OSM parking polygons are 600+ m north-west, neither matching the official layout
  (both are kept in `context.osm_polygons`).
- `area_m2` is planar (local equirectangular). `usable_m2` removes a fraction per kind for structures, trees and
  furniture (builder `KIND_DEFAULTS`). `capacity = round(usable_m2 * density_limit)` with the spec densities
  (standing 2.5, golden circle 3.0, food/bar/plaza 1.5, paths 1.2, camping 0.15). Parent zones exclude their children's
  area (main-stage minus golden-circle). Parking uses `spaces` (25 m2 each) x 2.5 people per car.
  No capacity is declared, so none carries `capacity_source`. Main stage (Arena field, 14,500 m2 with the pit) comes out near 21,500 plus 10,200 for the golden circle.
  A zone is one ring without holes, so the plaza carries a narrow channel out of the food-court-1 oval.
- Assets: positions taken from the official map where it shows them (stage structures, medical centre, helipad, bus bays,
  gates, fast lanes), otherwise placed deterministically inside their zone (Halton sequence). Counts are plausible
  for ~110k/day, not sourced: 100 CCTV, 4 advanced medical points + 2 mobile hospitals + 13 first-aid points, 68 entry
  lanes (29,200 people/h), about 1,180 toilet units, 12 MVA of generators. Emergency exits are spaced evenly along
  the perimeter fence.
- The perimeter fence follows the OSM venue outline exactly, including its odd stubs on the south-west side.
- Sponsor activations are generic (no real brands).

## Walking graph

`adjacency` (`{a, b, m}`, plus `estimated: true` where a connector is involved) links each zone and sponsor to its 4
nearest neighbours by walking distance, plus a minimum spanning tree so it is connected. `walk_graph` is
`{nodes: [[lon, lat]], edges: [[i, j, m]], anchors: {entity_id: node_index}, estimated_edges: [edge indices]}`.
Nodes and edges come from the OSM paved network; zones with no network node inside them (camping, parking, bus
terminal, beach, ...) get an anchor node joined to the nearest network node by a straight connector (listed in
`estimated_edges`). Anchors exist for zones, sponsors, gates, medical points, security posts and the video dispatch.

## Extra top-level keys

`walk_graph`, `context` (OSM railway and coastline lines, OSM camping/parking polygons) and `attribution`.
Consumers that only read `features` and `adjacency` are unaffected. Each zone has `centroid` (an interior point).
