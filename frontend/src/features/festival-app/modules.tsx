import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useApp } from '../../state/app'
import type { AlertKind, AppGuide, PointKind, PublicPlace, PublicService } from '../../api'
import { POINT_ICON } from '../now/pointIcons'
import { hhmm, walk } from './FestivalApp'

// The console's 3D close-up, loaded only when someone opens it.
const Zone3D = lazy(() => import('../now/Zone3D'))

// The festival app's modules (DESIGN.md 2.1, "Modules"): each is a wall of the same exhibition. A
// title plate in the two riso inks, wall labels separated by ink rules, stickers only for what is
// the person's own. Anything that sends something (a lost item, a request for help) lands back on
// the sign as a sticker, so there is one place to follow it.

function Page({ sub, title, children }: { sub: string; title: string; children: ReactNode }) {
  return (
    <section className="fa-mod">
      <div className="fa-where">
        <small>{sub}</small>
        <h1 className="fa-place">
          <span>{title}</span>
        </h1>
      </div>
      <div className="fa-mod-body">{children}</div>
    </section>
  )
}

function useHere() {
  const home = useApp((s) => s.home)
  return home?.places.find((p) => p.id === home.where.placeId)
}
const minutesFrom = (here: PublicPlace | undefined, s: { x: number; y: number }) => (here ? walk(here, { id: '', name: '', ...s }) : undefined)

// ---------- the map ----------

const FILTERS: { label: string; kinds: PointKind[] | null }[] = [
  { label: 'All', kinds: null },
  { label: 'Water', kinds: ['water'] },
  { label: 'Toilets', kinds: ['toilets'] },
  { label: 'Food and drink', kinds: ['bar', 'food'] },
  { label: 'Help', kinds: ['medical', 'security', 'info'] },
  { label: 'Stages', kinds: ['stage'] },
]

