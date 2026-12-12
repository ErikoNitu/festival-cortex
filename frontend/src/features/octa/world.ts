// The venue as the twin knows it (GET /twin/map), projected from WGS84 to local metres so it can be
// drawn as a plan (and fed to the 3D close-up later). Equirectangular around the venue's middle is
// exact enough over 1.5 km.
import type { Feature, RegistryType, TwinMap } from './api'

export type XY = [number, number]
export interface Zone {
  id: string
  name: string
  kind: string
  capacity: number
  usable: number
  densityLimit?: number
  aliases: string[]
  ring: XY[]
  center: XY
  area: number
  parent?: string
}
export interface Asset {
  id: string
  name: string
  assetKind: string
  zone?: string
  at: XY
  props: Record<string, unknown>
}
export interface World {
  zones: Zone[]
  zoneById: Record<string, Zone>
  sponsors: Zone[]
  assets: Asset[]
  context: { rings: XY[][]; coast?: XY[]; rail?: XY[] }
  box: { x: number; y: number; w: number; h: number }
  registry: RegistryType[]
  attribution?: string
}

export function buildWorld(map: TwinMap, registry: RegistryType[]): World {
  const polys = map.features.filter((f) => f.geometry.type === 'Polygon')
  const pts = polys.flatMap((f) => (f.geometry as { coordinates: [number, number][][] }).coordinates[0])
  const lon0 = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const lat0 = pts.reduce((s, p) => s + p[1], 0) / pts.length
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180)
  const ky = 110540
  const P = ([lon, lat]: [number, number]): XY => [(lon - lon0) * kx, -(lat - lat0) * ky]

  const asZone = (f: Feature): Zone => {
    const p = f.properties
    const ring = (f.geometry as { coordinates: [number, number][][] }).coordinates[0].map(P)
    const c = Array.isArray(p.centroid) ? P(p.centroid as [number, number]) : ring.reduce<XY>((a, q) => [a[0] + q[0] / ring.length, a[1] + q[1] / ring.length], [0, 0])
    return {
      id: String(p.id),
      name: String(p.name ?? p.id),
      kind: String(p.kind ?? ''),
      capacity: Number(p.capacity ?? 0),
      usable: Number(p.usable_m2 ?? p.area_m2 ?? 0),
      densityLimit: p.density_limit != null ? Number(p.density_limit) : undefined,
      aliases: Array.isArray(p.aliases) ? [...new Set((p.aliases as string[]).map(unmangle))] : [],
      ring,
      center: c,
      area: Number(p.area_m2 ?? 0),
      parent: p.parent ? String(p.parent) : undefined,
    }
  }
  const zones = polys.filter((f) => String(f.properties.id ?? '').startsWith('zone:')).map(asZone)
  const sponsors = polys.filter((f) => String(f.properties.id ?? '').startsWith('sponsor:')).map(asZone)
  const assets: Asset[] = map.features
    .filter((f) => String(f.properties.id ?? '').startsWith('asset:') && f.geometry.type === 'Point')
    .map((f) => ({
      id: String(f.properties.id),
      name: String(f.properties.name ?? f.properties.id),
      assetKind: String(f.properties.asset_kind ?? ''),
      zone: f.properties.zone ? String(f.properties.zone) : undefined,
      at: P((f.geometry as { coordinates: [number, number] }).coordinates),
      props: f.properties,
    }))
  const all = zones.flatMap((z) => z.ring)
  const pad = 70
  const x = Math.min(...all.map((p) => p[0])) - pad
  const y = Math.min(...all.map((p) => p[1])) - pad
  return {
    zones,
    zoneById: Object.fromEntries([...zones, ...sponsors].map((z) => [z.id, z])),
    sponsors,
    assets,
    context: {
      rings: (map.context?.osm_polygons ?? []).map((o) => o.ring.map(P)),
      coast: map.context?.coastline?.map(P),
      rail: map.context?.railway?.map(P),
    },
    box: {
      x,
      y,
      w: Math.max(...all.map((p) => p[0])) + pad - x,
      h: Math.max(...all.map((p) => p[1])) + pad - y,
    },
    registry,
    attribution: map.attribution,
  }
}

// Some aliases in data/map/festival.geojson were saved as UTF-8 read back as Windows-1252
// ("principalÄƒ"). Undo that on read rather than show it; clean text passes through unchanged.
const CP1252: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  ƒ: 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  ˆ: 0x88,
  '‰': 0x89,
  Š: 0x8a,
  '‹': 0x8b,
  Œ: 0x8c,
  Ž: 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  š: 0x9a,
  '›': 0x9b,
  œ: 0x9c,
  ž: 0x9e,
  Ÿ: 0x9f,
}
export function unmangle(s: string): string {
  if (!/[ÃÄÅÈ]/.test(s)) return s
  const bytes: number[] = []
  for (const ch of s) {
    const c = CP1252[ch] ?? ch.charCodeAt(0)
    if (c > 0xff) return s
    bytes.push(c)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes))
  } catch {
    return s
  }
}

/** Zones a person reads as places (walkways are drawn but not listed). */
export const listed = (z: Zone) => z.kind !== 'path'

export const pathD = (ring: XY[]) => 'M' + ring.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L') + 'Z'
export const lineD = (pts: XY[]) => 'M' + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
/** Search a zone by name or any alias the team uses ("scena mare", "fosa"). */
export const zoneMatches = (z: Zone, q: string) => !q.trim() || [z.name, ...z.aliases].some((n) => fold(n).includes(fold(q.trim())))
export { fold }
