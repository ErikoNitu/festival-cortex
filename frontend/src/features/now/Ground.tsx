import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Cpu, DoorOpen, HeartPulse, Mic, Minus, Navigation2, Orbit, Plus, RotateCcw, RotateCw, Shield, type LucideIcon } from 'lucide-react'
import type { EntityRef, Incident, PointKind, Snapshot } from '../../api'
import { PRIORITIES } from '../../api'
import { lookup, useData, useStore } from '../../state/store'
import { isOpen, useNow } from '../../lib/derive'
import { bbox } from './scenery'
import type { Frame, PlanTransform, Zone3DControls } from './Zone3D'

// The close-up is WebGL: loaded on first use, and prefetched while the plan is idle.
const loadZone3D = () => import('./Zone3D')
const Zone3D = lazy(loadZone3D)

const ICON: Partial<Record<PointKind, LucideIcon>> = { stage: Mic, entrance: DoorOpen, medical: HeartPulse, security: Shield, tech: Cpu }
const MINOR = new Set(['food', 'commercial', 'parking', 'entrance', 'backstage', 'service'])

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

/**
 * The festival grounds, printed site-plan style. Choosing a zone hands over to a
 * WebGL close-up that flies down to that zone alone; Back (or Esc) flies home.
 * The map fits whatever space the deck and sheet leave free, and glides when that space changes.
 */
