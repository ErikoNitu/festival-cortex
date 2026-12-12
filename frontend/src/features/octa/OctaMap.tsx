// The map says where (DESIGN.md §0.5). Zones painted with direction A's treatment: white fill by
// load, the value written in the zone, hatching over the limit. Board and map share one selection:
// hovering or clicking a zone lights its row, and the other way round.
import { Maximize2, Minus, Plus } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Basemap, BaseLabels } from './Basemap'
import { CrowdCanvas } from './CrowdCanvas'
import { setRoute, useRoute } from './route'
import { Venue3D } from './Venue3D'
import type { Reading } from './layers'
import { CountBubble, Pin } from './pins'
import { useSim } from './sim'
import { SimCallouts, SimHud, SimSummary } from './simui'
import { lineD, pathD, type World, type XY } from './world'

export interface Mark {
  id: string
  at: XY
  /** pin: a red incident pin sized by severity; count: its zone's tally; dot / hollow: people; square: gates */
  look: 'pin' | 'count' | 'dot' | 'square' | 'hollow'
  label?: string
  size?: number
  severity?: number
  assigned?: boolean
  /** arrived a moment ago: drops in with shockwaves */
  fresh?: boolean
}

interface Props {
  world: World
  readings: Record<string, Reading | null>
  marks?: Mark[]
  /** the selected zone, incident, person… (green) */
  selected?: string
  /** pointed at on the board (white outline) */
  hovered?: string
  onHover: (id: string | null) => void
  onSelect: (id: string) => void
  caption?: React.ReactNode
  overlay?: React.ReactNode
  /** people per zone (the occupancy layer), walked in by the 3D view */
  people?: Record<string, number>
  /** a zone to zoom into (the embed's focus); changes move the camera */
  focus?: string
  /** no 2D/3D switch (the embed while it is small) */
  no3d?: boolean
  /** names only on zones that matter (over the limit, selected, pointed at): small maps */
  compact?: boolean
}

export function OctaMap(props: Props) {
  const is3d = useRoute().view === '3d'
  const toggle = (
    <button className="chip o3d-toggle" onClick={() => setRoute({ view: is3d ? '' : '3d' })} aria-pressed={is3d} title={is3d ? 'Înapoi la plan' : 'Festivalul în 3D, cu oamenii'}>
      {is3d ? '2D' : '3D'}
    </button>
  )
  if (!is3d || props.no3d) return <Plan2D {...props} toggle={props.no3d ? null : toggle} />
  const { world, readings, marks, people, selected, hovered, onHover, onSelect, caption, overlay } = props
  return (
    <div className="omap">
      <Venue3D world={world} readings={readings} marks={marks} people={people} selected={selected} hovered={hovered} onHover={onHover} onSelect={onSelect} />
      <SimHud />
      <SimSummary />
      {toggle}
      {overlay}
      {caption && <div className="omap-caption">{caption}</div>}
    </div>
  )
}