function PublicMap({
  guide,
  here,
  selected,
  onSelect,
  kinds,
  focus,
  onFocus,
}: {
  guide: AppGuide
  here?: PublicPlace
  selected?: PublicService
  onSelect: (s: PublicService) => void
  kinds: PointKind[] | null
  focus: string | null
  onFocus: (zoneId: string | null) => void
}) {
  const box = useMemo(() => {
    const xs = guide.zones.flatMap((z) => z.polygon.map(([x]) => x)).concat(guide.services.map((s) => s.x))
    const ys = guide.zones.flatMap((z) => z.polygon.map(([, y]) => y)).concat(guide.services.map((s) => s.y))
    const pad = 24
    return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + pad * 2, h: Math.max(...ys) - Math.min(...ys) + pad * 2 }
  }, [guide])
  const pct = (x: number, y: number) => ({ left: `${((x - box.x) / box.w) * 100}%`, top: `${((y - box.y) / box.h) * 100}%` })
  const shown = guide.services.filter((s) => !kinds || kinds.includes(s.kind))

  // The 3D close-up takes over from this plan on the same frame, so it needs the plan's transform.
  const wrap = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [flying, setFlying] = useState(false)
  const [gl, setGl] = useState(true)
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width && r.height) setSize((s) => (s && s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const in3d = focus !== null || flying
  const k = size ? size.w / box.w : 1
  const zones = useMemo(() => guide.zones.map((z) => ({ ...z })), [guide.zones])
  const points = useMemo(() => guide.services.map((s) => ({ id: s.placeId, name: s.name, kind: s.kind, zoneId: s.zoneId, x: s.x, y: s.y })), [guide.services])
  const noTrouble = useMemo(() => new Set<string>(), [])
  const pin = focus && selected && selected.zoneId === focus ? { id: `point:${selected.placeId}`, x: selected.x, y: selected.y } : null

  return (
    <div ref={wrap} className={`fa-map${in3d ? ' in3d' : ''}`} style={{ aspectRatio: `${box.w} / ${box.h}` }}>
      <svg ref={svg} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}>
        {guide.zones.map((z) => (
          <polygon
            key={z.id}
            className={`fa-zone${selected?.zoneId === z.id ? ' on' : ''}`}
            points={z.polygon.map((p) => p.join(',')).join(' ')}
            onClick={() => gl && onFocus(z.id)}
            role={gl ? 'button' : undefined}
            tabIndex={gl ? 0 : -1}
            aria-label={gl ? `${z.name}: see it in 3D` : undefined}
            onKeyDown={(e) => {
              if (gl && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault()
                onFocus(z.id)
              }
            }}
          />
        ))}
        {here && selected && !in3d && <line className="fa-route" x1={here.x} y1={here.y} x2={selected.x} y2={selected.y} />}
      </svg>
      {!in3d && (
        <>
          {/* Zone names as type, not SVG text, so they stay readable however small the map is drawn. */}
          {guide.zones.map((z) => {
            const cx = z.polygon.reduce((a, p) => a + p[0], 0) / z.polygon.length
            const cy = z.polygon.reduce((a, p) => a + p[1], 0) / z.polygon.length
            return (
              <span key={z.id} className="fa-zone-name" style={pct(cx, cy)} aria-hidden="true">
                {z.name}
              </span>
            )
          })}
          {shown.map((s) => {
            const Icon = POINT_ICON[s.kind]
            return (
              <button key={s.placeId} className={`fa-poi${selected?.placeId === s.placeId ? ' on' : ''}${s.note ? ' note' : ''}${s.open ? '' : ' closed'}`} style={pct(s.x, s.y)} aria-pressed={selected?.placeId === s.placeId} aria-label={`${s.name}${s.note ? `: ${s.note}` : ''}`} onClick={() => onSelect(s)}>
                <Icon size={16} strokeWidth={1.9} aria-hidden="true" />
              </button>
            )
          })}
          {here && <span className="fa-me" style={pct(here.x, here.y)} aria-label="You are here" role="img" />}
        </>
      )}
      {size && gl && (
        <Suspense fallback={null}>
          <div className="fa-3d">
            <Zone3D
              zones={zones}
              points={points}
              paths={guide.paths}
              incidents={[]}
              troubled={noTrouble}
              focus={focus}
              point={pin}
              W={size.w}
              H={size.h}
              plan={{ k, tx: -box.x * k, ty: -box.y * k }}
              frame={{ x: 12, y: 12, w: size.w - 24, h: size.h - 24 }}
              svg={svg}
              onOpen={(ref) => {
                if (ref.type !== 'point') return
                const s = guide.services.find((x) => x.placeId === ref.id)
                if (s) onSelect(s)
              }}
              onIdle={() => setFlying(false)}
              onUnavailable={() => {
                if (svg.current) {
                  svg.current.style.opacity = '1'
                  svg.current.style.pointerEvents = ''
                }
                setGl(false)
                setFlying(false)
                onFocus(null)
              }}
            />
          </div>
        </Suspense>
      )}
      {focus !== null && (
        <button className="fa-ghost fa-map-back" onClick={() => onFocus(null)}>
          ← Whole site
        </button>
      )}
      <FlyWatch focus={focus} onStart={() => setFlying(true)} />
    </div>
  )
}

/** Marks the map as flying as soon as a zone is chosen (the close-up reports when it is back). */
function FlyWatch({ focus, onStart }: { focus: string | null; onStart: () => void }) {
  useEffect(() => {
    if (focus) onStart()
  }, [focus, onStart])
  return null
}

const REPORT_KINDS = ['Dirty or out of supplies', 'Broken', 'Too crowded', 'Someone needs help', 'Something else']

