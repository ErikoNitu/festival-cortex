import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { reportCount } from '../../lib/derive'
import { Minus, Navigation2, Orbit, Plus, RotateCcw, RotateCw } from 'lucide-react'
import type { EntityRef, Incident, Snapshot } from '../../api'
import { PRIORITIES } from '../../api'
import { lookup, useData, useStore } from '../../state/store'
import { isOpen, useNow } from '../../lib/derive'
import { bbox } from './scenery'
import { MAJOR_POINTS, POINT_ICON } from './pointIcons'
import type { Frame, PlanTransform, Zone3DControls } from './Zone3D'

// The close-up is WebGL: loaded on first use, and prefetched while the plan is idle.
const loadZone3D = () => import('./Zone3D')
const Zone3D = lazy(loadZone3D)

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
export function Ground({ scope, highlight, reserve, onCloseup }: { scope: string[] | null; highlight?: EntityRef; reserve: Reserve; onCloseup?: (on: boolean) => void }) {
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
  // WebGL can be missing or fail; then a zone simply opens its sheet and the plan stays.
  const [glOk, setGlOk] = useState(true)
  // Keyboard focus goes back to the zone the viewer came from when the close-up ends.
  const returnTo = useRef<string | null>(null)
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
  // The decision card's real height (it grows with its content), so nothing is ever drawn under it.
  const [deckBox, setDeckBox] = useState({ w: 528, h: 330 })
  useLayoutEffect(() => {
    const el = document.querySelector('.deck')
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      const top = box.current?.getBoundingClientRect().bottom ?? window.innerHeight
      setDeckBox((b) => {
        const next = { w: Math.round(r.right + 20), h: Math.round(top - r.top + 16) }
        return b.w === next.w && b.h === next.h ? b : next
      })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])
  useEffect(() => {
    const idle = (window as Window & { requestIdleCallback?: (f: () => void) => number }).requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 1500))
    idle(() => void loadZone3D().then(() => setReady(true)))
  }, [])

  const { width: GW, height: GH, paths } = d.festival.grounds
  const { w: W, h: H } = size ?? { w: 0, h: 0 }
  // Fit what the plan shows (zones and paths), keeping clear of the stats line at the top.
  const extent = useMemo(() => {
    const all = [...d.zones.flatMap((z) => z.polygon), ...paths.flat()] as [number, number][]
    return all.length ? bbox(all) : { x0: 0, y0: 0, x1: GW, y1: GH }
  }, [d.zones, paths, GW, GH])
  // The map's free area, shared by the plan and the close-up: below the stats line and the top buttons,
  // above the WhatsApp line, beside the decision card when there is room (else above it), and left of
  // the navigation rail. Nothing is drawn under text.
  const railW = 60
  const deckW = deckBox.w
  const deckH = deckBox.h
  const areaR = W - reserve.right - railW
  const toolsW = focus ? 300 : view.s !== 1 || view.ux !== 0 || view.uy !== 0 ? 130 : 0
  // Top buttons share the stats line's row only when they clear it; otherwise they get a row of their own.
  const toolsRow2 = toolsW > 0 && areaR + railW - 20 - toolsW < 530
  const areaY = toolsRow2 ? 136 : 88
  const pad = 16
  const fitK = (a: Frame) => Math.min(a.w / (extent.x1 - extent.x0 + pad * 2), a.h / (extent.y1 - extent.y0 + pad * 2))
  const box2 = (x: number, bottom: number): Frame => ({ x, y: areaY, w: Math.max(200, areaR - x), h: Math.max(160, bottom - areaY) })
  // Two ways to keep clear of the decision card: beside it, or above it. Take whichever shows the map larger.
  const beside = box2(Math.max(reserve.left, deckW), H - 108)
  const above = box2(reserve.left + 20, H - Math.max(reserve.bottom, deckH))
  const besideDeck = !reserve.bottom && W - reserve.right - deckW - railW >= 300 && fitK(beside) >= fitK(above)
  const area = besideDeck ? beside : above
  // A third way for the plan only: use the whole width, as large as it can be while no zone edge touches the
  // decision card or the WhatsApp line (the site is diagonal, so it often clears the card's corner).
  const edgeSamples = useMemo(
    () =>
      d.zones.flatMap((z) =>
        z.polygon.flatMap((p, i) => {
          const q = z.polygon[(i + 1) % z.polygon.length]
          return [0, 0.2, 0.4, 0.6, 0.8].map((t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] as const)
        }),
      ).concat(
        paths.flatMap((path) =>
          path.slice(1).flatMap((q, i) => [0, 0.25, 0.5, 0.75].map((t) => [path[i][0] + (q[0] - path[i][0]) * t, path[i][1] + (q[1] - path[i][1]) * t] as const)),
        ),
      ),
    [d.zones, paths],
  )
  const wide = useMemo(() => {
    if (reserve.bottom || !W || !H) return null
    const no = [
      { x0: 0, y0: H - deckH, x1: deckW, y1: H },
      { x0: W - reserve.right - Math.min(560, W * 0.4), y0: H - 112, x1: W, y1: H },
    ]
    const full: Frame = { x: reserve.left + 20, y: areaY, w: areaR - reserve.left - 20, h: H - 24 - areaY }
    const clearAt = (k: number, tx: number, ty: number) =>
      edgeSamples.every(([x, y]) => {
        const sx = x * k + tx
        const sy = y * k + ty
        return !no.some((r) => sx > r.x0 - 10 && sx < r.x1 + 10 && sy > r.y0 - 10 && sy < r.y1 + 10)
      })
    for (let k = fitK(full); k > 0; k *= 0.97) {
      // Anchor top right, then centred on the right, then top left.
      const w = (extent.x1 - extent.x0) * k
      const h = (extent.y1 - extent.y0) * k
      for (const [ax, ay] of [[areaR - pad - w, areaY + pad], [areaR - pad - w, full.y + (full.h - h) / 2], [full.x + pad, areaY + pad]]) {
        const tx = ax - extent.x0 * k
        const ty = ay - extent.y0 * k
        if (clearAt(k, tx, ty)) return { k, tx, ty }
      }
      if (k < fitK(area)) return null
    }
    return null
  }, [edgeSamples, reserve.bottom, reserve.left, reserve.right, W, H, deckW, deckH, areaY, areaR, extent]) // eslint-disable-line react-hooks/exhaustive-deps
  const useWide = !!wide && wide.k > fitK(area) * 1.04
  const k = useWide ? wide!.k : fitK(area)
  const cx = useWide ? wide!.tx + ((extent.x0 + extent.x1) / 2) * k : area.x + area.w / 2
  const cy = useWide ? wide!.ty + ((extent.y0 + extent.y1) / 2) * k : area.y + area.h / 2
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
  // Zone names keep a readable size on screen however small the plan is drawn (ground units = px / k).
  const labelMajor = Math.max(17, 13 / plan.k)
  const labelMinor = Math.max(13, 11 / plan.k)
  // Pins and place icons keep their designed on-screen size (and a 32px target) however small the plan is drawn.
  const markScale = Math.max(1, 1 / plan.k)
  // Every place has an icon. Stages, gates, medical and security always show; the others (bars, food, toilets,
  // water, info, shops, tech) give way where they would overlap a pin or another icon, and return as you zoom in.
  const shownPoints = useMemo(() => {
    const half = 12 * markScale
    const taken: { x: number; y: number; r: number }[] = d.incidents.filter(isOpen).map((i) => ({ x: i.x, y: i.y, r: 14 * markScale }))
    const show = new Set<string>()
    const order = [...d.points].sort((a, b) => Number(!MAJOR_POINTS.has(a.kind)) - Number(!MAJOR_POINTS.has(b.kind)))
    for (const p of order) {
      const major = MAJOR_POINTS.has(p.kind)
      if (!major && taken.some((t) => Math.abs(t.x - p.x) < t.r + half && Math.abs(t.y - p.y) < t.r + half)) continue
      taken.push({ x: p.x, y: p.y, r: half })
      show.add(p.id)
    }
    return show
  }, [d.points, d.incidents, markScale])
  // Names never collide: major zones (stages, camping) first, then the rest only where they fit.
  // Hidden names come back as the viewer zooms in.
  const shownLabels = useMemo(() => {
    const boxes: { x0: number; y0: number; x1: number; y1: number }[] = []
    const show = new Set<string>()
    const order = [...d.zones].sort((a, b) => Number(MINOR.has(a.kind)) - Number(MINOR.has(b.kind)))
    for (const z of order) {
      const minor = MINOR.has(z.kind)
      const size = minor ? labelMinor : labelMajor
      const c = centroid(z.polygon)
      const top = Math.min(...z.polygon.map((p) => p[1]))
      const y = top + (minor ? labelMinor + 4 : labelMajor + 8)
      const w = z.name.length * size * 0.56 + size * 0.6
      const box = { x0: c.x - w / 2, y0: y - size, x1: c.x + w / 2, y1: y + size * 0.25 }
      if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue
      boxes.push(box)
      show.add(z.id)
    }
    return show
  }, [d.zones, labelMajor, labelMinor])
  const frame = area

  // In a close-up, the camera can also be on one incident (pin) inside the focused zone.
  const [pin, setPin] = useState<{ id: string; x: number; y: number } | null>(null)
  const go = (zoneId: string | null, at: { id: string; x: number; y: number } | null = null) => {
    if (zoneId && !glOk) return
    if (zoneId === focus) {
      if ((at?.id ?? null) !== (pin?.id ?? null)) setPin(at)
      return
    }
    if (zoneId) returnTo.current = zoneId
    if (zoneId && !focus) {
      setFrozen(live)
      setFlying(true)
    }
    if (!zoneId) setFrozen(null)
    setPin(zoneId ? at : null)
    setFocus(zoneId)
  }
  /** Fly in close on an incident (from the plan or the island) and open it. */
  /** Fly in close on anything with a spot on the ground (an incident or a place: security post, medical, gate, stage…) and open it. */
  const flyTo = (ref: { type: 'incident' | 'point'; id: string }) => {
    const at = ref.type === 'incident' ? d.incidents.find((x) => x.id === ref.id) : d.points.find((x) => x.id === ref.id)
    open(ref)
    if (at && glOk) go(at.zoneId, { id: `${ref.type}:${at.id}`, x: at.x, y: at.y })
  }
  /** Back one level: a spot → its zone → the site plan. */
  const back = () => (pin ? setPin(null) : go(null))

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
        Escape: () => !e.defaultPrevented && back(),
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

  // Tell the page when a close-up starts or ends (the decision card steps aside meanwhile).
  useEffect(() => onCloseup?.(!!focus), [focus]) // eslint-disable-line react-hooks/exhaustive-deps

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
      else flyTo({ type, id })
    }
  }
  const focusZone = focus ? d.zones.find((z) => z.id === focus) : undefined
  // Map tools: buttons top right (in their own row when the stats line is in the way), the rail down the right edge.
  const toolsRight = W - areaR - railW + 14
  const toolsTop = toolsRow2 ? 72 : 16
  // When the area is short, the rail keeps the turning controls and leaves zoom to the wheel and pinch.
  const fullRailH = focusZone ? 6 * 36 + 5 * 6 + 12 : 2 * 36 + 6
  const railZoom = area.h >= fullRailH || !focusZone
  const railH = railZoom ? fullRailH : 4 * 36 + 3 * 6
  const railTop = Math.max(area.y, Math.min(area.y + area.h - railH, cy - railH / 2))

  return (
    <div className="ground" ref={box}>
      {size && <svg ref={svg} className="map" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Map of ${d.festival.venue}`} aria-hidden={flying || undefined} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onClickCapture={swallowDragClick} style={{ cursor: dragging ? 'grabbing' : undefined }}>
        <defs>
          <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="#ffffff" strokeWidth="2" opacity=".55" />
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
                  data-zone={z.id}
                  className={`zone${troubled.has(z.id) ? ' trouble' : ''}${isSel('zone', z.id) ? ' selected' : ''}`}
                  points={z.polygon.map((p) => p.join(',')).join(' ')}
                  onClick={() => choose(z.id)}
                  onKeyDown={key('zone', z.id)}
                  tabIndex={0}
                  role="button"
                  aria-label={`${z.name}${count ? `, ${count} open` : ''}. Show close-up`}
                />
                {shownLabels.has(z.id) && <text className={`zlabel${MINOR.has(z.kind) ? ' minor' : ''}`} x={c.x} y={top + (MINOR.has(z.kind) ? labelMinor + 4 : labelMajor + 8)} textAnchor="middle" style={{ fontSize: MINOR.has(z.kind) ? labelMinor : labelMajor }}>{z.name}</text>}
              </g>
            )
          })}

          {d.points.filter((p) => shownPoints.has(p.id)).map((p) => {
            const Icon = POINT_ICON[p.kind]
            return (
              <g key={p.id} className={`poi${isSel('point', p.id) ? ' selected' : ''}`} transform={`translate(${p.x} ${p.y}) scale(${markScale}) translate(-9 -9)`} onClick={() => flyTo({ type: 'point', id: p.id })} onKeyDown={key('point', p.id)} tabIndex={0} role="button" aria-label={p.name}>
                <title>{p.name}</title>
                <rect width="18" height="18" fill="transparent" />
                <Icon x={1} y={1} size={16} strokeWidth={1.75} color="#ffffff" />
              </g>
            )
          })}

          {hub && (
            <g aria-hidden="true">
              {uniqueSpots.map((s) => (
                <line key={'t' + s.key} className={`tie${now - (fresh[s.i.id] ?? 0) < 3500 ? ' drawing' : ''}`} x1={s.x} y1={s.y} x2={hub.x} y2={hub.y} />
              ))}
              <circle cx={hub.x} cy={hub.y} r="17" fill="none" stroke="#ffffff" strokeWidth="1.5" strokeDasharray="3 3" />
              <text className="guess" x={hub.x + 26} y={hub.y + 5}>probably {hub.name}</text>
              {uniqueSpots.filter((s) => Math.hypot(s.x - s.i.x, s.y - s.i.y) > 12).map((s) => <circle key={'s' + s.key} cx={s.x} cy={s.y} r="6" fill="#ffffff" />)}
            </g>
          )}

          {incidents.map((i) => {
            const crit = i.priority === 'critical'
            const r = crit ? 13 + Math.min(3, Math.max(0, reportCount(i) - 1)) * 2 : i.priority === 'high' ? 8 : i.priority === 'medium' ? 7 : 4
            const stamped = now - i.createdAt < 20_000 || now - (fresh[i.id] ?? 0) < 2_500
            return (
              <g key={i.id} className={`pin${isSel('incident', i.id) ? ' selected' : ''}`} onClick={() => flyTo({ type: 'incident', id: i.id })} onKeyDown={key('incident', i.id)} tabIndex={0} role="button" aria-label={`${i.priority}: ${i.title}`}>
                <title>{i.title}</title>
                <g transform={`translate(${i.x} ${i.y}) scale(${markScale}) translate(${-i.x} ${-i.y})`}>
                <circle className="hit" cx={i.x} cy={i.y} r={Math.max(r + 7, 16)} fill="transparent" />
                {crit && <circle className="ring" cx={i.x} cy={i.y} r={r} />}
                {stamped && !crit && <circle className="ring stamp" cx={i.x} cy={i.y} r={r + 2} key={`st${fresh[i.id] ?? i.createdAt}`} />}
                {crit ? (
                  <>
                    <circle cx={i.x} cy={i.y} r={r} fill="#ffffff" />
                    {reportCount(i) > 1 && <text x={i.x} y={i.y + 6} textAnchor="middle" style={{ font: '800 17px var(--sign)', fill: '#050505', pointerEvents: 'none' }}>{reportCount(i)}</text>}
                  </>
                ) : i.priority === 'high' ? (
                  <circle cx={i.x} cy={i.y} r={r} fill="#ffffff" />
                ) : i.priority === 'medium' ? (
                  <circle cx={i.x} cy={i.y} r={r} fill="#050505" stroke="#ffffff" strokeWidth="2.5" />
                ) : (
                  <circle cx={i.x} cy={i.y} r={r} fill="#a8a8a8" />
                )}
                {!i.assigneeId && <circle cx={i.x + r} cy={i.y - r} r="4.5" fill="#ffffff" stroke="#050505" strokeWidth="1.5" />}
                </g>
              </g>
            )
          })}
        </g>
      </svg>}

      {size && glOk && (ready || flying) && (
        <Suspense fallback={null}>
          <Zone3D
            zones={d.zones}
            points={d.points}
            incidents={incidents}
            troubled={troubled}
            focus={focus}
            point={pin}
            W={W}
            H={H}
            plan={plan}
            frame={frame}
            svg={svg}
            selected={sel}
            onOpen={(ref) => (ref.type === 'incident' || ref.type === 'point' ? flyTo({ type: ref.type, id: ref.id }) : open(ref))}
            onIdle={() => {
              setFlying(false)
              const a = document.activeElement
              if (!a || a === document.body || box.current?.contains(a)) {
                requestAnimationFrame(() => box.current?.querySelector<SVGElement>(`[data-zone="${returnTo.current}"]`)?.focus({ preventScroll: true }))
              }
            }}
            onUnavailable={() => {
              if (svg.current) {
                svg.current.style.opacity = '1'
                svg.current.style.pointerEvents = ''
              }
              setGlOk(false)
              setFlying(false)
              setFocus(null)
              setFrozen(null)
            }}
            controls={controls}
            paths={paths as [number, number][][]}
            compass={needle}
            onTourEnd={() => setTour(false)}
          />
        </Suspense>
      )}

      <div className="map-tools" style={{ right: toolsRight, top: toolsTop }}>
        {focusZone && (
          <button className="btn sm" onClick={back}>
            {pin ? `Back to ${focusZone.name}` : 'Back to site plan'}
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
            {railZoom && <span className="rail-gap" />}
          </>
        )}
        {railZoom && (
          <>
        <button className="btn icon sm" aria-label="Zoom in (+)" title="Zoom in (+)" onClick={() => (focusZone ? controls.current?.zoomBy(0.7) : zoomPlan(1.4))}>
          <Plus size={18} strokeWidth={1.75} />
        </button>
        <button className="btn icon sm" aria-label="Zoom out (−)" title="Zoom out (−)" onClick={() => (focusZone ? controls.current?.zoomBy(1.4) : zoomPlan(1 / 1.4))}>
          <Minus size={18} strokeWidth={1.75} />
        </button>
          </>
        )}
      </div>
    </div>
  )
}
