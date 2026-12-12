import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowLeft, ArrowRight, ChevronUp, X } from 'lucide-react'
import { api } from '../../api'
import { useIsStaff, lookup, useData, useScopeDepartments, useStore } from '../../state/store'
import { AIMark, CortexMark, Ref } from '../../components/ui'
import { buildMyQueue, buildQueue, type Decision, type DecisionAction } from '../../lib/queue'
import { ago, clock, deptLoads, duration, inScope, incidentStats, isOpen, projectState, taskStats, useNow } from '../../lib/derive'
import { AssignDialog } from '../dialogs'
import { Ground } from './Ground'

export function Now() {
  const d = useData()
  const scope = useScopeDepartments()
  const now = useNow(5_000)
  const { inspector, copilotOpen } = useStore()
  const staff = useIsStaff()
  const userId = useStore((s) => s.userId)
  // Staff and volunteers get their own work in the deck; managers get the decisions.
  const queue = useMemo(() => (staff && userId ? buildMyQueue(d, userId, now) : buildQueue(d, scope, now)), [d, scope, now, staff, userId])
  const [idx, setIdx] = useState(0)
  const [hover, setHover] = useState(false)
  const [shift, setShift] = useState(false)
  const [width, setWidth] = useState(window.innerWidth)
  // In the map's close-up the decision card steps aside into a compact strip; the viewer can open it again.
  const [closeup, setCloseup] = useState(false)
  const [opened, setOpened] = useState(false)
  useEffect(() => setOpened(false), [closeup])
  const compact = closeup && !opened

  useEffect(() => {
    const onR = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onR)
    return () => window.removeEventListener('resize', onR)
  }, [])
  useEffect(() => {
    if (idx >= queue.length) setIdx(Math.max(0, queue.length - 1))
  }, [queue.length, idx])

  const current = queue[idx]
  const narrow = width < 860
  const right = narrow ? 0 : inspector.length || copilotOpen ? 480 + (inspector.length && copilotOpen && width > 1100 ? 472 : 0) : 24
  // Keep the deck's column clear when there is room; when a sheet takes space, the map gets priority.
  const reserve = {
    left: narrow ? 0 : Math.max(0, Math.min(540, width - right - 900)),
    right,
    bottom: narrow ? (compact ? 120 : 330) : 0,
  }

  return (
    <>
      <h1 className="sr-only">Now</h1>
      <Ground scope={scope} highlight={hover ? current?.ref : undefined} reserve={reserve} onCloseup={setCloseup} />
      {!narrow && <ShiftLine scope={scope} onOpen={() => setShift(true)} />}
      <section className={`deck${compact ? ' compact' : ''}`} aria-label="Needs you now" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
        {current ? <DecisionCard key={current.key} decision={current} hasMore={queue.length > 1} compact={compact} onExpand={() => setOpened(true)} /> : <AllClear scope={scope} />}
        {queue.length > 1 && (
          <div className="deck-foot" inert={compact || undefined}>
            <Link to="/needs" className="link">{queue.length - 1} more need{queue.length - 1 === 1 ? 's' : ''} you</Link>
            <span className="pager">
              <button className="btn icon sm" onClick={() => setIdx((idx - 1 + queue.length) % queue.length)} aria-label="Previous">
                <ArrowLeft size={18} strokeWidth={1.75} />
              </button>
              <span className="small num" style={{ alignSelf: 'center', minWidth: 36, textAlign: 'center' }}>{idx + 1}/{queue.length}</span>
              <button className="btn icon sm" onClick={() => setIdx((idx + 1) % queue.length)} aria-label="Next">
                <ArrowRight size={18} strokeWidth={1.75} />
              </button>
            </span>
          </div>
        )}
      </section>
      {!narrow && <Wire />}
      {shift && <ShiftReport scope={scope} onClose={() => setShift(false)} />}
    </>
  )
}

