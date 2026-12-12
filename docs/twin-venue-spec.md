# Twin v2: the real Beach, Please! venue, modeled in detail (owner: twin)

Supersedes the calendar, map and people parts of `docs/twin-spec.md`. Everything else there still holds.

## Why

The v1 twin knew 15 invented zones, 50 people and one attendance number per day. v2 starts from the real site
and gives every entity the attributes that some consumer actually uses:
area → crowd density and safe capacity; gate lanes → entry queues; fence lengths, toilet units, generators →
`models` (procurement, power); real walking network → dispatch distance and ETA.
Rule: an attribute goes in only if the twin, `models`, brain or the frontend can use it.

## Boundaries (do not cross)

- Do not touch `frontend/` (Ioan) or `models/`, `data/history/`, `contracts/types|examples` owned by models (Matei).
- Twin owns: `data/map/`, `data/people/`, `data/scenarios/`, `twin/`, the envelope, and its own types.
- Needs from other owners go to `docs/contract-requests.md`.

## Facts (sources in data/map/README.md)

- 2027 edition: **Wed 2027-07-07 .. Sun 2027-07-11**, 5 days, at **Nibiru, Costinești** (between Costinești and Tuzla).
  Romania is UTC+3. Gates 16:00 local (13:00Z), music to 04:00 local (01:00Z).
- Scale (2025-2026): >100,000 people/day, peak 155,000; ~4,500 staff: 1,500 volunteers, 1,600 food & drink,
  800 security, 150 cleaning, 150 medical; 4 advanced medical points + 2 mobile hospitals; 100 CCTV cameras with a
  central video dispatch. Cashless wristbands with top-up. Max 3 entries / 2 exits per day per wristband.
- OSM: venue polygon way 1366545872 (`alt_name: Beach Please`, events_venue, ~585 m N-S x 715 m E-W),
  paved pedestrian network inside it, entrances "General Access Parcare" (43.9667806, 28.6410998, NW, by the parking)
  and "General Access Faleza" (43.9618164, 28.6456961, SE, by the beach). Raw extract: `data/map/osm/nibiru-venue.json`.
- Official 2026 map image (same site; used for 2027): railway along the west edge with a level crossing by the
  main entrance; parking + helipad + bus bays NW; camping N; main stage SW facing a great lawn; an indoor hall W;
  fun park with ferris wheel N; market/food stalls in the centre-east; a "hype" stage block S; a green stage S-centre;
  a stage E near the beach; Black Sea to the E/SE; medical building W near the main entrance.
  Local copy for tracing: `/tmp/claude-1000/s/575055735802/scratchpad/official-map-2026.png` (1600x1304, not committed: copyrighted).
- Names we don't know are marked `source: estimate`. Brands stay generic (no real sponsor names).

## Entities

### Zones (`zone:*`, Polygon) — fixed ids
Every zone: `id, kind, name, capacity, aliases[], area_m2, usable_m2, density_limit (p/m²), surface (grass|paving|sand|indoor|gravel), covered (bool), parent? (zone id), source (osm|official-map-2026|estimate), ui_id? (Ioan's frontend id, for cross-reference only)`.
`capacity = round(usable_m2 * density_limit)` unless a declared figure exists (then `capacity_source: declared`).
Density limits: standing audience 2.5, golden circle 3.0, food/bar/plaza 1.5, paths 1.2, camping 0.15, parking n/a (use spaces).

| id | kind | notes / ui_id |
|---|---|---|
| zone:main-stage | stage | audience lawn in front of the main stage; ui_id z-main |
| zone:golden-circle | stage | front pit, parent main-stage |
| zone:vip-main | vip | elevated VIP platform by the main stage; ui_id z-vip |
| zone:arena | stage | indoor hall W ("NIBIRU Arena", declared ~30,000 in frontend; verify vs area); ui_id z-hangar |
| zone:essence-stage | stage | green stage S-centre; ui_id z-forest |
| zone:hype-stage | stage | "hype" block S |
| zone:beach-stage | stage | stage E near the beach (name estimate) |
| zone:food-court-1 | food | central market; ui_id z-food-a |
| zone:food-court-2 | food | NE stall row; ui_id z-food-b |
| zone:food-court-3 | food | W, by the arena |
| zone:bar-main | bar | bar area on the main-stage lawn edge |
| zone:fun-park | leisure | ferris wheel area N; ui_id z-market |
| zone:sports-court | leisure | courts in the centre |
| zone:plaza-central | plaza | central circular plaza |
| zone:gate-north | gate | plaza at General Access Parcare (main entrance, fast lane); ui_id z-entrance |
| zone:gate-beach | gate | plaza at General Access Faleza |
| zone:gate-camping | gate | camping-side access |
| zone:camping | camping | N field; ui_id z-camping |
| zone:parking | parking | NW car park; `spaces` property; ui_id z-parking |
| zone:bus-terminal | transport | bus bays by the parking |
| zone:beach | beach | sand strip E; ui_id z-beach |
| zone:backstage-main | backstage | behind the main stage; ui_id z-backstage |
| zone:backstage-south | backstage | behind hype/essence |
| zone:medical-1 | medical | main medical centre W by the entrance |
| zone:medical-2 | medical | mobile hospital S/E |
| zone:path-west | path | promenade along the railway side |
| zone:path-central | path | diagonal promenade |
| zone:path-beach | path | beach promenade (faleza) |

