// The official map as data (GET /twin/map/basemap, ported from the Nibiru prototypes): surfaces, building
// footprints, 3D props, and the seeded procedural scenery around them (sea, roads, parked cars, tents,
// buses, tree clumps). Pure geometry in plan metres; Basemap.tsx draws it as SVG, venue3d.ts as meshes,
// so the two views place every car and tree in the same spot.
import type { Basemap as BasemapGeo } from './api'
import type { World, XY } from './world'

export interface BBox {
  x0: number
  x1: number
  y0: number
  y1: number
}
export type BKind = 'stage' | 'wheel' | 'court_p' | 'court_b' | 'skate' | 'fence' | 'track' | 'park' | 'bus' | 'camp' | 'med' | 'bar' | 'util' | 'gate' | 'spons' | 'food'
export interface BaseBld {
  name: string
  kind: BKind
  /** metres */
  h: number
  /** N / E / S / W: the way a stage looks */
  face?: string
  ring: XY[]
  bb: BBox
  c: XY
  area: number
}
export interface BaseProp {
  type: string
  color?: string
  /** metres */
  h: number
  xy: XY
}
export interface BaseMap {
  surf: { type: string; ring: XY[] }[]
  /** biggest first */
  bld: BaseBld[]
  prop: BaseProp[]
  bounds: BBox
  rail: { ring: XY[]; line: XY[] } | null
  /** road and shore lines, sand between the street and the sea; null when the zones to hang them on are missing */
  coast: { dn39: XY[]; costin: XY[]; shore: XY[]; sand: XY[]; waves: XY[][]; ang: number } | null
  /** top-left corner of a 3 x 6.4 m car; c indexes CAR_COLORS */
  cars: { x: number; y: number; c: number }[]
  /** top-left corner of a 5.2 x 6.8 m tent; c indexes TENT_COLORS */
  tents: { x: number; y: number; c: number }[]
  heli: XY
  buses: BBox | null
  levelCrossing?: XY
  /** tree crowns (shadow and canopy), clumps and official props alike */
  trees: [number, number, number][]
  /** the lighter second crown on top of a tree */
  treesHi: [number, number, number][]
  /** ground captions: small ones follow a road */
  labels: { text: string; xy: XY; rot: number; small: boolean }[]
  /** letters on the stages and the big lawns */
  badges: { id: string; letter: string; xy: XY; name: string }[]
}

export const CAR_COLORS = ['#F8A8D2', '#FFFFFF', '#CFCBC7', '#E0157A']
export const TENT_COLORS = ['#F06EB6', '#E9CFA9', '#F7F0E4', '#E0157A']
export const LETTERS: Record<string, string> = {
  'zone:main-stage': 'A',
  'zone:arena': 'B',
  'zone:essence-stage': 'C',
  'zone:hype-stage': 'D',
  'zone:beach-stage': 'E',
  'zone:fun-park': 'F',
  'zone:golden-circle': 'G',
  'zone:vip-main': 'V',
}

// ---------- small geometry kit ----------
const rng = (s: number) => () => {
  s = (s + 0x6d2b79f5) >>> 0
  let t = s
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
export const inPoly = (ring: XY[], x: number, y: number) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
const inside = (ring: XY[], x: number, y: number, m = 0) => inPoly(ring, x, y) && (!m || ([[m, 0], [-m, 0], [0, m], [0, -m]] as XY[]).every(([a, b]) => inPoly(ring, x + a, y + b)))
export const bbox = (ring: XY[]): BBox => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const [x, y] of ring) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return { x0, x1, y0, y1 }
}
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])
const mid = (ring: XY[]): XY => ring.reduce<XY>((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0])
export const densify = (pts: XY[], step: number): XY[] => {
  const o: XY[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const n = Math.max(1, Math.round(dist(pts[i - 1], pts[i]) / step))
    for (let k = 1; k <= n; k++) o.push([pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n])
  }
  return o
}
/** Left-of-travel offset (plan coords): for a northbound line, +d is west. */
export const offset = (pts: XY[], d: number, wob = 0, ph = 0): XY[] =>
  pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const dd = d + wob * Math.sin(i * 0.55 + ph)
    return [p[0] + ((b[1] - a[1]) / L) * dd, p[1] - ((b[0] - a[0]) / L) * dd]
  })
