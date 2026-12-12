// The close-up's art direction: "festival illustration". Bright, warm, saturated colours of a
// festival poster in morning light, every kind of thing in its own family of colours so stalls,
// tents, cars and people read apart at a glance; neighbouring zones stay as soft coloured context.
// Chosen over a white architect's model, a night show, a realistic diorama and a printed relief
// (see DESIGN.md). Post-processing: contact shadows, bloom on lights only, a saturation grade.
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import type { ZoneKind } from '../../api'
import { CANOPY, CARS, CONTAINERS, ROOFS, SHIRTS } from './scenery'

interface Rig {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  hemi: THREE.HemisphereLight
  sun: THREE.DirectionalLight
  rim: THREE.DirectionalLight
}

// ---------- the direction, as data ----------

export const LOOK = {
  exposure: 0.95,
  env: 0.5,
  hemi: ['#CFE6FF', '#8A7A55', 0.7] as const,
  sun: ['#FFF0D6', 2.3] as const,
  rim: ['#FFE7F4', 0.35] as const,
  ao: 0.9,
  /** strength, radius, threshold: only unlit screens and lamps get past the threshold */
  bloom: [0.3, 0.25, 2.6] as const,
  saturation: 1.18,
  /** how visible neighbouring zones stay around the close-up */
  context: 0.3,
  ground: { stage: '#9BD45C', food: '#F3E3B5', commercial: '#E8DDF7', camping: '#8FD06A', backstage: '#D6D2C8', entrance: '#F0E6D2', parking: '#C8CBD3', service: '#FFE7A8' } as Record<ZoneKind, string>,
  /** per kind of piece, the colours its varying parts take */
  palette: {
    truck: ['#FFD23F', '#3BCEAC', '#5E60CE', '#48BFE3', '#F7F7F2'],
    stall: ['#FFD23F', '#3BCEAC', '#5E60CE', '#FF6FB5', '#48BFE3'],
    marquee: ['#5E60CE', '#3BCEAC', '#FF6FB5'],
    dome: ['#3BCEAC', '#5E60CE', '#FFD23F', '#48BFE3', '#FF6FB5', '#7CDB5A'],
    ridge: ['#3BCEAC', '#5E60CE', '#FFD23F', '#48BFE3', '#FF6FB5', '#7CDB5A'],
    car: ['#F7F7F2', '#48BFE3', '#5E60CE', '#2B2D42'],
    container: ['#5E60CE', '#3BCEAC', '#48BFE3'],
    umbrella: ['#FFD23F', '#3BCEAC', '#5E60CE', '#FF6FB5', '#48BFE3'],
  } as Record<string, string[]>,
  /** fixed structure colours remapped */
  fixed: { '#4FA3A5': '#5E60CE' } as Record<string, string>,
  trees: ['#5DBB46', '#4CAF50', '#7CDB5A'],
  people: ['#2B2D42', '#FFD23F', '#3BCEAC', '#5E60CE', '#48BFE3', '#FF6FB5', '#F7F7F2'],
}

/** The page behind the close-up (DESIGN.md 3): the sky is solved to come out as this black. */
const PAPER = new THREE.Color('#050505')

/**
 * Quality tiers, stepped down when frames run over budget and back up when there is room:
 * pixel ratio cap, contact shadows (GTAO), MSAA samples, shadow map size.
 */
export const TIERS = [
  { dpr: 2, ao: true, samples: 4, shadow: 4096 },
  { dpr: 1.5, ao: true, samples: 4, shadow: 2048 },
  { dpr: 1.25, ao: false, samples: 4, shadow: 2048 },
  { dpr: 1, ao: false, samples: 2, shadow: 1024 },
]

// three.js's ACES filmic curve, in JS, so the sky behind the model can be chosen to come out
// exactly as the page's paper after tone mapping (otherwise the canvas reads as a grey box).
const fit = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081)
function aces([r, g, b]: number[], exposure: number) {
  const k = exposure / 0.6
  const [x, y, z] = [r * k, g * k, b * k]
  const i = [0.59719 * x + 0.35458 * y + 0.04823 * z, 0.076 * x + 0.90834 * y + 0.01566 * z, 0.0284 * x + 0.13383 * y + 0.83777 * z].map(fit)
  return [1.60475 * i[0] - 0.53108 * i[1] - 0.07367 * i[2], -0.10208 * i[0] + 1.10813 * i[1] - 0.00605 * i[2], -0.00327 * i[0] - 0.07276 * i[1] + 1.07602 * i[2]]
}
/** The linear colour that tone-maps to `target` (a few Newton steps per channel). */
function untonemap(target: THREE.Color, exposure: number) {
  const t = [target.r, target.g, target.b]
  const c = [...t]
  for (let n = 0; n < 40; n++) {
    const out = aces(c, exposure)
    for (let ch = 0; ch < 3; ch++) {
      const bump = [...c]
      bump[ch] += 1e-4
      const d = (aces(bump, exposure)[ch] - out[ch]) / 1e-4 || 1
      c[ch] = Math.max(0, c[ch] + (t[ch] - out[ch]) / d)
    }
  }
  return new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace)
}

