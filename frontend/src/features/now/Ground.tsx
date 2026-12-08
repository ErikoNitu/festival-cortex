import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Cpu, DoorOpen, HeartPulse, Mic, Shield, type LucideIcon } from 'lucide-react'
import type { EntityRef, Incident, PointKind, Snapshot } from '../../api'
import { PRIORITIES } from '../../api'
import { lookup, useData, useStore } from '../../state/store'
import { isOpen, useNow } from '../../lib/derive'

const ICON: Partial<Record<PointKind, LucideIcon>> = { stage: Mic, entrance: DoorOpen, medical: HeartPulse, security: Shield, tech: Cpu }
const MINOR = new Set(['food', 'commercial', 'parking', 'entrance', 'backstage'])

function centroid(poly: [number, number][]) {
  return { x: poly.reduce((s, p) => s + p[0], 0) / poly.length, y: poly.reduce((s, p) => s + p[1], 0) / poly.length }
}

/** Where a report physically came from: the reporter's zone (a stall/stage in it), else the incident itself. */
function reportSpot(d: Snapshot, i: Incident, personId: string) {
  const p = lookup.person(d, personId)
  if (!p?.zoneId || p.zoneId === i.zoneId) return { x: i.x, y: i.y }
  const pt = d.points.find((x) => x.zoneId === p.zoneId && ['food', 'merch', 'bar', 'stage'].includes(x.kind))
  if (pt) return pt
  const z = lookup.zone(d, p.zoneId)
  return z ? centroid(z.polygon) : { x: i.x, y: i.y }
}

export interface Reserve {
  left: number
  right: number
  bottom: number
}