const signed = (line: XY[], p: XY) => {
  let best: [number, number] = [1e9, 0]
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]
    const b = line[i]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const L2 = dx * dx + dy * dy || 1
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
    const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
    if (d < best[0]) best = [d, Math.sign(dy * (p[0] - a[0]) - dx * (p[1] - a[1]))]
  }
  return best[0] * best[1]
}

const kindOf = (name: string, model?: string): BKind => {
  if (model === 'stage' || model === 'wheel' || model === 'court_p' || model === 'court_b' || model === 'skate' || model === 'track') return model
  if (model === 'perimeter') return 'fence'
  if (model === 'dedicat') return /Parking/.test(name) ? 'park' : 'bus'
  if (name === 'Camping') return 'camp'
  if (/^(Medical|Cort Medical)/.test(name)) return 'med'
  if (/^(BAR|Cocktail|Ursus Beer|Tuborg)/i.test(name)) return 'bar'
  if (/^(WC|Top-up|Tehnic|Depozitare|Backstage|Birou|Receptie|Help|Vending|MAI\b)/.test(name)) return 'util'
  if (/^Poarta/.test(name)) return 'gate'
  if (/Tower|LIDL|Hype|Fly Tower|Ultra VIP|Theater|Essence|The Fool|Red ?Bull|Ursus|Jagermeister|Enterprise|Kamalion|Colours|Rebound|House of|Mina|Hook|Ring Toss|Pendul|Love Beach|Blockbuster|Lobster|Sound Waves/i.test(name)) return 'spons'
  return 'food'
}

