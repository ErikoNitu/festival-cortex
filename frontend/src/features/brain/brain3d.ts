// The Cortex brain (DESIGN.md, "The brain"): the product's symbol, drawn as ink dots on paper.
// Six regions stand for the six groups of people Cortex connects. Thoughts travel between them all
// the time; pointing at a region makes it speak to the others; choosing one sends a report through
// the brain to the place where a person decides (the one signal-orange moment), and updates go back
// out. Drag turns it. Loaded lazily (three.js); Brain.tsx shows a static mark until it is ready.
import * as THREE from 'three'

export const GROUPS = ['Fans', 'Parents', 'Artists', 'Partners', 'Suppliers', 'Staff'] as const

const INK = new THREE.Color('#1D2433')
const SIGNAL = new THREE.Color('#FF4F1A')
const N = 5200
/** Where reports end up: the front of the brain, on top. */
const DECIDE = new THREE.Vector3(1.02, 0.5, 0)

function mulberry32(a: number) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Points on a brain-shaped surface: two hemispheres with a fissure, a flatter base, temporal lobes,
 * the lateral and central grooves, a cerebellum. Each point carries how close it lies to a fold's
 * crest (meandering level lines of three crossed waves), so the folds read as darker ink.
 */
function brainSurface() {
  const rand = mulberry32(7)
  const pos = new Float32Array(N * 3)
  const region = new Float32Array(N)
  const seed = new Float32Array(N)
  const ridge = new Float32Array(N)
  const CEREBELLUM = Math.round(N * 0.08)
  let i = 0
  while (i < N) {
    const u = rand() * 2 - 1
    const th = rand() * Math.PI * 2
    const r = Math.sqrt(1 - u * u)
    let x = r * Math.cos(th)
    let y = u
    let z = r * Math.sin(th)
    const side = z < 0 ? 0 : 1
    if (i < CEREBELLUM) {
      // Cerebellum: a small body tucked under the back, finely striated.
      const band = Math.abs(Math.sin(y * 26 + x * 4))
      if (band > 0.35 && rand() > 0.15) continue
      x = -0.78 + x * 0.34
      y = -0.5 + y * 0.2
      z = z * 0.62
      pos.set([x, y, z], i * 3)
      region[i] = side * 3 + 2
      ridge[i] = 0.8
    } else {
      z = (z < 0 ? -1 : 1) * (Math.abs(z) * 0.92 + 0.07) // the fissure between the hemispheres
      // Profile: a rounded front, the back sloping down, a flat base lifted over the cerebellum.
      if (y > 0 && x < -0.25) y *= 1 - 0.35 * (-x - 0.25)
      if (y < -0.28) y = -0.28 + (y + 0.28) * 0.45
      if (y < 0 && x < -0.3) y *= 0.55
      if (y < 0.02 && x > -0.35 && x < 0.62) z *= 1.08 // temporal lobes
      // Folds: the zero lines of three crossed waves meander like gyri. Dots gather on them.
      const f = Math.sin(10.5 * x + 2.1 * z + 1.3) + Math.sin(9.3 * y - 3.7 * x) + Math.sin(11.7 * z + 4.1 * y)
      let crest = 1 - Math.min(1, Math.abs(f) / 0.42)
      const lateral = Math.abs(z) > 0.3 && x > -0.4 && x < 0.85 && Math.abs(y - (-0.1 + 0.42 * (x - 0.05))) < 0.045
      const central = y > 0.12 && Math.abs(x - (0.02 + 0.22 * y)) < 0.03
      if (lateral || central) {
        if (rand() > 0.12) continue // the grooves stay nearly empty
        crest = 0
      } else if (crest < 0.35 && rand() > 0.16) continue
      const k = 1 + 0.03 * crest
      x *= 1.26 * k
      y *= 0.9 * k
      z *= 0.96 * k
      pos.set([x, y, z], i * 3)
      region[i] = side * 3 + (x > 0.45 ? 0 : x > -0.45 ? 1 : 2)
      ridge[i] = crest
    }
    seed[i] = rand()
    i++
  }
  return { pos, region, seed, ridge }
}

