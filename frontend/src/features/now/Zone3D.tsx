// The close-up of one zone, in WebGL. It takes over from the SVG site plan on
// the exact same frame (a camera straight down, matched to the plan's zoom and
// position), then flies down to an over-the-shoulder view while every other
// zone fades away and the chosen one rises as a floating island: turf, soil
// strata and a rocky underside, walkways and fencing, then its buildings
// popping up from the middle out, then the crowd, then incidents and places.
// One progress value, `m` (0 = plan, 1 = close-up), drives the story, so
// Back plays it in reverse and can interrupt it halfway. Once landed, the
// viewer can orbit all the way round, tilt, pan and zoom, or take a slow tour.
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { Cpu, DoorOpen, HeartPulse, Mic, Shield, type LucideIcon } from 'lucide-react'
import type { EntityRef, Incident, Point, PointKind, Zone } from '../../api'
import { bbox, centroid, inset, ZONE_FILL, zoneContents, type XY } from './scenery'
import { islandModels, shadeHex, unitGeometries, type GeoKey, type Model } from './models'

export interface PlanTransform {
  k: number
  tx: number
  ty: number
}
export interface Frame {
  x: number
  y: number
  w: number
  h: number
}

export interface Zone3DControls {
  zoomBy: (f: number) => void
  resetView: () => void
  rotateBy: (rad: number) => void
  tiltBy: (rad: number) => void
  faceNorth: () => void
  setTour: (on: boolean) => void
}

export interface Zone3DProps {
  zones: Zone[]
  points: Point[]
  /** The site's walkways, so the islands can show the parts that cross them. */
  paths: XY[][]
  /** Open incidents the viewer is scoped to. */
  incidents: Incident[]
  troubled: Set<string>
  focus: string | null
  W: number
  H: number
  /** The transform the SVG plan is drawn with right now (screen = ground × k + t). */
  plan: PlanTransform
  /** Where on screen the close-up should sit (clear of the decision card and sheet). */
  frame: Frame
  svg: RefObject<SVGSVGElement | null>
  selected?: EntityRef
  onOpen: (ref: EntityRef) => void
  /** Called when the camera is back on the plan and the SVG has fully taken over again. */
  onIdle: () => void
  /** Filled in with the camera controls, for on-screen buttons and keys. */
  controls?: { current: Zone3DControls | null }
  /** A compass needle to keep pointing north. */
  compass?: RefObject<HTMLElement | null>
  /** The slow tour stopped (the viewer took the camera). */
  onTourEnd?: () => void
}

const ICON: Partial<Record<PointKind, LucideIcon>> = { stage: Mic, entrance: DoorOpen, medical: HeartPulse, security: Shield, tech: Cpu }
const INK = '#1d2433'
const SIGNAL = '#ff4f1a'
const FOV = 30
const ENTER_MS = 1600
const EXIT_MS = 1150
/** Turf plus soil, above ground level. */
const SLAB = 14
/** The rocky underside below it. */
const UNDER = 20
// Over-the-shoulder: low above the ground, turned a little, like standing at the zone's south-east corner.
const CLOSE = { phi: (26 * Math.PI) / 180, theta: (-22 * Math.PI) / 180 }
const PHI_MIN = (6 * Math.PI) / 180
const PHI_MAX = (84 * Math.PI) / 180
const TOUR_RAD_PER_MS = (Math.PI * 2) / 26_000

// ---------- easing ----------
const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
const win = (a: number, b: number, x: number) => clamp01((x - a) / (b - a))
const smooth = (x: number) => x * x * (3 - 2 * x)
const inOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
const inOutSine = (x: number) => -(Math.cos(Math.PI * x) - 1) / 2
const outCubic = (x: number) => 1 - Math.pow(1 - x, 3)
const outBack = (x: number) => {
  const c1 = 1.5
  return x <= 0 ? 0 : x >= 1 ? 1 : 1 + (c1 + 1) * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}
const lerp = (a: number, b: number, e: number) => a + (b - a) * e

/** Camera as orbit parameters around a ground target, plus a screen offset for the frame. */
interface Cam {
  x: number
  z: number
  y: number
  d: number
  phi: number
  theta: number
  ox: number
  oy: number
}

function shape(poly: XY[]) {
  // Shape space (x, -y), rotated flat so the extrusion points up.
  const s = new THREE.Shape()
  poly.forEach(([x, y], i) => (i ? s.lineTo(x, -y) : s.moveTo(x, -y)))
  s.closePath()
  return s
}

/** Banded side texture: turf, a dark line, two soils. Mapped by depth along the slab's walls. */
function strata(turf: string) {
  const c = document.createElement('canvas')
  c.width = 1
  c.height = 64
  const g = c.getContext('2d')!
  const band = (from: number, to: number, color: string) => {
    g.fillStyle = color
    g.fillRect(0, from, 1, to - from)
  }
  band(0, 9, shadeHex(turf, 0.82))
  band(9, 11, '#5D5142')
  band(11, 40, '#A38D6E')
  band(40, 64, '#8C7759')
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.magFilter = THREE.NearestFilter
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
  // ExtrudeGeometry's side UVs carry (along, 1 - depth): map depth 0..SLAB onto the strip.
  t.repeat.set(0, -1 / SLAB)
  t.offset.set(0, 1 / SLAB)
  return t
}

