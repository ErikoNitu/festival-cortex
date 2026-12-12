// What stands on a zone's island in the close-up: the stage rig, food trucks,
// market stalls, marquees, tents, cars, containers, gates, beach loungers,
// trees, fencing, walkways and the crowd. Generated from the zone's kind,
// shape, places, the site's paths and the zone's occupancy. Pure data:
// Zone3D turns it into instanced meshes.
import type { Point, Zone } from '../../api'

export type XY = [number, number]

// ---------- base palette (look.ts recolours each kind of piece) ----------

export const ROOFS = ['#4FA3A5', '#8C7BC4', '#E1C35E', '#6FA8DC', '#7CC4A4', '#C58FB8']
export const CARS = ['#EEEAE2', '#6D7A91', '#B7C3D6', '#3D4763', '#D8C7A0', '#9BB5A0']
export const CONTAINERS = ['#6D7A91', '#8EA3B8', '#A3B09A', '#B9A27E', '#7E93A8']
export const SHIRTS = ['#3D4763', '#6D7A91', '#8C7BC4', '#4FA3A5', '#E1C35E', '#EEEAE2', '#C58FB8', '#7CC4A4', '#1D2433']
export const SKIN = ['#F1D3B8', '#E2B793', '#C99872', '#A87754', '#7D5A40']
export const CANOPY = ['#6E9F5C', '#7FAE6A', '#5E8F50', '#8DBB74']

// ---------- geometry helpers ----------

export function inside([x, y]: XY, poly: XY[]) {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}
const insideBy = (p: XY, poly: XY[], m: number) => [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m], [m * 0.7, m * 0.7], [-m * 0.7, -m * 0.7], [m * 0.7, -m * 0.7], [-m * 0.7, m * 0.7]].every(([dx, dy]) => inside([p[0] + dx, p[1] + dy], poly))

export function bbox(poly: XY[]) {
  const xs = poly.map((p) => p[0])
  const ys = poly.map((p) => p[1])
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}

export function centroid(poly: XY[]) {
  return { x: poly.reduce((s, p) => s + p[0], 0) / poly.length, y: poly.reduce((s, p) => s + p[1], 0) / poly.length }
}

export function rng(seed: string) {
  let h = 2166136261
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function distToSegment([x, y]: XY, [ax, ay]: XY, [bx, by]: XY) {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy))
}

/** Shrink a polygon towards its centroid by `by` ground units (good enough for the convex-ish zones). */
export function inset(poly: XY[], by: number): XY[] {
  const c = centroid(poly)
  return poly.map(([x, y]) => {
    const d = Math.hypot(x - c.x, y - c.y) || 1
    const k = Math.max(0, (d - by) / d)
    return [c.x + (x - c.x) * k, c.y + (y - c.y) * k]
  })
}

// ---------- zone contents ----------

/** One thing standing on the island. Ground units: x east, y south; rot in radians about the vertical. */
/** Most people one island shows (a full camping would otherwise ask for several thousand). */
const MAX_CROWD = 1100

export type Piece =
  | { t: 'stage'; x: number; y: number; w: number; d: number; h: number; rot: number }
  | { t: 'tower'; x: number; y: number; h: number }
  | { t: 'foh'; x: number; y: number; rot: number }
  | { t: 'barrier'; x: number; y: number; len: number; rot: number }
  | { t: 'truck'; x: number; y: number; rot: number; color: string }
  | { t: 'stall'; x: number; y: number; rot: number; color: string }
  | { t: 'marquee'; x: number; y: number; w: number; d: number; color: string }
  | { t: 'dome'; x: number; y: number; r: number; color: string }
  | { t: 'ridge'; x: number; y: number; s: number; rot: number; color: string }
  | { t: 'car'; x: number; y: number; rot: number; color: string }
  | { t: 'container'; x: number; y: number; rot: number; color: string }
  | { t: 'umbrella'; x: number; y: number; color: string }
  | { t: 'lounger'; x: number; y: number; rot: number }
  | { t: 'gate'; x: number; y: number; w: number; rot: number }
  | { t: 'tree'; x: number; y: number; s: number; color: string; palm?: boolean }
  /** A model from the CC0 kits, by name (cones, barrels, ambulance, bushes, flowers…). */
  | { t: 'prop'; x: number; y: number; name: string; h: number; rot: number; color?: string }

export interface ZoneContents {
  pieces: Piece[]
  /** Attendees: position, shirt and skin color, height. */
  crowd: { x: number; y: number; shirt: string; skin: string; h: number; face: number }[]
  /** Walkways crossing the island, as straight segments. */
  walks: [XY, XY][]
  /** The fence line, just inside the island's edge. */
  fence: XY[]
}