/** Principal-axis centreline of the railway polygon (north end last), for sleepers and rails. */
function railLine(ring: XY[]): XY[] {
  const c = mid(ring)
  let sxx = 0, sxy = 0, syy = 0
  for (const p of ring) {
    sxx += (p[0] - c[0]) ** 2
    sxy += (p[0] - c[0]) * (p[1] - c[1])
    syy += (p[1] - c[1]) ** 2
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const u = [Math.cos(th), Math.sin(th)]
  const nb = 36
  const tt = ring.map((p) => (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1])
  const t0 = Math.min(...tt)
  const t1 = Math.max(...tt)
  const bins: XY[][] = Array.from({ length: nb }, () => [])
  ring.forEach((p, i) => bins[Math.min(nb - 1, Math.floor(((tt[i] - t0) / (t1 - t0)) * nb))].push(p))
  const cl = bins.filter((b) => b.length).map((b) => mid(b)).sort((a, b) => b[1] - a[1])
  return densify(cl, 30)
}

export function buildBase(world: World, geo: BasemapGeo, P: (ll: [number, number]) => XY): BaseMap | null {
  const surf: BaseMap['surf'] = []
  const blds: { p: Record<string, unknown>; ring: XY[] }[] = []
  const prop: BaseProp[] = []
  for (const f of geo.features ?? []) {
    const p = f.properties ?? {}
    const g = f.geometry
    try {
      if (g.type === 'Point') {
        const xy = P(g.coordinates as [number, number])
        if (Number.isFinite(xy[0] + xy[1])) prop.push({ type: String(p.type ?? ''), color: p.color ? String(p.color) : undefined, h: Number(p.height_m ?? 2), xy })
        continue
      }
      const ring = (g.coordinates as [number, number][][])[0].map(P)
      if (ring.length < 3 || ring.some((q) => !Number.isFinite(q[0] + q[1]))) continue
      if (p.kind === 'surface') surf.push({ type: String(p.type ?? ''), ring })
      else blds.push({ p, ring })
    } catch {
      /* malformed geometry: skip it */
    }
  }
  if (!blds.length) return null

  const bld: BaseBld[] = blds
    .map(({ p, ring }) => {
      const bb = bbox(ring)
      const name = String(p.name ?? '')
      return { name, kind: kindOf(name, p.model ? String(p.model) : undefined), h: Number(p.height_m ?? 3), face: p.face ? String(p.face) : undefined, ring, bb, c: [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2] as XY, area: (bb.x1 - bb.x0) * (bb.y1 - bb.y0) }
    })
    .sort((a, b) => b.area - a.area)
  const pts = [...bld.flatMap((b) => b.ring), ...prop.map((p) => p.xy)]
  const bounds = { x0: Math.min(...pts.map((p) => p[0])) - 30, x1: Math.max(...pts.map((p) => p[0])) + 30, y0: Math.min(...pts.map((p) => p[1])) - 30, y1: Math.max(...pts.map((p) => p[1])) + 110 }

  const sine = surf.find((s) => s.type === 'sine')
  const rail = sine ? { ring: sine.ring, line: railLine(sine.ring) } : null

  const Z = world.zoneById
  const asset = (id: string) => world.assets.find((a) => a.id === id)?.at
  const R = rng(2027)
  const byName = (re: RegExp) => bld.filter((b) => re.test(b.name))
  const parkRings = byName(/^Parking/).map((b) => b.ring)
  const zPark = Z['zone:parking']
  const pks = parkRings.length ? parkRings : zPark ? [zPark.ring] : []
  const busRing = byName(/^Bus Stop/)[0]?.ring ?? Z['zone:bus-terminal']?.ring
  const campRing = bld.find((b) => b.name === 'Camping')?.ring ?? Z['zone:camping']?.ring
  const pb = zPark ? bbox(zPark.ring) : null
  const heli: XY = asset('asset:helipad') ?? (pb ? [pb.x0 + 110, pb.y1 - 60] : [0, 0])

  // sea, sand and the two streets hang off the railway line and the beach / parking zones
  let coast: BaseMap['coast'] = null
  const railD = world.context.rail && world.context.rail.length > 1 ? densify([...world.context.rail].sort((a, b) => b[1] - a[1]), 40) : null
  if (railD && zPark && Z['zone:beach']) {
    const dnD = Math.max(...zPark.ring.map((p) => signed(railD, p))) + 38
    const beach = Z['zone:beach'].ring
    const costD = Math.min(...beach.map((p) => -signed(railD, p))) - 4
    const seaD = Math.max(...beach.map((p) => -signed(railD, p))) + 55 // pulled in so the sea reads next to the venue
    const dn39 = offset(railD, dnD)
    const costin = offset(railD, -costD)
    const shore = offset(railD, -seaD, 7, 1)
    coast = {
      dn39,
      costin,
      shore,
      sand: [...costin, ...[...shore].reverse()],
      waves: [30, 58, 95, 140].map((d, i) => offset(shore, -d, 9, i * 2)),
      ang: (Math.atan2(railD.at(-1)![1] - railD[0][1], railD.at(-1)![0] - railD[0][0]) * 180) / Math.PI,
    }
  }

  // parked cars: rows in the official parking lots, around the heliport and the bus bays
  const cars: BaseMap['cars'] = []
  for (const ring of pks) {
    const b = bbox(ring)
    for (let y = b.y0 + 12; y < b.y1; y += 30)
      for (const dy of [0, 8.5])
        for (let x = b.x0 + 6; x < b.x1; x += 5.4) {
          if (!inside(ring, x, y + dy, 5) || dist(heli, [x, y + dy]) < 30 || (busRing && inPoly(busRing, x, y + dy)) || R() > 0.5) continue
          cars.push({ x, y: y + dy, c: Math.floor(R() * R() * 4) })
        }
  }
  const buses = busRing ? bbox(busRing) : null

  // tents in the camping lot: a grid with aisles
  const tents: BaseMap['tents'] = []
  if (campRing) {
    const b = bbox(campRing)
    for (let r = 0, y = b.y0 + 12; y < b.y1 - 6; y += 10.5, r++) {
      if (r % 4 === 3) continue
      for (let x = b.x0 + 8; x < b.x1; x += 7.6) {
        if (!inside(campRing, x, y, 7) || R() > 0.88) continue
        tents.push({ x, y, c: (r % 2 + (R() > 0.7 ? 1 : 0)) % 2 ? Math.floor(R() * 4) : r % 2 })
      }
    }
  }

  // trees: clumps along the parking, bus and camping edges; the official trees on top
  const fp = Z['zone:fun-park']?.ring
  const NOTREE = ['stage', 'food', 'bar', 'plaza', 'gate', 'backstage', 'medical', 'vip', 'parking', 'transport', 'camping', 'beach', 'sponsor']
  const noTree = world.zones.filter((z) => NOTREE.includes(z.kind))
  const gates = world.assets.filter((a) => a.assetKind === 'gate' && !(fp && inPoly(fp, a.at[0], a.at[1]))).map((a) => a.at)
  const treeOk = (x: number, y: number) => !noTree.some((z) => inPoly(z.ring, x, y)) && !gates.some((g) => dist(g, [x, y]) < 24)
  const trees: BaseMap['trees'] = []
  const treesHi: BaseMap['treesHi'] = []
  const clump = (x: number, y: number) => {
    const n = 3 + Math.floor(R() * 3)
    for (let i = 0; i < n; i++) {
      const r = (2.6 + R() * 2.6) * 1.25
      const cx = x + (R() - 0.5) * 9 * 1.25
      const cy = y + (R() - 0.5) * 9 * 1.25
      trees.push([cx, cy, r])
      treesHi.push([cx - 0.8, cy - 1.1, r * 0.62])
    }
  }
  const edge = (ring: XY[], off: number, step: number, p: number, test = treeOk) => {
    const c = mid(ring)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const len = dist(a, b)
      const nx = (b[1] - a[1]) / (len || 1)
      const ny = -(b[0] - a[0]) / (len || 1)
      const s = ((a[0] + b[0]) / 2 - c[0]) * nx + ((a[1] + b[1]) / 2 - c[1]) * ny > 0 ? 1 : -1
      for (let u = 0; u < len; u += step * (0.7 + R() * 0.6)) {
        const x = a[0] + ((b[0] - a[0]) * u) / len + nx * s * off
        const y = a[1] + ((b[1] - a[1]) * u) / len + ny * s * off
        if (R() < p && test(x, y)) clump(x, y)
      }
    }
  }
  for (const r of pks) edge(r, 5, 8, 0.7)
  const busZone = Z['zone:bus-terminal']?.ring
  if (busZone) edge(busZone, 5, 9, 0.6, (x, y) => treeOk(x, y) && dist([x, y], heli) > 28)
  if (campRing) edge(campRing, 6, 11, 0.5)
  for (const q of prop) {
    if (q.type === 'tree') trees.push([q.xy[0], q.xy[1], q.h * 2.2])
    else if (q.type === 'tree2') treesHi.push([q.xy[0] - 0.8, q.xy[1] - 1.1, q.h * 2.2 * 0.62])
  }

  // captions on the ground
  const oc = (re: RegExp): XY | undefined => byName(re)[0]?.c
  const labels: BaseMap['labels'] = []
  const cL = oc(/^Camping$/) ?? Z['zone:camping']?.center
  const pL = oc(/^Parking/) ?? (Z['zone:parking'] && ([Z['zone:parking'].center[0] - 40, Z['zone:parking'].center[1] - 30] as XY))
  const bL = oc(/^Bus Stop/) ?? Z['zone:bus-terminal']?.center
  if (cL) labels.push({ text: 'CAMPING', xy: [cL[0], cL[1] - 22], rot: 0, small: false })
  if (pL) labels.push({ text: 'PARCARE', xy: pL, rot: 0, small: false })
  if (pb) labels.push({ text: 'HELIPORT', xy: [heli[0], heli[1] + 52], rot: 0, small: false })
  if (bL) labels.push({ text: 'STAȚIE\nAUTOBUZ', xy: bL, rot: 0, small: false })
  if (coast) {
    const at = (l: XY[], f: number) => l[Math.floor((l.length - 1) * f)]
    labels.push({ text: 'DN 39', xy: at(coast.dn39, 0.52), rot: coast.ang, small: true }, { text: 'STR. EMIL COSTINESCU', xy: at(coast.costin, 0.66), rot: coast.ang, small: true }, { text: 'MAREA NEAGRĂ', xy: at(offset(coast.shore, -70), 0.55), rot: coast.ang, small: true })
  }

  // letter badges: on the official stage inside the zone, else the zone's middle; nudged apart
  const stages = bld.filter((b) => b.kind === 'stage')
  const badges: BaseMap['badges'] = []
  const placed: XY[] = []
  for (const [id, letter] of Object.entries(LETTERS)) {
    const z = Z[id]
    if (!z) continue
    const s = stages.find((b) => inPoly(z.ring, b.c[0], b.c[1]))
    let p: XY = s ? s.c : z.center
    for (let t = 0; t < 6 && placed.some((q) => dist(q, p) < 26); t++) p = [p[0] + 22, p[1] + 22]
    placed.push(p)
    badges.push({ id, letter, xy: p, name: z.name })
  }

  return { surf, bld, prop, bounds, rail, coast, cars, tents, heli, buses, levelCrossing: asset('asset:level-crossing'), trees, treesHi, labels, badges }
}
