// Low-poly models for the close-up, built from a handful of unit shapes so the
// whole island draws in a few instanced batches. Each piece is a list of parts
// in the piece's own frame: x east, y up, z south, base at y = 0.
import * as THREE from 'three'
import type { Piece, XY, ZoneContents } from './scenery'

export type GeoKey = 'box' | 'cyl' | 'cone4' | 'cone8' | 'hemi' | 'prism' | 'ico' | 'ball' | 'body'

/** A part: one unit shape, scaled and placed in its piece's frame. `glow` parts are unlit (screens, lamps). */
export interface Part {
  /** A unit shape, or `asset:<name>` for a model from the CC0 kits (see assets.ts). */
  geo: GeoKey | `asset:${string}`
  color: string
  glow?: boolean
  m: THREE.Matrix4
}

/** How a piece appears: pops up (buildings), rises with the island (walkways, fence) or steps in (people). */
export type Entrance = 'pop' | 'rise' | 'people'

export interface Model {
  x: number
  z: number
  rot: number
  parts: Part[]
  entrance: Entrance
  /** What the piece is (stage, truck, tent… ground, person), so a look can colour it by category. */
  kind: string
  /** 0 at the island's middle, 1 at its edge: the pop-up wave runs outwards. */
  delay: number
}

// ---------- unit shapes: base at y = 0, 1 × 1 × 1 ----------

function unitize(g: THREE.BufferGeometry) {
  g.computeBoundingBox()
  const b = g.boundingBox!
  const size = new THREE.Vector3()
  b.getSize(size)
  g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2)
  g.scale(1 / size.x, 1 / size.y, 1 / size.z)
  g.computeVertexNormals()
  return g
}

export function unitGeometries(): Record<GeoKey, THREE.BufferGeometry> {
  const prism = new THREE.CylinderGeometry(1, 1, 1, 3).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2)
  return {
    box: unitize(new THREE.BoxGeometry(1, 1, 1)),
    cyl: unitize(new THREE.CylinderGeometry(0.5, 0.5, 1, 10)),
    cone4: unitize(new THREE.ConeGeometry(0.71, 1, 4).rotateY(Math.PI / 4)),
    cone8: unitize(new THREE.ConeGeometry(0.5, 1, 10)),
    hemi: unitize(new THREE.SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2)),
    prism: unitize(prism.toNonIndexed()),
    ico: unitize(new THREE.IcosahedronGeometry(1, 0)),
    ball: unitize(new THREE.SphereGeometry(1, 10, 8)),
    body: unitize(new THREE.CapsuleGeometry(0.5, 1, 3, 8)),
  }
}

const tmpQ = new THREE.Quaternion()
const up = new THREE.Vector3(0, 1, 0)
function part(geo: Part['geo'], color: string, pos: [number, number, number], size: [number, number, number], rotY = 0, glow = false): Part {
  tmpQ.setFromAxisAngle(up, rotY)
  return { geo, color, glow, m: new THREE.Matrix4().compose(new THREE.Vector3(...pos), tmpQ.clone(), new THREE.Vector3(...size)) }
}

const INK = '#1D2433'
const STEEL = '#8A90A0'
const CANVAS = '#F3EFE6'

// ---------- pieces ----------

function stage(w: number, d: number, h: number): Part[] {
  const p: Part[] = [
    part('box', '#4A5470', [0, 0, 0], [w, 3, d]), // deck
    part('box', '#2B3349', [0, 0, d / 2 - 0.5], [w, 3, 1]), // deck lip
    part('box', '#343E57', [0, 3, -d / 2 + 1], [w, h - 3, 2]), // back wall
    part('box', '#2B3349', [0, h, 0], [w * 1.1, 1.8, d * 1.1]), // roof
  ]
  // truss columns
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(part('box', STEEL, [(sx * w) / 2, 0, (sz * d) / 2], [1.4, h, 1.4]))
  // main LED wall and side screens
  p.push(part('box', '#8FD8EC', [0, h * 0.3, -d / 2 + 2.3], [w * 0.56, h * 0.48, 0.4], 0, true))
  for (const sx of [-1, 1]) {
    p.push(part('box', '#343E57', [sx * (w / 2 + w * 0.12), 0, d * 0.15], [1, h * 0.36, 1]))
    p.push(part('box', '#8FD8EC', [sx * (w / 2 + w * 0.12), h * 0.36, d * 0.15], [w * 0.15, h * 0.4, 0.5], 0, true))
  }
  // hanging line arrays
  for (const sx of [-1, 1]) for (let i = 0; i < 5; i++) p.push(part('box', INK, [sx * w * 0.44, h * 0.92 - i * 1.9, d / 2 - 1.2], [2.6, 1.7, 2.6], sx * 0.12))
  // lamps under the roof edge
  for (let i = 0; i < 7; i++) p.push(part('box', '#FFE3AA', [-w * 0.42 + (i * w * 0.84) / 6, h - 1.2, d / 2 - 0.6], [1.6, 1, 1.6], 0, true))
  return p
}