Sponsor activations: `sponsor:energy-drink-1, sponsor:telecom-1, sponsor:beer-1, sponsor:bank-1, sponsor:retail-1,
sponsor:soft-drink-1` (Polygon, kind sponsor, `zone` = host zone, `brand_category`, generic names).

### Assets (`asset:*`, Point or LineString) — NEW entity kind
Common: `id, kind: asset, asset_kind, name, zone (container zone id), source, aliases?`. Per `asset_kind`:
- `gate`: `lanes, scanners, throughput_per_lane_h (default 400), fast_lane (bool), entry|exit|both`
- `stage_structure`: `width_m, depth_m, pa_kw, screens`
- `screen`: `size_m2`
- `bar`: `pos, taps`; `food_stall`: `pos, menu` (burger|pizza|asian|healthy|sweets|...)
- `toilet_block`: `units, accessible_units, urinals`
- `water_point`: `taps` (free water)
- `medical_point`: `level (first-aid|advanced|mobile-hospital), beds, staff_min`
- `security_post`, `video_dispatch` (1, central), `cctv`: `covers` (zone ids), `ptz` (bool) — 100 cameras
- `info_point`, `topup_point`: `pos`; `atm`; `charging`: `sockets`; `lockers`: `units`
- `generator`: `kva, fuel_l, feeds` (zone ids); `power_board`: `feeds`
- `fence` (LineString): `length_m` (computed), `fence_type` (perimeter|heras|crowd-barrier|front-of-stage)
- `emergency_exit`, `ambulance_access`, `fire_point`: `extinguishers`
- `helipad`, `level_crossing` (railway, hazard), `bus_bay`: `bays`
Counts should be plausible for ~110k/day (e.g. toilets ~1 unit per 100 people on site, water points, POS for
1,600 F&B staff). Each estimate has `source: estimate`. The perimeter fence follows the OSM venue outline.

### Walking graph
`adjacency: [{a, b, m}]` (unchanged format) is computed from the OSM pedestrian network: snap each zone/sponsor
(and gate assets) to the nearest network node, shortest path in metres. Also emit `walk_graph` (top-level):
`{nodes: [[lon, lat], ...], edges: [[i, j, m], ...], anchors: {entity_id: node_index}}` for asset-level routing.

## People (`data/people/staff.yaml`, generated)

~4,500 people, generated deterministically by `twin/tools/gen_staff.py` (seeded), plus ~50 hand-written key people
kept verbatim at the top (must include `staff:selly`, `staff:ana-pop`; same ids as v1 where possible).
Fields: `id, name, role, department, team, authority[], skills[], languages[], shift[{start,end}], home_zone,
post? (asset id), radio_channel, contact: whatsapp (bool)`. No phone numbers.
- departments align with the frontend's ids: `d-sec, d-med, d-tech, d-prod, d-fnb, d-fac` plus `d-vol` (volunteers),
  `d-ops` (coordination), `d-art` (artist relations).
- roles: medic, paramedic, asistent-medical, paza, logistica, tehnic, productie, curatenie, vanzari (F&B vendor
  staff: not dispatchable, empty authority), voluntar-info, coordonator, artist-relations, parcare, transport.
- incident categories (unchanged): medical, security, crowd, fire, technical, lost-person, info, other.
- shifts: realistic 8-10 h blocks over the 5 days, staggered (day / evening / night), not everyone every day.
- Medics/security are posted at medical points, security posts, gates and stage fronts.

## Calendar, lineup, scenarios

- `data/scenarios/lineup.yaml`: 5 days x 5 stages (main-stage, arena, essence-stage, hype-stage, beach-stage).
  Real announced 2027 names may be used for headliners (Lil Uzi Vert, Yeat, Swae Lee, Trippie Redd, Ken Carson),
  fillers fictional; all slot times are `source: estimate`. Saturday 2027-07-10 main-stage headliner 18:30Z-20:00Z.
- `data/scenarios/attendance-baseline.json`: twin-owned placeholder `attendance.forecast` envelope at real scale
  (5 days, ~95-140k/day, Saturday highest) used by `make seed` until models publishes. The models-owned example in
  `contracts/examples/` stays untouched.
- `data/scenarios/saturday-headliner.yaml`: same format, new zone ids, real scale, incident at 19:10Z near the left
  barrier of zone:main-stage; medics near main stage available before it.

## Twin dynamics using the detail

- Flow: capacities and stage attraction come from the map (area-derived); `zone.forecast.occupancy` payload gains
  optional `density` (p/m²) — twin owns the type.
- New twin type `gate.forecast.queue` (entity `asset:gate-*`): `arrivals_per_hour, capacity_per_hour, queue_people,
  wait_min` hourly per gate per scenario, from the arrival curve split across gates by where people come from
  (parking/bus → north, town/beach → beach gate, camping → camping gate). Display: points.
- Dispatch: distance over `walk_graph`, ETA with walking speed reduced by crowd density along the route
  (Weidmann: v = 1.34 * (1 - exp(-1.913 * (1/ρ - 1/5.4))) m/s, ρ = live density of the zone, capped ≥ 0.3 m/s).
  Candidates gain `eta_min`.
- `GET /entities?kind=asset` works; `/map` serves the full GeoJSON.
