// Builds the close-up's model kits from the CC0 source packs.
//
//   node scripts/build-models.mjs <folder with the extracted packs>
//
// The folder holds the Kenney packs extracted as car-kit/, mini-characters/, nature-kit/ and
// survival-kit/ (from kenney.nl, CC0), and the Poly Haven sky qwantani_morning_puresky_1k.hdr.
// Only the models listed below are kept. Each kit becomes one GLB in public/models/ with every
// model as a named top-level node, textures embedded and deduplicated, geometry meshopt-compressed.
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, mergeDocuments, unpartition } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const src = resolve(process.argv[2] ?? '')
if (!process.argv[2] || !existsSync(src)) {
  console.error('Usage: node scripts/build-models.mjs <folder with the extracted packs>')
  process.exit(1)
}
const out = resolve('public/models')
mkdirSync(out, { recursive: true })

const KITS = {
  cars: {
    pack: 'car-kit',
    models: ['suv', 'suv-luxury', 'hatchback-sports', 'van', 'delivery', 'ambulance', 'police', 'cone'],
  },
  people: {
    pack: 'mini-characters',
    models: ['character-female-a', 'character-female-b', 'character-female-c', 'character-female-d', 'character-female-e', 'character-female-f', 'character-male-a', 'character-male-b', 'character-male-c', 'character-male-d', 'character-male-e', 'character-male-f', 'character-male-g'],
  },
  nature: {
    pack: 'nature-kit',
    models: ['tree_oak', 'tree_default', 'tree_fat', 'tree_detailed', 'tree_cone', 'tree_simple', 'tree_palmTall', 'tree_palmBend', 'tree_palmShort', 'plant_bush', 'plant_bushLarge', 'plant_bushSmall', 'flower_purpleA', 'flower_redA', 'flower_yellowA', 'grass_large', 'rock_smallA', 'tent_detailedOpen', 'tent_detailedClosed', 'tent_smallOpen', 'tent_smallClosed', 'campfire_logs'],
  },
  survival: {
    pack: 'survival-kit',
    models: ['barrel', 'box-large', 'signpost'],
  },
}

/** Find a model's GLB anywhere under the pack (the packs differ in folder names). */
function find(dir, file) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      const hit = find(p, file)
      if (hit) return hit
    } else if (name === file) return p
  }
  return null
}

await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })

for (const [kit, { pack, models }] of Object.entries(KITS)) {
  const dir = join(src, pack)
  let doc = null
  for (const name of models) {
    const file = find(dir, `${name}.glb`)
    if (!file) throw new Error(`${pack}: ${name}.glb not found`)
    const part = await io.read(file)
    // Wrap the model's root nodes under one node named after it, so the app can pick it by name.
    const scene = part.getRoot().getDefaultScene() ?? part.getRoot().listScenes()[0]
    // An inner node or mesh with the model's own name would make three.js rename the holder (sedan → sedan_1).
    for (const n of part.getRoot().listNodes()) if (n.getName() === name) n.setName(`${name}-part`)
    for (const m of part.getRoot().listMeshes()) if (m.getName() === name) m.setName(`${name}-mesh`)
    const holder = part.createNode(name)
    for (const child of scene.listChildren()) {
      scene.removeChild(child)
      holder.addChild(child)
    }
    scene.addChild(holder)
    for (const anim of part.getRoot().listAnimations()) anim.setName(`${name}|${anim.getName()}`)
    if (!doc) doc = part
    else {
      mergeDocuments(doc, part)
    }
  }
  // One scene holding every model.
  const scenes = doc.getRoot().listScenes()
  const main = scenes[0]
  for (const s of scenes.slice(1)) {
    for (const child of s.listChildren()) {
      s.removeChild(child)
      main.addChild(child)
    }
    s.dispose()
  }
  main.setName(kit)
  doc.getRoot().setDefaultScene(main)
  await doc.transform(unpartition(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
  const target = join(out, `${kit}.glb`)
  await io.write(target, doc)
  console.log(`${kit}.glb  ${(statSync(target).size / 1024).toFixed(0)} KB  (${models.length} models)`)
}

// The sky and the licences.
copyFileSync(join(src, 'qwantani_morning_puresky_1k.hdr'), join(out, 'sky_morning_1k.hdr'))
copyFileSync(join(src, 'car-kit', 'License.txt'), join(out, 'LICENSE-kenney.txt'))
console.log('sky_morning_1k.hdr, LICENSE-kenney.txt copied')