function tower(h: number): Part[] {
  return [
    part('box', '#6D7A91', [0, 0, 0], [1.6, h, 1.6]),
    part('box', '#3D4763', [0, h, 0], [4.5, 3, 2.6]),
    ...[-1.3, 0, 1.3].map((x) => part('box', '#FFE3AA', [x, h + 0.9, 1.35], [1, 1, 0.3], 0, true)),
  ]
}

function foh(): Part[] {
  const p = [part('box', STEEL, [0, 0, 0], [11, 1, 8]), part('box', INK, [0, 1, 0.5], [7, 2.2, 3]), part('cone4', CANVAS, [0, 6, 0], [12, 3, 9])]
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(part('box', STEEL, [sx * 5.2, 0, sz * 3.6], [0.4, 6, 0.4]))
  return p
}

function barrier(len: number): Part[] {
  const p = [part('box', '#C3C7CF', [0, 0.3, 0], [len, 2.2, 0.5])]
  for (let x = -len / 2; x <= len / 2; x += 6) p.push(part('box', '#9AA0AB', [x, 0, 0.6], [0.6, 0.4, 2]))
  return p
}

function truck(color: string): Part[] {
  return [
    ...[-3.6, 3.2].flatMap((x) => [-2.3, 2.3].map((z) => part('cyl', INK, [x, 0, z], [1.7, 1.7, 0.7]))),
    part('box', color, [-1.2, 1.1, 0], [10, 5.6, 5.2]),
    part('box', CANVAS, [5.4, 1.1, 0], [3.6, 4.4, 5]),
    part('box', '#A9B9CC', [7.25, 3.2, 0], [0.2, 1.7, 4.2]),
    part('box', '#2B3349', [-1.2, 3.4, 2.65], [6.2, 1.8, 0.2]),
    part('box', shadeHex(color, 1.15), [-1.2, 6.2, 3.6], [7, 0.35, 2.4]),
  ]
}

function stall(color: string): Part[] {
  const p = [part('box', '#B48A5A', [0, 0, 1], [8, 3.2, 3])]
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(part('box', '#8A6A48', [sx * 3.8, 0, sz * 2.6], [0.4, 6.4, 0.4]))
  p.push(part('cone4', color, [0, 6.4, 0], [9.6, 2.8, 7]))
  return p
}

function marquee(w: number, d: number, color: string): Part[] {
  return [part('box', CANVAS, [0, 0, 0], [w, 5, d]), part('cone4', color, [0, 5, 0], [w * 1.06, w * 0.3, d * 1.06]), part('box', '#2B3349', [0, 0, d / 2], [3.2, 3.8, 0.25])]
}

function dome(r: number, color: string): Part[] {
  return [part('hemi', color, [0, 0, 0], [r * 2, r * 1.25, r * 2]), part('box', shadeHex(color, 0.6), [0, 0, r * 0.95], [1.6, 2, 0.3])]
}

function ridge(s: number, color: string): Part[] {
  return [part('prism', color, [0, 0, 0], [s, s * 0.6, s * 0.75])]
}

function car(color: string): Part[] {
  return [part('box', color, [0, 0.7, 0], [5, 2.2, 9]), part('box', '#A9B9CC', [0, 2.9, 0.3], [4.3, 1.9, 4.8]), part('box', color, [0, 4.7, 0.3], [4.3, 0.3, 4.4])]
}