/** Grid placement inside a zone, keeping clear of its edge, its places and its walkways. */
function grid(poly: XY[], sx: number, sy: number, margin: number, clear: (x: number, y: number) => boolean, make: (x: number, y: number) => Piece | null) {
  const out: Piece[] = []
  const b = bbox(poly)
  for (let y = b.y0 + sy / 2; y < b.y1; y += sy) {
    for (let x = b.x0 + sx / 2 + ((Math.round((y - b.y0) / sy) % 2) * sx) / 3; x < b.x1; x += sx) {
      if (!insideBy([x, y], poly, margin) || !clear(x, y)) continue
      const p = make(x, y)
      if (p) out.push(p)
    }
  }
  return out
}

export function zoneContents(z: Zone, points: Point[], sitePaths: XY[][]): ZoneContents {
  const rand = rng(z.id + z.name)
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]
  const poly = z.polygon as XY[]
  const own = points.filter((p) => p.zoneId === z.id)
  const b = bbox(poly)
  const span = Math.min(b.x1 - b.x0, b.y1 - b.y0)

  // Walkways: the parts of the site's paths that cross this island.
  const walks: [XY, XY][] = []
  for (const path of sitePaths) {
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1]
      const [bx, by] = path[i]
      const len = Math.hypot(bx - ax, by - ay)
      let start: XY | null = null
      let last: XY | null = null
      for (let s = 0; s <= len; s += 3) {
        const p: XY = [ax + ((bx - ax) * s) / len, ay + ((by - ay) * s) / len]
        if (insideBy(p, poly, 2)) {
          if (!start) start = p
          last = p
        } else if (start && last) {
          walks.push([start, last])
          start = last = null
        }
      }
      if (start && last) walks.push([start, last])
    }
  }
  const onWalk = (x: number, y: number, gap: number) => walks.some(([a, c]) => distToSegment([x, y], a, c) < gap)
  const nearPlace = (x: number, y: number, gap: number) => own.some((p) => Math.hypot(p.x - x, p.y - y) < gap)
  const clear = (gap: number) => (x: number, y: number) => !onWalk(x, y, gap) && !nearPlace(x, y, 14)

  let pieces: Piece[] = []
  // The stage faces the middle of its zone; everything that belongs to it is placed along that front.
  let stageBox: { x: number; y: number; w: number; d: number; rot: number } | null = null
  /** A ground point in the stage's frame: u across the stage, v out of its front. */
  const toStage = (x: number, y: number) => {
    const sb = stageBox!
    const dx = x - sb.x
    const dy = y - sb.y
    return { u: dx * Math.cos(sb.rot) - dy * Math.sin(sb.rot), v: dx * Math.sin(sb.rot) + dy * Math.cos(sb.rot) }
  }
  const fromStage = (u: number, v: number): XY => {
    const sb = stageBox!
    return [sb.x + u * Math.cos(sb.rot) + v * Math.sin(sb.rot), sb.y - u * Math.sin(sb.rot) + v * Math.cos(sb.rot)]
  }

  switch (z.kind) {
    case 'stage': {
      const stage = own.find((p) => p.kind === 'stage') ?? { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }
      const w = Math.max(36, Math.min(86, span * 0.5))
      const d = w * 0.42
      const h = w * 0.5
      const mid = centroid(poly)
      const rot = Math.atan2(mid.x - stage.x, mid.y - stage.y)
      stageBox = { x: stage.x, y: stage.y, w, d, rot }
      pieces.push({ t: 'stage', x: stage.x, y: stage.y, w, d, h, rot })
      // crowd barrier, delay towers and the front-of-house tent, pulled in until they stand on the island
      const onIsland = (u: number, v: number, m: number) => {
        for (let k = 1; k >= 0.4; k -= 0.1) {
          const p = fromStage(u * k, v * k)
          if (insideBy(p, poly, m)) return p
        }
        return null
      }
      const bar = onIsland(0, d / 2 + 7, 2)
      if (bar) pieces.push({ t: 'barrier', x: bar[0], y: bar[1], len: w * 1.25, rot })
      for (const u of [-w * 0.55, w * 0.55]) {
        const p = onIsland(u, d * 1.9, 4)
        if (p) pieces.push({ t: 'tower', x: p[0], y: p[1], h: h * 1.05 })
      }
      const fohAt = onIsland(0, d * 3.1, 8)
      if (fohAt) pieces.push({ t: 'foh', x: fohAt[0], y: fohAt[1], rot })
      break
    }
    case 'food':
      pieces = grid(poly, 22, 19, 8, clear(8), (x, y) => {
        const r = rand()
        if (r < 0.45) return { t: 'truck', x, y, rot: rand() < 0.5 ? 0 : Math.PI, color: pick(ROOFS) }
        if (r < 0.85) return { t: 'stall', x, y, rot: 0, color: pick(ROOFS) }
        return null
      })
      break
    case 'commercial':
      pieces = grid(poly, 28, 24, 10, clear(9), (x, y) => (rand() < 0.75 ? { t: 'marquee', x, y, w: 15 + rand() * 5, d: 12 + rand() * 4, color: pick(ROOFS) } : null))
      break
    case 'camping':
      pieces = grid(poly, 14, 12, 5, clear(5), (x, y) => {
        const r = rand()
        if (r < 0.5) return { t: 'dome', x: x + (rand() - 0.5) * 3, y: y + (rand() - 0.5) * 3, r: 3.6 + rand() * 1.4, color: pick(ROOFS) }
        if (r < 0.88) return { t: 'ridge', x: x + (rand() - 0.5) * 3, y, s: 7 + rand() * 2, rot: (rand() - 0.5) * 0.6, color: pick(ROOFS) }
        return null
      })
      break
    case 'parking':
      pieces = grid(poly, 12, 20, 5, clear(6), (x, y) => (rand() < 0.78 ? { t: 'car', x, y, rot: rand() < 0.5 ? 0 : Math.PI, color: pick(CARS) } : null))
      break
    case 'backstage':
      pieces = grid(poly, 24, 15, 7, clear(7), (x, y) => (rand() < 0.8 ? { t: 'container', x, y, rot: rand() < 0.15 ? Math.PI / 2 : 0, color: pick(CONTAINERS) } : null))
      break
    case 'service':
      pieces = grid(poly, 18, 16, 7, clear(6), (x, y) => (rand() < 0.62 ? { t: 'umbrella', x, y, color: pick(ROOFS) } : null))
      pieces.push(...pieces.filter((p) => p.t === 'umbrella').flatMap((p) => [-1, 1].map((s) => ({ t: 'lounger' as const, x: p.x + s * 4.2, y: p.y + 2, rot: 0 }))))
      break
    case 'entrance':
      for (const p of own.filter((q) => q.kind === 'entrance')) pieces.push({ t: 'gate', x: p.x, y: p.y, w: 30, rot: 0 })
      break
  }
  // Places marked on the plan that are gates get a gate wherever they stand.
  if (z.kind !== 'entrance') for (const p of own.filter((q) => q.kind === 'entrance')) pieces.push({ t: 'gate', x: p.x, y: p.y, w: 22, rot: 0 })

  // Trees along the island's edge, where nothing else stands.
  const ring = inset(poly, 7)
  const occupied = (x: number, y: number, gap: number) =>
    pieces.some((p) => Math.hypot(p.x - x, p.y - y) < gap) ||
    (stageBox !== null && ((s) => Math.abs(s.u) < stageBox!.w * 0.7 && s.v > -stageBox!.d && s.v < stageBox!.d * 3.6)(toStage(x, y)))
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[(i + 1) % ring.length]
    const len = Math.hypot(bx - ax, by - ay)
    for (let s = 8; s < len - 4; s += 17 + rand() * 10) {
      const x = ax + ((bx - ax) * s) / len
      const y = ay + ((by - ay) * s) / len
      if (onWalk(x, y, 6) || occupied(x, y, 9) || nearPlace(x, y, 10)) continue
      if (z.kind === 'service' && rand() < 0.6) continue
      pieces.push({ t: 'tree', x, y, s: 5 + rand() * 3.5, color: pick(CANOPY), palm: z.kind === 'service' })
    }
  }

  // Props from the kits: what you would expect to see around each kind of place, and small planting.
  const free = (x: number, y: number, gap: number) => insideBy([x, y], poly, 4) && !occupied(x, y, gap) && !onWalk(x, y, 4)
  const near = (x: number, y: number, dist: number): XY | null => {
    for (let k = 0; k < 10; k++) {
      const a = rand() * Math.PI * 2
      const p: XY = [x + Math.cos(a) * dist, y + Math.sin(a) * dist]
      if (free(p[0], p[1], 8)) return p
    }
    return null
  }
  for (const pt of own) {
    if (pt.kind === 'medical') {
      const at = near(pt.x, pt.y, 14)
      if (at) pieces.push({ t: 'prop', x: at[0], y: at[1], name: 'ambulance', h: 6, rot: rand() * Math.PI * 2 })
    }
    if (pt.kind === 'security') {
      const at = near(pt.x, pt.y, 13)
      if (at) pieces.push({ t: 'prop', x: at[0], y: at[1], name: 'police', h: 4.2, rot: rand() * Math.PI * 2 })
    }
    if (pt.kind === 'info') pieces.push({ t: 'prop', x: pt.x + 5, y: pt.y + 4, name: 'signpost', h: 7, rot: rand() * Math.PI })
    if (pt.kind === 'entrance') for (let k = -2; k <= 2; k++) pieces.push({ t: 'prop', x: pt.x + k * 6, y: pt.y + 9, name: 'cone', h: 2.2, rot: 0 })
  }
  const scatter = (count: number, names: string[], h: [number, number], gap: number) => {
    for (let n = 0, tries = 0; n < count && tries < count * 12; tries++) {
      const x = b.x0 + rand() * (b.x1 - b.x0)
      const y = b.y0 + rand() * (b.y1 - b.y0)
      if (!free(x, y, gap)) continue
      pieces.push({ t: 'prop', x, y, name: pick(names), h: h[0] + rand() * (h[1] - h[0]), rot: rand() * Math.PI * 2 })
      n++
    }
  }
  const lawn = ((b.x1 - b.x0) * (b.y1 - b.y0)) / 2600
  if (z.kind === 'backstage') scatter(Math.round(lawn * 2), ['barrel', 'box-large', 'barrel'], [3, 4.5], 6)
  if (z.kind === 'camping') scatter(Math.max(1, Math.round(lawn * 0.25)), ['campfire_logs'], [2, 2.5], 7)
  if (z.kind === 'service') scatter(Math.round(lawn * 0.8), ['rock_smallA'], [1.4, 2.4], 6)
  if (z.kind === 'stage' || z.kind === 'camping' || z.kind === 'commercial' || z.kind === 'food' || z.kind === 'entrance')
    scatter(Math.round(lawn * (z.kind === 'stage' ? 2.2 : 1.2)), ['plant_bush', 'plant_bushLarge', 'plant_bushSmall', 'flower_purpleA', 'flower_yellowA', 'flower_redA', 'grass_large'], [1.6, 3.4], 5)

  // The crowd: as dense as the zone's measured occupancy (a quiet scatter where it is not measured).
  const area = (b.x1 - b.x0) * (b.y1 - b.y0)
  const fill = z.capacity ? Math.min(1, (z.occupancy ?? 0) / z.capacity) : z.kind === 'parking' || z.kind === 'backstage' ? 0.05 : 0.25
  // Capped: every person is a ~800-triangle model, drawn twice (colour and shadow).
  const want = Math.min(MAX_CROWD, Math.round((area / 24) * fill))
  const crowd: ZoneContents['crowd'] = []
  const blocked = (x: number, y: number) =>
    (stageBox !== null && ((s) => Math.abs(s.u) < stageBox!.w / 2 + 3 && s.v > -stageBox!.d / 2 - 3 && s.v < stageBox!.d / 2 + 6)(toStage(x, y))) ||
    pieces.some((p) => p.t !== 'tower' && p.t !== 'tree' && p.t !== 'barrier' && Math.hypot(p.x - x, p.y - y) < (p.t === 'marquee' ? 10 : 6.5))
  for (let n = 0, tries = 0; n < want && tries < want * 6; tries++) {
    // Stage crowds pack towards the stage front.
    let x = b.x0 + rand() * (b.x1 - b.x0)
    let y = b.y0 + rand() * (b.y1 - b.y0)
    if (stageBox && rand() < 0.65) {
      ;[x, y] = fromStage((rand() - 0.5) * stageBox.w * 2.3, stageBox.d / 2 + 9 + Math.abs(rand() - rand()) * span * 0.8)
    }
    if (!insideBy([x, y], poly, 3) || blocked(x, y)) continue
    // Facing the stage where there is one, else any way.
    const face = stageBox ? Math.atan2(stageBox.x - x, stageBox.y - y) + (rand() - 0.5) * 0.6 : rand() * Math.PI * 2
    crowd.push({ x, y, shirt: pick(SHIRTS), skin: pick(SKIN), h: 0.9 + rand() * 0.22, face })
    n++
  }

  return { pieces, crowd, walks, fence: inset(poly, 1.6) }
}
