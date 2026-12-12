import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api'
import { lookup, useCan, useData, useStore } from '../../state/store'
import { Empty, Sev } from '../../components/ui'
import { ago, agoPhrase, useNow } from '../../lib/derive'
import { buildMyQueue, type DecisionAction } from '../../lib/queue'
import { IncidentFormDialog } from '../dialogs'

// My work (feature list §2, "Workforce interface", the optional web side of WhatsApp): what is
// assigned to me, one button to move each on, a way to report a problem, my team's procedures.

export function MyWork() {
  const d = useData()
  const can = useCan()
  const { userId, run, open } = useStore()
  const now = useNow(10_000)
  const [reporting, setReporting] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const me = lookup.person(d, userId)
  const queue = useMemo(() => (userId ? buildMyQueue(d, userId, now) : []), [d, userId, now])
  const done = [
    ...d.incidents.filter((i) => i.assigneeId === userId && i.status === 'resolved').map((i) => ({ id: i.id, ref: { type: 'incident' as const, id: i.id }, title: i.title, at: i.resolvedAt ?? i.updatedAt })),
    ...d.tasks.filter((t) => t.assigneeId === userId && t.status === 'done').map((t) => ({ id: t.id, ref: { type: 'task' as const, id: t.id }, title: t.title, at: t.completedAt ?? t.createdAt })),
  ].sort((a, b) => b.at - a.at)
  const procedures = d.config.knowledge.filter((k) => k.departmentId === me?.departmentId && !k.public)

  const step = async (a: DecisionAction) => {
    if (a.type !== 'progress') return
    setBusy(a.ref.id)
    if (a.ref.type === 'incident' && a.status === 'resolved') await run(() => api.incidents.resolve(a.ref.id, 'Fixed, closed from the field'), 'Closed. Thanks!')
    else if (a.ref.type === 'incident') await run(() => api.incidents.update(a.ref.id, { status: a.status as 'acknowledged' | 'in_progress' }), a.label)
    else await run(() => api.tasks.update(a.ref.id, { status: a.status as 'acknowledged' | 'in_progress' | 'done' }), a.label)
    setBusy(null)
  }

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">My work</h1>
          <p className="muted">
            {me?.title}, {lookup.dept(d, me?.departmentId)?.name}. The same as on WhatsApp: reply there or move it on here. The map with the 3D close-up is on <Link to="/">Now</Link>.
          </p>
        </div>
        {can('incident.create') && (
          <button className="btn primary" onClick={() => setReporting(true)}>
            Report a problem
          </button>
        )}
      </div>

      {queue.length === 0 ? (
        <Empty title="Nothing assigned to you right now">New work arrives here and on WhatsApp.</Empty>
      ) : (
        <div className="rows" role="list">
          {queue.map((x) => (
            <div key={x.key} role="listitem" className="row work-row">
              <Sev p={x.tone === 'critical' ? 'critical' : x.ref?.type === 'incident' ? lookup.incident(d, x.ref.id)?.priority ?? 'medium' : 'medium'} />
              <button className="work-main" onClick={() => x.ref && open(x.ref, 'replace')}>
                <span className="t">{x.title}</span>
                <span className="c">{x.kicker.join(' · ')}</span>
              </button>
              <button className="btn sm primary" disabled={busy === x.ref?.id} aria-busy={busy === x.ref?.id || undefined} onClick={() => step(x.primary)}>
                {x.primary.label}
              </button>
            </div>
          ))}
        </div>
      )}

      {procedures.length > 0 && (
        <section className="work-section">
          <h2 className="h2">Procedures for your team</h2>
          <ul className="plain-list">
            {procedures.map((k) => (
              <li key={k.id}>
                <b>{k.title}.</b> {k.summary}
              </li>
            ))}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section className="work-section">
          <h2 className="h2">Done today</h2>
          <ul className="plain-list">
            {done.map((x) => (
              <li key={x.id}>
                <button className="textbtn" onClick={() => open(x.ref, 'replace')}>
                  {x.title}
                </button>{' '}
                <span className="muted small num" aria-label={agoPhrase(x.at, now)}>
                  {ago(x.at, now)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {reporting && <IncidentFormDialog onClose={() => setReporting(false)} />}
    </div>
  )
}