function container(color: string): Part[] {
  const p = [part('box', color, [0, 0, 0], [12, 5.2, 5])]
  for (const x of [-3, 0, 3]) p.push(part('box', shadeHex(color, 0.85), [x, 0, 0], [0.35, 5.3, 5.15]))
  p.push(part('box', shadeHex(color, 0.7), [6.05, 0.2, 0], [0.25, 4.8, 4.6]))
  return p
}

function umbrella(color: string): Part[] {
  return [part('cyl', '#6B6253', [0, 0, 0], [0.45, 9, 0.45]), part('cone8', color, [0, 7.6, 0], [10, 2.6, 10])]
}

function lounger(): Part[] {
  return [part('box', CANVAS, [0, 0.4, 0.4], [2.4, 0.7, 4.8]), part('box', CANVAS, [0, 0.4, -2.3], [2.4, 2.2, 0.5])]
}

function gate(w: number): Part[] {
  const p = [part('box', '#3D4763', [-w / 2, 0, 0], [2.6, 15, 2.6]), part('box', '#3D4763', [w / 2, 0, 0], [2.6, 15, 2.6]), part('box', '#4FA3A5', [0, 12.6, 0], [w + 2.6, 3.6, 1])]
  for (let i = 0; i < 4; i++) p.push(part('box', STEEL, [-w * 0.3 + (i * w * 0.6) / 3, 0, 0], [1.2, 2.6, 3]))
  for (const z of [6, 10]) p.push(part('box', '#C3C7CF', [0, 0.3, z], [w * 0.8, 2, 0.4]))
  return p
}

function tree(s: number, color: string): Part[] {
  return [
    part('cyl', '#7A6A55', [0, 0, 0], [0.9, s * 0.9, 0.9]),
    part('ico', color, [0, s * 0.55, 0], [s * 1.45, s * 1.55, s * 1.45]),
    part('ico', shadeHex(color, 1.12), [s * 0.25, s * 1.15, -s * 0.15], [s * 0.85, s * 0.9, s * 0.85]),
  ]
}

export function shadeHex(hex: string, f: number) {
  const c = new THREE.Color(hex).multiplyScalar(f)
  return `#${c.getHexString()}`
}

// No sedan or taxi: they come red and orange, the signal's hues.
const CAR_MODELS = ['suv', 'suv-luxury', 'hatchback-sports']
const TENT_MODELS = ['tent_detailedClosed', 'tent_smallClosed', 'tent_detailedOpen', 'tent_smallOpen']
const TREE_MODELS = ['tree_oak', 'tree_default', 'tree_fat', 'tree_detailed', 'tree_simple', 'tree_cone']
const PALM_MODELS = ['tree_palmTall', 'tree_palmBend', 'tree_palmShort']
const PEOPLE_MODELS = ['character-female-a', 'character-female-b', 'character-female-c', 'character-female-d', 'character-female-e', 'character-female-f', 'character-male-a', 'character-male-b', 'character-male-c', 'character-male-d', 'character-male-e', 'character-male-f', 'character-male-g']
const pickBy = (list: string[], seed: string) => {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0
  return list[Math.abs(h) % list.length]
}
/** A kit model standing on the piece's spot, `h` units tall. */
const asset = (name: string, h: number, color = '#FFFFFF', rotY = 0): Part => part(`asset:${name}`, color, [0, 0, 0], [h, h, h], rotY)

/** The piece as kit models, where the kits have one; null falls back to the drawn shapes. */
function assetParts(p: Piece, has: (n: string) => boolean): Part[] | null {
  const seed = `${p.t}${p.x.toFixed(1)}${p.y.toFixed(1)}`
  switch (p.t) {
    case 'prop':
      return has(p.name) ? [asset(p.name, p.h, p.color)] : []
    case 'car': {
      const n = pickBy(CAR_MODELS, seed)
      return has(n) ? [asset(n, 4)] : null
    }
    case 'truck': {
      // A van or a delivery truck turned side-on, with a coloured awning over its serving hatch.
      const n = pickBy(['van', 'delivery', 'van'], seed)
      if (!has(n)) return null
      return [asset(n, 6.6, '#FFFFFF', Math.PI / 2), part('box', shadeHex(p.color, 1.1), [0, 5.2, 4.2], [8, 0.35, 2.6]), part('box', p.color, [0, 0, 5.4], [8.4, 0.25, 0.25])]
    }
    case 'dome':
    case 'ridge': {
      const n = pickBy(TENT_MODELS, seed)
      return has(n) ? [asset(n, p.t === 'dome' ? 5.6 : 6.4, p.color)] : null
    }
    case 'tree': {
      const n = pickBy(p.palm ? PALM_MODELS : TREE_MODELS, seed)
      return has(n) ? [asset(n, p.s * (p.palm ? 2.8 : 2.3))] : null
    }
    default:
      return null
  }
}

