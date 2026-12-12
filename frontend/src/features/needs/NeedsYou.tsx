import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../api'
import { lookup, useData, useScopeDepartments, useStore } from '../../state/store'
import { AIMark, Empty, Ref } from '../../components/ui'
import { buildQueue, type Decision, type DecisionAction } from '../../lib/queue'
import { agoPhrase, deptLoads, projectState, taskBlocked, until, useNow } from '../../lib/derive'
import { AssignDialog } from '../dialogs'
import { InsightBody } from '../sheet/OtherSheets'

export function NeedsYou() {
  const d = useData()
  const scope = useScopeDepartments()
  const now = useNow(5_000)
  const queue = useMemo(() => buildQueue(d, scope, now), [d, scope, now])
  const decided = d.insights.filter((x) => x.status !== 'open').sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">Needs you</h1>
          <p className="muted">{queue.length ? `${queue.length} decision${queue.length === 1 ? '' : 's'}, most urgent first. Everything else is moving without you.` : 'Nothing is waiting on you.'}</p>
        </div>
      </div>

      {queue.length === 0 ? (
        <Empty title="All in hand">Cortex and the teams are handling everything open. New decisions show up here and on Now.</Empty>
      ) : (
        <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {queue.map((x, n) => <Item key={x.key} x={x} n={n + 1} />)}
        </ol>
      )}

      <Measured scope={scope} />

      {decided.length > 0 && (
        <details className="section">
          <summary className="h2">Decided earlier</summary>
          <div style={{ display: 'grid', gap: 24 }}>
            {decided.map((x) => <div key={x.id}><InsightBody x={x} /><span className="small muted"> {x.decidedAt ? ` ${agoPhrase(x.decidedAt, now)}` : ''}</span></div>)}
          </div>
        </details>
      )}
    </div>
  )
}

function Item({ x, n }: { x: Decision; n: number }) {
  const d = useData()
  const { run, open } = useStore()
  const navigate = useNavigate()
  const [assigning, setAssigning] = useState<string | null>(null)
  const act = async (a: DecisionAction) => {
    if (a.type === 'open') return open(a.ref)
    if (a.type === 'reply') return navigate(`/messages/${a.personId}`)
    if (a.type === 'assign') return setAssigning(a.incidentId)
    if (a.type === 'progress') return open(a.ref) // staff work never reaches Needs you; open it if it does
    await run(() => api.insights.decide(a.id, 'accepted'), `Done: ${a.label}`)
  }
  const dismiss = x.primary.type === 'insight' ? (x.primary as { id: string }).id : null
  const inc = assigning ? lookup.incident(d, assigning) : undefined
  return (
    <li style={{ display: 'grid', gridTemplateColumns: '64px minmax(0,1fr)', gap: 16, padding: '24px 0', borderTop: '1px solid var(--rule)' }}>
      <span aria-hidden="true" style={{ font: '800 44px/0.9 var(--sign)', color: x.tone === 'critical' ? 'var(--signal)' : 'var(--ink-3)' }} className="num">{String(n).padStart(2, '0')}</span>
      <div className={x.tone === 'ai' ? 'ai' : undefined} style={x.tone === 'ai' ? { padding: '14px 18px' } : undefined}>
        <div className="small muted">
          {x.tone === 'ai' ? <AIMark sure={Number(x.kicker[0].match(/\d+/)?.[0] ?? 0) / 100} label="Cortex suggests" /> : x.kicker.map((k, i) => <span key={i}>{i > 0 && ' · '}{i === 0 && x.tone === 'critical' ? <span className="on-paper-needs">{k}</span> : k}</span>)}
        </div>
        <h2 className="h2" style={{ fontSize: 21, marginTop: 6 }}>{x.title}</h2>
        <p style={{ margin: '4px 0 14px', maxWidth: 680 }}>{x.body}</p>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => act(x.primary)}>{x.primary.label}</button>
          {x.secondary && <button className="textbtn" onClick={() => act(x.secondary!)}>{x.secondary.label}</button>}
          {dismiss && <button className="textbtn" onClick={() => run(() => api.insights.decide(dismiss, 'dismissed'), 'Dismissed. Cortex will weigh this lower.')}>Not right</button>}
        </div>
      </div>
      {inc && <AssignDialog incident={inc} onClose={() => setAssigning(null)} />}
    </li>
  )
}

/** Facts measured from the records, kept apart from Cortex's guesses. */
function Measured({ scope }: { scope: string[] | null }) {
  const d = useData()
  const now = useNow()
  const busy = deptLoads(d, now).filter((x) => (!scope || scope.includes(x.dept.id)) && x.ratio >= 0.75)
  const late = d.projects.map((p) => ({ p, s: projectState(p, d.tasks, now) })).filter((x) => (!scope || scope.includes(x.p.departmentId)) && x.s.status === 'delayed')
  const silent = d.incidents.filter((i) => i.status === 'assigned' && (!scope || scope.includes(i.departmentId)) && now - i.updatedAt > d.config.slaMinutes[i.priority].ack * 60_000)
  const waiting = d.tasks.filter((t) => (!scope || scope.includes(t.departmentId)) && taskBlocked(t, d.tasks) && t.dueAt && t.dueAt < now + 60 * 60_000)
  const lines = [
    ...silent.map((i) => ({ k: i.id, n: <><Ref r={{ type: 'person', id: i.assigneeId! }} /> hasn't confirmed <Ref r={{ type: 'incident', id: i.id }} /> after {Math.round((now - i.updatedAt) / 60_000)} min.</> })),
    ...late.map(({ p, s }) => ({ k: p.id, n: <><Ref r={{ type: 'project', id: p.id }} /> is behind{s.overdue[0] ? <>: <Ref r={{ type: 'task', id: s.overdue[0].id }} /> is {until(s.overdue[0].dueAt!, now)}</> : ''}.</> })),
    ...waiting.map((t) => ({ k: t.id, n: <><Ref r={{ type: 'task', id: t.id }} /> can't start: it waits for {t.dependsOn.map((x) => lookup.task(d, x)).filter((x) => x && x.status !== 'done').map((x, i) => <span key={x!.id}>{i > 0 && ', '}<Ref r={{ type: 'task', id: x!.id }} /></span>)}.</> })),
    ...busy.map((x) => ({ k: x.dept.id, n: <><Ref r={{ type: 'department', id: x.dept.id }} /> is at {Math.round(x.ratio * 100)}% of what it can handle.</> })),
  ]
  return (
    <section className="section">
      <h2 className="h2">Measured, not guessed</h2>
      {lines.length === 0 ? <p className="muted">No delays, silences or overloaded teams.</p> : (
        <ul style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 10, maxWidth: 760 }}>
          {lines.map((l) => <li key={l.k}>{l.n}</li>)}
        </ul>
      )}
    </section>
  )
}
