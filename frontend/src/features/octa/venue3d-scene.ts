// The venue in 3D (Octa map, "3D"): the real ground (Costinești from OSM: buildings, streets, the sea
// past the coastline), the festival's zones painted like the 2D map (white fill by load, hatching over the
// limit, green only for the selection), the stages at their real size facing their crowd, gates, fences,
// the furniture (bars, food stalls, toilets…), and people walking: the same Crowd engine as the 2D
// particles, drawn as figures. Night palette, no hues (DESIGN §0.3). Loaded lazily (three.js).
// When the twin serves the official map (world.base) the ground, town, sponsors, stages, gates and furniture
// give way to its drawing (venue3d-base.ts); the zones' tint, picking, fences, screens, people, pins and
// camera stay as they are, lifted onto the new ground.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Crowd } from './crowd'
import type { Reading } from './layers'
import { addOfficialBase, type Beam } from './venue3d-base'
import { createShip, SHIP_KEYS } from './spaceship'
import { pointInRing, type World, type XY, type Zone } from './world'

export interface VenueState {
  readings: Record<string, Reading | null>
  selected?: string
  hovered?: string
  /** people per zone to walk in when no simulation runs (the occupancy layer); null = nobody */
  people: Record<string, number> | null
  /** a simulation is playing: people follow `sim` instead */
  sim: Record<string, number> | null
  reduced: boolean
}
export interface VenueApi {
  update(s: VenueState): void
  /** back to the whole festival */
  home(): void
  /** fly the spaceship (WASD) or give the camera back to the orbit controls */
  ship(on: boolean): void
  dispose(): void
}
interface Callbacks {
  onSelect(id: string): void
  onHover(id: string | null): void
  /** the flight ended from the keyboard (Esc) */
  onShipEnd?(): void
}

const WALL = new THREE.Color('#050505')
const GROUND = '#0a0b0a'
const BUILDING = '#1a1c1a'
const FURNITURE = '#2a2c2a'
const ACCENT = new THREE.Color('#00ff00')
const MAX_PEOPLE = 2500
/** Each particle stands for ~50 people: drawn as a group (6 standing together, 2 walking side by side). */
const GROUP_REST = 6
const GROUP_WALK = 2
const SLOTS: [number, number][] = [[0, 0], [1.1, 0.4], [-0.9, 0.7], [0.4, -1.1], [-0.6, -0.9], [1.4, -0.8]]

/** Height of a town building: its levels when OSM has them, else by footprint (houses low, hotels taller). */
function buildingHeight(ring: XY[], levels: number | undefined, id: number) {
  if (levels) return levels * 3.1 + 1
  const area = Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0)) / 2
  const r = ((id * 2654435761) >>> 0) / 4294967296
  if (area > 600) return 12 + r * 12
  if (area > 200) return 7 + r * 7
  return 3.5 + r * 4
}

/** A flat shape on the ground from a ring in plan metres (x east, y south) -> three (x, up, z = y). */
function flat(ring: XY[], y = 0): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z))))
  g.rotateX(-Math.PI / 2)
  g.translate(0, y, 0)
  return g
}
function extruded(ring: XY[], h: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false })
  g.rotateX(-Math.PI / 2)
  return g
}
/** A strip along a polyline: flat (a street) or standing (a fence). */
function ribbon(line: XY[], width: number, height = 0, y = 0): THREE.BufferGeometry | null {
  const pos: number[] = []
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 0.01) continue
    if (height) {
      pos.push(ax, y, az, bx, y, bz, bx, y + height, bz, ax, y, az, bx, y + height, bz, ax, y + height, az)
    } else {
      const nx = (-(bz - az) / len) * (width / 2)
      const nz = ((bx - ax) / len) * (width / 2)
      pos.push(ax - nx, y, az - nz, bx - nx, y, bz - nz, bx + nx, y, bz + nz, ax - nx, y, az - nz, bx + nx, y, bz + nz, ax + nx, y, az + nz)
    }
  }
  if (!pos.length) return null
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}
const merge = (gs: (THREE.BufferGeometry | null)[]) => {
  const ok = gs.filter((g): g is THREE.BufferGeometry => Boolean(g))
  return ok.length ? mergeGeometries(ok.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => (g.deleteAttribute('uv'), g))) : null
}