export function Ground({ scope, highlight, reserve }: { scope: string[] | null; highlight?: EntityRef; reserve: Reserve }) {
  const d = useData()
  const { inspector, open, fresh } = useStore()
  const now = useNow(4_000)
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [glide, setGlide] = useState(false)
  // focus: the zone in close-up. flying: the 3D view is on screen (entering, shown or leaving).
  const [focus, setFocus] = useState<string | null>(null)
  const [flying, setFlying] = useState(false)
  // While the 3D view is up, the plan stays exactly where it was when the flight began.
  const [frozen, setFrozen] = useState<PlanTransform | null>(null)
  // The viewer's own zoom and pan on the plan, on top of the fit.
  const [view, setView] = useState({ s: 1, ux: 0, uy: 0 })
  const [dragging, setDragging] = useState(false)
  const controls = useRef<Zone3DControls | null>(null)
  const needle = useRef<HTMLSpanElement>(null)
  const [tour, setTour] = useState(false)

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

  // Fetch the 3D code and build its scene while nothing is happening, so the first flight starts at once.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const idle = (window as Window & { requestIdleCallback?: (f: () => void) => number }).requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 1500))
    idle(() => void loadZone3D().then(() => setReady(true)))
  }, [])

  const { width: GW, height: GH, paths } = d.festival.grounds
  const { w: W, h: H } = size ?? { w: 0, h: 0 }
  const availW = Math.max(200, W - reserve.left - reserve.right)
  const availH = Math.max(200, H - reserve.bottom - 16)
  // Fit what the plan shows (zones and paths), keeping clear of the stats line at the top.
  const extent = useMemo(() => {
    const all = [...d.zones.flatMap((z) => z.polygon), ...paths.flat()] as [number, number][]
    return all.length ? bbox(all) : { x0: 0, y0: 0, x1: GW, y1: GH }
  }, [d.zones, paths, GW, GH])
  const top = 48
  const pad = 24
  const k = Math.min(availW / (extent.x1 - extent.x0 + pad * 2), (availH - top) / (extent.y1 - extent.y0 + pad * 2))
  const cx = reserve.left + availW / 2
  const cy = 8 + top + (availH - top) / 2
  const fit: PlanTransform = { k, tx: cx - ((extent.x0 + extent.x1) / 2) * k, ty: cy - ((extent.y0 + extent.y1) / 2) * k }
  const live: PlanTransform = { k: fit.k * view.s, tx: cx + (fit.tx - cx) * view.s + view.ux, ty: cy + (fit.ty - cy) * view.s + view.uy }
  /** Zoom the plan by f around screen point (px, py), keeping the ground under it in place. */
  const zoomPlan = (f: number, px = cx, py = cy) => {
    setView((v) => {
      const k0 = fit.k * v.s
      const t0x = cx + (fit.tx - cx) * v.s + v.ux
      const t0y = cy + (fit.ty - cy) * v.s + v.uy
      const s = Math.max(0.6, Math.min(8, v.s * f))
      const k1 = fit.k * s
      const gx = (px - t0x) / k0
      const gy = (py - t0y) / k0
      return { s, ux: px - gx * k1 - cx - (fit.tx - cx) * s, uy: py - gy * k1 - cy - (fit.ty - cy) * s }
    })
  }
  const moved = view.s !== 1 || view.ux !== 0 || view.uy !== 0
  const plan = frozen ?? live
  // The close-up keeps its zone clear of the decision card: beside it when there is room, else above it.
  const deckW = Math.min(480, W - 56) + 48
  const besideDeck = W - reserve.right - deckW >= 380
  // (and clear of the navigation rail on its right).
  const frame: Frame = besideDeck
    ? { x: Math.max(reserve.left, deckW), y: 56, w: W - reserve.right - Math.max(reserve.left, deckW) - 64, h: Math.max(200, availH - 64) }
    : { x: reserve.left, y: 56, w: availW - 64, h: Math.max(160, availH - 64 - (reserve.bottom ? 0 : 290)) }

  const go = (zoneId: string | null) => {
    if (zoneId === focus) return
    if (zoneId && !focus) {
      setFrozen(live)
      setFlying(true)
    }
    if (!zoneId) setFrozen(null)
    setFocus(zoneId)
  }

  // Plan navigation: wheel zooms at the pointer, dragging pans (a drag never counts as a click on a zone).
  const zoomRef = useRef(zoomPlan)
  zoomRef.current = zoomPlan
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (focus || flying) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY
      zoomRef.current(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [focus, flying])
  const pan = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  const onDown = (e: React.PointerEvent) => {
    if (focus || flying || e.button !== 0) return
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
  }
  const onMove = (e: React.PointerEvent) => {
    const p = pan.current
    if (!p || p.id !== e.pointerId) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (!p.moved && Math.hypot(dx, dy) < 5) return
    if (!p.moved) {
      p.moved = true
      setDragging(true)
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    }
    p.x = e.clientX
    p.y = e.clientY
    setView((v) => ({ ...v, ux: v.ux + dx, uy: v.uy + dy }))
  }
  const onUp = () => {
    if (pan.current?.moved) window.setTimeout(() => setDragging(false), 0)
    pan.current = null
  }
  const swallowDragClick = (e: React.MouseEvent) => {
    if (dragging) {
      e.stopPropagation()
      e.preventDefault()
    }
  }

  // Keys in the close-up: Esc flies back (after any open sheet has taken its own Esc), arrows turn and tilt,
  // + and − zoom, N faces north, T tours, 0 resets. Never while typing.
  const toggleTour = (on = !tour) => {
    setTour(on)
    controls.current?.setTour(on)
  }
  useEffect(() => {
    if (!focus) return
    const k = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const c = controls.current
      const act: Record<string, () => void> = {
        Escape: () => !e.defaultPrevented && go(null),
        ArrowLeft: () => c?.rotateBy(Math.PI / 8),
        ArrowRight: () => c?.rotateBy(-Math.PI / 8),
        ArrowUp: () => c?.tiltBy(0.1),
        ArrowDown: () => c?.tiltBy(-0.1),
        '+': () => c?.zoomBy(0.75),
        '=': () => c?.zoomBy(0.75),
        '-': () => c?.zoomBy(1 / 0.75),
        n: () => c?.faceNorth(),
        t: () => toggleTour(),
        '0': () => c?.resetView(),
      }
      const f = act[e.key]
      if (!f) return
      if (e.key !== 'Escape') e.preventDefault()
      f()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })
  useEffect(() => {
    if (!focus) setTour(false)
  }, [focus])

  // A different site starts from the plan.
  useEffect(() => {
    setFocus(null)
    setFrozen(null)
  }, [d.festival.id])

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
  const choose = (zoneId: string) => {
    go(zoneId)
    open({ type: 'zone', id: zoneId })
  }
  const key = (type: 'zone' | 'point' | 'incident', id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (type === 'zone') choose(id)
      else open({ type, id })
    }
  }
  const focusZone = focus ? d.zones.find((z) => z.id === focus) : undefined
  // Map tools sit top right of the map; when that would reach the stats line, they drop below it.
  const toolsEdge = focusZone ? frame.x + frame.w + 64 : reserve.left + availW
  const toolsRight = W - toolsEdge + 20
  const toolsW = focusZone ? 300 : moved ? 130 : 0
  const toolsTop = toolsEdge - 20 - toolsW < 360 ? 64 : 16
  // The navigation rail runs down the right edge of the map, centred on it.
  const railH = focusZone ? 6 * 44 + 5 * 6 + 12 : 2 * 44 + 6
  const railMid = focusZone ? frame.y + frame.h / 2 + 20 : cy
  // Never under the decision card: when the map sits above the card, so does the rail.
  const railFloor = H - 16 - (reserve.bottom || (!besideDeck && focusZone ? 300 : 0))
  const railTop = Math.max(toolsTop + 56, Math.min(railFloor - railH, railMid - railH / 2))

  return (
    <div className="ground" ref={box}>
      {size && <svg ref={svg} className="map" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Map of ${d.festival.venue}`} aria-hidden={flying || undefined} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onClickCapture={swallowDragClick} style={{ cursor: dragging ? 'grabbing' : undefined }}>
        <defs>
          <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="#ff4f1a" strokeWidth="2" opacity=".6" />
          </pattern>
        </defs>
        <g style={{ transform: `translate(${plan.tx}px, ${plan.ty}px) scale(${plan.k})`, transition: glide && !flying && !dragging ? 'transform 280ms cubic-bezier(.2,.8,.2,1)' : 'none' }}>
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
                  onClick={() => choose(z.id)}
                  onKeyDown={key('zone', z.id)}
                  tabIndex={0}
                  role="button"
                  aria-label={`${z.name}${count ? `, ${count} open` : ''}. Show close-up`}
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

      {size && (ready || flying) && (
        <Suspense fallback={null}>
          <Zone3D
            zones={d.zones}
            points={d.points}
            incidents={incidents}
            troubled={troubled}
            focus={focus}
            W={W}
            H={H}
            plan={plan}
            frame={frame}
            svg={svg}
            selected={sel}
            onOpen={open}
            onIdle={() => setFlying(false)}
            controls={controls}
            paths={paths as [number, number][][]}
            compass={needle}
            onTourEnd={() => setTour(false)}
          />
        </Suspense>
      )}

      <div className="map-tools" style={{ right: toolsRight, top: toolsTop }}>
        {focusZone && (
          <button className="btn sm" onClick={() => go(null)}>
            Back to site plan
          </button>
        )}
        {(focusZone || moved) && (
          <button className="btn sm" onClick={() => (focusZone ? controls.current?.resetView() : setView({ s: 1, ux: 0, uy: 0 }))}>
            {focusZone ? 'Reset view' : 'Fit to screen'}
          </button>
        )}
      </div>

      <div className="map-rail" style={{ right: toolsRight, top: railTop }} role="toolbar" aria-label="Map view">
        {focusZone && (
          <>
            <button className="btn icon sm compass" aria-label="Face north (N)" title="Face north (N)" onClick={() => controls.current?.faceNorth()}>
              <span ref={needle} className="needle">
                <Navigation2 size={18} strokeWidth={1.75} />
              </span>
            </button>
            <button className="btn icon sm" aria-label="Turn left (←)" title="Turn left (←)" onClick={() => controls.current?.rotateBy(Math.PI / 4)}>
              <RotateCcw size={18} strokeWidth={1.75} />
            </button>
            <button className="btn icon sm" aria-label="Turn right (→)" title="Turn right (→)" onClick={() => controls.current?.rotateBy(-Math.PI / 4)}>
              <RotateCw size={18} strokeWidth={1.75} />
            </button>
            <button className={`btn icon sm${tour ? ' on' : ''}`} aria-pressed={tour} aria-label="Tour around the zone (T)" title="Tour around the zone (T)" onClick={() => toggleTour()}>
              <Orbit size={18} strokeWidth={1.75} />
            </button>
            <span className="rail-gap" />
          </>
        )}
        <button className="btn icon sm" aria-label="Zoom in (+)" title="Zoom in (+)" onClick={() => (focusZone ? controls.current?.zoomBy(0.7) : zoomPlan(1.4))}>
          <Plus size={18} strokeWidth={1.75} />
        </button>
        <button className="btn icon sm" aria-label="Zoom out (−)" title="Zoom out (−)" onClick={() => (focusZone ? controls.current?.zoomBy(1.4) : zoomPlan(1 / 1.4))}>
          <Minus size={18} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}