function Plan2D({ world, readings, marks = [], selected, hovered, onHover, onSelect, caption, overlay, toggle, focus, compact }: Props & { toggle: React.ReactNode }) {
  const { box, base } = world
  const [view, setView] = useState(box)
  const [size, setSize] = useState<[number, number]>([1200, 800])
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{
    x: number
    y: number
    v: typeof box
    moved: boolean
  } | null>(null)
  // Opens on the venue (the grounds, not the parking and camping around it), fitted to the pane.
  const fitView = () => {
    const b = base ? world.venue : box
    const r = svgRef.current?.getBoundingClientRect()
    if (!r || !r.width || !r.height) return b
    const s = Math.min(r.width / b.w, r.height / b.h) * 0.92
    const w = r.width / s
    const h = r.height / s
    return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h }
  }
  useLayoutEffect(() => setView(fitView()), [world]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize([el.clientWidth || 1, el.clientHeight || 1]))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Zoom at the pointer; drag to move (a drag never selects).
  const toWorld = (cx: number, cy: number) => {
    const r = svgRef.current!.getBoundingClientRect()
    const s = Math.min(r.width / view.w, r.height / view.h)
    const ox = r.left + (r.width - view.w * s) / 2
    const oy = r.top + (r.height - view.h * s) / 2
    return { x: view.x + (cx - ox) / s, y: view.y + (cy - oy) / s, s }
  }
  const zoom = (f: number, cx?: number, cy?: number) => {
    const r = svgRef.current!.getBoundingClientRect()
    const p = toWorld(cx ?? r.left + r.width / 2, cy ?? r.top + r.height / 2)
    const w = Math.min(box.w * 1.2, Math.max(120, view.w / f))
    const h = (w / view.w) * view.h
    setView({
      x: p.x - ((p.x - view.x) * w) / view.w,
      y: p.y - ((p.y - view.y) * h) / view.h,
      w,
      h,
    })
  }
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })

  // Bring the selected zone into view if it is outside.
  useEffect(() => {
    const z = selected ? world.zoneById[selected] : undefined
    if (!z) return
    const [x, y] = z.center
    if (x < view.x || x > view.x + view.w || y < view.y || y > view.y + view.h) setView((v) => ({ ...v, x: x - v.w / 2, y: y - v.h / 2 }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  // Zoom into the focused zone (the embed: a ticket's zone), keeping the map's aspect.
  useEffect(() => {
    const z = focus ? world.zoneById[focus] : undefined
    if (!z) {
      if (focus === '') setView(base ? world.venue : box)
      return
    }
    const xs = z.ring.map((p) => p[0])
    const ys = z.ring.map((p) => p[1])
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 60)
    const w = Math.min(box.w, Math.max(240, span * 4))
    const h = (w / box.w) * box.h
    setView({ x: z.center[0] - w / 2, y: z.center[1] - h / 2, w, h })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, world])

  const zones = useMemo(() => [...world.zones].sort((a, b) => b.area - a.area), [world])
  const k = view.w / box.w // label scale follows zoom
  const flashing = useSim((s) => s.callouts)
  const ps = 1 / Math.min(size[0] / view.w, size[1] / view.h) // plan metres per screen pixel
  const fill = (id: string) => {
    const r = readings[id]
    if (!r) return 'transparent'
    if (base) {
      // over the drawn map the zone is a tint: red over the limit (hatched on top), amber from 85 %
      if (r.over) return 'rgb(255 59 48 / 0.5)'
      if (r.warn) return 'rgb(255 176 32 / 0.45)'
      return `rgb(255 255 255 / ${(0.03 + Math.min(1, Math.max(0, r.level)) * 0.2).toFixed(2)})`
    }
    if (r.over) return 'url(#octa-hatch)'
    return `rgb(255 255 255 / ${(0.05 + Math.min(1, Math.max(0, r.level)) * 0.55).toFixed(2)})`
  }

  return (
    <div className="omap">
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        role="group"
        className={`${base ? 'has-base ' : ''}${1 / ps > 1.5 ? 'lod1 ' : ''}${1 / ps > 3 ? 'lod2' : ''}`}
        style={{ '--ps': ps } as React.CSSProperties}
        aria-label="Harta festivalului"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, v: view, moved: false }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !(e.buttons & 1)) return
          const r = svgRef.current!.getBoundingClientRect()
          const s = Math.min(r.width / view.w, r.height / view.h)
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.moved = true
          if (d.moved)
            setView({
              ...d.v,
              x: d.v.x - (e.clientX - d.x) / s,
              y: d.v.y - (e.clientY - d.y) / s,
            })
        }}
        onPointerUp={() => setTimeout(() => (drag.current = null))}
        onPointerLeave={() => onHover(null)}
      >
        <defs>
          <pattern id="octa-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="9" height="9" fill="rgb(255 255 255 / 0.55)" />
            <rect width="4" height="9" fill="#050505" />
          </pattern>
          <pattern id="octa-hatch2" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="3" height="7" fill="rgb(255 255 255 / 0.7)" />
          </pattern>
        </defs>
        {base && <Basemap base={base} />}
        {!base && (
          <>
            <g className="octx">
              {world.context.rings.map((r, i) => (
                <path key={i} d={pathD(r)} />
              ))}
              {world.context.rail && <path d={lineD(world.context.rail)} strokeDasharray="2 3" />}
              {world.context.coast && <path className="coast" d={lineD(world.context.coast)} />}
            </g>
            {zones
              .filter((z) => z.kind === 'path')
              .map((z) => (
                <path key={z.id} className="opath" d={pathD(z.ring)} />
              ))}
            {world.sponsors.map((z) => (
              <path key={z.id} className="osponsor" d={pathD(z.ring)} />
            ))}
          </>
        )}
        {zones
          .filter((z) => z.kind !== 'path')
          .map((z) => (
            <path
              key={z.id}
              d={pathD(z.ring)}
              className={`ozone${selected === z.id ? ' sel' : ''}${hovered === z.id ? ' hov' : ''}${flashing.some((c) => c.zone === z.id) ? ' flash' : ''}`}
              style={{ fill: fill(z.id) }}
              onPointerEnter={() => onHover(z.id)}
              onClick={() => !drag.current?.moved && onSelect(z.id)}
            >
              <title>{z.name}</title>
            </path>
          ))}
        {base &&
          zones
            .filter((z) => z.kind !== 'path' && readings[z.id]?.over)
            .map((z) => <path key={`h-${z.id}`} d={pathD(z.ring)} fill="url(#octa-hatch2)" opacity={0.4} pointerEvents="none" />)}
        {base && <BaseLabels base={base} />}
        {zones
          .filter((z) => z.kind !== 'path' && ((!compact && z.area > 5000) || readings[z.id]?.over || selected === z.id || hovered === z.id || focus === z.id))
          .map((z) => {
            const r = readings[z.id]
            const [x, y] = z.center
            return (
              <g key={`l-${z.id}`} className={`olabel${r?.over ? ' over' : r?.warn ? ' warn' : ''}`} transform={`translate(${x} ${y}) scale(${k})`}>
                <text y={-10} textAnchor="middle" className="oname">
                  {z.name.replace(/\s*\(.*\)/, '')}
                </text>
                {r && (
                  <text y={18} textAnchor="middle" className="oval">
                    {r.text}
                  </text>
                )}
              </g>
            )
          })}
        {marks.map((m) => (
          <g
            key={m.id}
            className={`omark ${m.look}${selected === m.id ? ' sel' : ''}${hovered === m.id ? ' hov' : ''}`}
            transform={`translate(${m.at[0]} ${m.at[1]}) scale(${k})`}
            onPointerEnter={() => onHover(m.id)}
            onClick={(e) => {
              e.stopPropagation()
              if (!drag.current?.moved) onSelect(m.id)
            }}
          >
            {m.look === 'pin' ? (
              <Pin m={m} />
            ) : m.look === 'count' ? (
              <CountBubble m={m} />
            ) : m.look === 'square' ? (
              <rect x={-(m.size ?? 6)} y={-(m.size ?? 6)} width={(m.size ?? 6) * 2} height={(m.size ?? 6) * 2} />
            ) : m.look === 'hollow' ? (
              <circle r={m.size ?? 3} className="ringc" />
            ) : (
              <circle r={m.size ?? 3} />
            )}
            {m.look !== 'pin' && m.look !== 'count' && <circle r={18} className="hit" />}
            {m.label && m.look !== 'count' && <title>{m.label}</title>}
          </g>
        ))}
        <SimCallouts world={world} k={k} />
      </svg>
      <CrowdCanvas world={world} view={view} />
      <SimHud />
      <SimSummary />
      <div className="omap-tools">
        <button className="icon-btn" onClick={() => zoom(1.4)} aria-label="Mărește">
          <Plus size={18} strokeWidth={1.75} />
        </button>
        <button className="icon-btn" onClick={() => zoom(1 / 1.4)} aria-label="Micșorează">
          <Minus size={18} strokeWidth={1.75} />
        </button>
        <button className="icon-btn" onClick={() => setView(fitView())} aria-label="Încadrează tot festivalul" title="Încadrează">
          <Maximize2 size={16} strokeWidth={1.75} />
        </button>
      </div>
      {toggle}
      {overlay}
      {caption && <div className="omap-caption">{caption}</div>}
    </div>
  )
}
