// The close-up's ambient life (DESIGN.md, Motion): crowds sway or bounce on the beat, foliage bends
// in a light wind. All of it runs in the vertex shader from one clock, so a frame costs the CPU nothing
// more. Offsets stay small and are measured from each model's own base, so nothing changes place.
// Shadows follow (animatedDepth); the contact-shadow pass sees the rest pose, a difference too small to read.
import * as THREE from 'three'

export type Motion = 'crowd' | 'sway'

/** Shared by every animated material. `time` in seconds; `beat` 0 (sway only) … 1 (a stage crowd bouncing). */
export const AMBIENT = {
  time: { value: 0 },
  beat: { value: 0 },
}

const HEAD = /* glsl */ `
uniform float uTime;
uniform float uBeat;
`

// `transformed` is the model's own space here: base at y = 0, height 1 (see assets.ts).
const SEED = /* glsl */ `
#ifdef USE_INSTANCING
  vec2 ip = instanceMatrix[3].xz;
#else
  vec2 ip = vec2(0.0);
#endif
  float ph = fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453);
`

const BODY: Record<Motion, string> = {
  // 124 bpm, each person a little off the beat; a lean that grows with height.
  crowd: /* glsl */ `
  float hop = uBeat * 0.075 * pow(abs(sin(3.14159 * (uTime * 2.0667 + ph * 0.3))), 3.0);
  float lean = transformed.y;
  transformed.y += hop;
  transformed.x += lean * (0.03 + 0.02 * uBeat) * sin(uTime * (1.1 + uBeat * 0.96) + ph * 6.2832);
  transformed.z += lean * 0.018 * sin(uTime * 0.83 + ph * 12.566);
  `,
  // A gust travelling across the island plus each plant's own flutter; the top bends, the base stays put.
  sway: /* glsl */ `
  float bend = transformed.y * transformed.y;
  float gust = sin(uTime * 0.9 + ip.x * 0.045 + ip.y * 0.03) * 0.65 + sin(uTime * 2.4 + ph * 6.2832) * 0.35;
  transformed.x += bend * 0.035 * gust;
  transformed.z += bend * 0.02 * sin(uTime * 0.7 + ph * 6.2832);
  `,
}

function patch(mat: THREE.Material, motion: Motion) {
  mat.userData.motion = motion
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = AMBIENT.time
    shader.uniforms.uBeat = AMBIENT.beat
    shader.vertexShader = HEAD + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${SEED}\n${BODY[motion]}`)
  }
  mat.customProgramCacheKey = () => `ambient-${motion}`
  return mat
}

/** A copy of `base` whose vertices move with the ambient clock. */
export function animated(base: THREE.Material, motion: Motion): THREE.Material {
  return patch(base.clone(), motion)
}

const depth = new Map<Motion, THREE.Material>()
/** The shadow-pass material for a moving model, so its shadow moves with it. */
export function animatedDepth(motion: Motion): THREE.Material {
  if (!depth.has(motion)) depth.set(motion, patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), motion))
  return depth.get(motion)!
}

/** Which models move, and how. */
export function motionOf(name: string): Motion | null {
  if (name.startsWith('character-')) return 'crowd'
  if (/^(tree_|plant_|flower_|grass_)/.test(name)) return 'sway'
  return null
}