const dotVertex = /* glsl */ `
attribute float aRegion;
attribute float aSeed;
attribute float aRidge;
uniform float uTime;
uniform float uHover;
uniform float uSize;
uniform vec2 uPointer;
uniform float uPointerOn;
uniform float uAspect;
uniform float uCenterZ;
varying float vInk;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vec2 ndc = gl_Position.xy / gl_Position.w;
  float near = uPointerOn * smoothstep(0.32, 0.0, distance(ndc * vec2(uAspect, 1.0), uPointer * vec2(uAspect, 1.0)));
  float hov = 1.0 - step(0.1, abs(aRegion - uHover));
  float front = clamp((mv.z - uCenterZ + 1.3) / 2.6, 0.0, 1.0); // 1 at the front of the brain, 0 at the back
  float flicker = 0.85 + 0.15 * sin(uTime * 1.7 + aSeed * 40.0);
  gl_PointSize = uSize * (0.6 + 0.5 * front) * (0.62 + 0.5 * aRidge) * (1.0 + 0.7 * hov + 1.0 * near);
  float ink = mix(0.1, 1.0, aRidge) * mix(0.3, 1.0, front) * flicker;
  vInk = max(ink, max(hov * mix(0.35, 1.0, aRidge), near * 0.9));
}`
const dotFragment = /* glsl */ `
uniform vec3 uInk;
varying float vInk;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(uInk, smoothstep(0.5, 0.36, d) * vInk);
}`
const pulseVertex = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize;
  vColor = aColor;
  vAlpha = aAlpha;
}`
const pulseFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor, smoothstep(0.5, 0.3, d) * vAlpha);
}`

interface Pulse {
  from: THREE.Vector3
  to: THREE.Vector3
  via: THREE.Vector3
  start: number
  dur: number
  color: THREE.Color
  size: number
  onArrive?: () => void
}

export interface BrainOptions {
  /** Called when a report reaches the place where a person decides (for a caption). */
  onDecide?: (screen: { x: number; y: number } | null) => void
}