/** The festival grounds, printed site-plan style. The map fits whatever space the deck and sheet leave free, and glides when that space changes. */
export function Ground({ scope, highlight, reserve }: { scope: string[] | null; highlight?: EntityRef; reserve: Reserve }) {
  const d = useData()
  const { inspector, open, fresh } = useStore()
  const now = useNow(4_000)
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [glide, setGlide] = useState(false)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    // Measure now, then on any resize (ResizeObserver alone can miss emulated viewport changes).
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width && r.height) setSize((s) => (s && s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }))
    }
    measure()
    // Glide only after the first layout, so the map never animates in from a guessed size.
    const t = window.setTimeout(() => setGlide(true), 400)
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      window.clearTimeout(t)
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const { width: GW, height: GH, paths } = d.festival.grounds
  const pad = 24
  const { w: W, h: H } = size ?? { w: 0, h: 0 }
  const availW = Math.max(200, W - reserve.left - reserve.right)
  const availH = Math.max(200, H - reserve.bottom - 16)
  const k = Math.min(availW / (GW + pad * 2), availH / (GH + pad * 2))
  const tx = reserve.left + (availW - (GW + pad * 2) * k) / 2 + pad * k
  const ty = 8 + (availH - (GH + pad * 2) * k) / 2 + pad * k

  const sel = inspector[inspector.length - 1]
  const incidents = useMemo(
    () => d.incidents.filter((i) => isOpen(i) && (!scope || scope.includes(i.departmentId))).sort((a, b) => PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority)),
    [d.incidents, scope],
  )
  const troubled = new Set<string>()
  for (const i of incidents) {
    if (i.priority === 'critical' || !i.assigneeId) {
      troubled.add(i.zoneId)
      for (const r of i.reporterIds) {
        const z = lookup.person(d, r)?.zoneId
        if (z && i.priority === 'critical') troubled.add(z)
      }
    }
  }
  const hub = d.points.find((p) => p.kind === 'tech' && incidents.some((i) => i.ai.probableCause?.includes(p.name)))
  const causeIncidents = hub ? incidents.filter((i) => i.ai.probableCause?.includes(hub.name)) : []
  const tied = hub ? [...causeIncidents, ...causeIncidents.flatMap((i) => i.relatedIds.map((id) => incidents.find((x) => x.id === id)).filter((x): x is Incident => !!x))] : []
  const spots = tied.flatMap((i) => i.reporterIds.map((r) => ({ key: i.id + r, ...reportSpot(d, i, r), i })))
  const uniqueSpots = spots.filter((s, n) => spots.findIndex((o) => Math.hypot(o.x - s.x, o.y - s.y) < 12) === n)

  const isSel = (type: string, id: string) => (sel?.type === type && sel.id === id) || (highlight?.type === type && highlight.id === id)
  const key = (type: 'zone' | 'point' | 'incident', id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      open({ type, id })
    }
  }

  return (
    <div className="ground" ref={box}>
      {size && <svg className="map" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Map of ${d.festival.venue}`}>
        <defs>
          <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="#ff4f1a" strokeWidth="2" opacity=".6" />
          </pattern>
        </defs>
        <g style={{ transform: `translate(${tx}px, ${ty}px) scale(${k})`, transition: glide ? 'transform 360ms cubic-bezier(.2,.8,.2,1)' : 'none' }}>
          {paths.map((p, n) => <polyline key={n} className="path" points={p.map((x) => x.join(',')).join(' ')} />)}

          {d.zones.map((z) => {
            const c = centroid(z.polygon)
            const top = Math.min(...z.polygon.map((p) => p[1]))
            const count = incidents.filter((i) => i.zoneId === z.id).length
            return (
              <g key={z.id}>
                <polygon
                  className={`zone${troubled.has(z.id) ? ' trouble' : ''}${isSel('zone', z.id) ? ' selected' : ''}`}
                  points={z.polygon.map((p) => p.join(',')).join(' ')}
                  onClick={() => open({ type: 'zone', id: z.id })}
                  onKeyDown={key('zone', z.id)}
                  tabIndex={0}
                  role="button"
                  aria-label={`${z.name}${count ? `, ${count} open` : ''}`}
                />
                <text className={`zlabel${MINOR.has(z.kind) ? ' minor' : ''}`} x={c.x} y={top + (MINOR.has(z.kind) ? 18 : 26)} textAnchor="middle">{z.name}</text>
              </g>
            )
          })}

          {d.points.filter((p) => ICON[p.kind] && (p.kind !== 'tech' || p.id === hub?.id)).map((p) => {
            const Icon = ICON[p.kind]!
            return (
              <g key={p.id} className={`poi${isSel('point', p.id) ? ' selected' : ''}`} transform={`translate(${p.x - 9} ${p.y - 9})`} onClick={() => open({ type: 'point', id: p.id })} onKeyDown={key('point', p.id)} tabIndex={0} role="button" aria-label={p.name}>
                <title>{p.name}</title>
                <rect width="18" height="18" fill="transparent" />
                <Icon x={1} y={1} size={16} strokeWidth={1.75} color="#1d2433" />
              </g>
            )
          })}

          {hub && (
            <g aria-hidden="true">
              {uniqueSpots.map((s) => (
                <line key={'t' + s.key} className={`tie${now - (fresh[s.i.id] ?? 0) < 3500 ? ' drawing' : ''}`} x1={s.x} y1={s.y} x2={hub.x} y2={hub.y} />
              ))}
              <circle cx={hub.x} cy={hub.y} r="17" fill="none" stroke="#1d2433" strokeWidth="1.5" strokeDasharray="3 3" />
              <text className="guess" x={hub.x + 26} y={hub.y + 5}>probably {hub.name}</text>
              {uniqueSpots.filter((s) => Math.hypot(s.x - s.i.x, s.y - s.i.y) > 12).map((s) => <circle key={'s' + s.key} cx={s.x} cy={s.y} r="6" fill="#ff4f1a" />)}
            </g>
          )}

          {incidents.map((i) => {
            const crit = i.priority === 'critical'
            const r = crit ? 13 + Math.min(3, i.reporterIds.length - 1) * 2 : i.priority === 'high' ? 8 : i.priority === 'medium' ? 7 : 4
            const stamped = now - i.createdAt < 20_000 || now - (fresh[i.id] ?? 0) < 2_500
            return (
              <g key={i.id} className={`pin${isSel('incident', i.id) ? ' selected' : ''}`} onClick={() => open({ type: 'incident', id: i.id })} onKeyDown={key('incident', i.id)} tabIndex={0} role="button" aria-label={`${i.priority}: ${i.title}`}>
                <title>{i.title}</title>
                <circle className="hit" cx={i.x} cy={i.y} r={r + 7} fill="transparent" />
                {crit && <circle className="ring" cx={i.x} cy={i.y} r={r} />}
                {stamped && !crit && <circle className="ring stamp" cx={i.x} cy={i.y} r={r + 2} key={`st${fresh[i.id] ?? i.createdAt}`} />}
                {crit ? (
                  <>
                    <circle cx={i.x} cy={i.y} r={r} fill="#ff4f1a" />
                    {i.reporterIds.length > 1 && <text x={i.x} y={i.y + 6} textAnchor="middle" style={{ font: '800 17px var(--sign)', fill: '#1d2433', pointerEvents: 'none' }}>{i.reporterIds.length}</text>}
                  </>
                ) : i.priority === 'high' ? (
                  <circle cx={i.x} cy={i.y} r={r} fill="#1d2433" />
                ) : i.priority === 'medium' ? (
                  <circle cx={i.x} cy={i.y} r={r} fill="#ece8df" stroke="#1d2433" strokeWidth="2.5" />
                ) : (
                  <circle cx={i.x} cy={i.y} r={r} fill="#565d6d" />
                )}
                {!i.assigneeId && <circle cx={i.x + r} cy={i.y - r} r="4.5" fill="#ff4f1a" stroke="#ece8df" strokeWidth="1.5" />}
              </g>
            )
          })}
        </g>
      </svg>}
    </div>
  )
}