const hash = (s: string) => {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0
  return Math.abs(h)
}
const pick = (list: string[], seed: string) => list[hash(seed) % list.length]
/** Colours the generator varies per piece (as opposed to fixed structure colours like steel or canvas). */
const VARIABLE = new Set([...ROOFS, ...CARS, ...CONTAINERS, ...SHIRTS, ...CANOPY].map((c) => c.toUpperCase()))

/** A saturation grade after tone mapping. */
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, saturation: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float saturation; varying vec2 vUv;
    void main() {
      vec4 src = texture2D(tDiffuse, vUv);
      float l = dot(src.rgb, vec3(0.299, 0.587, 0.114));
      gl_FragColor = vec4(mix(vec3(l), src.rgb, saturation), src.a);
    }`,
}

export function createLook({ renderer, scene, camera, hemi, sun, rim }: Rig) {
  let composer: EffectComposer | null = null
  let paperSky: THREE.Color | null = null

  renderer.toneMappingExposure = LOOK.exposure
  scene.environmentIntensity = LOOK.env
  hemi.color.set(LOOK.hemi[0])
  hemi.groundColor.set(LOOK.hemi[1])
  hemi.intensity = LOOK.hemi[2]
  sun.color.set(LOOK.sun[0])
  sun.intensity = LOOK.sun[1]
  rim.color.set(LOOK.rim[0])
  rim.intensity = LOOK.rim[1]

  let size = { W: 1, H: 1 }
  let tier = 0
  function buildComposer(W: number, H: number) {
    size = { W, H }
    const t = TIERS[tier]
    const dpr = Math.min(window.devicePixelRatio, t.dpr)
    renderer.setPixelRatio(dpr)
    renderer.setSize(W, H, false)
    if (sun.shadow.mapSize.x !== t.shadow) {
      sun.shadow.mapSize.set(t.shadow, t.shadow)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    }
    composer?.dispose()
    // Multisampled HDR target: the effects chain keeps smooth edges (EffectComposer's default target has no MSAA).
    const target = new THREE.WebGLRenderTarget(W * dpr, H * dpr, { type: THREE.HalfFloatType, samples: t.samples })
    composer = new EffectComposer(renderer, target)
    composer.setPixelRatio(dpr)
    composer.setSize(W, H)
    composer.addPass(new RenderPass(scene, camera))
    if (t.ao) {
      const ao = new GTAOPass(scene, camera, W, H)
      ao.updateGtaoMaterial({ radius: 7, distanceExponent: 1.2, thickness: 3, scale: 1.2 })
      ao.blendIntensity = LOOK.ao
      // Light (stage beams) is not a surface: keep objects marked `userData.noAO` out of the AO pass.
      // (GTAOPass internals: if a three.js update changes them, the beams simply stay in the AO pass.)
      const pass = ao as unknown as { _overrideVisibility?: () => void; _visibilityCache?: THREE.Object3D[] }
      const hideLines = pass._overrideVisibility?.bind(ao)
      if (hideLines && Array.isArray(pass._visibilityCache)) pass._overrideVisibility = () => {
        hideLines()
        scene.traverse((o) => {
          if (o.userData.noAO && o.visible) {
            o.visible = false
            pass._visibilityCache!.push(o)
          }
        })
      }
      composer.addPass(ao)
    }
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), ...LOOK.bloom))
    composer.addPass(new OutputPass())
    const grade = new ShaderPass(GradeShader)
    grade.uniforms.saturation.value = LOOK.saturation
    composer.addPass(grade)
    // Compile the effect shaders now, not on the first frame that needs them (that would be mid-flight).
    composer.render()
  }

  return {
    context: LOOK.context,
    /** Recolour a part: each kind of piece in its own family of colours. */
    tint(color: string, geo: string, glow: boolean, kind: string): string {
      if (glow) return color
      const up = color.toUpperCase()
      // Kit models keep their own colours unless the scenery paints them (tents).
      if (geo.startsWith('asset:') && up === '#FFFFFF') return color
      if (kind === 'person') return geo === 'ball' ? color : pick(LOOK.people, color + geo)
      if (kind === 'tree' && VARIABLE.has(up)) return pick(LOOK.trees, color)
      if (VARIABLE.has(up) && LOOK.palette[kind]) return pick(LOOK.palette[kind], color)
      return LOOK.fixed[up] ?? color
    },
    zoneFill(kind: ZoneKind): string {
      return LOOK.ground[kind]
    },
    resize(W: number, H: number) {
      buildComposer(W, H)
    },
    /** Quality tier, 0 (best) … TIERS.length - 1 (lightest); see TIERS. */
    get tier() {
      return tier
    },
    setTier(next: number) {
      next = Math.max(0, Math.min(TIERS.length - 1, next))
      if (next === tier) return
      tier = next
      buildComposer(size.W, size.H)
    },
    /** Draw a frame; m is the flight's progress (0 = plan, 1 = close-up). */
    render(m: number) {
      if (!composer || m < 0.02) {
        // At the handover the canvas must match the SVG plan exactly: no effects, no sky.
        scene.background = null
        renderer.render(scene, camera)
        return
      }
      paperSky ??= untonemap(PAPER, renderer.toneMappingExposure)
      scene.background = paperSky
      composer.render()
    },
    dispose() {
      composer?.dispose()
    },
  }
}