const ROAD_WIDTH: Record<string, number> = { tertiary: 9, secondary: 10, unclassified: 7, residential: 6, living_street: 5, service: 4, pedestrian: 5, track: 3, footway: 2, path: 1.5, cycleway: 2, steps: 2 }
const FENCE_HEIGHT: Record<string, number> = { perimeter: 2.4, heras: 2, 'crowd-barrier': 1.1, 'front-of-stage': 1.3 }
/** Footprint (w, h, d metres) of the venue's furniture, by asset kind. */
const FURNITURE_SIZE: Record<string, [number, number, number]> = {
  food_stall: [4, 3, 3], bar: [9, 3.2, 4], toilet_block: [6, 2.6, 2.4], water_point: [1.2, 1.2, 1.2], fire_point: [0.7, 1.3, 0.7],
  generator: [3.5, 2.3, 1.6], medical_point: [7, 3, 5], security_post: [2.2, 2.6, 2.2], emergency_exit: [4, 3, 0.4], power_board: [1, 1.7, 0.6],
  topup_point: [2.2, 2.5, 2.2], info_point: [2.2, 2.7, 2.2], charging: [1.6, 2, 1.6], atm: [1, 2.1, 0.9], lockers: [5, 2.1, 1],
  cctv: [0.25, 6, 0.25], video_dispatch: [6, 3, 3], helipad: [20, 0.08, 20], bus_bay: [14, 0.08, 4], ambulance_access: [4, 0.08, 8],
  level_crossing: [6, 0.1, 3],
}

function hatchTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const x = c.getContext('2d')!
  x.fillStyle = '#050505'
  x.fillRect(0, 0, 32, 32)
  x.fillStyle = '#ffffff'
  for (let i = -32; i < 64; i += 16) {
    x.beginPath()
    x.moveTo(i, 0)
    x.lineTo(i + 8, 0)
    x.lineTo(i + 8 + 32, 32)
    x.lineTo(i + 32, 32)
    x.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(1 / 7, 1 / 7) // one stripe pair per 7 m (UVs are plan metres)
  t.anisotropy = 8
  return t
}

/** A person: body and head, 1.75 m, feet at 0, facing +z. */
function figure() {
  const body = new THREE.CapsuleGeometry(0.22, 0.85, 3, 8)
  body.translate(0, 0.22 + 0.85 / 2 + 0.05, 0)
  const head = new THREE.SphereGeometry(0.13, 10, 8)
  head.translate(0, 1.6, 0.02)
  return merge([body, head])!
}