const severityR = (i: Incident) => (i.priority === 'critical' ? 13 + Math.min(3, i.reporterIds.length - 1) * 2 : i.priority === 'high' ? 8 : i.priority === 'medium' ? 7 : 5)

export default function Zone3D(props: Zone3DProps) {
  const { zones, points, paths, incidents, focus, W, H, selected, onOpen } = props
  const host = useRef<HTMLDivElement>(null)
  const live = useRef(props)
  live.current = props

  // While flying back, the zone we are leaving keeps its contents until it has sunk.
  const lastZone = useRef<Zone | undefined>(undefined)
  const focused = focus ? zones.find((z) => z.id === focus) : undefined
  if (focused) lastZone.current = focused
  const zone = focused ?? lastZone.current
  const zoneIncidents = useMemo(() => (zone ? incidents.filter((i) => i.zoneId === zone.id) : []), [incidents, zone])
  const zonePoints = useMemo(() => (zone ? points.filter((p) => p.zoneId === zone.id && ICON[p.kind]) : []), [points, zone])

  // Overlay elements (pins, places, label) are positioned every frame from these refs.
  const pinEls = useRef(new Map<string, HTMLElement>())
  const poiEls = useRef(new Map<string, HTMLElement>())
  const labelEl = useRef<HTMLDivElement>(null)
  const overlayEl = useRef<HTMLDivElement>(null)

  // Everything three.js lives in one mutable bag, created once.
  const world = useRef<ReturnType<typeof createWorld> | null>(null)

  useEffect(() => {
    const w = createWorld(host.current!, live)
    world.current = w
    if (props.controls) props.controls.current = w.controls
    return () => {
      w.dispose()
      world.current = null
      if (props.controls) props.controls.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Site geometry: every zone as a flat, faint plan shape that can rise into an island.
  useEffect(() => {
    world.current?.setZones(zones)
    world.current?.warm()
  }, [zones])

  // The focused zone's island (rebuilt when the zone changes).
  const zoneKey = zone ? `${zone.id}:${zone.occupancy ?? ''}` : ''
  useEffect(() => world.current?.setFocusZone(zone ?? null, points, paths), [zoneKey, points, paths]) // eslint-disable-line react-hooks/exhaustive-deps

  // Incident stems and footprints in the focused zone.
  useEffect(() => world.current?.setIncidents(zoneIncidents), [zoneIncidents])
  useEffect(() => world.current?.setPosts(zonePoints), [zonePoints])

  // Size.
  useEffect(() => world.current?.resize(W, H), [W, H])

  // Focus changes start a flight.
  useEffect(() => world.current?.fly(focus, live.current.plan), [focus])

  // The frame loop reads the latest props through `live`.
  useEffect(() => {
    const w = world.current!
    let raf = 0
    const loop = (now: number) => {
      w.frame(now, live.current, { pins: pinEls.current, pois: poiEls.current, label: labelEl.current, overlay: overlayEl.current })
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="z3" ref={host}>
      <div className="z3-overlay" ref={overlayEl}>
        {zone && (
          <div className="z3-label" ref={labelEl}>
            {zone.name}
          </div>
        )}
        {zonePoints.map((p) => {
          const Icon = ICON[p.kind]!
          return (
            <button key={p.id} className="z3-poi" ref={(el) => void (el ? poiEls.current.set(p.id, el) : poiEls.current.delete(p.id))} onClick={() => onOpen({ type: 'point', id: p.id })} aria-label={p.name} title={p.name}>
              <Icon size={14} strokeWidth={1.9} />
            </button>
          )
        })}
        {zoneIncidents.map((i) => {
          const r = severityR(i)
          const sel = selected?.type === 'incident' && selected.id === i.id
          return (
            <button
              key={i.id}
              className={`z3-pin ${i.priority}${sel ? ' selected' : ''}`}
              ref={(el) => void (el ? pinEls.current.set(i.id, el) : pinEls.current.delete(i.id))}
              style={{ width: r * 2, height: r * 2 }}
              onClick={() => onOpen({ type: 'incident', id: i.id })}
              aria-label={`${i.priority}: ${i.title}`}
              title={i.title}
            >
              {i.priority === 'critical' && i.reporterIds.length > 1 && <span>{i.reporterIds.length}</span>}
              {!i.assigneeId && <i className="unowned" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ======================================================================
// three.js world
// ======================================================================

type Els = { pins: Map<string, HTMLElement>; pois: Map<string, HTMLElement>; label: HTMLDivElement | null; overlay: HTMLDivElement | null }

function createWorld(host: HTMLDivElement, live: { current: Zone3DProps }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.setClearColor(0x000000, 0)
  renderer.domElement.className = 'z3-canvas'
  host.prepend(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 50_000)

  // Soft studio light: an environment for bounce, a warm sun with soft shadows, a cool rim from behind.
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environment = envTex
  scene.environmentIntensity = 0.55
  const hemi = new THREE.HemisphereLight(0xffffff, 0xcfc6b2, 0.6)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.5)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0003
  sun.shadow.normalBias = 0.6
  scene.add(sun, sun.target)
  const rim = new THREE.DirectionalLight(0xcfe0ff, 0.5)
  scene.add(rim, rim.target)

  // The island's shadow on the paper far below.
  const floorMat = new THREE.ShadowMaterial({ opacity: 0, color: 0x1d2433 })
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  // ---------- shared geometry and materials ----------
  const geos = unitGeometries()
  const stdMat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, flatShading: true })
  const glowMat = new THREE.MeshBasicMaterial({ toneMapped: false })
  const inkMat = new THREE.MeshStandardMaterial({ color: INK, roughness: 0.6 })
  const inkColor = new THREE.Color(INK)

  // ---------- zones: faint plan shapes that can rise into islands ----------
  type ZoneObj = { zone: Zone; fill: THREE.Color; group: THREE.Group; slab: THREE.Mesh; top: THREE.MeshStandardMaterial; side: THREE.MeshStandardMaterial; line: THREE.LineLoop; lineMat: THREE.LineBasicMaterial }
  let zoneObjs: ZoneObj[] = []
  const zonesGroup = new THREE.Group()
  scene.add(zonesGroup)

  function setZones(zones: Zone[]) {
    for (const z of zoneObjs) {
      z.slab.geometry.dispose()
      z.line.geometry.dispose()
      z.top.dispose()
      z.side.map?.dispose()
      z.side.dispose()
      z.lineMat.dispose()
    }
    zonesGroup.clear()
    zoneObjs = zones.map((zone) => {
      const geo = new THREE.ExtrudeGeometry(shape(zone.polygon), { depth: SLAB, bevelEnabled: true, bevelThickness: 0.9, bevelSize: 0.9, bevelSegments: 3, steps: 1 })
      const top = new THREE.MeshStandardMaterial({ color: INK, roughness: 0.95, transparent: true, opacity: 0.025, depthWrite: false })
      const side = new THREE.MeshStandardMaterial({ map: strata(ZONE_FILL[zone.kind]), roughness: 1, transparent: true, opacity: 0 })
      const slab = new THREE.Mesh(geo, [top, side])
      slab.rotation.x = -Math.PI / 2
      slab.castShadow = true
      slab.receiveShadow = true
      const group = new THREE.Group()
      group.add(slab)
      const lineGeo = new THREE.BufferGeometry().setFromPoints(zone.polygon.map(([x, y]) => new THREE.Vector3(x, 0, y)))
      const lineMat = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 1, toneMapped: false })
      const line = new THREE.LineLoop(lineGeo, lineMat)
      zonesGroup.add(group, line)
      return { zone, fill: new THREE.Color(ZONE_FILL[zone.kind]), group, slab, top, side, line, lineMat }
    })
  }

  // ---------- the focused island: underside, models in instanced batches ----------
  const island = new THREE.Group()
  scene.add(island)
  const under = new THREE.Group()
  island.add(under)
  type Batch = { mesh: THREE.InstancedMesh; items: { model: number; local: THREE.Matrix4 }[] }
  let batches: Batch[] = []
  let models: Model[] = []
  let bases: THREE.Matrix4[] = []
  let lastPose = ''
  let focusBox: ReturnType<typeof bbox> | null = null
  let focusPoly: XY[] = []

  function clearIsland() {
    for (const b of batches) {
      island.remove(b.mesh)
      b.mesh.dispose()
    }
    batches = []
    models = []
    bases = []
    for (const c of [...under.children]) {
      under.remove(c)
      const m = c as THREE.Mesh
      m.geometry?.dispose()
      ;(m.material as THREE.Material)?.dispose()
    }
  }

  function setFocusZone(zone: Zone | null, points: Point[], paths: XY[][]) {
    clearIsland()
    lastPose = ''
    focusBox = zone ? bbox(zone.polygon) : null
    focusPoly = zone ? (zone.polygon as XY[]) : []
    fitKey = ''
    if (!zone || !focusBox) return
    const c = centroid(focusPoly)
    const radius = Math.hypot(focusBox.x1 - focusBox.x0, focusBox.y1 - focusBox.y0) / 2

    // Rocky underside: two tapering layers below the slab, so the zone reads as a floating island.
    const rock = (poly: XY[], depth: number, y: number, color: string) => {
      const g = new THREE.ExtrudeGeometry(shape(poly), { depth, bevelEnabled: true, bevelThickness: 1.2, bevelSize: 1.2, bevelSegments: 2 })
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }))
      m.rotation.x = -Math.PI / 2
      m.position.y = y
      m.castShadow = true
      under.add(m)
    }
    rock(inset(focusPoly, 2.5), UNDER * 0.55, -UNDER * 0.55, '#7A6A54')
    rock(inset(focusPoly, 9), UNDER * 0.45, -UNDER, '#5F5444')

    // Everything standing on it, batched by shape.
    models = islandModels(zoneContents(zone, points, paths), c, radius)
    const q = new THREE.Quaternion()
    const yAxis = new THREE.Vector3(0, 1, 0)
    bases = models.map((m) => new THREE.Matrix4().compose(new THREE.Vector3(m.x, SLAB, m.z), q.setFromAxisAngle(yAxis, m.rot).clone(), new THREE.Vector3(1, 1, 1)))
    const groups = new Map<string, { geo: GeoKey; glow: boolean; items: { model: number; local: THREE.Matrix4; color: string }[] }>()
    models.forEach((m, mi) =>
      m.parts.forEach((p) => {
        const key = `${p.geo}|${p.glow ? 1 : 0}`
        let g = groups.get(key)
        if (!g) groups.set(key, (g = { geo: p.geo, glow: !!p.glow, items: [] }))
        g.items.push({ model: mi, local: p.m, color: p.color })
      }),
    )
    const col = new THREE.Color()
    for (const g of groups.values()) {
      const mesh = new THREE.InstancedMesh(geos[g.geo], g.glow ? glowMat : stdMat, g.items.length)
      g.items.forEach((it, i) => mesh.setColorAt(i, col.set(it.color)))
      mesh.castShadow = !g.glow
      mesh.receiveShadow = !g.glow
      mesh.frustumCulled = false
      island.add(mesh)
      batches.push({ mesh, items: g.items })
    }

    // Light and shadows framed on this island.
    const size = radius * 1.1 + 40
    sun.position.set(c.x - size * 0.8, size * 2.4, c.y + size * 1.1)
    sun.target.position.set(c.x, 0, c.y)
    rim.position.set(c.x + size, size * 1.2, c.y - size * 1.6)
    rim.target.position.set(c.x, 0, c.y)
    const sc = sun.shadow.camera
    sc.left = sc.bottom = -size * 1.3
    sc.right = sc.top = size * 1.3
    sc.near = 1
    sc.far = size * 8
    sc.updateProjectionMatrix()
    floor.position.set(c.x, -UNDER - 26, c.y)
    floor.scale.set(size * 6, size * 6, 1)
  }

  /** Pose every instance for the current entrance progress (skipped when nothing changed). */
  const S = new THREE.Matrix4()
  const M = new THREE.Matrix4()
  function poseIsland(pop: number, people: number, rise: number) {
    const key = `${pop.toFixed(3)}|${people.toFixed(3)}|${rise.toFixed(3)}`
    if (key === lastPose) return
    lastPose = key
    const scale = models.map((m) => {
      if (m.entrance === 'rise') return [1, Math.max(1e-4, rise), 1]
      const s = m.entrance === 'people' ? outCubic(clamp01((people - m.delay * 0.35) / 0.65)) : outBack(clamp01((pop - m.delay * 0.45) / 0.55))
      const k = Math.max(1e-4, s)
      return [k, k, k]
    })
    for (const b of batches) {
      b.items.forEach((it, i) => {
        const [sx, sy, sz] = scale[it.model]
        S.makeScale(sx, sy, sz)
        M.copy(bases[it.model]).multiply(S).multiply(it.local)
        b.mesh.setMatrixAt(i, M)
      })
      b.mesh.instanceMatrix.needsUpdate = true
    }
    under.scale.y = Math.max(1e-4, rise)
  }

  // ---------- incidents and places standing on the island ----------
  const marks = new THREE.Group()
  scene.add(marks)
  const stemGeo = new THREE.CylinderGeometry(0.55, 0.55, 1, 8)
  let stems: { id: string; top: THREE.Vector3; ring?: THREE.Mesh }[] = []
  function setIncidents(list: Incident[]) {
    marks.children.filter((c) => c.userData.kind === 'incident').forEach((c) => marks.remove(c))
    stems = list.map((i) => {
      const r = severityR(i)
      const crit = i.priority === 'critical'
      const lift = crit ? 46 : i.priority === 'low' ? 24 : 34
      const g = new THREE.Group()
      g.userData.kind = 'incident'
      g.position.set(i.x, SLAB + 0.3, i.y)
      const color = crit ? SIGNAL : INK
      const foot = new THREE.Mesh(new THREE.CircleGeometry(r + 4, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: crit ? 0.32 : 0.2, depthWrite: false, toneMapped: false }))
      const edge = new THREE.Mesh(new THREE.RingGeometry(r + 3.2, r + 4.6, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, toneMapped: false }))
      const dot = new THREE.Mesh(new THREE.CircleGeometry(1.8, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, toneMapped: false }))
      dot.position.y = 0.05
      const stem = new THREE.Mesh(stemGeo, inkMat)
      stem.scale.set(1, lift, 1)
      stem.position.y = lift / 2
      stem.castShadow = true
      g.add(foot, edge, dot, stem)
      let ring: THREE.Mesh | undefined
      if (crit) {
        ring = new THREE.Mesh(new THREE.RingGeometry(r + 3.6, r + 5, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: SIGNAL, transparent: true, opacity: 1, depthWrite: false, toneMapped: false }))
        ring.position.y = 0.1
        g.add(ring)
      }
      g.scale.setScalar(1e-4)
      marks.add(g)
      return { id: i.id, top: new THREE.Vector3(i.x, SLAB + lift, i.y), ring }
    })
  }
  let posts: { id: string; top: THREE.Vector3 }[] = []
  function setPosts(list: Point[]) {
    marks.children.filter((c) => c.userData.kind === 'post').forEach((c) => marks.remove(c))
    posts = list.map((p) => {
      const g = new THREE.Group()
      g.userData.kind = 'post'
      g.position.set(p.x, SLAB, p.y)
      const pole = new THREE.Mesh(stemGeo, inkMat)
      pole.scale.set(0.7, 20, 0.7)
      pole.position.y = 10
      pole.castShadow = true
      g.add(pole)
      g.scale.setScalar(1e-4)
      marks.add(g)
      return { id: p.id, top: new THREE.Vector3(p.x, SLAB + 22, p.y) }
    })
  }

  // ---------- camera ----------
  const v = new THREE.Vector3()
  let W = 1
  let H = 1
  function resize(w: number, h: number) {
    W = Math.max(1, w)
    H = Math.max(1, h)
    renderer.setSize(W, H, false)
    renderer.domElement.style.width = `${W}px`
    renderer.domElement.style.height = `${H}px`
    camera.aspect = W / H
    camera.updateProjectionMatrix()
  }
  const tanHalf = Math.tan(((FOV / 2) * Math.PI) / 180)

  /** The camera that sees the ground exactly as the SVG plan draws it. */
  const planCam = (t: PlanTransform): Cam => ({ x: (W / 2 - t.tx) / t.k, z: (H / 2 - t.ty) / t.k, y: 0, d: H / 2 / (t.k * tanHalf), phi: Math.PI / 2, theta: 0, ox: 0, oy: 0 })

  /** The over-the-shoulder close-up: as close as the island's ground allows inside the frame. */
  const corners: THREE.Vector3[] = []
  let fitKey = ''
  let fitD = 0
  const closeCam = (f: Frame): Cam => {
    const b = focusBox!
    const c: Cam = { x: (b.x0 + b.x1) / 2, z: (b.y0 + b.y1) / 2, y: SLAB, d: 0, phi: CLOSE.phi, theta: CLOSE.theta, ox: W / 2 - (f.x + f.w / 2), oy: H / 2 - (f.y + f.h / 2) }
    const key = [b.x0, b.y0, b.x1, b.y1, f.x, f.y, f.w, f.h, W, H].map(Math.round).join()
    if (key !== fitKey) {
      corners.length = 0
      for (const x of [b.x0, b.x1]) for (const z of [b.y0, b.y1]) corners.push(new THREE.Vector3(x, SLAB, z))
      const fits = (d: number) => {
        place({ ...c, d })
        return corners.every((p) => {
          v.copy(p).project(camera)
          const sx = ((v.x + 1) / 2) * W
          const sy = ((1 - v.y) / 2) * H
          return v.z < 1 && sx >= f.x && sx <= f.x + f.w && sy >= f.y + 40 && sy <= f.y + f.h + 20
        })
      }
      let lo = 20
      let hi = 20_000
      for (let n = 0; n < 22; n++) {
        const mid = Math.sqrt(lo * hi)
        if (fits(mid)) hi = mid
        else lo = mid
      }
      fitD = hi * 0.88
      fitKey = key
    }
    return { ...c, d: fitD }
  }

  function place(c: Cam) {
    const cp = Math.cos(c.phi)
    camera.position.set(c.x + c.d * cp * Math.sin(c.theta), c.y + c.d * Math.sin(c.phi), c.z + c.d * cp * Math.cos(c.theta))
    // Up blends from "north" (looking straight down) to world up (looking ahead), so the turn is continuous.
    const s = Math.sin(c.phi)
    camera.up.set(-Math.sin(c.theta) * s, Math.cos(c.phi) + 1e-6, -Math.cos(c.theta) * s).normalize()
    camera.lookAt(c.x, c.y, c.z)
    camera.near = Math.max(1, c.d * 0.04)
    camera.far = c.d * 8 + 3000
    camera.setViewOffset(W, H, c.ox, c.oy, W, H)
    camera.updateProjectionMatrix()
  }

  // ---------- exploring the island: orbit all round, tilt, pan, zoom, tour ----------
  type Nav = { x: number; z: number; zoom: number; phi: number; theta: number }
  const zero = (): Nav => ({ x: 0, z: 0, zoom: 0, phi: 0, theta: 0 })
  let goal = zero()
  let cur = zero()
  let lastNow = 0
  let tour = false
  function resetNav(hard = false) {
    // Keep the heading's whole turns, so resetting never spins the long way round.
    const turns = Math.round((goal.theta + CLOSE.theta) / (Math.PI * 2)) * Math.PI * 2
    goal = { ...zero(), theta: hard ? 0 : turns }
    if (hard) {
      cur = zero()
      tour = false
    }
  }
  function stopTour() {
    if (!tour) return
    tour = false
    live.current.onTourEnd?.()
  }
  /** The close-up camera plus whatever the viewer has done to it, eased towards their latest input. */
  function withNav(c: Cam, now: number): Cam {
    const dt = lastNow ? Math.min(64, now - lastNow) : 16
    lastNow = now
    if (tour) goal.theta += dt * TOUR_RAD_PER_MS
    const a = 1 - Math.exp(-dt / 90)
    const aTurn = 1 - Math.exp(-dt / (tour ? 40 : 160))
    cur.x += (goal.x - cur.x) * a
    cur.z += (goal.z - cur.z) * a
    cur.zoom += (goal.zoom - cur.zoom) * a
    cur.phi += (goal.phi - cur.phi) * a
    cur.theta += (goal.theta - cur.theta) * aTurn
    return { ...c, x: c.x + cur.x, z: c.z + cur.z, d: c.d * Math.exp(cur.zoom), phi: Math.max(PHI_MIN, Math.min(PHI_MAX, c.phi + cur.phi)), theta: c.theta + cur.theta }
  }
  const clampGoal = () => {
    goal.zoom = Math.max(Math.log(0.18), Math.min(Math.log(2.6), goal.zoom))
    goal.phi = Math.max(PHI_MIN - CLOSE.phi, Math.min(PHI_MAX - CLOSE.phi, goal.phi))
    if (focusBox) {
      const rx = (focusBox.x1 - focusBox.x0) * 0.6
      const rz = (focusBox.y1 - focusBox.y0) * 0.6
      goal.x = Math.max(-rx, Math.min(rx, goal.x))
      goal.z = Math.max(-rz, Math.min(rz, goal.z))
    }
  }
  /** Move the ground with the pointer (screen pixels). */
  function panBy(dx: number, dy: number) {
    const c = shown
    if (!c) return
    const wpp = (2 * c.d * tanHalf) / H
    const th = c.theta
    const lift = Math.max(0.25, Math.sin(c.phi))
    goal.x += (-Math.cos(th) * dx - (Math.sin(th) * dy) / lift) * wpp
    goal.z += (Math.sin(th) * dx - (Math.cos(th) * dy) / lift) * wpp
    clampGoal()
  }
  const ray = new THREE.Raycaster()
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SLAB)
  const hit = new THREE.Vector3()
  /** Zoom by factor f (<1 = closer), keeping the ground under the screen point (sx, sy) where it is. */
  function zoomAt(f: number, sx?: number, sy?: number) {
    const c = shown
    if (!c) return
    const fr = live.current.frame
    sx ??= fr.x + fr.w / 2
    sy ??= fr.y + fr.h / 2
    const before = goal.zoom
    goal.zoom += Math.log(f)
    clampGoal()
    const real = Math.exp(goal.zoom - before)
    ray.setFromCamera(new THREE.Vector2((sx / W) * 2 - 1, -(sy / H) * 2 + 1), camera)
    if (ray.ray.intersectPlane(groundPlane, hit)) {
      const tx = c.x + (goal.x - cur.x)
      const tz = c.z + (goal.z - cur.z)
      goal.x += (hit.x - tx) * (1 - real)
      goal.z += (hit.z - tz) * (1 - real)
      clampGoal()
    }
  }
  function orbitBy(dx: number, dy: number) {
    goal.theta -= dx * 0.0065
    goal.phi += dy * 0.0045
    clampGoal()
  }

  const el = renderer.domElement
  el.tabIndex = -1
  const pointers = new Map<number, { x: number; y: number }>()
  let drag: 'orbit' | 'pan' | null = null
  const local = (e: { clientX: number; clientY: number }) => {
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  el.addEventListener('pointerdown', (e) => {
    if (!target || flight) return
    stopTour()
    el.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, local(e))
    // Like a model viewer: drag turns the island, right-drag (or Shift) slides it.
    drag = e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey || e.metaKey ? 'pan' : 'orbit'
  })
  el.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const now = local(e)
    if (pointers.size === 2) {
      const entries = [...pointers.entries()]
      const [pa, pb] = entries.map(([, p]) => p)
      const [a, b] = entries.map(([id, p]) => (id === e.pointerId ? now : p))
      const d0 = Math.hypot(pa.x - pb.x, pa.y - pb.y)
      const d1 = Math.hypot(a.x - b.x, a.y - b.y)
      if (d0 > 0 && d1 > 0) zoomAt(d0 / d1, (a.x + b.x) / 2, (a.y + b.y) / 2)
      goal.theta += Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(pb.y - pa.y, pb.x - pa.x)
      panBy((now.x - prev.x) / 2, (now.y - prev.y) / 2)
    } else if (drag === 'pan') panBy(now.x - prev.x, now.y - prev.y)
    else orbitBy(now.x - prev.x, now.y - prev.y)
    pointers.set(e.pointerId, now)
  })
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId)
    if (!pointers.size) drag = null
  }
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', up)
  el.addEventListener(
    'wheel',
    (e) => {
      if (!target || flight) return
      e.preventDefault()
      stopTour()
      const p = local(e)
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY
      zoomAt(Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0016)), p.x, p.y)
    },
    { passive: false },
  )
  el.addEventListener('dblclick', () => {
    stopTour()
    resetNav()
  })
  el.addEventListener('contextmenu', (e) => e.preventDefault())

  const controls: Zone3DControls = {
    zoomBy: (f) => {
      stopTour()
      zoomAt(f)
    },
    resetView: () => {
      stopTour()
      resetNav()
    },
    rotateBy: (r) => {
      stopTour()
      goal.theta += r
    },
    tiltBy: (r) => {
      stopTour()
      goal.phi += r
      clampGoal()
    },
    faceNorth: () => {
      stopTour()
      // North up is a total heading of 0: go to the nearest whole turn of it.
      const total = goal.theta + CLOSE.theta
      goal.theta = Math.round(total / (Math.PI * 2)) * Math.PI * 2 - CLOSE.theta
    },
    setTour: (on) => {
      tour = on && !!target
    },
  }

  // ---------- flight ----------
  let target: string | null = null
  let lastFocus: string | null = null
  let m = 0 // 0 = plan, 1 = close-up
  let flight: { dir: 1 | -1; start: number; from: Cam; m0: number } | null = null
  let shown: Cam | null = null
  let idle = true

  function fly(next: string | null, plan: PlanTransform) {
    if (next === target) return
    if (next) lastFocus = next
    target = next
    idle = false
    if (next && !shown) resetNav(true)
    if (!next) stopTour()
    // From wherever the camera is now, so a flight can be interrupted halfway. The clock starts
    // after the first frame is drawn (it matches the plan exactly), so a one-off cost never shows as a jump.
    flight = { dir: next ? 1 : -1, start: NaN, from: shown ?? planCam(plan), m0: m }
  }

  function frame(now: number, p: Zone3DProps, els: Els) {
    if (idle && !target) {
      el.style.visibility = 'hidden'
      return
    }
    el.style.visibility = 'visible'

    // ----- progress -----
    let cam: Cam
    if (flight) {
      const dur = flight.dir > 0 ? ENTER_MS : EXIT_MS
      if (Number.isNaN(flight.start)) flight.start = now + 1
      const u = clamp01((now - flight.start) / dur)
      const to = flight.dir > 0 && focusBox ? closeCam(p.frame) : planCam(p.plan)
      const f = flight.from
      // Position and zoom move first; the tilt follows (on the way in) or leads (on the way out).
      const ePos = inOutCubic(u)
      const eTilt = flight.dir > 0 ? inOutSine(win(0.12, 1, u)) : inOutSine(win(0, 0.82, u))
      cam = {
        x: lerp(f.x, to.x, ePos),
        z: lerp(f.z, to.z, ePos),
        y: lerp(f.y, to.y, ePos),
        d: Math.exp(lerp(Math.log(f.d), Math.log(to.d), ePos)),
        phi: lerp(f.phi, to.phi, eTilt),
        theta: lerp(f.theta, to.theta, eTilt),
        ox: lerp(f.ox, to.ox, ePos),
        oy: lerp(f.oy, to.oy, ePos),
      }
      m = flight.dir > 0 ? lerp(flight.m0, 1, u) : lerp(flight.m0, 0, u)
      lastNow = now
      if (u >= 1) {
        flight = null
        if (!target) {
          idle = true
          m = 0
          shown = null
          resetNav(true)
          if (p.svg.current) {
            p.svg.current.style.opacity = '1'
            p.svg.current.style.pointerEvents = ''
          }
          el.style.visibility = 'hidden'
          if (els.overlay) {
            els.overlay.style.opacity = '0'
            els.overlay.style.visibility = 'hidden'
          }
          p.onIdle()
          return
        }
      }
    } else {
      cam = target && focusBox ? withNav(closeCam(p.frame), now) : planCam(p.plan)
    }
    shown = cam
    place(cam)
    const canNavigate = !!target && !flight
    el.style.pointerEvents = canNavigate ? 'auto' : 'none'
    el.style.cursor = canNavigate ? (drag === 'pan' ? 'move' : drag ? 'grabbing' : 'grab') : ''

    // ----- choreography, all from m -----
    const others = 1 - smooth(win(0.04, 0.42, m))
    const rise = outCubic(win(0.22, 0.78, m))
    const pop = win(0.42, 1, m)
    const people = win(0.66, 0.98, m)
    const marksIn = win(0.78, 1, m)
    const svgOpacity = 1 - smooth(win(0, 0.26, m))

    if (p.svg.current) {
      p.svg.current.style.opacity = String(svgOpacity)
      p.svg.current.style.pointerEvents = m > 0.001 ? 'none' : ''
    }

    for (const z of zoneObjs) {
      const focusedZone = z.zone.id === lastFocus
      const r = focusedZone ? rise : 0
      const vis = focusedZone ? 1 : others
      z.group.visible = vis > 0.003
      z.line.visible = vis > 0.003
      z.group.scale.y = Math.max(1e-4, r)
      // Plan look (ink at 2.5% on paper) → the zone's color.
      z.top.color.copy(inkColor).lerp(z.fill, r)
      z.top.opacity = (0.025 + 0.975 * r) * vis
      z.top.depthWrite = r > 0.9
      z.top.transparent = r < 0.99
      z.side.opacity = r * vis
      z.side.transparent = r < 0.99
      z.line.position.y = SLAB * r + 0.3
      z.lineMat.color.set(p.troubled.has(z.zone.id) && focusedZone ? SIGNAL : INK)
      z.lineMat.opacity = vis * (focusedZone ? 1 - 0.55 * r : 1)
    }
    floorMat.opacity = 0.16 * rise
    island.visible = rise > 0.001
    poseIsland(pop, people, rise)

    for (const c of marks.children) c.scale.setScalar(Math.max(1e-4, outBack(marksIn)))
    // The critical ring pulses on the ground, the one loop the design allows.
    const pulse = (now % 2400) / 2400
    for (const s of stems) {
      if (!s.ring) continue
      const k = 1 + win(0, 0.8, pulse) * 1.8
      s.ring.scale.set(k, 1, k)
      ;(s.ring.material as THREE.MeshBasicMaterial).opacity = (1 - win(0, 0.8, pulse)) * marksIn
    }

    renderer.render(scene, camera)

    // ----- overlay: glyphs on top of stems, icons on top of posts, the zone name, the compass -----
    const toScreen = (pt: THREE.Vector3) => {
      v.copy(pt).project(camera)
      return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H] as const
    }
    if (els.overlay) {
      els.overlay.style.opacity = String(marksIn)
      els.overlay.style.visibility = marksIn > 0.02 ? 'visible' : 'hidden'
    }
    for (const s of stems) {
      const e = els.pins.get(s.id)
      if (!e) continue
      const [x, y] = toScreen(s.top)
      e.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${0.6 + 0.4 * outBack(marksIn)})`
    }
    for (const s of posts) {
      const e = els.pois.get(s.id)
      if (!e) continue
      const [x, y] = toScreen(s.top)
      e.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
    }
    if (els.label && focusBox) {
      // The name sits above whichever edge of the island is furthest away, however it is turned.
      const b = focusBox
      const mids: [number, number][] = [[(b.x0 + b.x1) / 2, b.y0], [(b.x0 + b.x1) / 2, b.y1], [b.x0, (b.y0 + b.y1) / 2], [b.x1, (b.y0 + b.y1) / 2]]
      let best: readonly [number, number] = [0, Infinity]
      for (const [x, z] of mids) {
        const sp = toScreen(new THREE.Vector3(x, SLAB, z))
        if (sp[1] < best[1]) best = sp
      }
      els.label.style.transform = `translate(${best[0]}px, ${best[1] - 22 - 10 * (1 - marksIn)}px) translate(-50%, -100%)`
    }
    const needle = p.compass?.current
    if (needle) needle.style.transform = `rotate(${cam.theta}rad)`
  }

  /** Compile every shader the close-up uses, and allocate the shadow map, while nothing is on screen. */
  function warm() {
    const probe = new THREE.Group()
    const a = new THREE.InstancedMesh(geos.box, stdMat, 1)
    a.setColorAt(0, new THREE.Color('#4FA3A5'))
    a.castShadow = a.receiveShadow = true
    const b = new THREE.InstancedMesh(geos.box, glowMat, 1)
    b.setColorAt(0, new THREE.Color('#8FD8EC'))
    const rockMesh = new THREE.Mesh(geos.box, new THREE.MeshStandardMaterial({ color: '#7A6A54', flatShading: true }))
    rockMesh.castShadow = true
    const ring = new THREE.Mesh(geos.box, new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false }))
    probe.add(a, b, rockMesh, ring)
    scene.add(probe)
    floorMat.opacity = 0.2
    camera.position.set(0, 200, 200)
    camera.lookAt(0, 0, 0)
    renderer.compile(scene, camera)
    renderer.render(scene, camera)
    scene.remove(probe)
    floorMat.opacity = 0
    a.dispose()
    b.dispose()
    ;(rockMesh.material as THREE.Material).dispose()
    ;(ring.material as THREE.Material).dispose()
    renderer.clear()
  }

  function dispose() {
    clearIsland()
    renderer.dispose()
    el.remove()
    Object.values(geos).forEach((g) => g.dispose())
    stemGeo.dispose()
    stdMat.dispose()
    glowMat.dispose()
    inkMat.dispose()
    floorMat.dispose()
    envTex.dispose()
    pmrem.dispose()
  }

  return { setZones, setFocusZone, setIncidents, setPosts, resize, fly, frame, dispose, warm, controls }
}
