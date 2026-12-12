// The link is the state (DESIGN.md 7b): filters in the query, the open panel in the hash.
//   ?coada=3&q=scena&cine=12&cat=tehnic&pri=urgent&f=triage   filters
//   #t12 a ticket · #nou a new ticket · #voluntari · #manageri · #cozi
import { useSyncExternalStore } from 'react'
import type { Priority } from './api'

/** The lit numbers: 'triage' = open tickets still in the WhatsApp queue. */
export type Quick = 'triage' | 'nobody' | 'urgent' | ''
export interface Filters {
  /** a queue id or '' (all queues) */
  coada: string
  q: string
  /** a member id, 'nimeni' or '' */
  cine: string
  cat: string
  pri: Priority | ''
  f: Quick
}
export type Panel = { kind: 'ticket'; id: number } | { kind: 'new' } | { kind: 'team' } | { kind: 'managers' } | { kind: 'queues' } | { kind: 'none' }

const EVENT = 'tichete:route'
const subscribe = (l: () => void) => {
  window.addEventListener('popstate', l)
  window.addEventListener('hashchange', l)
  window.addEventListener(EVENT, l)
  return () => {
    window.removeEventListener('popstate', l)
    window.removeEventListener('hashchange', l)
    window.removeEventListener(EVENT, l)
  }
}
const snapshot = () => location.search + location.hash

export function useRoute(): { filters: Filters; panel: Panel } {
  const key = useSyncExternalStore(subscribe, snapshot)
  return parse(key)
}

const cache = new Map<string, { filters: Filters; panel: Panel }>()
function parse(key: string) {
  const hit = cache.get(key)
  if (hit) return hit
  const p = new URLSearchParams(location.search)
  const filters: Filters = {
    coada: p.get('coada') ?? '',
    q: p.get('q') ?? '',
    cine: p.get('cine') ?? '',
    cat: p.get('cat') ?? '',
    pri: (p.get('pri') as Priority) ?? '',
    f: (p.get('f') as Quick) ?? '',
  }
  const h = location.hash.slice(1)
  const panel: Panel = /^t\d+$/.test(h)
    ? { kind: 'ticket', id: Number(h.slice(1)) }
    : h === 'nou'
      ? { kind: 'new' }
      : h === 'voluntari' || h === 'echipa'
        ? { kind: 'team' }
        : h === 'manageri'
          ? { kind: 'managers' }
          : h === 'cozi'
            ? { kind: 'queues' }
            : { kind: 'none' }
  const out = { filters, panel }
  cache.clear()
  cache.set(key, out)
  return out
}

/** Change filters without filling the history (each keystroke would be a Back step). */
export function setFilters(patch: Partial<Filters>) {
  const p = new URLSearchParams(location.search)
  for (const [k, v] of Object.entries(patch)) {
    if (v) p.set(k, String(v))
    else p.delete(k)
  }
  const qs = p.toString()
  history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
  window.dispatchEvent(new Event(EVENT))
}

/** Open a panel as a history step, so Back closes it. */
export function openPanel(hash: string) {
  if (location.hash === `#${hash}`) return
  history.pushState({ panel: true }, '', `${location.pathname}${location.search}#${hash}`)
  window.dispatchEvent(new Event(EVENT))
}
/** Move between tickets inside the sheet without stacking history. */
export function swapPanel(hash: string) {
  history.replaceState(history.state, '', `${location.pathname}${location.search}#${hash}`)
  window.dispatchEvent(new Event(EVENT))
}
export function closePanel() {
  if (history.state?.panel) history.back()
  else {
    history.replaceState(null, '', `${location.pathname}${location.search}`)
    window.dispatchEvent(new Event(EVENT))
  }
}