export function createVenue(host: HTMLElement, world: World, cb: Callbacks): VenueApi {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.domElement.className = 'o3d-canvas'
  host.appendChild(renderer.domElement)
  const labelLayer = document.createElement('div')
  labelLayer.className = 'o3d-labels'
  host.appendChild(labelLayer)

  const scene = new THREE.Scene()
  scene.background = WALL
  scene.fog = new THREE.FogExp2(WALL, 0.00042)
  const { box } = world
  const cx = box.x + box.w / 2
  const cz = box.y + box.h / 2
  const R = Math.max(box.w, box.h)
  const base = world.base
  const beams: Beam[] = []
  const camera = new THREE.PerspectiveCamera(42, 1, base ? 8 : 1, R * 12) // near plane out: the map's flat layers sit 0.08 m apart
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.maxPolarAngle = 1.42
  controls.minDistance = 18
  controls.maxDistance = R * 3
  controls.screenSpacePanning = false
  const vn = world.venue
  const vx = vn.x + vn.w / 2
  const vz = vn.y + vn.h / 2 - 25
  const home = () => {
    if (base) {
      // the grounds, not the parking and camping around them: far enough back to fit the width, the depth foreshortened
      const pol = 0.85
      const vf = (camera.fov * Math.PI) / 180
      const hf = 2 * Math.atan(Math.tan(vf / 2) * (host.clientWidth / (host.clientHeight || 1) || 1))
      const d = Math.max((vn.w * 1.05) / 2 / Math.tan(hf / 2), (vn.h * Math.cos(pol) * 1.4 + 160) / 2 / Math.tan(vf / 2))
      controls.target.set(vx, 0, vz)
      camera.position.set(vx, Math.cos(pol) * d * 0.8, vz + Math.sin(pol) * d * 0.8)
    } else {
      controls.target.set(cx, 0, cz)
      camera.position.set(cx - R * 0.3, R * 0.45, cz + R * 0.85)
    }
  }
  home()

  if (!base) {
    scene.add(new THREE.HemisphereLight(0xffffff, 0x0a0a0a, 0.55))
    const moon = new THREE.DirectionalLight(0xffffff, 0.55)
    moon.position.set(cx + R, R * 1.2, cz - R * 0.6)
    scene.add(moon)
  }

  const disposables: { dispose(): void }[] = []
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x)
  const std = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) => keep(new THREE.MeshStandardMaterial({ color, roughness: 0.92, ...extra }))

  // --- the ground, the sea, the town ---
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(R * 14, R * 14)), std(base ? '#1c3526' : GROUND))
  ground.receiveShadow = true
  ground.rotation.x = -Math.PI / 2
  ground.position.set(cx, -0.05, cz)
  scene.add(ground)
  const official = base ? addOfficialBase(scene, renderer, world, base, keep, beams) : null
  if (!official) {
    const coast = world.context.coast
    if (coast && coast.length >= 2) {
      // The sea lies on the coast's side away from the venue: push the coastline far out on that side.
      const [a, b] = [coast[0], coast[coast.length - 1]]
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const len = Math.hypot(dx, dz) || 1
      let nx = -dz / len
      let nz = dx / len
      if ((cx - a[0]) * nx + (cz - a[1]) * nz > 0) ((nx = -nx), (nz = -nz))
      const far = R * 8
      const ext = (p: XY, s: number): XY => [p[0] + (dx / len) * s, p[1] + (dz / len) * s]
      const ring: XY[] = [ext(a, -far), ...coast, ext(b, far), [ext(b, far)[0] + nx * far, ext(b, far)[1] + nz * far], [ext(a, -far)[0] + nx * far, ext(a, -far)[1] + nz * far]]
      const sea = new THREE.Mesh(keep(flat(ring, -0.02)), std('#0d0f10', { roughness: 0.25, metalness: 0.55 }))
      scene.add(sea)
    }
    const roads = merge(world.context.roads.map((r) => ribbon(r.line, ROAD_WIDTH[r.kind] ?? 4, 0, 0.01)))
    if (roads) scene.add(new THREE.Mesh(keep(roads), std('#141614')))
    // The festival is built over part of the town plan (the official map's zones overlap a few OSM houses):
    // a building whose middle falls inside a zone is not drawn, the zone is.
    const inside = (p: XY) => world.zones.some((z) => pointInRing(p, z.ring))
    const mid = (r: XY[]): XY => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length]
    const town = merge(
      world.context.buildings.filter((b) => !inside(mid(b.ring))).map((b) => extruded(b.ring, buildingHeight(b.ring, b.levels, b.id))),
    )
    if (town) {
      scene.add(new THREE.Mesh(keep(town), std(BUILDING)))
      const edges = new THREE.LineSegments(keep(new THREE.EdgesGeometry(town, 25)), keep(new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1 })))
      scene.add(edges)
    }
    if (world.context.rail) {
      const rail = ribbon(world.context.rail, 3, 0, 0.03)
      if (rail) scene.add(new THREE.Mesh(keep(rail), std('#1f211f')))
    }

  }

  // --- zones: floors painted by load, outlines, picking ---
  const gy = official?.tint ?? 0 // the zones' tint rides above the official ground's flat layers
  const walkY = official?.walk ?? 0
  const hatch = keep(hatchTexture())
  const floors = new Map<string, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; line: THREE.LineLoop; lmat: THREE.LineBasicMaterial; zone: Zone }>()
  for (const z of [...world.zones].sort((a, b) => b.area - a.area)) {
    const path = z.kind === 'path'
    const mat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: path ? 0.035 : 0.05, depthWrite: false }))
    const mesh = new THREE.Mesh(keep(flat(z.ring, gy + (path ? 0.04 : 0.08))), mat)
    mesh.renderOrder = path ? 1 : 2
    mesh.userData.id = z.id
    const lg = keep(new THREE.BufferGeometry().setFromPoints(z.ring.map(([x, y]) => new THREE.Vector3(x, gy + 0.12, y))))
    const lmat = keep(new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: path ? 0.12 : 0.3 }))
    const line = new THREE.LineLoop(lg, lmat)
    scene.add(mesh, line)
    floors.set(z.id, { mesh, mat, line, lmat, zone: z })
  }
  if (!official)
    for (const s of world.sponsors) {
      const m = new THREE.Mesh(keep(extruded(s.ring, 3)), std('#202220'))
      scene.add(m)
    }

  // --- fences ---
  const byFence = new Map<string, THREE.BufferGeometry[]>()
  for (const f of world.fences) {
    const g = ribbon(f.line, 0, FENCE_HEIGHT[f.kind] ?? 2, official ? 1.6 : 0)
    if (g) byFence.set(f.kind, [...(byFence.get(f.kind) ?? []), g])
  }
  const fenceMat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }))
  for (const gs of byFence.values()) {
    const g = merge(gs)
    if (g) scene.add(new THREE.Mesh(keep(g), fenceMat))
  }

  // --- stages: deck, towers, roof, LED wall, PA, white spotlights over the crowd ---
  const coneMat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
  const dark = std('#232523')
  const metal = std('#3a3c3a', { metalness: 0.6, roughness: 0.5 })
  const led = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32 }))
  for (const a of official ? [] : world.assets.filter((x) => x.assetKind === 'stage_structure')) {
    const z = a.zone ? world.zoneById[a.zone] : undefined
    const w = Number(a.props.width_m ?? 40)
    const d = Number(a.props.depth_m ?? 18)
    const g = new THREE.Group()
    g.position.set(a.at[0], 0, a.at[1])
    if (z) g.rotation.y = Math.atan2(z.center[0] - a.at[0], z.center[1] - a.at[1]) // the front (+z) faces the crowd
    const deck = new THREE.Mesh(keep(new THREE.BoxGeometry(w, 2.2, d)), dark)
    deck.position.y = 1.1
    const roofH = Math.max(12, w * 0.24)
    const roof = new THREE.Mesh(keep(new THREE.BoxGeometry(w + 4, 1.4, d + 2)), metal)
    roof.position.y = roofH
    g.add(deck, roof)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const tower = new THREE.Mesh(keep(new THREE.BoxGeometry(1.4, roofH, 1.4)), metal)
      tower.position.set(sx * (w / 2 + 1), roofH / 2, sz * (d / 2))
      g.add(tower)
      if (sz > 0) {
        const pa = new THREE.Mesh(keep(new THREE.BoxGeometry(2.2, roofH * 0.45, 2)), dark)
        pa.position.set(sx * (w / 2 + 4), roofH * 0.6, d / 2 - 1)
        g.add(pa)
      }
    }
    const wall = new THREE.Mesh(keep(new THREE.PlaneGeometry(w * 0.82, roofH * 0.62)), led)
    wall.position.set(0, 2.2 + roofH * 0.33, -d / 2 + 0.6)
    g.add(wall)
    const n = Math.max(3, Math.round(w / 14))
    for (let i = 0; i < n; i++) {
      const len = Math.max(60, w * 1.6)
      const cone = new THREE.Mesh(keep(new THREE.ConeGeometry(len * 0.16, len, 24, 1, true)), coneMat)
      cone.geometry.translate(0, -len / 2, 0) // tip at the origin, opening downwards
      const pivot = new THREE.Group()
      pivot.position.set(-w / 2 + (w * (i + 0.5)) / n, roofH - 0.6, d / 2)
      pivot.add(cone)
      const base = 0.5 + (i % 2) * 0.25
      pivot.rotation.x = -base // lean out over the crowd
      g.add(pivot)
      beams.push({ cone: pivot, base, phase: i * 1.7 })
    }
    const spot = new THREE.SpotLight(0xffffff, 900, w * 4, 0.6, 0.6, 1.4)
    spot.position.set(0, roofH, d / 2)
    spot.target.position.set(0, 0, d / 2 + w)
    g.add(spot, spot.target)
    scene.add(g)
  }

  // --- gates, screens, furniture ---
  for (const a of official ? [] : world.assets.filter((x) => x.assetKind === 'gate')) {
    const z = a.zone ? world.zoneById[a.zone] : undefined
    const span = Math.max(6, Number(a.props.lanes ?? 6) * 1.1)
    const g = new THREE.Group()
    g.position.set(a.at[0], 0, a.at[1])
    if (z) g.rotation.y = Math.atan2(z.center[0] - a.at[0], z.center[1] - a.at[1]) + Math.PI / 2
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(keep(new THREE.BoxGeometry(0.8, 5, 0.8)), metal)
      p.position.set((sx * span) / 2, 2.5, 0)
      g.add(p)
    }
    const beam = new THREE.Mesh(keep(new THREE.BoxGeometry(span + 0.8, 1.2, 0.8)), keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 })))
    beam.position.y = 5.4
    g.add(beam)
    scene.add(g)
  }
  for (const a of world.assets.filter((x) => x.assetKind === 'screen')) {
    const pole = new THREE.Mesh(keep(new THREE.BoxGeometry(0.5, 7, 0.5)), metal)
    pole.position.set(a.at[0], gy ? 1.6 + 3.5 : 3.5, a.at[1])
    const panel = new THREE.Mesh(keep(new THREE.BoxGeometry(8, 4.5, 0.3)), led)
    panel.position.set(a.at[0], gy ? 1.6 + 8.5 : 8.5, a.at[1])
    panel.rotation.y = (a.at[0] * 0.37 + a.at[1]) % Math.PI
    scene.add(pole, panel)
  }
  const unit = keep(new THREE.BoxGeometry(1, 1, 1))
  unit.translate(0, 0.5, 0)
  const furn = std(FURNITURE, { emissive: '#ffffff', emissiveIntensity: 0.015 })
  const kinds = new Map<string, typeof world.assets>()
  // the official map draws these as buildings: only the loose kit (generators, cameras…) is added on top
  const DRAWN = ['food_stall', 'bar', 'toilet_block', 'medical_point', 'info_point', 'topup_point', 'atm', 'helipad', 'bus_bay', 'level_crossing']
  for (const a of world.assets) if (FURNITURE_SIZE[a.assetKind] && !(official && DRAWN.includes(a.assetKind))) kinds.set(a.assetKind, [...(kinds.get(a.assetKind) ?? []), a])
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  for (const [kind, list] of kinds) {
    const [w, h, d] = FURNITURE_SIZE[kind]
    const inst = new THREE.InstancedMesh(unit, furn, list.length)
    list.forEach((a, i) => {
      q.setFromAxisAngle(up, ((a.at[0] * 12.9898 + a.at[1] * 78.233) % 1) * Math.PI)
      inst.setMatrixAt(i, m4.compose(new THREE.Vector3(a.at[0], official ? 1.6 : 0, a.at[1]), q, new THREE.Vector3(w, h, d)))
    })
    scene.add(inst)
  }

  // --- people ---
  const crowd = new Crowd(world)
  const peopleMat = std('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.35, roughness: 0.7 })
  const people = new THREE.InstancedMesh(keep(figure()), peopleMat, MAX_PEOPLE * GROUP_REST)
  people.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  people.count = 0
  people.frustumCulled = false
  scene.add(people)

  // --- labels (HTML over the canvas, like the 2D map's) ---
  const labels = new Map<string, HTMLDivElement>()
  for (const z of world.zones.filter((x) => x.kind !== 'path')) {
    const el = document.createElement('div')
    el.className = 'o3d-label'
    el.innerHTML = '<b></b><span></span>'
    el.querySelector('b')!.textContent = z.name
    labelLayer.appendChild(el)
    labels.set(z.id, el)
  }

  // the letters on the stages and big lawns (the same ones as the 2D map)
  const badgeEls = (base?.badges ?? []).map((b) => {
    const el = document.createElement('div')
    el.className = 'o3d-badge'
    el.textContent = b.letter
    el.title = b.name
    labelLayer.appendChild(el)
    return { el, at: b.xy }
  })

  // --- state, picking, frame ---
  let state: VenueState = { readings: {}, people: null, sim: null, reduced: false }
  const update = (s: VenueState) => {
    state = s
    for (const [id, f] of floors) {
      const r = s.readings[id]
      const path = f.zone.kind === 'path'
      f.mat.map = r?.over ? hatch : null
      // dimmer ramp than the plan's (0.05-0.6): here the people show the load, the floor must not drown them
      f.mat.opacity = r?.over ? 0.42 : r ? 0.04 + Math.min(1, Math.max(0, r.level)) * 0.26 : path ? 0.035 : 0.05
      f.mat.needsUpdate = true
      const sel = s.selected === id
      const hov = s.hovered === id
      f.lmat.color.copy(sel ? ACCENT : new THREE.Color(0xffffff))
      f.lmat.opacity = sel ? 1 : hov ? 0.9 : path ? 0.12 : 0.3
      f.line.position.y = sel ? 0.05 : 0
      const el = labels.get(id)
      if (el) {
        el.querySelector('span')!.textContent = r?.text ?? ''
        el.classList.toggle('over', Boolean(r?.over))
        el.classList.toggle('sel', sel)
        el.dataset.show = String(f.zone.area > 5000 || Boolean(r?.over) || sel || hov)
      }
    }
  }
  let fly: { target: THREE.Vector3; dist: number } | null = null
  let lastSel: string | undefined
  const focus = (id?: string) => {
    const z = id ? world.zoneById[id] : undefined
    if (!z) return
    fly = { target: new THREE.Vector3(z.center[0], 0, z.center[1]), dist: Math.max(120, Math.sqrt(z.area || 4000) * 2.6) }
  }

  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const pickables = [...floors.values()].filter((f) => f.zone.kind !== 'path').map((f) => f.mesh)
  const pick = (e: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect()
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const hit = ray.intersectObjects(pickables, false)
    // smallest zone under the pointer wins (a bar inside a plaza)
    hit.sort((a, b) => floors.get(a.object.userData.id)!.zone.area - floors.get(b.object.userData.id)!.zone.area)
    return hit[0]?.object.userData.id as string | undefined
  }
  let down: { x: number; y: number } | null = null
  let hoverId: string | null = null
  const onDown = (e: PointerEvent) => void (down = { x: e.clientX, y: e.clientY })
  const onUp = (e: PointerEvent) => {
    if (flying) return void (down = null) // no selecting while flying
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
      const id = pick(e)
      if (id) cb.onSelect(id)
    }
    down = null
  }
  const onMove = (e: PointerEvent) => {
    if (flying) return // the board on the left stays as it is while flying
    if (e.buttons) return
    const id = pick(e) ?? null
    if (id !== hoverId) ((hoverId = id), cb.onHover(id))
  }
  const onLeave = () => (hoverId = null, cb.onHover(null))
  renderer.domElement.addEventListener('pointerdown', onDown)
  renderer.domElement.addEventListener('pointerup', onUp)
  renderer.domElement.addEventListener('pointermove', onMove)
  renderer.domElement.addEventListener('pointerleave', onLeave)

  const fit = () => {
    const w = host.clientWidth || 1
    const h = host.clientHeight || 1
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(fit)
  ro.observe(host)
  fit()

  const v = new THREE.Vector3()
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const rot = new THREE.Quaternion()
  const euler = new THREE.Euler()
  // the spaceship: keys only while it flies, and never while typing
  const ship = createShip()
  scene.add(ship.group)
  let flying = false
  const keys = new Set<string>()
  const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')
  const setFlying = (on: boolean) => {
    if (on === flying) return
    flying = on
    keys.clear()
    if (on && hoverId) ((hoverId = null), cb.onHover(null))
    controls.enabled = !on
    ship.group.visible = on
    if (on) {
      fly = null
      const h = Math.atan2(controls.target.x - camera.position.x, controls.target.z - camera.position.z)
      ship.launch(new THREE.Vector3(controls.target.x, walkY + 60, controls.target.z), h)
      ship.chase(camera, controls.target, 0, true)
    }
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (!flying || typing(e)) return
    if (e.code === 'Escape') {
      setFlying(false)
      cb.onShipEnd?.()
      return
    }
    if (!SHIP_KEYS.includes(e.code)) return
    e.preventDefault()
    keys.add(e.code)
  }
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code)
  const onBlur = () => keys.clear()
  addEventListener('keydown', onKeyDown)
  addEventListener('keyup', onKeyUp)
  addEventListener('blur', onBlur)

  let last = performance.now()
  let t = 0
  let raf = 0
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    t += dt
    if (state.selected !== lastSel) ((lastSel = state.selected), focus(state.selected))
    if (flying) {
      ship.step(dt, keys, { cx, cz, r: R * 1.6, floor: walkY + 14 })
      ship.chase(camera, controls.target, dt)
    } else if (fly) {
      // glide the camera to the selected zone, keeping the viewing angle
      const off = camera.position.clone().sub(controls.target)
      const k = 1 - Math.exp(-dt * 3.5)
      controls.target.lerp(fly.target, k)
      off.setLength(off.length() + (fly.dist - off.length()) * k)
      camera.position.copy(controls.target).add(off)
      if (controls.target.distanceTo(fly.target) < 1 && Math.abs(off.length() - fly.dist) < 2) fly = null
    }
    if (!flying) controls.update()

    // people: the simulation's zones while it plays, else the occupancy layer's
    crowd.step(dt, state.sim ?? state.people ?? {}, state.reduced)
    const dist = camera.position.distanceTo(controls.target)
    const s = THREE.MathUtils.clamp(dist / 320, 1, 8) // real size up close; bigger from afar, or they vanish
    const show = Boolean(state.sim)
    let n = 0
    scl.setScalar(s)
    crowd.each((x, y, ux, uy, walking, ph, kind) => {
      const k = walking ? GROUP_WALK : GROUP_REST
      const yaw = walking ? Math.atan2(ux, uy) : ph
      const c = Math.cos(yaw)
      const sn = Math.sin(yaw)
      for (let i = 0; i < k && n < MAX_PEOPLE * GROUP_REST; i++) {
        const p = ph + i * 2.39
        let lift = 0
        if (!state.reduced) {
          if (walking) lift = Math.abs(Math.sin(t * 9 + p)) * 0.07
          else if (show && kind === 'stage') lift = Math.max(0, Math.sin(t * 7.5 + p)) * 0.35 // the crowd jumps
        }
        // walkers side by side across the heading; a standing group in a loose ring, turned different ways
        const [ox, oz] = walking ? [(i - 0.5) * 0.9, 0] : SLOTS[i]
        const dx = (ox * c + oz * sn) * s
        const dz = (-ox * sn + oz * c) * s
        euler.set(0, walking ? yaw : p, walking ? 0 : Math.sin(t * 1.3 + p) * 0.04)
        rot.setFromEuler(euler)
        pos.set(x + dx, walkY + lift * s, y + dz)
        people.setMatrixAt(n++, m4.compose(pos, rot, scl))
      }
    })
    people.count = n
    people.instanceMatrix.needsUpdate = true

    official?.animate(t)
    if (!state.reduced)
      for (const b of beams) {
        b.cone.rotation.x = -b.base + Math.sin(t * 0.6 + b.phase) * (show ? 0.22 : 0.08)
        b.cone.rotation.z = Math.sin(t * 0.4 + b.phase * 1.3) * (show ? 0.35 : 0.12)
      }

    renderer.render(scene, camera)

    // labels follow their zones
    const W = renderer.domElement.clientWidth
    const H = renderer.domElement.clientHeight
    for (const [id, el] of labels) {
      const z = floors.get(id)!.zone
      v.set(z.center[0], walkY + 4, z.center[1]).project(camera)
      const on = el.dataset.show === 'true' && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05
      el.style.display = on ? '' : 'none'
      if (on) el.style.transform = `translate(${((v.x + 1) / 2) * W}px, ${((1 - v.y) / 2) * H}px) translate(-50%, -50%)`
    }
    for (const b of badgeEls) {
      v.set(b.at[0], walkY + 28, b.at[1]).project(camera)
      const on = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05
      b.el.style.display = on ? '' : 'none'
      if (on) b.el.style.transform = `translate(${((v.x + 1) / 2) * W}px, ${((1 - v.y) / 2) * H}px) translate(-50%, -50%)`
    }
    // ticket pins (drawn by React, see Venue3D) stand on the ground
    for (const el of host.querySelectorAll<SVGSVGElement>('svg[data-at]')) {
      const [x, y] = el.dataset.at!.split(',').map(Number)
      v.set(x, walkY, y).project(camera)
      const on = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05
      el.style.display = on ? '' : 'none'
      if (on) el.style.transform = `translate(${((v.x + 1) / 2) * W - 60}px, ${((1 - v.y) / 2) * H - 80}px)`
    }
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)

  return {
    update,
    home: () => {
      fly = null
      setFlying(false)
      home()
    },
    ship: setFlying,
    dispose() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      removeEventListener('keydown', onKeyDown)
      removeEventListener('keyup', onKeyUp)
      removeEventListener('blur', onBlur)
      ship.dispose()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerleave', onLeave)
      controls.dispose()
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments || o instanceof THREE.LineLoop) o.geometry.dispose()
      })
      for (const d of disposables) d.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      labelLayer.remove()
    },
  }
}