export function MapPage() {
  const { guide, home, pointAt, report, ask, asking } = useApp()
  const here = useHere()
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const [filter, setFilter] = useState(0)
  const [sel, setSel] = useState<PublicService>()
  const [focus, setFocus] = useState<string | null>(null)
  const [reporting, setReporting] = useState(sp.get('report') === '1')
  const [kind, setKind] = useState('')
  const [text, setText] = useState('')
  if (!guide || !home) return null
  const remote = !!home.where.remote
  const m = sel && !remote ? minutesFrom(here, sel) : undefined
  const zoneName = (id: string) => guide.zones.find((z) => z.id === id)?.name ?? ''

  const send = async () => {
    if (!sel) return
    const what = [kind !== 'Something else' ? kind : '', text].filter(Boolean).join(': ')
    if (!what) return
    // Someone in danger goes the safety way (official voice, the nearest help, 112), never as a ticket.
    if (kind === 'Someone needs help') await ask(`Someone needs help at ${sel.name}. ${text}`.trim())
    else await report(`${what} at ${sel.name}`, sel.placeId)
    nav('/')
  }

  return (
    <Page sub={remote ? `${home.where.remote!.who} is near ${home.where.name}` : `You are at ${home.where.name}`} title={reporting ? 'Report a problem' : 'Map'}>
      {!focus && (
        <div className="tabs fa-tabs" role="tablist" aria-label="Show">
          {FILTERS.map((f, i) => (
            <button key={f.label} role="tab" aria-selected={filter === i} onClick={() => setFilter(i)}>
              {f.label}
            </button>
          ))}
        </div>
      )}
      <PublicMap guide={guide} here={here} selected={sel} onSelect={setSel} kinds={FILTERS[filter].kinds} focus={focus} onFocus={setFocus} />
      {sel ? (
        <div className="fa-label" aria-live="polite">
          <div className="fa-label-head">
            <b>{sel.name}</b>
            {m !== undefined && <span className="fa-big-num">{m} min</span>}
          </div>
          <p>
            {sel.open ? 'Open' : 'Closed for now'}
            {sel.queueMin !== undefined && sel.open ? ` · queue about ${sel.queueMin} min` : ''}
            {sel.accessible ? ' · step-free' : ''}
          </p>
          {sel.note && <p className="fa-note">{sel.note}</p>}
          {reporting ? (
            <form
              className="fa-form fa-gap"
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
            >
              <div className="fa-chips" role="group" aria-label="What is wrong?">
                {REPORT_KINDS.map((k2) => (
                  <button type="button" key={k2} aria-pressed={kind === k2} onClick={() => setKind(k2)}>
                    {k2}
                  </button>
                ))}
              </div>
              <label>
                In a few words <small>(optional if you picked one above)</small>
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder="No paper, a broken tap, a long queue…" />
              </label>
              <div className="fa-row">
                <button className="fa-pill" type="submit" disabled={asking || (!kind && !text.trim())} aria-busy={asking}>
                  Send it, here
                </button>
                <button type="button" className="fa-ghost" onClick={() => setReporting(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="fa-row">
              {!remote && (
                <button
                  className="fa-pill"
                  onClick={() => {
                    pointAt(sel.placeId, sel.name)
                    nav('/')
                  }}
                >
                  Point the arrow here
                </button>
              )}
              {focus !== sel.zoneId && (
                <button className="fa-ghost" onClick={() => setFocus(sel.zoneId)}>
                  See it in 3D
                </button>
              )}
              <button className="fa-ghost" onClick={() => setReporting(true)}>
                Report a problem here
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="fa-hint">
          {reporting
            ? 'Choose where it is: a place on the map, or a zone to look closer in 3D and then the place.'
            : focus
              ? `${zoneName(focus)} in 3D: drag to turn it, choose a place for its status or to report a problem there.`
              : `Choose a place for its status${remote ? '' : ', the walk and the arrow'}, or a zone to see it in 3D. Queues are estimates from the last 10 minutes.`}
        </p>
      )}
    </Page>
  )
}

// ---------- tonight ----------

export function TonightPage() {
  const { guide, follow } = useApp()
  const [only, setOnly] = useState(false)
  if (!guide) return null
  const now = Date.now()
  const stage = (id: string) => guide.services.find((s) => s.placeId === id)?.name ?? ''
  const list = guide.schedule.filter((s) => s.end > now - 30 * 60_000 && (!only || s.following))
  const nowAt = list.findIndex((s) => s.start > now)
  return (
    <Page sub="Every stage, times are samples" title="Tonight">
      <div className="tabs fa-tabs" role="tablist" aria-label="Show">
        <button role="tab" aria-selected={!only} onClick={() => setOnly(false)}>
          Everything
        </button>
        <button role="tab" aria-selected={only} onClick={() => setOnly(true)}>
          Artists you follow
        </button>
      </div>
      {guide.subscriptions.following && <p className="fa-hint">You get a reminder 20 minutes before a set you follow.</p>}
      <ol className="fa-list">
        {list.map((s, i) => (
          <li key={s.id} className={s.end < now ? 'past' : ''}>
            {i === nowAt && <div className="fa-now" aria-label={`Now, ${hhmm(now)}`}><span>now</span></div>}
            <span className="fa-time">{hhmm(s.start)}</span>
            <div>
              <b>{s.artist.replace(' (fictional)', '')}</b>
              <span>
                {stage(s.stageId)}
                {s.start <= now && s.end > now ? ' · playing now' : ''}
              </span>
              {s.change && <span className="fa-change">{s.change.text}</span>}
            </div>
            <button className={`fa-follow${s.following ? ' on' : ''}`} aria-pressed={s.following} onClick={() => void follow(s.artist, !s.following)}>
              {s.following ? 'Following' : 'Follow'}
            </button>
          </li>
        ))}
        {!list.length && <li className="fa-empty">You do not follow anyone playing tonight yet.</li>}
      </ol>
    </Page>
  )
}

// ---------- alerts ----------

const KIND_LABEL: Record<AlertKind, string> = { safety: 'Safety', schedule: 'Schedule', service: 'Services', transport: 'Transport' }
const SUBS: { key: AlertKind | 'following'; label: string; note: string }[] = [
  { key: 'safety', label: 'Safety', note: 'Always on: official safety messages reach everyone.' },
  { key: 'schedule', label: 'Schedule changes', note: 'Delays, cancellations, stage changes.' },
  { key: 'following', label: 'Artists you follow', note: 'A reminder 20 minutes before their set.' },
  { key: 'service', label: 'Services', note: 'Bars, food, water and toilets with a problem.' },
  { key: 'transport', label: 'Transport', note: 'Buses, shuttles, pickup points.' },
]

export function AlertsPage() {
  const { guide, home, subscribe } = useApp()
  if (!guide || !home) return null
  const subs = home.guest.role === 'parent' ? SUBS.filter((s) => s.key === 'safety' || s.key === 'transport') : SUBS
  return (
    <Page sub="Official updates, newest first" title="Alerts">
      <ol className="fa-list">
        {guide.alerts.map((a) => (
          <li key={a.id} className={a.kind === 'safety' ? 'safety' : ''}>
            <span className="fa-kind">{KIND_LABEL[a.kind]}</span>
            <div>
              <b>{a.text}</b>
              <span>
                {a.source}, {hhmm(a.at)}
              </span>
            </div>
          </li>
        ))}
      </ol>
      <h2 className="fa-h2">What you get told about</h2>
      <ul className="fa-switches">
        {subs.map((s) => (
          <li key={s.key}>
            <label>
              <input type="checkbox" checked={guide.subscriptions[s.key]} disabled={s.key === 'safety'} onChange={(e) => void subscribe(s.key, e.target.checked)} />
              <span>
                <b>{s.label}</b>
                <small>{s.note}</small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="fa-hint">On this phone and on WhatsApp.</p>
    </Page>
  )
}

// ---------- lost and found ----------

export function LostPage() {
  const { guide, reportLost, act, asking } = useApp()
  const nav = useNavigate()
  const [what, setWhat] = useState('')
  const [where, setWhere] = useState('')
  if (!guide) return null
  return (
    <Page sub="At the Info and Top-up Point" title="Lost and found">
      <form
        className="fa-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!what.trim()) return
          void reportLost(what, where).then(() => nav('/'))
        }}
      >
        <h2 className="fa-h2">You lost something</h2>
        <label>
          What is it?
          <input value={what} onChange={(e) => setWhat(e.target.value)} placeholder="A black backpack, a phone in a blue case…" required />
        </label>
        <label>
          Where did you last have it? <small>(if you know)</small>
          <input value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Food Court, around 20:00" />
        </label>
        <button className="fa-pill" type="submit" disabled={asking || !what.trim()} aria-busy={asking}>
          Tell the info point
        </button>
      </form>
      <h2 className="fa-h2">Handed in today</h2>
      <ol className="fa-list">
        {guide.found.map((f) => (
          <li key={f.id}>
            <span className="fa-time">{hhmm(f.at)}</span>
            <div>
              <b>{f.what}</b>
              <span>Found at {f.where}</span>
            </div>
            <button className="fa-follow" disabled={asking} onClick={() => void act(`claim:${f.id}`).then(() => nav('/'))}>
              It's mine
            </button>
          </li>
        ))}
        {!guide.found.length && <li className="fa-empty">Nothing handed in right now.</li>}
      </ol>
      <p className="fa-hint">To collect something, bring your ID and describe it to the staff.</p>
    </Page>
  )
}

// ---------- accessibility ----------

const NEEDS = ['Getting to a stage', 'A step-free toilet', 'A quiet place for a break', 'Someone to walk with me']

export function AccessPage() {
  const { guide, requestAssistance, asking } = useApp()
  const here = useHere()
  const nav = useNavigate()
  const [need, setNeed] = useState('')
  if (!guide) return null
  const places = guide.services
    .filter((s) => s.accessible)
    .map((s) => ({ s, m: minutesFrom(here, s) ?? 0 }))
    .sort((a, b) => a.m - b.m)
    .slice(0, 6)
  return (
    <Page sub="Step-free places and a person to help" title="Accessibility">
      <form
        className="fa-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!need.trim()) return
          void requestAssistance(need).then(() => nav('/'))
        }}
      >
        <h2 className="fa-h2">Ask for a person to help</h2>
        <div className="fa-chips" role="group" aria-label="What do you need?">
          {NEEDS.map((n) => (
            <button type="button" key={n} aria-pressed={need === n} onClick={() => setNeed(n)}>
              {n}
            </button>
          ))}
        </div>
        <label>
          Or say it in your words
          <input value={NEEDS.includes(need) ? '' : need} onChange={(e) => setNeed(e.target.value)} placeholder="What would help?" />
        </label>
        <button className="fa-pill" type="submit" disabled={asking || !need.trim()} aria-busy={asking}>
          Send someone to me
        </button>
      </form>
      <h2 className="fa-h2">Step-free, nearest first</h2>
      <ol className="fa-list">
        {places.map(({ s, m }) => (
          <li key={s.placeId}>
            <span className="fa-time">{m} min</span>
            <div>
              <b>{s.name}</b>
              <span>{s.note ?? (s.open ? 'Open' : 'Closed for now')}</span>
            </div>
          </li>
        ))}
      </ol>
    </Page>
  )
}

// ---------- parent: Ana ----------

export function AnaPage() {
  const { guide, home, ask } = useApp()
  const nav = useNavigate()
  if (!guide || !home) return null
  const name = (id: string) => guide.services.find((s) => s.placeId === id)?.name ?? ''
  const trail = guide.childTrail ?? []
  const last = trail[0]
  const ago = (t: number) => Math.max(1, Math.round((Date.now() - t) / 60_000))
  return (
    <Page sub={last ? `Shared ${ago(last.at)} min ago, with her consent` : 'Not sharing right now'} title="Ana">
      <div className="fa-label">
        <div className="fa-label-head">
          <b>{last ? `Near ${name(last.placeId)}` : 'Not sharing'}</b>
          <span className="fa-status">Sharing</span>
        </div>
        <p>Ana chose to share where she is with you. She can stop at any time; if she does, you see “Not sharing”. That is her choice, not an alarm.</p>
      </div>
      <h2 className="fa-h2">The last hour</h2>
      <ol className="fa-list">
        {trail.map((t) => (
          <li key={t.at}>
            <span className="fa-time">{hhmm(t.at)}</span>
            <div>
              <b>{name(t.placeId)}</b>
              <span>{ago(t.at)} min ago</span>
            </div>
          </li>
        ))}
      </ol>
      <h2 className="fa-h2">If you cannot reach her</h2>
      <p className="fa-hint">Try her phone first. If she does not answer and you are worried, the festival's security team can look for her.</p>
      <button
        className="fa-pill"
        onClick={() => void ask(`I can't find my child Ana. Last seen near ${last ? name(last.placeId) : 'the main stage'}.`).then(() => nav('/'))}
      >
        Ask Security to find Ana
      </button>
    </Page>
  )
}

// ---------- parent: pickup and transport ----------

export function PickupPage() {
  const { guide, home } = useApp()
  if (!guide || !home) return null
  const pickup = home.stickers.find((s) => s.id === 'st-pickup')
  const docs = guide.docs.filter((d) => d.id === 'kb-buses' || d.id === 'kb-otp')
  return (
    <Page sub="Tonight" title="Pickup">
      {pickup && (
        <div className="fa-label">
          <div className="fa-label-head">
            <b>{pickup.title}</b>
            {pickup.time && <span className="fa-big-num">{hhmm(pickup.time)}</span>}
          </div>
          <p>{pickup.body}</p>
        </div>
      )}
      {docs.map((d) => (
        <Doc key={d.id} d={d} />
      ))}
    </Page>
  )
}

// ---------- parent: rules ----------

export function RulesPage() {
  const { guide } = useApp()
  if (!guide) return null
  return (
    <Page sub="As published by the festival" title="Rules for 15–17">
      {guide.docs
        .filter((d) => d.id === 'kb-access' || d.id === 'kb-tickets')
        .map((d) => (
          <Doc key={d.id} d={d} />
        ))}
    </Page>
  )
}

function Doc({ d }: { d: AppGuide['docs'][number] }) {
  return (
    <article className="fa-doc">
      <h2 className="fa-h2">{d.title}</h2>
      <p>{d.text}</p>
      <small>Source: {d.source}</small>
    </article>
  )
}