function DecisionCard({ decision: x, hasMore, compact = false, onExpand }: { decision: Decision; hasMore: boolean; compact?: boolean; onExpand?: () => void }) {
  const d = useData()
  const { run, open } = useStore()
  const navigate = useNavigate()
  const [assigning, setAssigning] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const act = async (a: DecisionAction) => {
    if (a.type === 'open') return open(a.ref)
    if (a.type === 'reply') return navigate(`/messages/${a.personId}`)
    if (a.type === 'assign') return setAssigning(a.incidentId)
    if (a.type === 'progress') {
      setBusy(true)
      const r = a.ref
      if (r.type === 'incident' && a.status === 'resolved') await run(() => api.incidents.resolve(r.id, 'Fixed, closed from the field'), 'Closed. Thanks!')
      else if (r.type === 'incident') await run(() => api.incidents.update(r.id, { status: a.status as 'acknowledged' | 'in_progress' }), a.label)
      else await run(() => api.tasks.update(r.id, { status: a.status as 'acknowledged' | 'in_progress' | 'done' }), a.label)
      setBusy(false)
      return
    }
    setBusy(true)
    await run(() => api.insights.decide(a.id, 'accepted'), `Done: ${a.label}`)
    setBusy(false)
  }
  const inc = assigning ? lookup.incident(d, assigning) : undefined

  return (
    <div className={`deck-stack${hasMore ? ' has-more' : ''}`}>
      <article className={`card-ink on-ink${x.tone === 'ai' ? ' ai-card' : ''}`} aria-live="polite">
        <div className="kicker">
          {x.tone === 'ai' ? (
            <AIMark sure={Number(x.kicker[0].match(/\d+/)?.[0] ?? 0) / 100} label="Cortex suggests" />
          ) : (
            x.kicker.map((k, n) => (n === 0 && x.tone === 'critical' ? <b key={n}>{k}</b> : <span key={n}>{n > 0 && '· '}{k}</span>))
          )}
        </div>
        <h2 className="title">{x.title}</h2>
        {/* Body and actions fold away in the compact strip (the grid row animates to zero). */}
        <div className="card-more" inert={compact || undefined}>
          <div>
            <p>{x.body}</p>
            <div className="actions">
              <button className="btn primary" disabled={busy} aria-busy={busy || undefined} onClick={() => act(x.primary)}>{x.primary.label}</button>
              {x.secondary && <button className="btn" onClick={() => act(x.secondary!)}>{x.secondary.label}</button>}
            </div>
          </div>
        </div>
        {compact && (
          <button className="card-expand" onClick={onExpand} aria-label={`Show the decision: ${x.title}`}>
            <ChevronUp size={18} strokeWidth={1.75} />
          </button>
        )}
      </article>
      {inc && <AssignDialog incident={inc} onClose={() => setAssigning(null)} />}
    </div>
  )
}

function AllClear({ scope }: { scope: string[] | null }) {
  const d = useData()
  const open = inScope(d.incidents, scope).filter(isOpen)
  return (
    <article className="card-ink on-ink">
      <div className="kicker"><span>Nothing needs you</span></div>
      <h2 className="title">All in hand</h2>
      <p style={{ marginBottom: 0 }}>
        {open.length ? `${open.length} incident${open.length === 1 ? ' is' : 's are'} open and every one has someone on it.` : 'No open incidents.'}
      </p>
    </article>
  )
}

/** One quiet line of shift numbers; the full report is one click away. */
function ShiftLine({ scope, onOpen }: { scope: string[] | null; onOpen: () => void }) {
  const d = useData()
  const now = useNow(15_000)
  const s = incidentStats(inScope(d.incidents, scope), now)
  return (
    <div className="now-stats" style={{ position: 'fixed', top: 'calc(var(--top-h) + 16px)', left: 28, zIndex: 10, maxWidth: 480, padding: '4px 8px', marginLeft: -8 }}>
      <p className="num" style={{ margin: 0, fontSize: 15 }}>
        <strong>{s.open} open</strong>
        {s.critical ? <>, <span className="on-paper-needs">{s.critical} critical</span></> : null}
        <span className="muted"> · {s.resolved} closed today · {duration(s.avgResponse)} to respond · {duration(s.avgResolution)} to fix</span>
      </p>
      <button className="textbtn small" style={{ marginTop: 6 }} onClick={onOpen}>Shift report</button>
    </div>
  )
}

/** Keep codes like INC-2039 on one line (non-breaking hyphen). */
const noBreakCodes = (t: string) => t.replace(/\b([A-Z]{2,5})-(\d)/g, '$1‑$2')

function Wire() {
  const d = useData()
  const now = useNow(3_000)
  const navigate = useNavigate()
  const m = d.messages.filter((x) => x.direction === 'in').sort((a, b) => b.at - a.at)[0]
  if (!m) return null
  const p = lookup.person(d, m.personId)
  const live = now - m.at < 12_000
  return (
    <button className={`wire${live ? ' live' : ''}`} onClick={() => navigate(`/messages/${m.personId}`)} aria-label={`Latest WhatsApp from ${p?.name}`}>
      <span className="dot" />
      <span>
        <b>{p?.name.split(' ')[0]}, {lookup.zone(d, p?.zoneId)?.name}:</b> “{noBreakCodes(m.transcript ?? m.text)}”
        {m.ai?.state === 'done' && m.ai.note ? <> → {noBreakCodes(m.ai.note)}</> : m.ai?.state === 'processing' ? <> → reading…</> : null}
        <span className="muted"> · {ago(m.at, now)}</span>
      </span>
    </button>
  )
}