export function createBrain(host: HTMLElement, opts: BrainOptions = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearColor(0x000000, 0)
  renderer.domElement.className = 'brain-canvas'
  host.prepend(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50)
  camera.position.set(0, 0, 4.7)
  const brain = new THREE.Group()
  scene.add(brain)

  const { pos, region, seed, ridge } = brainSurface()
  const dotsGeo = new THREE.BufferGeometry()
  dotsGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  dotsGeo.setAttribute('aRegion', new THREE.BufferAttribute(region, 1))
  dotsGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
  dotsGeo.setAttribute('aRidge', new THREE.BufferAttribute(ridge, 1))
  const dpr = renderer.getPixelRatio()
  const dotMat = new THREE.ShaderMaterial({
    vertexShader: dotVertex,
    fragmentShader: dotFragment,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uHover: { value: -1 },
      uSize: { value: 3.2 * dpr },
      uPointer: { value: new THREE.Vector2() },
      uPointerOn: { value: 0 },
      uAspect: { value: 1 },
      uCenterZ: { value: -5.2 },
      uInk: { value: INK },
    },
  })
  brain.add(new THREE.Points(dotsGeo, dotMat))


  // Region anchors: the middle of each region's points, for labels and for pulses.
  const anchors = GROUPS.map(() => new THREE.Vector3())
  const counts = GROUPS.map(() => 0)
  for (let i = 0; i < N; i++) {
    const r = region[i]
    anchors[r].x += pos[i * 3]
    anchors[r].y += pos[i * 3 + 1]
    anchors[r].z += pos[i * 3 + 2]
    counts[r]++
  }
  anchors.forEach((a, r) => a.divideScalar(counts[r]).setLength(a.length() * 1.32))

  // Thoughts in flight: a head and a short trail each.
  const MAX = 48
  const TRAIL = 6
  const pulseGeo = new THREE.BufferGeometry()
  const pPos = new Float32Array(MAX * TRAIL * 3)
  const pSize = new Float32Array(MAX * TRAIL)
  const pColor = new Float32Array(MAX * TRAIL * 3)
  const pAlpha = new Float32Array(MAX * TRAIL)
  pulseGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3))
  pulseGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1))
  pulseGeo.setAttribute('aColor', new THREE.BufferAttribute(pColor, 3))
  pulseGeo.setAttribute('aAlpha', new THREE.BufferAttribute(pAlpha, 1))
  const pulseMat = new THREE.ShaderMaterial({ vertexShader: pulseVertex, fragmentShader: pulseFragment, transparent: true, depthWrite: false, depthTest: false })
  const pulsePoints = new THREE.Points(pulseGeo, pulseMat)
  pulsePoints.frustumCulled = false
  brain.add(pulsePoints)
  let pulses: Pulse[] = []
  let spark: { start: number } | null = null

  const surfaceNear = (r: number) => {
    // a random point of region r, so pulses do not all leave from the same spot
    for (let k = 0; k < 40; k++) {
      const i = Math.floor(Math.random() * N)
      if (region[i] === r) return new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])
    }
    return anchors[r].clone().multiplyScalar(1 / 1.32)
  }
  function send(from: THREE.Vector3, to: THREE.Vector3, now: number, color = INK, size = 7, onArrive?: () => void) {
    if (pulses.length >= MAX) pulses.shift()
    const via = from.clone().add(to).multiplyScalar(0.18) // arcs through the inside of the brain
    pulses.push({ from, to, via, start: now, dur: 900 + from.distanceTo(to) * 380, color, size: size * dpr, onArrive })
  }
  const other = (r: number) => (r + 1 + Math.floor(Math.random() * 5)) % 6

  // ---------- interaction ----------
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  // Start almost in profile, a little from above: the view in which a brain reads as a brain.
  let yaw = -0.3
  let pitch = 0.3
  let vYaw = 0
  let dragging: { x: number; y: number } | null = null
  let hover = -1
  let pointer: { x: number; y: number } | null = null
  let dirty = true
  let W = 1
  let H = 1
  const el = renderer.domElement
  const v = new THREE.Vector3()
  const toScreen = (p: THREE.Vector3) => {
    v.copy(p).applyMatrix4(brain.matrixWorld).project(camera)
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H, z: v.z }
  }
  /** The region under the pointer: the nearest front-facing dot within 30px. */
  function regionAt(px: number, py: number) {
    brain.updateMatrixWorld()
    let best = -1
    let bd = 30 * 30
    const p = new THREE.Vector3()
    for (let i = 0; i < N; i += 3) {
      p.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(brain.matrixWorld)
      if (p.z < -0.1) continue // the far side
      const s = toScreen(new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]))
      const d = (s.x - px) ** 2 + (s.y - py) ** 2
      if (d < bd) {
        bd = d
        best = region[i]
      }
    }
    return best
  }
  const local = (e: PointerEvent) => {
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  let downAt: { x: number; y: number; t: number } | null = null
  el.addEventListener('pointerdown', (e) => {
    const p = local(e)
    dragging = p
    downAt = { ...p, t: performance.now() }
    el.setPointerCapture(e.pointerId)
  })
  el.addEventListener('pointermove', (e) => {
    const p = local(e)
    pointer = p
    if (dragging) {
      vYaw = (p.x - dragging.x) * 0.008
      yaw += vYaw
      pitch = Math.max(-0.7, Math.min(0.9, pitch + (p.y - dragging.y) * 0.006))
      dragging = p
    } else setHover(regionAt(p.x, p.y))
    dirty = true
  })
  const up = (e: PointerEvent) => {
    const p = local(e)
    // A tap (not a drag) on a region sends a report from it.
    if (downAt && Math.hypot(p.x - downAt.x, p.y - downAt.y) < 6 && performance.now() - downAt.t < 400) {
      const r = regionAt(p.x, p.y)
      if (r >= 0) report(r)
    }
    dragging = null
    downAt = null
  }
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', () => {
    dragging = null
    downAt = null
  })
  el.addEventListener('pointerleave', () => {
    pointer = null
    if (!dragging) setHover(-1)
    dirty = true
  })

  const listeners = new Set<(r: number) => void>()
  function setHover(r: number) {
    if (r === hover) return
    hover = r
    dotMat.uniforms.uHover.value = r
    el.style.cursor = r >= 0 ? 'pointer' : 'grab'
    listeners.forEach((f) => f(r))
    dirty = true
  }

  /** A report from group r: to the place where a person decides, then updates back out. */
  function report(r: number) {
    const now = performance.now()
    send(surfaceNear(r), DECIDE.clone(), now, INK, 9, () => {
      spark = { start: performance.now() }
      const s = toScreen(DECIDE)
      opts.onDecide?.(s)
      const t = performance.now()
      for (let k = 0; k < 3; k++) send(DECIDE.clone(), surfaceNear((r + 1 + k * 2) % 6), t + k * 120, INK, 7)
    })
    dirty = true
  }

  // ---------- frame ----------
  const ro = new ResizeObserver(() => {
    W = host.clientWidth || 1
    H = host.clientHeight || 1
    renderer.setSize(W, H, false)
    camera.aspect = W / H
    // Keep the whole brain in view in a narrow box.
    camera.position.z = W / H < 1.2 ? 4.7 * (1.2 / Math.max(0.6, W / H)) : 4.7
    camera.updateProjectionMatrix()
    dotMat.uniforms.uAspect.value = W / H
    dotMat.uniforms.uCenterZ.value = -camera.position.z
    dirty = true
  })
  ro.observe(host)

  let visible = true
  const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting))
  io.observe(host)

  let last = 0
  let nextAmbient = 0
  let raf = 0
  const labelEls: HTMLElement[] = []
  function frame(now: number) {
    raf = requestAnimationFrame(frame)
    if (!visible || document.hidden) {
      last = 0
      return
    }
    const dt = last ? Math.min(64, now - last) : 16
    last = now
    const still = reduce.matches
    // Idle turn and drag inertia.
    if (!dragging) {
      if (!still) yaw += (0.07 * dt) / 1000
      if (Math.abs(vYaw) > 1e-4) {
        yaw += vYaw
        vYaw *= Math.pow(0.9, dt / 16)
      }
    }
    // Ambient thoughts; a pointed-at region speaks more.
    // (Under reduced motion only the region you point at speaks; nothing moves on its own.)
    if ((!still || hover >= 0) && now > nextAmbient) {
      const r = hover >= 0 ? hover : Math.floor(Math.random() * 6)
      send(surfaceNear(r), surfaceNear(other(r)), now, INK, hover >= 0 ? 7 : 5)
      nextAmbient = now + (hover >= 0 ? 160 : 520)
    }
    const animating = !still || hover >= 0 || !!dragging || Math.abs(vYaw) > 1e-4 || pulses.length > 0 || !!spark
    if (!animating && !dirty) return
    dirty = false

    brain.rotation.set(pitch, yaw, 0, 'XYZ')
    brain.updateMatrixWorld()
    dotMat.uniforms.uTime.value = now / 1000
    if (pointer && !dragging) {
      dotMat.uniforms.uPointer.value.set((pointer.x / W) * 2 - 1, 1 - (pointer.y / H) * 2)
      dotMat.uniforms.uPointerOn.value = 1
    } else dotMat.uniforms.uPointerOn.value = 0

    // Pulses along quadratic arcs, with a trail.
    const q = new THREE.Vector3()
    const at = (p: Pulse, u: number) => {
      const a = (1 - u) * (1 - u)
      const b = 2 * (1 - u) * u
      const c = u * u
      return q.set(a * p.from.x + b * p.via.x + c * p.to.x, a * p.from.y + b * p.via.y + c * p.to.y, a * p.from.z + b * p.via.z + c * p.to.z)
    }
    const alive: Pulse[] = []
    pAlpha.fill(0)
    let k = 0
    for (const p of pulses) {
      const u = (now - p.start) / p.dur
      if (u < 0) {
        alive.push(p)
        continue
      }
      if (u >= 1) {
        p.onArrive?.()
        continue
      }
      alive.push(p)
      for (let t = 0; t < TRAIL && k < MAX * TRAIL; t++, k++) {
        const ut = Math.max(0, u - t * 0.035)
        at(p, ut)
        pPos.set([q.x, q.y, q.z], k * 3)
        pSize[k] = p.size * (1 - t / TRAIL)
        pColor.set([p.color.r, p.color.g, p.color.b], k * 3)
        pAlpha[k] = (1 - t / TRAIL) * Math.min(1, u * 6) * Math.min(1, (1 - u) * 6)
      }
    }
    // The decision spark: signal orange, a few beats, then gone.
    if (spark) {
      const u = (now - spark.start) / 1400
      if (u >= 1) spark = null
      else if (k < MAX * TRAIL) {
        pPos.set([DECIDE.x, DECIDE.y, DECIDE.z], k * 3)
        pSize[k] = (14 + 26 * Math.sin(Math.min(1, u * 2) * Math.PI * 0.5)) * dpr
        pColor.set([SIGNAL.r, SIGNAL.g, SIGNAL.b], k * 3)
        pAlpha[k] = 1 - Math.max(0, u - 0.5) * 2
        k++
      }
    }
    pulses = alive
    pulseGeo.setDrawRange(0, Math.max(1, k))
    for (const name of ['position', 'aSize', 'aColor', 'aAlpha']) (pulseGeo.attributes[name] as THREE.BufferAttribute).needsUpdate = true

    renderer.render(scene, camera)

    // Labels follow their regions; the ones on the far side fade back.
    labelEls.forEach((lab, r) => {
      const s = toScreen(anchors[r])
      const p = anchors[r].clone().applyMatrix4(brain.matrixWorld)
      const front = Math.max(0, Math.min(1, (p.z + 0.6) / 1.2))
      lab.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -50%)`
      // Far labels step back but stay readable (ink at 70% on paper still passes 4.5:1).
      lab.style.opacity = String(0.7 + 0.3 * front)
      lab.style.zIndex = String(Math.round(front * 10))
    })
  }
  raf = requestAnimationFrame(frame)

  const keydown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') yaw -= 0.25
    else if (e.key === 'ArrowRight') yaw += 0.25
    else if (e.key === 'ArrowUp') pitch = Math.max(-0.7, pitch - 0.2)
    else if (e.key === 'ArrowDown') pitch = Math.min(0.9, pitch + 0.2)
    else return
    e.preventDefault()
    dirty = true
  }
  host.addEventListener('keydown', keydown)

  return {
    /** Labels (one element per group, in GROUPS order) that the brain keeps on their regions. */
    attachLabels(els: HTMLElement[]) {
      labelEls.splice(0, labelEls.length, ...els)
      dirty = true
    },
    hover: setHover,
    report,
    onHover(f: (r: number) => void) {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    dispose() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      host.removeEventListener('keydown', keydown)
      renderer.dispose()
      dotsGeo.dispose()
      dotMat.dispose()
      pulseGeo.dispose()
      pulseMat.dispose()
      el.remove()
    },
  }
}
export type BrainApi = ReturnType<typeof createBrain>
