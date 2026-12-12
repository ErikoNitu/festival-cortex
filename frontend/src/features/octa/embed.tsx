// The live map alone, for the ticket board's iframe (hack.alexmicu.site): /octa/live?embed=1
//   &zone=zone:main-stage   focus that zone        &incident=incident:01J…   highlight that incident
// Layers: live occupancy, open tickets/incidents on their zone (pins, count from 2), available people.
// postMessage, parent -> map: {type:'octa:focus', zone?, incident?} · {type:'octa:expanded', value}
//              map -> parent: {type:'octa:ready'} · {type:'octa:zone-click', zone} · {type:'octa:incident-click', incident}
// Only the ticket board, localhost and this origin may talk to it; nothing is posted to an unknown parent.
import { useEffect, useMemo, useState } from 'react'
import type { Envelope } from './api'
import { maxOf, read, type Layer } from './layers'
import { OctaMap, type Mark } from './OctaMap'
import { pinMarks } from './pins'
import { setRoute, useRoute } from './route'
import { useOcta } from './store'
import type { World } from './world'

const allowed = (origin: string) =>
  origin === location.origin || origin === 'https://hack.alexmicu.site' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)

let parentOrigin: string | null = (() => {
  try {
    const o = new URL(document.referrer).origin
    return allowed(o) ? o : null
  } catch {
    return null
  }
})()

function post(msg: Record<string, unknown>) {
  if (window.parent === window || !parentOrigin) return
  window.parent.postMessage(msg, parentOrigin)
}

type FocusMsg = { type: 'octa:focus'; zone?: string | null; incident?: string | null }
type ExpandedMsg = { type: 'octa:expanded'; value: boolean }

export function EmbedMap({ world, layer }: { world: World; layer: Layer }) {
  const q = useMemo(() => new URLSearchParams(location.search), [])
  const [zone, setZone] = useState<string | null>(q.get('zone'))
  const [incident, setIncident] = useState<string | null>(q.get('incident'))
  const [expanded, setExpanded] = useState(q.get('expanded') === '1')
  const [hovered, setHovered] = useState<string | null>(null)
  const route = useRoute()
  const envs = useOcta((s) => s.zonesLive)
  const incidents = useOcta((s) => s.incidents)
  const fresh = useOcta((s) => s.fresh)
  const staff = useOcta((s) => s.staffStatus)
  const conn = useOcta((s) => s.conn)

  useEffect(() => {
    document.title = 'Cortex · harta live'
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window.parent || !allowed(e.origin)) return
      parentOrigin ??= e.origin
      const d = e.data as FocusMsg | ExpandedMsg | null
      if (!d || typeof d !== 'object') return
      if (d.type === 'octa:focus') {
        if ('zone' in d) setZone(d.zone ?? null)
        if ('incident' in d) setIncident(d.incident ?? null)
      } else if (d.type === 'octa:expanded') setExpanded(!!d.value)
    }
    addEventListener('message', onMsg)
    post({ type: 'octa:ready' })
    return () => removeEventListener('message', onMsg)
  }, [])

  // Small again: back to the plan; 3D is for the full-screen map only.
  useEffect(() => {
    if (!expanded && route.view === '3d') setRoute({ view: '' })
  }, [expanded, route.view])

  // An incident in focus brings its zone into view.
  const incZone = incident ? ((incidents[incident]?.reported.payload as { zone?: string } | undefined)?.zone ?? null) : null
  const focusZone = (zone && world.zoneById[zone] ? zone : null) ?? (incZone && world.zoneById[incZone] ? incZone : null)

  const max = useMemo(() => maxOf(layer, world.zones.map((z) => envs[z.id])), [layer, envs, world])
  const readings = useMemo(() => Object.fromEntries(world.zones.map((z) => [z.id, read(layer, envs[z.id] as Envelope | undefined, max)])), [world, envs, layer, max])
  const people = useMemo(() => Object.fromEntries(Object.entries(readings).flatMap(([id, r]) => (r ? [[id, r.raw]] : []))), [readings])

  const marks: Mark[] = pinMarks(world, incidents, fresh, 2)
  let k = 0
  for (const [id, e] of Object.entries(staff)) {
    const p = e.payload as { available?: boolean; zone?: string }
    const z = world.zoneById[p.zone ?? '']
    if (!z || !p.available || k++ > 1500) continue
    let h = 0
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0
    const r = Math.sqrt(z.usable || 400) * 0.35
    marks.push({ id, at: [z.center[0] + ((h & 255) / 255 - 0.5) * r, z.center[1] + (((h >> 8) & 255) / 255 - 0.5) * r], look: 'dot', size: 2.4 })
  }

  const select = (id: string) => {
    if (id.startsWith('zone:')) {
      setZone(id)
      setIncident(null)
      post({ type: 'octa:zone-click', zone: id })
    } else if (id.startsWith('incident:')) {
      setIncident(id)
      post({ type: 'octa:incident-click', incident: id })
    } else if (world.zoneById[id]) {
      // a zone's ticket count bubble carries the zone id
      setZone(id)
      post({ type: 'octa:zone-click', zone: id })
    }
  }

  return (
    <div className={`octa oembed${expanded ? ' expanded' : ''}`}>
      <section className="omap-pane" aria-label="Harta live">
        <OctaMap
          world={world}
          readings={readings}
          people={people}
          marks={marks}
          selected={incident ?? focusZone ?? undefined}
          hovered={hovered ?? undefined}
          onHover={setHovered}
          onSelect={select}
          focus={focusZone ?? ''}
          no3d={!expanded}
          compact={!expanded}
          caption={
            <>
              <span className="olegend">
                <i className="ramp" aria-hidden="true" /> ocupare <i className="hatch" aria-hidden="true" /> peste capacitate
              </span>
              <span className="olegend">
                <i className="pinkey" aria-hidden="true" /> tichet
              </span>
              <span className="olegend">
                <i className="dotkey" aria-hidden="true" /> om disponibil
              </span>
              {conn !== 'live' && <span className="muted">{conn === 'connecting' ? 'mă conectez…' : 'fără legătură'}</span>}
            </>
          }
        />
      </section>
    </div>
  )
}
