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
- Official 2026 map image (https://www.beach-please.ro/, same site is used for 2027). Used for tracing only; the image is
  copyrighted and not committed. Zone polygons, sponsor boxes and asset positions are authored as pixel coordinates in
  `features.yaml` and converted with the fitted transform below.
- Facts (scale, staff, medical, CCTV, dates): beach-please.ro and Wikipedia (https://en.wikipedia.org/wiki/Beach,_Please!),
  as summarised in `docs/twin-venue-spec.md`.

## Georeference

Similarity transform (rotation + uniform scale + shift, y flipped) fitted by least squares from three control points
in `features.yaml` (the two OSM entrances and the railway level crossing, the last with weight 0.3 because the
illustration draws the railway about 60 m from where OSM has it). Entrance pixels were refined by maximising the overlap
of the OSM pedestrian network with the path-coloured pixels of the image (score 0.29 to 0.58), so the OSM alleys fall
on the drawn alleys. Scale is 0.70 m per pixel. Residuals: Parcare 6 m, Faleza 0.2 m, crossing 20 m, rms 12 m.
Inside the venue expect roughly 10-15 m of positional error; outside it (parking, camping, beach) 20-60 m, because the
illustration compresses distances there (the OSM coastline is about 200 m further east than the sea in the image).

## What is estimated

Every feature has `source`: `osm`, `official-map-2026` or `estimate`.

- Zones: all polygons are traced by hand from the image (not surveyed). `estimate`: beach-stage name and extent,
  food-court-3, bar-main, gate-camping, backstage-south, medical-2, and the small vip-main platform.
  Camping and parking come from the image, not from OSM: the OSM "Beach Please Camping" polygon is a 55 x 500 m strip
  about 140 m north of the venue and the OSM parking polygons are 600+ m north-west, neither matching the official layout
  (both are kept in `context.osm_polygons`).
- `area_m2` is planar (local equirectangular). `usable_m2` removes a fraction per kind for structures, trees and
  furniture (builder `KIND_DEFAULTS`). `capacity = round(usable_m2 * density_limit)` with the spec densities
  (standing 2.5, golden circle 3.0, food/bar/plaza 1.5, paths 1.2, camping 0.15). Parent zones exclude their children's
  area (main-stage minus golden-circle). Parking uses `spaces` (25 m2 each) x 2.5 people per car.
  No capacity is declared, so none carries `capacity_source`. The arena comes out near 13,000, far below the ~30,000
  the frontend declared: its footprint is only about 6,600 m2.
- Assets: positions taken from the image where it shows them (stage structures, medical centre, helipad, bus bays,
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
