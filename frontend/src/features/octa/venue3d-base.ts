// The official map as a diorama (ported from the Nibiru 3D prototype, night palette): sea, sand, streets,
// railway, the ground surfaces, extruded buildings at their real height, stages with truss and LED facing
// where the map says, ferris wheel, planets, domes, instanced trees, parked cars, tents, buses, captions
// painted on the ground. Everything stands on levels above the plain ground (surfaces 1.0 to 1.4 m, things
// on Y); venue3d.ts puts the zones' tint above Y and the people on `walk`. Static, except the ferris
// wheel and the stage light beams (animate).
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { densify, inPoly, offset, CAR_COLORS, TENT_COLORS, type BaseMap } from './basemap-data'
import type { World, XY } from './world'

export const Y = 1.6 // the standing surface for everything the map puts on the ground
export interface Beam {
  cone: THREE.Object3D
  base: number
  phase: number
}
interface Inst {
  x: number
  y: number
  z: number
  sx?: number
  sy?: number
  sz?: number
  ry?: number
  c?: string
}

const rng = (s: number) => () => {
  s = (s + 0x6d2b79f5) >>> 0
  let t = s
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const shade = (hex: string, k: number) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')
const lineSegs = (pts: XY[]) => pts.slice(1).map((p, i) => [pts[i], p] as [XY, XY])

const SURF: Record<string, [string, number]> = { iarbă: ['#27442f', 1.0], beton: ['#2a2827', 1.08], terasă: ['#3a322b', 1.16], piațetă: ['#4a423a', 1.24], alee: ['#3b342d', 1.32], nisip: ['#2a2518', 1.4] }
const FLAT: Record<string, [string, number]> = { park: ['#262625', 1.4], bus: ['#262625', 1.4], camp: ['#183222', 1.45], court_p: ['#244584', 1.6], court_b: ['#8f5224', 1.6], skate: ['#4a5a68', 1.55], track: ['#4a2c3e', 1.55] }
// ---------- procedural textures (drawn on a canvas, nothing copied): one tile, repeated in metres ----------
type Paint = (g: CanvasRenderingContext2D, n: number, r: () => number) => void
const lighten = (hex: string, k: number) => shade(hex, k)
const PAINT: Record<string, [Paint, number]> = {
  // grass: speckles of lighter and darker blades
  iarbă: [(g, n, r) => {
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = r() < 0.5 ? 'rgb(120 200 110 / .16)' : 'rgb(0 20 0 / .22)'
      g.fillRect(r() * n, r() * n, 1 + r() * 2, 2 + r() * 4)
    }
  }, 6],
  // pavers: running-bond bricks, 0.5 x 0.25 m
  alee: [(g, n, r) => bricks(g, n, r, 16, 8), 4],
  piațetă: [(g, n, r) => bricks(g, n, r, 8, 8), 4],
  // deck: planks with a few darker boards
  terasă: [(g, n, r) => {
    const rows = 14
    for (let i = 0; i < rows; i++) {
      g.fillStyle = `rgb(0 0 0 / ${0.05 + r() * 0.18})`
      g.fillRect(0, (i * n) / rows, n, n / rows - 2)
      g.fillStyle = 'rgb(0 0 0 / .45)'
      g.fillRect(0, ((i + 1) * n) / rows - 2, n, 2)
      g.fillRect(((i * 37) % 7) * (n / 7), (i * n) / rows, 2, n / rows)
    }
  }, 4],
  // concrete: big slabs with joints and stains
  beton: [(g, n, r) => {
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgb(${r() < 0.5 ? '255 255 255' : '0 0 0'} / ${0.03 + r() * 0.05})`
      g.beginPath()
      g.arc(r() * n, r() * n, 6 + r() * 30, 0, 7)
      g.fill()
    }
    g.fillStyle = 'rgb(0 0 0 / .4)'
    for (const k of [0, n / 2]) (g.fillRect(k, 0, 2, n), g.fillRect(0, k, n, 2))
  }, 6],
  // sand: fine grain
  nisip: [(g, n, r) => {
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = r() < 0.5 ? 'rgb(255 230 170 / .12)' : 'rgb(0 0 0 / .14)'
      g.fillRect(r() * n, r() * n, 1.5, 1.5)
    }
  }, 5],
}
function bricks(g: CanvasRenderingContext2D, n: number, r: () => number, cols: number, rows: number) {
  const w = n / cols
  const h = n / (rows * 2)
  for (let y = 0; y < rows * 2; y++)
    for (let x = -1; x < cols; x++) {
      const ox = (y % 2) * (w / 2)
      g.fillStyle = `rgb(${r() < 0.5 ? '255 255 255' : '0 0 0'} / ${0.02 + r() * 0.08})`
      g.fillRect(x * w + ox + 1, y * h + 1, w - 2, h - 2)
      g.fillStyle = 'rgb(0 0 0 / .5)'
      g.fillRect(x * w + ox, y * h, 1.5, h)
    }
  g.fillStyle = 'rgb(0 0 0 / .5)'
  for (let y = 0; y < rows * 2; y++) g.fillRect(0, y * h, n, 1.5)
}
// facades: panel seams, a lit band of windows / serving hatches at eye height, a dark plinth
const FACADE: Paint = (g, n, r) => {
  g.fillStyle = 'rgb(0 0 0 / .25)'
  for (let x = 0; x < n; x += n / 4) g.fillRect(x, 0, 2, n)
  g.fillStyle = 'rgb(0 0 0 / .35)'
  g.fillRect(0, n * 0.86, n, n * 0.14)
  for (let i = 0; i < 4; i++) {
    const lit = r() < 0.7
    g.fillStyle = lit ? 'rgb(255 214 150 / .95)' : 'rgb(20 10 20 / .8)'
    g.fillRect(i * (n / 4) + 6, n * 0.42, n / 4 - 12, n * 0.2)
    if (lit) (g.fillStyle = 'rgb(255 255 255 / .35)'), g.fillRect(i * (n / 4) + 6, n * 0.42, n / 4 - 12, 3)
  }
  g.fillStyle = 'rgb(255 255 255 / .12)'
  g.fillRect(0, n * 0.04, n, 3) // roof edge highlight
}

const GROUND_TEXT: Record<string, number> = { CAMPING: 200, PARCARE: 160, HELIPORT: 160, 'STAȚIE\nAUTOBUZ': 150, 'DN 39': 140, 'STR. EMIL COSTINESCU': 300, 'MAREA NEAGRĂ': 300 }

export function addOfficialBase(scene: THREE.Scene, renderer: THREE.WebGLRenderer, world: World, base: BaseMap, keep: <T extends { dispose(): void }>(x: T) => T, beams: Beam[]) {
  const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) => keep(new THREE.MeshStandardMaterial({ color, roughness: 0.92, ...extra }))
  const glowMat = (color: string, emissive: string, k: number) => mat(color, { emissive, emissiveIntensity: k }) // night: the pinks glow
  // A repeating canvas texture: `base` filled, `paint` on top, one tile = `metres` (x and y; facades: w x h).
  const tile = (base: string, paint: Paint, metres: number, mh = metres, seed = 7) => {
    const n = 256
    const cv = document.createElement('canvas')
    cv.width = cv.height = n
    const g = cv.getContext('2d')!
    g.fillStyle = base
    g.fillRect(0, 0, n, n)
    paint(g, n, rng(seed))
    const t = keep(new THREE.CanvasTexture(cv))
    t.colorSpace = THREE.SRGBColorSpace
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(1 / metres, 1 / mh)
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    return t
  }
  const slab = (ring: XY[], top: number, thick: number) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(ring.map((p) => new THREE.Vector2(p[0], p[1]))), { depth: thick, bevelEnabled: false })
    g.rotateX(Math.PI / 2)
    g.translate(0, top, 0)
    return g
  }
  const flat = (ring: XY[], y: number) => {
    const g = new THREE.ShapeGeometry(new THREE.Shape(ring.map((p) => new THREE.Vector2(p[0], -p[1]))))
    g.rotateX(-Math.PI / 2)
    g.translate(0, y, 0)
    return g
  }
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, cast = false) => {
    const o = new THREE.Mesh(geo, m)
    o.castShadow = cast
    o.receiveShadow = true
    scene.add(o)
    return o
  }
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D, cast = true) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
    o.position.set(x, y + h / 2, z)
    o.castShadow = cast
    o.receiveShadow = true
    parent.add(o)
    return o
  }
  const dummy = new THREE.Object3D()
  const inst = (geo: THREE.BufferGeometry, m: THREE.Material, list: Inst[], cast = true) => {
    const im = new THREE.InstancedMesh(geo, m, list.length)
    list.forEach((o, i) => {
      dummy.position.set(o.x, o.y, o.z)
      dummy.rotation.set(0, o.ry ?? 0, 0)
      dummy.scale.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1)
      dummy.updateMatrix()
      im.setMatrixAt(i, dummy.matrix)
      if (o.c) im.setColorAt(i, new THREE.Color(o.c))
    })
    im.castShadow = cast
    im.receiveShadow = true
    im.frustumCulled = false
    scene.add(im)
    return im
  }
  const BOX = new THREE.BoxGeometry(1, 1, 1)
  const DISC = new THREE.CylinderGeometry(0.5, 0.5, 1, 20)
  // a thick polyline: a box per segment, a disc per vertex (round joins)
  const strip = (segs: [XY, XY][], width: number, top: number, thick: number, m: THREE.Material) => {
    const bs = segs.map(([a, b]) => ({ x: (a[0] + b[0]) / 2, y: top - thick / 2, z: (a[1] + b[1]) / 2, sx: Math.hypot(b[0] - a[0], b[1] - a[1]), sy: thick, sz: width, ry: -Math.atan2(b[1] - a[1], b[0] - a[0]) }))
    const seen = new Set<string>()
    const ds: Inst[] = []
    for (const [a, b] of segs) for (const p of [a, b]) {
      const k = p[0].toFixed(1) + ',' + p[1].toFixed(1)
      if (!seen.has(k)) {
        seen.add(k)
        ds.push({ x: p[0], y: top - thick / 2, z: p[1], sx: width, sy: thick, sz: width })
      }
    }
    inst(BOX, m, bs, false)
    inst(DISC, m, ds, false)
  }

  // ---------- sea (shader), sand, streets, railway ----------
  const spin: ((t: number) => void)[] = []
  const seaUniforms = { uT: { value: 0 }, uShallow: { value: new THREE.Color('#123850') }, uDeep: { value: new THREE.Color('#081a2a') }, uFoam: { value: new THREE.Color('#245a78') }, uO: { value: new THREE.Vector2() }, uN: { value: new THREE.Vector2() } }
  const { coast } = base
  if (coast) {
    const seaMat = keep(
      new THREE.ShaderMaterial({
        uniforms: seaUniforms,
        vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: `uniform float uT; uniform vec3 uShallow, uDeep, uFoam; uniform vec2 uO, uN; varying vec3 vP;
      void main(){
        float d = dot(vP.xz - uO, uN);
        vec3 c = mix(uShallow, uDeep, smoothstep(0., 190., d));
        float w = sin(d * 0.33 + uT * 1.1 + sin(vP.z * 0.03 + uT * .5) * 2.6) * .5 + .5;
        float line = smoothstep(.9, 1., w) * (1. - smoothstep(0., 280., d) * .55);
        float sp = sin(vP.x * .23 + uT * .9) * sin(vP.z * .19 - uT * .7); sp = smoothstep(.78, 1., sp) * .22;
        float foam = 1. - smoothstep(0., 6. + sin(vP.z * .2 + uT) * 1.6, d);
        c = mix(c, uFoam, clamp(line * .55 + sp + foam * .9, 0., 1.));
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
      }),
    )
    const sh = coast.shore
    const a = sh[0]
    const b = sh.at(-1)!
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const dir: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]
    const far = 3000
    const ext: XY[] = [[a[0] - dir[0] * far, a[1] - dir[1] * far], ...sh, [b[0] + dir[0] * far, b[1] + dir[1] * far]] // the sea runs on past the map's ends
    add(flat([...ext, [ext.at(-1)![0] + far, ext.at(-1)![1]], [ext[0][0] + far, ext[0][1]]], 0.3), seaMat)
    let n: XY = [dir[1], -dir[0]]
    if (n[0] < 0) n = [-n[0], -n[1]] // east-pointing normal
    seaUniforms.uO.value.set(...sh[Math.floor(sh.length / 2)])
    seaUniforms.uN.value.set(...n)
    add(slab(coast.sand, 0.4, 0.4), mat('#2a2518'))
    const road = mat('#222222')
    const dash = mat('#454545')
    strip(lineSegs(coast.dn39), 22, 0.7, 0.4, road)
    strip(lineSegs(coast.costin), 15, 0.7, 0.4, road)
    for (const line of [coast.dn39, coast.costin]) {
      const dl = densify(line, 9)
      const ds: Inst[] = []
      for (let i = 0; i + 1 < dl.length; i += 2) {
        const p = dl[i]
        const q = dl[i + 1]
        ds.push({ x: (p[0] + q[0]) / 2, y: 0.78, z: (p[1] + q[1]) / 2, sx: Math.hypot(q[0] - p[0], q[1] - p[1]) * 0.9, sy: 0.15, sz: 0.7, ry: -Math.atan2(q[1] - p[1], q[0] - p[0]) })
      }
      inst(BOX, dash, ds, false)
    }
    spin.push((t) => (seaUniforms.uT.value = t))
  }
  for (const [t, [color, y]] of Object.entries(SURF)) {
    const p = PAINT[t]
    // textured surfaces carry their colour in the map (a bit lighter, so the pattern reads at night)
    const m = p ? mat('#ffffff', { map: tile(lighten(color, 1.35), p[0], p[1], p[1], t.length * 11) }) : mat(color)
    for (const q of base.surf.filter((s) => s.type === t)) add(flat(q.ring, y), m)
  }
  if (base.rail) {
    add(flat(base.rail.ring, 1.5), mat('#262524'))
    const dl = densify(base.rail.line, 2.6)
    const sl: Inst[] = []
    for (let i = 0; i + 1 < dl.length; i++) sl.push({ x: dl[i][0], y: 1.75, z: dl[i][1], sx: 0.9, sy: 0.35, sz: 5.4, ry: -Math.atan2(dl[i + 1][1] - dl[i][1], dl[i + 1][0] - dl[i][0]) })
    inst(BOX, mat('#3a3633'), sl, false)
    const mr = mat('#6a6a6a', { metalness: 0.5, roughness: 0.4 })
    for (const o of [1.4, -1.4]) strip(lineSegs(offset(base.rail.line, o)), 0.55, 2.1, 0.3, mr)
  }
  const lc = base.levelCrossing
  if (lc) {
    const bm = mat('#9a0f55')
    const wm = mat('#999999')
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) box(1.4, 2.5, 1.4, i % 2 ? wm : bm, lc[0] + s * 7, Y, lc[1] - 6 + i * 2.4, scene)
  }

  // ---------- parking: cars, heliport, buses ----------
  const heli = base.heli
  if (base.cars.length) {
    const cars = base.cars.map((c) => ({ x: c.x + 1.5, y: Y + 0.95, z: c.y + 3.2, c: CAR_COLORS[c.c] }))
    inst(new RoundedBoxGeometry(3, 1.3, 6.4, 3, 0.55), keep(new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.15 })), cars)
    inst(new RoundedBoxGeometry(2.5, 1.1, 3.2, 3, 0.45), keep(new THREE.MeshStandardMaterial({ color: '#2a1d30', roughness: 0.2, metalness: 0.4 })), cars.map((c) => ({ ...c, y: c.y + 1.05, z: c.z - 0.2, c: undefined })), false)
  }
  {
    const cv = document.createElement('canvas')
    cv.width = cv.height = 256
    const g = cv.getContext('2d')!
    g.fillStyle = '#6a6561'
    g.beginPath()
    g.arc(128, 128, 126, 0, 7)
    g.fill()
    g.strokeStyle = '#fff'
    g.lineWidth = 7
    g.beginPath()
    g.arc(128, 128, 104, 0, 7)
    g.stroke()
    g.fillStyle = '#fff'
    g.font = '800 130px sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('H', 128, 136)
    const tex = keep(new THREE.CanvasTexture(cv))
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const hm = new THREE.Mesh(new THREE.CircleGeometry(21, 48), keep(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 })))
    hm.rotation.x = -Math.PI / 2
    hm.position.set(heli[0], Y + 0.1, heli[1])
    hm.receiveShadow = true
    scene.add(hm)
  }
  if (base.buses) {
    const bb = base.buses
    const bm = mat('#8a4a6c')
    const wm = keep(new THREE.MeshStandardMaterial({ color: '#4a2a50', roughness: 0.3 }))
    for (let i = 0; i < 5; i++) {
      const gr = new THREE.Group()
      gr.position.set(bb.x0 + 16 + i * 14, Y, bb.y0 + 18 + (i % 2) * 18 + 11)
      gr.rotation.y = ((28 - (i % 2) * 6) * Math.PI) / 180
      const body = new THREE.Mesh(new RoundedBoxGeometry(3.8, 3.6, 12, 3, 0.8), bm)
      body.position.y = 2.1
      body.castShadow = body.receiveShadow = true
      gr.add(body)
      box(3.9, 1, 10.5, wm, 0, 2.4, 0, gr, false)
      scene.add(gr)
    }
  }

  // ---------- camping tents ----------
  if (base.tents.length) {
    const sh = new THREE.Shape([new THREE.Vector2(-2.9, 0), new THREE.Vector2(2.9, 0), new THREE.Vector2(0, 3.6)])
    const tg = new THREE.ExtrudeGeometry(sh, { depth: 6.6, bevelEnabled: false })
    tg.translate(0, 0, -3.3)
    inst(tg, keep(new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true })), base.tents.map((t) => ({ x: t.x + 2.6, y: Y, z: t.y + 3.4, c: TENT_COLORS[t.c] })))
  }

  // ---------- fun park: planets, domes, ferris wheel ----------
  const planetTex = (c1: string, c2: string, band: number, seed: number) => {
    const cv = document.createElement('canvas')
    cv.width = 256
    cv.height = 128
    const g = cv.getContext('2d')!
    const r = rng(seed)
    g.fillStyle = c1
    g.fillRect(0, 0, 256, 128)
    const n = band ? 14 : 5
    for (let i = 0; i < n; i++) {
      g.fillStyle = (i % 2 ? c2 : '#ffffff') + (band ? '88' : '33')
      g.fillRect(0, r() * 128, 256, band ? 5 + r() * 12 : 8 + r() * 22)
    }
    if (!band) for (let i = 0; i < 18; i++) {
      g.fillStyle = c2 + '66'
      g.beginPath()
      g.ellipse(r() * 256, r() * 128, 6 + r() * 14, 4 + r() * 8, 0, 0, 7)
      g.fill()
    }
    const t = keep(new THREE.CanvasTexture(cv))
    t.colorSpace = THREE.SRGBColorSpace
    t.wrapS = THREE.RepeatWrapping
    return t
  }
  base.prop
    .filter((q) => q.type === 'sphere')
    .forEach((q, i) => {
      const c1 = q.color || '#cc88cc'
      const c2 = shade(c1, 0.55)
      const band = c1.toLowerCase() === '#d9b87c' ? 2 : i % 2
      const rr = q.h * 1.25
      const m = new THREE.Mesh(new THREE.SphereGeometry(rr, 40, 24), keep(new THREE.MeshStandardMaterial({ map: planetTex(c1, c2, band, 11 + i), roughness: 0.55 })))
      m.position.set(q.xy[0], Y + rr, q.xy[1])
      m.rotation.y = i
      m.castShadow = m.receiveShadow = true
      scene.add(m)
      if (band === 2) { // Saturn's ring
        const rc = document.createElement('canvas')
        rc.width = 256
        rc.height = 1
        const g = rc.getContext('2d')!
        const gr = g.createLinearGradient(0, 0, 256, 0)
        gr.addColorStop(0, '#0000')
        gr.addColorStop(0.15, '#F4DDF8')
        gr.addColorStop(0.5, '#C99AD6')
        gr.addColorStop(0.7, '#F4DDF8')
        gr.addColorStop(1, '#0000')
        g.fillStyle = gr
        g.fillRect(0, 0, 256, 1)
        const rt = keep(new THREE.CanvasTexture(rc))
        rt.colorSpace = THREE.SRGBColorSpace
        const rg = new THREE.RingGeometry(rr * 1.35, rr * 2.2, 64)
        const uv = rg.attributes.uv
        const pos = rg.attributes.position
        for (let k = 0; k < uv.count; k++) uv.setXY(k, (Math.hypot(pos.getX(k), pos.getY(k)) - rr * 1.35) / (rr * 0.85), 0.5)
        const ring = new THREE.Mesh(rg, keep(new THREE.MeshStandardMaterial({ map: rt, side: THREE.DoubleSide, transparent: true, roughness: 0.6 })))
        ring.rotation.x = -Math.PI / 2 + 0.35
        ring.rotation.y = 0.3
        ring.position.copy(m.position)
        ring.castShadow = true
        scene.add(ring)
      }
    })
  for (const q of base.prop.filter((p) => p.type === 'dome')) {
    const c = q.color || '#f353e6'
    const m = new THREE.Mesh(new THREE.SphereGeometry(q.h || 6, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), mat(shade(c, 0.6)))
    m.position.set(q.xy[0], Y, q.xy[1])
    m.castShadow = m.receiveShadow = true
    scene.add(m)
  }
  const pm = mat('#a30f5c')
  const pm2 = mat('#8a4a6c')
  const pm3 = mat('#4a1d40')
  const wheelB = base.bld.find((b) => b.kind === 'wheel')
  if (wheelB) {
    const gr = new THREE.Group()
    gr.position.set(wheelB.c[0], Y, wheelB.c[1])
    gr.scale.setScalar(Math.max(0.8, (Math.max(wheelB.bb.x1 - wheelB.bb.x0, wheelB.bb.y1 - wheelB.bb.y0) / 2 + 3) / 13))
    scene.add(gr)
    const R0 = 13
    const hub = 16.5
    for (const s of [-2.2, 2.2]) for (const t of [-1, 1]) {
      const l = box(0.9, hub + 1, 0.9, pm3, s, 0, 0, gr)
      l.position.set(t * 3.0, hub / 2, s)
      l.rotation.z = -t * 0.18
    }
    const wheel = new THREE.Group()
    wheel.position.y = hub
    gr.add(wheel)
    const t1 = new THREE.Mesh(new THREE.TorusGeometry(R0, 0.45, 8, 60), pm)
    t1.castShadow = true
    wheel.add(t1, new THREE.Mesh(new THREE.TorusGeometry(R0 * 0.62, 0.25, 6, 40), pm2))
    const gon: THREE.Group[] = []
    const white = mat('#b8b8b8')
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(R0, 0.28, 0.28), pm3)
      spoke.position.set((Math.cos(a) * R0) / 2, (Math.sin(a) * R0) / 2, 0)
      spoke.rotation.z = a
      wheel.add(spoke)
      const gp = new THREE.Group()
      gp.position.set(Math.cos(a) * R0, Math.sin(a) * R0, 0)
      const cab = new THREE.Mesh(new RoundedBoxGeometry(2.4, 2.2, 2.4, 2, 0.5), i % 2 ? white : pm2)
      cab.position.y = -1.3
      cab.castShadow = true
      gp.add(cab)
      wheel.add(gp)
      gon.push(gp)
    }
    const hubm = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 4.5, 16), pm3)
    hubm.rotation.x = Math.PI / 2
    wheel.add(hubm)
    spin.push((t) => {
      wheel.rotation.z = t * 0.12
      for (const g of gon) g.rotation.z = -wheel.rotation.z
    })
  }

  // ---------- stages, gates ----------
  const bld = glowMat('#8a4a6c', '#000000', 0)
  const bld2 = glowMat('#a20f5f', '#E0157A', 1.4)
  const bld3 = mat('#4a1d40')
  const stagePts: THREE.Vector3[] = []
  const cone = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
  const stageAt = (px: number, pz: number, w: number, d: number, ang: number, sc: number) => {
    const g = new THREE.Group()
    g.position.set(px, Y, pz)
    g.rotation.y = -ang
    g.scale.setScalar(sc) // local +z faces the crowd
    scene.add(g)
    const led = keep(new THREE.MeshStandardMaterial({ color: '#ff5fb0', roughness: 0.3, emissive: '#ff2f9a', emissiveIntensity: 2.2 }))
    box(w + 4, 2, d, bld3, 0, 0, 0, g)
    box(w * 0.96, 15, d * 0.36, bld, 0, 2, -d * 0.32, g)
    box(w * 0.64, 8, 0.6, led, 0, 6, -d * 0.32 + d * 0.18 + 0.3, g, false)
    for (const s of [-1, 1]) {
      box(8, 20, 8, bld3, s * (w / 2 - 1), 2, -d * 0.1, g)
      box(9, 1.2, 9, bld2, s * (w / 2 - 1), 22, -d * 0.1, g)
      box(3, 11, 3, bld3, s * w * 0.46, 2, d * 0.3, g)
    }
    const roof = box(w + 8, 2.4, d * 0.8, bld2, 0, 0, 0, g)
    roof.position.set(0, 21.5, -d * 0.06)
    roof.rotation.x = 0.16
    box(w + 4, 1, 1, bld3, 0, 18.4, d * 0.34, g)
    box(w + 4, 1, 1, bld3, 0, 20.2, d * 0.34 + 0.2, g)
    for (let i = 0; i < w / 4; i++) box(0.5, 2.6, 0.5, bld3, -w / 2 + 2 + i * 4, 18.2, d * 0.34, g, false)
    box(w * 0.9, 0.5, 2.2, mat('#d6c6d0'), 0, 2, d / 2 - 0.4, g, false)
    // light beams over the crowd, swung a little each frame
    const n = Math.max(3, Math.round(w / 14))
    const len = Math.max(60, w * 1.6)
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(len * 0.16, len, 24, 1, true), cone)
      c.geometry.translate(0, -len / 2, 0)
      const pivot = new THREE.Group()
      pivot.position.set(-w / 2 + (w * (i + 0.5)) / n, 20.8, d / 2)
      pivot.add(c)
      const b0 = 0.5 + (i % 2) * 0.25
      pivot.rotation.x = -b0
      g.add(pivot)
      beams.push({ cone: pivot, base: b0, phase: i * 1.7 })
    }
    stagePts.push(new THREE.Vector3(px, Y + 14, pz))
  }
  const FACE: Record<string, XY> = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] }
  // A stage the map gives no facing turns to its crowd: the nearest stage zone, snapped to N/E/S/W.
  const crowds = world.zones.filter((z) => z.kind === 'stage')
  const towardCrowd = (c: XY): XY => {
    let best: XY = [0, 1]
    let bd = Infinity
    for (const z of crowds) {
      const dx = z.center[0] - c[0]
      const dy = z.center[1] - c[1]
      const d = Math.hypot(dx, dy)
      if (d > 1 && d < bd) ((bd = d), (best = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)]))
    }
    return best
  }
  for (const b of base.bld.filter((x) => x.kind === 'stage')) {
    const f = FACE[b.face ?? ''] ?? towardCrowd(b.c)
    const vert = f[0] !== 0
    const w = b.bb.x1 - b.bb.x0
    const d = b.bb.y1 - b.bb.y0
    const sw = vert ? d : w
    const sd = vert ? w : d
    const sc = Math.max(0.45, Math.min(1.3, sw / 40))
    stageAt(b.c[0], b.c[1], sw / sc, sd / sc, Math.atan2(f[1], f[0]) - Math.PI / 2, sc)
  }
  const fp = world.zoneById['zone:fun-park']?.ring
  for (const a of world.assets.filter((x) => x.assetKind === 'gate' && !(fp && inPoly(fp, x.at[0], x.at[1])))) {
    const g = new THREE.Group()
    g.position.set(a.at[0], Y, a.at[1])
    scene.add(g)
    for (const s of [-1, 1]) box(1.6, 7, 1.6, bld2, s * 6, 0, 0, g)
    box(14, 1.8, 2.2, bld2, 0, 7, 0, g)
  }

  // ---------- trees ----------
  {
    const rr = rng(7)
    const t1: Inst[] = []
    const t2: Inst[] = []
    const tr: Inst[] = []
    for (const [x, y, r] of base.trees) {
      const rad = r * 0.85
      const trunk = 2 + rr() * 1.5
      const fl = 0.82 + rr() * 0.25
      const ry = rr() * 6
      tr.push({ x, y: Y + trunk / 2, z: y, sy: trunk })
      t1.push({ x, y: Y + trunk + rad * fl * 0.8, z: y, sx: rad, sy: rad * fl, sz: rad, ry })
      t2.push({ x: x - rad * 0.2, y: Y + trunk + rad * fl * 1.15, z: y - rad * 0.25, sx: rad * 0.62, sy: rad * 0.55, sz: rad * 0.62, ry })
    }
    const ico = new THREE.IcosahedronGeometry(1, 1)
    inst(ico, mat('#1f4a2c', { flatShading: true }), t1)
    inst(ico, mat('#2f7a42', { flatShading: true }), t2)
    inst(new THREE.CylinderGeometry(0.35, 0.55, 1, 6), mat('#2c1d14'), tr)
  }

  // ---------- buildings, flat areas, fences ----------
  // walls: the same palette, with a facade texture (one tile = 2.4 m wide, 3.6 m tall: one storey)
  const facade = (color: string, extra: THREE.MeshStandardMaterialParameters = {}, seed = 3) =>
    mat('#ffffff', { map: tile(color, FACADE, 2.4, 3.6, seed), emissiveMap: null, ...extra })
  const BM: Record<string, THREE.Material> = {
    food: facade('#8a4a6c', {}, 3),
    bar: facade('#4a1d40', {}, 5),
    spons: facade('#a20f5f', { emissive: '#E0157A', emissiveIntensity: 0.6 }, 9),
    gate: facade('#a20f5f', { emissive: '#E0157A', emissiveIntensity: 0.6 }, 13),
    util: facade('#4a2e45', {}, 17),
    med: facade('#4a1d40', {}, 19),
  }
  const flatM: Record<string, THREE.Material> = {}
  const fenceM = mat('#a20f5f')
  const roofM = glowMat('#a56a8a', '#ff5fb0', 0.4)
  for (const b of base.bld) {
    const k = b.kind
    if (k === 'stage' || k === 'wheel') continue
    if (FLAT[k]) {
      const [color, y] = FLAT[k]
      flatM[k] ||= mat(color)
      add(slab(b.ring, Y + (y - 1.6) + 0.3, 0.3), flatM[k])
      if (k === 'track') strip(lineSegs([...b.ring, b.ring[0]]), 0.7, Y + 1.2, 1.2, fenceM)
    } else if (k === 'fence') strip(lineSegs([...b.ring, b.ring[0]]), 0.6, Y + 2.2, 2.2, fenceM)
    else {
      const h = b.h || 3.6
      add(slab(b.ring, Y + h, h), BM[k] ?? BM.food, true)
      add(slab(b.ring, Y + h + 0.3, 0.3), roofM)
    }
  }

  // ---------- street lamps along the walkways: a pole and a glowing pink head every ~22 m ----------
  {
    const nodes = world.walk.nodes
    const poles: Inst[] = []
    const heads: Inst[] = []
    const seen = new Set<string>()
    nodes.forEach((a, i) =>
      world.walk.adj[i]?.forEach(([j]) => {
        const key = i < j ? `${i}-${j}` : `${j}-${i}`
        if (seen.has(key) || !nodes[j]) return
        seen.add(key)
        const b = nodes[j]
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        const nx = -(b[1] - a[1]) / (len || 1)
        const nz = (b[0] - a[0]) / (len || 1)
        for (let d = 11; d < len - 5; d += 22) {
          const k = d / len
          const side = (poles.length % 2 ? 1 : -1) * 3
          const x = a[0] + (b[0] - a[0]) * k + nx * side
          const z = a[1] + (b[1] - a[1]) * k + nz * side
          poles.push({ x, y: Y + 2.5, z, sy: 5 })
          heads.push({ x, y: Y + 5.1, z })
        }
      }),
    )
    if (poles.length) {
      inst(new THREE.CylinderGeometry(0.08, 0.12, 1, 6), mat('#1a1a1f', { metalness: 0.6, roughness: 0.4 }), poles, false)
      inst(new THREE.SphereGeometry(0.32, 10, 8), keep(new THREE.MeshStandardMaterial({ color: '#ffd0ea', emissive: '#ff4fa8', emissiveIntensity: 3 })), heads, false)
    }
  }

  // ---------- captions painted on the ground ----------
  for (const l of base.labels) {
    const size = GROUND_TEXT[l.text] ?? 150
    const lines = l.text.split('\n')
    const cv = document.createElement('canvas')
    cv.width = 1024
    cv.height = 256
    const tex = keep(new THREE.CanvasTexture(cv))
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const g = cv.getContext('2d')!
    g.font = `650 ${lines.length > 1 ? 84 : Math.min(110, Math.floor(900 / (lines[0].length * 0.78)))}px 'Inter Tight Variable', system-ui, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineJoin = 'round'
    g.lineWidth = 14
    g.strokeStyle = '#050505'
    g.fillStyle = 'rgb(255 255 255 / .66)'
    lines.forEach((t, i) => {
      const yy = 128 + (i - (lines.length - 1) / 2) * 96
      const sp = t.split('').join(' ')
      g.strokeText(sp, 512, yy)
      g.fillText(sp, 512, yy)
    })
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size / 4), keep(new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false })))
    m.rotation.x = -Math.PI / 2
    m.rotation.z = -(l.rot * Math.PI) / 180
    m.position.set(l.xy[0], l.small ? Y : Y + 0.6, l.xy[1])
    m.renderOrder = 5
    scene.add(m)
  }

  // ---------- night light, shadows ----------
  const bnd = base.bounds
  const cx = (bnd.x0 + bnd.x1) / 2
  const cz = (bnd.y0 + bnd.y1) / 2
  const hemi = new THREE.HemisphereLight('#8aa0f0', '#4a3a70', 1.9)
  const sun = new THREE.DirectionalLight('#9ab4ff', 1.9)
  sun.position.set(cx - 420, 800, cz + 380)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.6
  sun.shadow.radius = 3
  const sc = sun.shadow.camera
  const hw = Math.max(bnd.x1 - bnd.x0, bnd.y1 - bnd.y0) / 2 + 80
  sc.left = -hw
  sc.right = hw
  sc.top = hw
  sc.bottom = -hw
  sc.near = 10
  sc.far = 3200
  sun.target.position.set(cx, 0, cz)
  scene.add(hemi, sun, sun.target)
  for (const p of stagePts.slice(0, 6)) {
    const l = new THREE.PointLight('#ff3ea5', 5000, 130, 1.6)
    l.position.copy(p)
    scene.add(l)
  }
  renderer.toneMappingExposure = 1.2
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false // the dressing is static: one shadow pass
  renderer.shadowMap.needsUpdate = true

  return {
    /** where the zones' tint sits and where people stand (alleys are the highest of the ground surfaces) */
    tint: Y + 0.15,
    walk: 1.4,
    animate: (t: number) => spin.forEach((f) => f(t)),
  }
}
