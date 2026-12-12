// The live festival map next to the tickets: the twin console's map in embed mode
// (mountainthankyou.alexmicu.site/octa/live?embed=1), small at the bottom right, full screen on demand.
// It shows occupancy, the open tickets on their zones and who is free nearby. Opening a ticket centres
// the map on its zone; clicking a zone on the map filters the board to that zone's tickets.
//
// Bridge (postMessage, both sides check the other's origin):
//   board -> map  {type:'octa:focus', zone, incident} · {type:'octa:expanded', value}
//   map -> board  {type:'octa:ready'} · {type:'octa:zone-click', zone} · {type:'octa:incident-click', incident}
import { Map as MapIcon, Maximize2, Minimize2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { openPanel, setFilters } from '../route'
import { useStore } from '../store'
import { PICK_ZONE, useZones, zoneName } from '../zones'

const LOCAL = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
const OCTA = (import.meta.env.VITE_OCTA_URL as string | undefined) || (LOCAL ? 'http://localhost:5173' : 'https://mountainthankyou.alexmicu.site')
const OCTA_ORIGIN = new URL(OCTA).origin
const HIDDEN_KEY = 'tichete:harta-ascunsa'

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}
function writeHidden(v: boolean) {
  try {
    localStorage.setItem(HIDDEN_KEY, v ? '1' : '0')
  } catch {
    /* private mode: the choice lasts for the page only */
  }
}

export function MiniMap({ focusId, panelOpen }: { focusId: number | null; panelOpen: boolean }) {
  const tickets = useStore((s) => s.tickets)
  const zones = useZones()
  const [expanded, setExpanded] = useState(false)
  const [hidden, setHidden] = useState(readHidden)
  const [ready, setReady] = useState(false)
  // A form waiting for a zone ("Alege pe hartă"): the next zone click goes to it, not to the filter.
  const [picking, setPicking] = useState<((zone: string) => void) | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const onPick = (e: Event) => {
      const done = (e as CustomEvent<(zone: string) => void>).detail
      setPicking(() => done)
      setHidden(false)
      setExpanded(true)
    }
    window.addEventListener(PICK_ZONE, onPick)
    return () => window.removeEventListener(PICK_ZONE, onPick)
  }, [])
  useEffect(() => {
    if (!expanded) setPicking(null)
  }, [expanded])

  const focus = useMemo(() => {
    const t = focusId == null ? undefined : tickets.find((x) => x.id === focusId)
    return { zone: t?.zone ?? null, incident: t?.incident_id ?? null, key: t?.key ?? null }
  }, [focusId, tickets])

  // The first URL already carries the focus, so the map opens in the right place; later changes go
  // by message, so the map is never reloaded.
  const [src] = useState(() => {
    const q = new URLSearchParams({ embed: '1' })
    if (focus.zone) q.set('zone', focus.zone)
    if (focus.incident) q.set('incident', focus.incident)
    return `${OCTA}/octa/live?${q}`
  })

  const post = useCallback((msg: Record<string, unknown>) => {
    frame.current?.contentWindow?.postMessage(msg, OCTA_ORIGIN)
  }, [])

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== OCTA_ORIGIN || e.source !== frame.current?.contentWindow) return
      const m = e.data as { type?: string; zone?: string; incident?: string }
      if (m?.type === 'octa:ready') setReady(true)
      else if (m?.type === 'octa:zone-click' && m.zone) {
        if (picking) picking(m.zone)
        else setFilters({ zona: m.zone })
        setExpanded(false)
      } else if (m?.type === 'octa:incident-click' && m.incident) {
        const t = tickets.find((x) => x.incident_id === m.incident)
        if (t) {
          openPanel(`t${t.id}`)
          setExpanded(false)
        }
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [tickets, picking])

  useEffect(() => {
    if (ready) post({ type: 'octa:focus', zone: focus.zone, incident: focus.incident })
  }, [ready, focus.zone, focus.incident, post])

  useEffect(() => {
    if (ready) post({ type: 'octa:expanded', value: expanded })
  }, [ready, expanded, post])

  // Esc leaves full screen before anything else on the board reacts to it.
  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (e.stopPropagation(), setExpanded(false))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [expanded])

  const hide = (v: boolean) => (setHidden(v), writeHidden(v), v && setExpanded(false))
  const where = focus.zone ? zoneName(zones, focus.zone) : ''

  if (hidden)
    return (
      <button className={`minimap-pill${panelOpen ? ' beside-panel' : ''}`} onClick={() => hide(false)} aria-label="Arată harta live">
        <MapIcon size={16} aria-hidden="true" /> Harta live
      </button>
    )

  return (
    <section className={`minimap${expanded ? ' expanded' : ''}${panelOpen && !expanded ? ' beside-panel' : ''}`} aria-label="Harta live a festivalului">
      <header className="minimap-bar">
        <span className="minimap-title">
          <MapIcon size={14} aria-hidden="true" /> Harta live
          {where && (
            <span className="minimap-where">
              · {focus.key ? `${focus.key} la ` : ''}
              {where}
            </span>
          )}
        </span>
        <span className="minimap-actions">
          <button className="icon-btn" onClick={() => setExpanded((x) => !x)} aria-label={expanded ? 'Micșorează harta (Esc)' : 'Mărește harta pe tot ecranul'} title={expanded ? 'Micșorează (Esc)' : 'Tot ecranul'}>
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          {!expanded && (
            <button className="icon-btn" onClick={() => hide(true)} aria-label="Ascunde harta" title="Ascunde harta">
              <X size={16} />
            </button>
          )}
        </span>
      </header>
      <iframe ref={frame} className="minimap-frame" src={src} title="Harta live: ocupare, tichete deschise pe zone, oameni liberi" allow="fullscreen" />
      {expanded && (
        <p className={`minimap-hint${picking ? ' picking' : ''}`}>
          {picking ? 'Apasă pe zona unde e problema: acolo apare pinul tichetului · Esc renunță' : 'Apasă pe o zonă ca să vezi tichetele de acolo · Esc revine la listă'}
        </p>
      )}
    </section>
  )
}
