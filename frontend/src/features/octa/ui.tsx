// Board pieces shared by both modes: departure-board rows (web/DESIGN.md), tabs, severity marks.
import { useEffect, useMemo, useRef, useState } from 'react'
import { twin, type Envelope } from './api'
import { maxOf, read, type Layer } from './layers'
import { setRoute } from './route'
import { listed, type World, type Zone } from './world'

// incident.reported's categories (contracts/types/incident.reported.yaml)
export const CATEGORY: Record<string, string> = {
  medical: 'Medical',
  security: 'Securitate',
  crowd: 'Aglomerație',
  fire: 'Incendiu',
  technical: 'Tehnic',
  'lost-person': 'Persoană pierdută',
  info: 'Informație',
  other: 'Altceva',
}
export const SEVERITY_WORD: Record<number, string> = {
  1: 'minor',
  2: 'mic',
  3: 'mediu',
  4: 'grav',
  5: 'urgent',
}

const TZ = 'Europe/Bucharest'
export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('ro-RO', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TZ,
  })
export function ago(iso: string, now = Date.now()) {
  const m = Math.max(0, Math.floor((now - Date.parse(iso)) / 60000))
  return m < 1 ? 'acum' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h`
}

/** Severity, shape first (DESIGN.md §0.3): 5 inverted and pulsing, 4 disc, 3 ring, 1–2 dot. */
export function Sev({ n, big }: { n: number; big?: boolean }) {
  if (n >= 5) return <span className={`pill pulse${big ? ' big' : ''}`}>Urgent</span>
  return <span className={`sevm s${n}${big ? ' big' : ''}`} role="img" aria-label={`severitate ${SEVERITY_WORD[n] ?? n}`} />
}

export function Tabs({ value, onChange, items }: { value: string; onChange: (v: string) => void; items: [string, string, number?][] }) {
  return (
    <div
      className="otabs"
      role="tablist"
      onKeyDown={(e) => {
        // Arrow keys move between tabs (WAI-ARIA tabs pattern); only the chosen tab is in the Tab order.
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
        const i = items.findIndex(([k]) => k === value)
        const next = items[(i + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length][0]
        const list = e.currentTarget
        onChange(next)
        requestAnimationFrame(() => (list.querySelector('[aria-selected="true"]') as HTMLElement | null)?.focus())
      }}
    >
      {items.map(([k, label, n]) => (
        <button key={k} role="tab" aria-selected={value === k} tabIndex={value === k ? 0 : -1} onClick={() => onChange(k)}>
          {label}
          {n != null && <span className="num">{n}</span>}
        </button>
      ))}
    </div>
  )
}

export function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="osec">
      <h3>
        {title}
        {aside}
      </h3>
      {children}
    </section>
  )
}

/**
 * One row of the board. Choosing it (click) lights its place on the map; pointing at a place on the map
 * lights the row. Pointing at the row does not touch the map: scrolling a long list under the mouse
 * would otherwise light zones the person never meant.
 */
export function Row({
  id,
  sel,
  hov,
  onOpen,
  urgent,
  lead,
  title,
  meta,
  side,
  end,
  children,
}: {
  id: string
  sel: boolean
  hov: boolean
  onHover: (id: string | null) => void
  onOpen: () => void
  urgent?: boolean
  lead?: React.ReactNode
  title: React.ReactNode
  meta?: React.ReactNode
  side?: React.ReactNode
  end?: React.ReactNode
  children?: React.ReactNode
}) {
  const ref = useRef<HTMLLIElement>(null)
  // Chosen on the map: bring the row into view.
  useEffect(() => {
    if (sel || hov)
      ref.current?.scrollIntoView({
        block: 'nearest',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      })
  }, [sel, hov])
  return (
    <li ref={ref} data-id={id} className={`orow${sel ? ' sel' : ''}${hov ? ' hov' : ''}${urgent ? ' urgent' : ''}`}>
      <div className="orow-main">
        {lead != null && <span className="orow-lead">{lead}</span>}
        <button className="orow-link" onClick={onOpen} aria-expanded={children ? sel : undefined}>
          <span className="orow-title">{title}</span>
          {meta && <span className="orow-meta">{meta}</span>}
        </button>
        {side != null && <span className="orow-side">{side}</span>}
        {end != null && <span className="orow-end">{end}</span>}
      </div>
      {sel && children}
    </li>
  )
}

/** Zones as rows, sorted by the active layer; the selected one opens with its facts and curve. */
export function ZoneRows({
  world,
  envs,
  layer,
  sel,
  hovered,
  onHover,
  scenario = 'live',
  curveFrom,
  curveTo,
  curveMark,
}: {
  world: World
  envs: Record<string, Envelope>
  layer: Layer
  sel: string
  hovered?: string
  onHover: (id: string | null) => void
  scenario?: string
  curveFrom?: string
  curveTo?: string
  curveMark?: number
}) {
  const zones = world.zones.filter(listed)
  const max = useMemo(
    () =>
      maxOf(
        layer,
        zones.map((z) => envs[z.id]),
      ),
    [layer, envs, zones],
  )
  const rows = useMemo(
    () => zones.map((z) => ({ z, r: read(layer, envs[z.id], max) })).sort((a, b) => (b.r?.level ?? -1) - (a.r?.level ?? -1) || a.z.name.localeCompare(b.z.name, 'ro')),
    [zones, envs, layer, max],
  )
  if (!rows.some((x) => x.r))
    return (
      <div className="oempty">
        <b>Nimic pentru „{layer.name}” acum</b>
        <p>
          {layer.live
            ? 'Twin-ul nu are încă date live pentru zone. Pornește simularea sau așteaptă primele citiri.'
            : 'Nu există încă prognoza pentru momentul ales. Rulează modelele sau alege altă oră.'}
        </p>
      </div>
    )
  return (
    <div className="oscroll">
      <div className="ocols zone" aria-hidden="true">
        <span>Zona</span>
        <span>{layer.name}</span>
        <span>{layer.relativeTo ? 'Oameni' : ''}</span>
      </div>
      <ul className="olist zones">
        {rows.map(({ z, r }) => {
          const p = envs[z.id]?.payload as { people?: number; capacity?: number } | undefined
          return (
            <Row
              key={z.id}
              id={z.id}
              sel={sel === z.id}
              hov={hovered === z.id}
              onHover={onHover}
              onOpen={() => setRoute({ sel: sel === z.id ? '' : z.id })}
              urgent={r?.over}
              title={z.name}
              side={
                <span className={`oload${r?.over ? ' over' : r && r.level >= 0.85 ? ' warn' : ''}`}>
                  <i>
                    <span
                      style={{
                        width: `${Math.min(100, (r?.level ?? 0) * 100)}%`,
                      }}
                    />
                  </i>
                  <b className="num">{r?.text ?? '–'}</b>
                </span>
              }
              end={layer.relativeTo && p?.people != null ? <small className="num">{Math.round(p.people).toLocaleString('ro-RO')}</small> : null}
            >
              <ZoneDetail zone={z} layer={layer} scenario={scenario} from={curveFrom} to={curveTo} mark={curveMark} />
            </Row>
          )
        })}
      </ul>
    </div>
  )
}

function ZoneDetail({ zone, layer, scenario, from, to, mark }: { zone: Zone; layer: Layer; scenario: string; from?: string; to?: string; mark?: number }) {
  const [pts, setPts] = useState<Envelope[] | null>(null)
  useEffect(() => {
    twin
      .series(zone.id, layer.type, scenario, from, to)
      .then((r) => setPts(r.points))
      .catch(() => setPts([]))
  }, [zone.id, layer.type, scenario, from, to])
  const w = 320
  const h = 56
  const top = Math.max(1, maxOf(layer, pts ?? []))
  const vals = (pts ?? []).map((e) => read(layer, e, top)).filter(Boolean)
  const ys = (pts ?? []).map((e) => Math.min(1.25, read(layer, e, top)?.level ?? 0))
  return (
    <div className="ozone-detail">
      <dl>
        <dt>Capacitate</dt>
        <dd className="num">{zone.capacity ? zone.capacity.toLocaleString('ro-RO') : '–'}</dd>
        <dt>Suprafață utilă</dt>
        <dd className="num">{zone.usable ? `${Math.round(zone.usable).toLocaleString('ro-RO')} m²` : '–'}</dd>
        {zone.densityLimit && (
          <>
            <dt>Limită densitate</dt>
            <dd className="num">{zone.densityLimit} oameni/m²</dd>
          </>
        )}
        {zone.aliases.length > 0 && (
          <>
            <dt>I se mai spune</dt>
            <dd>{zone.aliases.slice(0, 4).join(', ')}</dd>
          </>
        )}
      </dl>
      {pts && vals.length > 1 && (
        <figure className="ospark">
          <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`${layer.name} în timp`}>
            {layer.relativeTo && <line x1="0" x2={w} y1={h - (1 / 1.25) * (h - 6) - 3} y2={h - (1 / 1.25) * (h - 6) - 3} className="limit" />}
            {mark != null && <line x1={mark * w} x2={mark * w} y1={0} y2={h} className="mark" />}
            <polyline points={ys.map((y, i) => `${(i / (ys.length - 1)) * w},${h - (y / 1.25) * (h - 6) - 3}`).join(' ')} />
          </svg>
          {from && to && (
            <figcaption>
              <span>{clock(from)}</span>
              {layer.relativeTo && <span>linia punctată = capacitate</span>}
              <span>{clock(to)}</span>
            </figcaption>
          )}
        </figure>
      )}
    </div>
  )
}