function pieceParts(p: Piece): Part[] {
  switch (p.t) {
    case 'prop':
      return []
    case 'stage':
      return stage(p.w, p.d, p.h)
    case 'tower':
      return tower(p.h)
    case 'foh':
      return foh()
    case 'barrier':
      return barrier(p.len)
    case 'truck':
      return truck(p.color)
    case 'stall':
      return stall(p.color)
    case 'marquee':
      return marquee(p.w, p.d, p.color)
    case 'dome':
      return dome(p.r, p.color)
    case 'ridge':
      return ridge(p.s, p.color)
    case 'car':
      return car(p.color)
    case 'container':
      return container(p.color)
    case 'umbrella':
      return umbrella(p.color)
    case 'lounger':
      return lounger()
    case 'gate':
      return gate(p.w)
    case 'tree':
      return tree(p.s, p.color)
  }
}

/** Everything on one island, as models ready for batching. */
export function islandModels(c: ZoneContents, center: { x: number; y: number }, radius: number, has: ((name: string) => boolean) | null = null): Model[] {
  const delay = (x: number, y: number) => Math.min(1, Math.hypot(x - center.x, y - center.y) / Math.max(1, radius))
  const out: Model[] = c.pieces.map((p) => ({ x: p.x, z: p.y, rot: 'rot' in p ? p.rot : 0, parts: (has && assetParts(p, has)) || pieceParts(p), entrance: 'pop' as const, kind: p.t, delay: delay(p.x, p.y) }))

  // Walkways and fence rise with the island.
  const ground: Part[] = []
  for (const [a, b] of c.walks) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 2) continue
    const rot = -Math.atan2(b[1] - a[1], b[0] - a[0])
    ground.push(part('box', '#EAE3D3', [(a[0] + b[0]) / 2 - center.x, 0, (a[1] + b[1]) / 2 - center.y], [len + 5, 0.14, 6], rot))
  }
  const fence = c.fence
  const nearWalk = (x: number, y: number) => c.walks.some(([a, b]) => {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)) < 5
  })
  for (let i = 0; i < fence.length; i++) {
    const a: XY = fence[i]
    const b: XY = fence[(i + 1) % fence.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(1, Math.round(len / 5))
    const rot = -Math.atan2(b[1] - a[1], b[0] - a[0])
    for (let k = 0; k < n; k++) {
      const x = a[0] + ((b[0] - a[0]) * (k + 0.5)) / n
      const y = a[1] + ((b[1] - a[1]) * (k + 0.5)) / n
      if (nearWalk(x, y)) continue
      const px = a[0] + ((b[0] - a[0]) * k) / n - center.x
      const py = a[1] + ((b[1] - a[1]) * k) / n - center.y
      ground.push(part('box', '#7B8498', [px, 0, py], [0.35, 2.8, 0.35]))
      ground.push(part('box', '#9AA2B3', [x - center.x, 2.3, y - center.y], [len / n, 0.25, 0.2], rot))
      ground.push(part('box', '#9AA2B3', [x - center.x, 1.1, y - center.y], [len / n, 0.25, 0.2], rot))
    }
  }
  out.push({ x: center.x, z: center.y, rot: 0, parts: ground, entrance: 'rise', kind: 'ground', delay: 0 })

  // People: a body and a head each.
  for (const q of c.crowd) {
    const who = pickBy(PEOPLE_MODELS, `${q.x.toFixed(2)}${q.y.toFixed(2)}`)
    out.push({
      x: q.x,
      z: q.y,
      rot: q.face,
      parts: has?.(who) ? [asset(who, 4.4 * q.h)] : [part('body', q.shirt, [0, 0, 0], [1.7, 3.1 * q.h, 1.45]), part('ball', q.skin, [0, 2.95 * q.h, 0], [1.15, 1.2, 1.15])],
      entrance: 'people',
      kind: 'person',
      delay: delay(q.x, q.y),
    })
  }
  return out
}
