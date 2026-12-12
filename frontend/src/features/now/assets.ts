// The close-up's CC0 model kits (Kenney Car Kit, Mini Characters, Nature Kit, Survival Kit; built by
// scripts/build-models.mjs into public/models). Every model becomes one static geometry, ready to be
// drawn in instanced batches:
//   - all meshes of the model merged, node transforms applied;
//   - normalised: base at y = 0, centred, uniformly scaled to a height of 1 (aspect kept, see `size`);
//   - material colours moved into vertex colours, so one material per kit draws everything;
//   - characters posed (their "idle" clip, first frame) and baked out of their skeleton;
//   - tent canvas made white, so the look can colour tents per instance.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { animated, motionOf, type Motion } from './ambient'

export interface AssetModel {
  geometry: THREE.BufferGeometry
  material: THREE.Material
  /** Footprint relative to height 1: x width, z depth. */
  size: { x: number; z: number }
}
export interface AssetLib {
  models: Map<string, AssetModel>
  sky: THREE.DataTexture | null
}

const KITS = ['cars', 'people', 'nature', 'survival'] as const
/** Materials recoloured per instance by the look: their colour is reset to white (or a light grey for the shaded side). */
const PAINTABLE: Record<string, number> = { colorRed: 1, colorRedDark: 0.86 }
/** Kit colours that clash with the festival-illustration palette, replaced (sRGB). */
const RECOLOR: Record<string, string> = { leafsGreen: '#5DBB46', leafsDark: '#4CA43C' }

const base = import.meta.env.BASE_URL

/** Plain float attributes (the kits are quantised; transforms must not clip normalised integers). */
function toFloat(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number) {
  const out = new Float32Array(attr.count * size)
  for (let i = 0; i < attr.count; i++) {
    out[i * size] = attr.getX(i)
    if (size > 1) out[i * size + 1] = attr.getY(i)
    if (size > 2) out[i * size + 2] = attr.getZ(i)
  }
  return new THREE.BufferAttribute(out, size)
}

function bakeMesh(mesh: THREE.Mesh): THREE.BufferGeometry {
  const src = mesh.geometry
  const g = new THREE.BufferGeometry()
  const count = src.attributes.position.count
  const pos = toFloat(src.attributes.position, 3)
  // Skinned characters: move every vertex to its posed place first.
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
    const sk = mesh as THREE.SkinnedMesh
    const v = new THREE.Vector3()
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pos, i)
      sk.applyBoneTransform(i, v)
      pos.setXYZ(i, v.x, v.y, v.z)
    }
  }
  g.setAttribute('position', pos)
  g.setAttribute('normal', src.attributes.normal ? toFloat(src.attributes.normal, 3) : new THREE.BufferAttribute(new Float32Array(count * 3), 3))
  g.setAttribute('uv', src.attributes.uv ? toFloat(src.attributes.uv, 2) : new THREE.BufferAttribute(new Float32Array(count * 2), 2))
  // Material colour → vertex colour.
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
  const paint = PAINTABLE[mat.name]
  const c = paint ? new THREE.Color(paint, paint, paint) : RECOLOR[mat.name] ? new THREE.Color(RECOLOR[mat.name]) : mat.color.clone()
  // A textured part keeps its colours in the texture; an untextured part in a textured kit samples a white corner.
  const col = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) col.set([c.r, c.g, c.b], i * 3)
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  if (src.index) g.setIndex(Array.from(src.index.array as ArrayLike<number>))
  // Into the model's space (skinned vertices come out of applyBoneTransform in the mesh's own space too).
  g.applyMatrix4(mesh.matrixWorld)
  return g.index ? g.toNonIndexed() : g
}

/**
 * Remove zero-area triangles (the kits have a few, more after quantisation). Their normal is zero,
 * which the shaders normalise to NaN; one NaN pixel then spreads across the frame through the bloom.
 */
function dropDegenerate(g: THREE.BufferGeometry) {
  const names = Object.keys(g.attributes)
  const src = names.map((n) => g.attributes[n] as THREE.BufferAttribute)
  const pos = g.attributes.position
  const keep: number[] = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  for (let t = 0; t < pos.count; t += 3) {
    a.fromBufferAttribute(pos, t)
    b.fromBufferAttribute(pos, t + 1)
    c.fromBufferAttribute(pos, t + 2)
    if (b.sub(a).cross(c.sub(a)).lengthSq() > 1e-12) keep.push(t)
  }
  if (keep.length * 3 === pos.count) return
  src.forEach((attr, k) => {
    const size = attr.itemSize
    const out = new Float32Array(keep.length * 3 * size)
    keep.forEach((t, i) => out.set((attr.array as Float32Array).subarray(t * size, (t + 3) * size), i * 3 * size))
    g.setAttribute(names[k], new THREE.BufferAttribute(out, size))
  })
}

async function loadKit(loader: GLTFLoader, kit: string) {
  const gltf = await loader.loadAsync(`${base}models/${kit}.glb`)
  const out = new Map<string, AssetModel>()
  let map: THREE.Texture | null = null
  gltf.scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    if (m && m.map && !map) map = m.map
  })
  if (map) (map as THREE.Texture).colorSpace = THREE.SRGBColorSpace
  const material = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.78, metalness: 0 })
  // People and plants move (ambient.ts): one animated copy of the kit's material per kind of motion.
  const moving = new Map<Motion, THREE.Material>()
  const materialFor = (name: string) => {
    const motion = motionOf(name)
    if (!motion) return material
    if (!moving.has(motion)) moving.set(motion, animated(material, motion))
    return moving.get(motion)!
  }
  const mixer = new THREE.AnimationMixer(gltf.scene)
  for (const root of [...gltf.scene.children]) {
    // Characters: play their idle clip's first frame so they stand naturally.
    const idle = gltf.animations.find((a) => a.name === `${root.name}|idle`)
    if (idle) {
      mixer.stopAllAction()
      mixer.clipAction(idle, root).play()
      mixer.setTime(0.15)
    }
    root.updateMatrixWorld(true)
    const parts: THREE.BufferGeometry[] = []
    root.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) (mesh as THREE.SkinnedMesh).skeleton.update()
      parts.push(bakeMesh(mesh))
    })
    if (!parts.length) continue
    const g = mergeGeometries(parts, false)!
    // Normalise: base at 0, centred, height 1.
    g.computeBoundingBox()
    const b = g.boundingBox!
    const h = Math.max(1e-6, b.max.y - b.min.y)
    g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2)
    g.scale(1 / h, 1 / h, 1 / h)
    dropDegenerate(g)
    g.computeVertexNormals()
    out.set(root.name, { geometry: g, material: materialFor(root.name), size: { x: (b.max.x - b.min.x) / h, z: (b.max.z - b.min.z) / h } })
  }
  return out
}

let pending: Promise<AssetLib> | null = null

/** Load every kit once (and the sky); later calls share the same promise. */
export function loadAssets(): Promise<AssetLib> {
  if (pending) return pending
  pending = (async () => {
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    const models = new Map<string, AssetModel>()
    const kits = await Promise.all(KITS.map((k) => loadKit(loader, k)))
    for (const kit of kits) for (const [k, v] of kit) models.set(k, v)
    let sky: THREE.DataTexture | null = null
    try {
      sky = await new HDRLoader().loadAsync(`${base}models/sky_morning_1k.hdr`)
      sky.mapping = THREE.EquirectangularReflectionMapping
    } catch {
      sky = null
    }
    return { models, sky }
  })()
  // A failed load is not kept: the next close-up tries again.
  pending.catch(() => {
    pending = null
  })
  return pending
}