/** Shift report: the numbers, departments, Cortex's summary and recent activity. */
function ShiftReport({ scope, onClose }: { scope: string[] | null; onClose: () => void }) {
  const d = useData()
  const now = useNow(15_000)
  const incidents = inScope(d.incidents, scope)
  const s = incidentStats(incidents, now)
  const t = taskStats(inScope(d.tasks, scope), now)
  const loads = deptLoads(d, now).filter((x) => !scope || scope.includes(x.dept.id)).sort((a, b) => b.ratio - a.ratio)
  const late = d.projects.filter((p) => (!scope || scope.includes(p.departmentId)) && projectState(p, d.tasks, now).status === 'delayed')
  const top = incidents.filter(isOpen).sort((a, b) => ['critical', 'high', 'medium', 'low'].indexOf(a.priority) - ['critical', 'high', 'medium', 'low'].indexOf(b.priority))[0]
  const activity = d.activity.slice().sort((a, b) => b.at - a.at).slice(0, 8)

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  return (
    <aside className="sheet left" aria-label="Shift report">
      <div className="sheet-head">
        <span style={{ flex: 1 }} />
        <button className="btn icon sm" onClick={onClose} aria-label="Close shift report"><X size={18} strokeWidth={1.75} /></button>
      </div>
      <div className="sheet-body">
        <header>
          <div className="small muted num">{d.festival.name} {d.festival.edition} · {d.festival.dayLabel} · {clock(now)}</div>
          <h1 className="h1" style={{ marginTop: 10 }}>Shift report</h1>
        </header>
        <dl className="facts num">
          <dt>Incidents</dt><dd>{s.open} open{s.critical ? `, ${s.critical} critical` : ''}, {s.resolved} closed today</dd>
          <dt>Response</dt><dd>{duration(s.avgResponse)} to confirm, {duration(s.avgResolution)} to fix, on average</dd>
          <dt>Tasks</dt><dd>{t.pending} not started, {t.assigned} under way, {t.done} done{t.blocked ? `, ${t.blocked} waiting on others` : ''}</dd>
        </dl>
        <div className="ai">
          <AIMark label="Cortex's read" />
          <p style={{ margin: '8px 0 0' }}>
            {top ? <>The thing to watch is <Ref r={{ type: 'incident', id: top.id }} />{top.ai.probableCause ? `, probably ${top.ai.probableCause.split(' (')[0]}` : ''}. </> : 'Nothing pressing. '}
            {late.length ? <>Behind schedule: {late.map((p, n) => <span key={p.id}>{n > 0 && ', '}<Ref r={{ type: 'project', id: p.id }} /></span>)}. </> : null}
            {loads[0] && loads[0].ratio >= 0.75 ? `${loads[0].dept.name} is the busiest team.` : 'No team is stretched.'}
          </p>
        </div>
        <section>
          <h2 className="h2" style={{ marginBottom: 10 }}>Teams</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            {loads.map((x) => (
              <div key={x.dept.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 120px', gap: 12, alignItems: 'center' }}>
                <span><Ref r={{ type: 'department', id: x.dept.id }} /> <span className="muted small num">· {x.incidents} open, {x.onShift}/{x.staff} on shift</span></span>
                <span className={`load${x.ratio >= 0.9 ? ' hot' : ''}`} style={{ width: '100%' }} title={`${Math.round(x.ratio * 100)}% busy`}><span style={{ width: `${Math.min(100, x.ratio * 100)}%` }} /></span>
              </div>
            ))}
          </div>
        </section>
        <section>
          <h2 className="h2" style={{ marginBottom: 10 }}>What happened</h2>
          <ol className="timeline">
            {activity.map((a) => (
              <li key={a.id}>
                <time>{clock(a.at)}</time>
                <span>
                  <strong style={{ fontWeight: 600 }}>{a.actor.kind === 'ai' ? <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><CortexMark size={12} />Cortex</span> : a.actor.kind === 'person' ? lookup.person(d, a.actor.id)?.name : 'System'}</strong>{' '}
                  <span className="muted">{a.text}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </aside>
  )
}
