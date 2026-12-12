// The link is the state (web/DESIGN.md 7b, frontend/DESIGN.md §0.4):
//   /octa            Înainte (planning)      /octa/live   Live
//   ?zi=3&ora=21&scenariu=baseline&strat=zone.risk&sel=zone:main-stage
import { useSyncExternalStore } from 'react'

export type Mode = 'plan' | 'live'
export interface OctaRoute {
  mode: Mode
  day: number
  hour: number
  scenario: string
  layer: string
  sel: string
  tab: string
  /** the map: plan (2D) or 3D */
  view: '' | '3d'
  /** ?embed=1: only the live map, for the ticket board's iframe (embed.tsx) */
  embed: boolean
}

const EVENT = 'octa:route'
const subscribe = (l: () => void) => {
  addEventListener('popstate', l)
  addEventListener(EVENT, l)
  return () => {
    removeEventListener('popstate', l)
    removeEventListener(EVENT, l)
  }
}
let lastKey = ''
let last: OctaRoute | null = null
function parse(): OctaRoute {
  const key = location.pathname + location.search
  if (key === lastKey && last) return last
  const q = new URLSearchParams(location.search)
  const num = (k: string, d: number, lo: number, hi: number) => {
    const v = Number(q.get(k))
    return Number.isFinite(v) && q.has(k) ? Math.min(hi, Math.max(lo, v)) : d
  }
  const mode: Mode = location.pathname.replace(/\/$/, '').endsWith('/live') ? 'live' : 'plan'
  last = {
    mode,
    day: num('zi', 3, 0, 4),
    hour: num('ora', 21, 12, 28),
    scenario: q.get('scenariu') || 'baseline',
    layer: q.get('strat') || (mode === 'live' ? 'zone.occupancy' : 'zone.forecast.occupancy'),
    sel: q.get('sel') || '',
    tab: q.get('tab') || '',
    view: q.get('vedere') === '3d' ? '3d' : '',
    embed: q.get('embed') === '1',
  }
  lastKey = key
  return last
}
export const useRoute = () => useSyncExternalStore(subscribe, parse)
export const getRoute = parse

const KEYS: Record<string, string> = {
  day: 'zi',
  hour: 'ora',
  scenario: 'scenariu',
  layer: 'strat',
  sel: 'sel',
  tab: 'tab',
  view: 'vedere',
}
/** Change the view without stacking history (each slider step would otherwise be a Back step). */
export function setRoute(patch: Partial<OctaRoute>, push = false) {
  const q = new URLSearchParams(location.search)
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'mode' || k === 'embed') continue
    const key = KEYS[k]
    if (v === '' || v == null) q.delete(key)
    else q.set(key, String(v))
  }
  let path = location.pathname
  if (patch.mode) {
    path = patch.mode === 'live' ? '/octa/live' : '/octa'
    q.delete('strat')
    q.delete('tab')
  }
  const url = `${path}${q.toString() ? `?${q}` : ''}`
  if (push) history.pushState(null, '', url)
  else history.replaceState(null, '', url)
  dispatchEvent(new Event(EVENT))
}
