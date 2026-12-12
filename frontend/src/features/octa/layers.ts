// Map layers are discovered from the twin's registry (1-frontend.md: never hard-coded). A type with
// display.layer = heatmap paints zones; points draws marks. Names below only make known types read
// better in Romanian; an unknown type (say zone.noise tomorrow) still appears, under its description.
import type { Envelope, RegistryType } from './api'
import { unmangle } from './world'

export interface Layer {
  type: string
  kind: 'heatmap' | 'points' | 'timeseries' | 'table'
  name: string
  unit?: string
  valuePath?: string
  relativeTo?: string
  /** Live layers exist now; forecast layers exist for a day/hour and a scenario. */
  live: boolean
}

const NAMES: Record<string, [string, boolean?]> = {
  'zone.occupancy': ['Ocupare', true],
  'zone.forecast.occupancy': ['Ocupare'],
  'zone.risk': ['Risc'],
  'zone.staffing': ['Personal'],
  'zone.power': ['Energie'],
  'zone.food_demand': ['Cerere mâncare'],
  'gate.forecast.queue': ['Cozi la porți'],
  'sponsor.traffic': ['Trafic sponsori'],
  'staff.status': ['Oameni', true],
  'incident.reported': ['Incidente', true],
  'attendance.forecast': ['Oameni pe zi'],
  'sales.forecast': ['Vânzări'],
  'procurement.recommendation': ['Achiziții'],
}

export function layersFrom(registry: RegistryType[]): Layer[] {
  return registry
    .filter((t) => t.display?.layer && ['heatmap', 'points', 'timeseries', 'table'].includes(t.display.layer))
    .map((t) => {
      const known = NAMES[t.type]
      return {
        type: t.type,
        kind: t.display!.layer as Layer['kind'],
        name: known?.[0] ?? (unmangle(t.description ?? '').split(/[.:]/)[0] || t.type),
        unit: t.display!.unit ? unmangle(t.display!.unit) : undefined,
        valuePath: t.display!.value,
        relativeTo: t.display!.relative_to,
        live: known?.[1] ?? t.type === 'zone.occupancy',
      }
    })
}

const pick = (o: unknown, path?: string): unknown =>
  path ? path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o) : undefined

export interface Reading {
  /** 0..1 is the normal range; above 1 is over the limit (hatched, inverted label). */
  level: number
  text: string
  over: boolean
  /** Capacity-relative readings only: 85 % or more, the same amber as the zone table. */
  warn?: boolean
  raw: number
}

/**
 * One zone's reading for a layer. Relative to capacity where the registry says so (occupancy), the
 * score itself for 0–1 units (risk), else relative to the biggest value on the map (power, food).
 */
export function read(layer: Layer, env: Envelope | undefined, max: number): Reading | null {
  if (!env) return null
  const p = env.payload as Record<string, unknown>
  const raw = Number(pick(p, layer.valuePath) ?? NaN)
  if (!Number.isFinite(raw)) return null
  if (layer.relativeTo) {
    const base = Number(p[layer.relativeTo] ?? 0)
    if (!base) return null
    const f = raw / base
    return { level: f, text: `${Math.round(f * 100)}%`, over: f > 1, warn: f >= 0.85, raw }
  }
  if (layer.unit === '0-1') return { level: raw, text: raw.toFixed(2).replace('.', ','), over: raw >= 0.8, raw }
  const unit = layer.unit && layer.unit !== 'people' ? ` ${layer.unit}` : ''
  return {
    level: max ? raw / max : 0,
    text: `${Math.round(raw).toLocaleString('ro-RO')}${unit}`,
    over: false,
    raw,
  }
}

export function maxOf(layer: Layer, envs: (Envelope | undefined)[]): number {
  return Math.max(0, ...envs.map((e) => Number(pick(e?.payload, layer.valuePath) ?? 0)).filter(Number.isFinite))
}
