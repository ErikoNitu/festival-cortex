import { useState } from 'react'
import { api, type Availability, type EntityRef, type Insight, type Message, type Task } from '../../api'
import { lookup, useCan, useData, useStore } from '../../state/store'
import { AIMark, Empty, Ref, Sev } from '../../components/ui'
import { agoPhrase, byPriority, cap, clock, deptLoads, isOpen, personLoad, projectState, taskBlocked, until, useNow } from '../../lib/derive'
import { MessageDialog, TaskFormDialog } from '../dialogs'
import { Thread } from './IncidentSheet'
import { Block, MoreMenu } from './Sheet'

export function taskPhrase(d: ReturnType<typeof useData>, t: Task) {
  const who = lookup.person(d, t.assigneeId)?.name.split(' ')[0]
  if (t.status === 'done') return 'done'
  if (taskBlocked(t, d.tasks)) return 'waiting on another task'
  if (!t.assigneeId) return 'nobody on it'
  if (t.status === 'assigned') return `sent to ${who}, no reply yet`
  if (t.status === 'acknowledged') return `${who} confirmed`
  if (t.status === 'in_progress') return `${who} is on it`
  return `${who}, not started`
}

// ---------------- Task ----------------

export function TaskSheet({ id }: { id: string }) {
  const d = useData()
  const can = useCan()
  const run = useStore((s) => s.run)
  const now = useNow()
  const [dialog, setDialog] = useState<'message' | 'reassign' | null>(null)
  const t = lookup.task(d, id)
  if (!t) return <Empty title="This task is gone" />
  const deps = t.dependsOn.map((x) => lookup.task(d, x)).filter((x): x is Task => !!x)
  const holds = d.tasks.filter((x) => x.dependsOn.includes(t.id) && x.status !== 'done')
  const blocked = taskBlocked(t, d.tasks)
  const canEdit = can('task.edit', t.departmentId)
  const late = t.status !== 'done' && t.dueAt && t.dueAt < now
  const msgs = t.messageIds.map((m) => d.messages.find((x) => x.id === m)).filter(Boolean) as Message[]
  const people = d.people.filter((p) => p.departmentId === t.departmentId && p.role !== 'organizer').sort((a, b) => personLoad(d, a.id) - personLoad(d, b.id))

  return (
    <>
      <header>
        <div className="small muted num">{t.code} · {taskPhrase(d, t)}</div>
        <h1 className="h1" tabIndex={-1} style={{ marginTop: 10, outline: 'none' }}>{t.title}</h1>
        {t.description && <p className="lead">{t.description}</p>}
        {t.dueAt && t.status !== 'done' && <p className={`lead num ${late ? 'on-paper-needs' : 'muted'}`}>Due {clock(t.dueAt)}, {until(t.dueAt, now)}</p>}
      </header>

      {canEdit && t.status !== 'done' && (
        <div className="actions">
          {!blocked && <button className="btn primary" onClick={() => run(() => api.tasks.update(t.id, { status: 'done' }), `${t.code} done`)}>Mark done</button>}
          <MoreMenu items={[
            { label: 'Hand to someone else', onSelect: () => setDialog('reassign') },
            ...(t.assigneeId && can('message.send') ? [{ label: `Message ${lookup.person(d, t.assigneeId)?.name.split(' ')[0]}`, onSelect: () => setDialog('message') }] : []),
          ]} />
        </div>
      )}
      {dialog === 'reassign' && (
        <label className="field">
          <span>Hand to</span>
          <select className="select" defaultValue="" autoFocus onChange={async (e) => {
            if (!e.target.value) return
            await run(() => api.tasks.update(t.id, { assigneeId: e.target.value }), `Sent to ${lookup.person(d, e.target.value)?.name.split(' ')[0]} on WhatsApp`)
            setDialog(null)
          }}>
            <option value="" disabled>Choose…</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}, {personLoad(d, p.id)} open</option>)}
          </select>
        </label>
      )}

      {(deps.length > 0 || holds.length > 0) && (
        <Block title={blocked ? 'Waiting on' : 'Connected work'}>
          <div style={{ display: 'grid', gap: 8 }}>
            {deps.map((x) => (
              <div key={x.id}>
                <Ref r={{ type: 'task', id: x.id }} />{' '}
                <span className="muted small">· </span><span className={x.status !== 'done' && x.dueAt && x.dueAt < now ? 'on-paper-needs small' : 'muted small'}>{x.status === 'done' ? 'done' : x.dueAt && x.dueAt < now ? until(x.dueAt, now) : taskPhrase(d, x)}</span>
              </div>
            ))}
            {holds.length > 0 && <div className="muted small" style={{ marginTop: 6 }}>Holding up</div>}
            {holds.map((x) => <div key={x.id}><Ref r={{ type: 'task', id: x.id }} />{x.projectId !== t.projectId && x.projectId ? <span className="muted small"> · another project</span> : null}</div>)}
          </div>
        </Block>
      )}

      <dl className="facts">
        <dt>Who</dt>
        <dd>{t.assigneeId ? <Ref r={{ type: 'person', id: t.assigneeId }} /> : <span className="on-paper-needs">Nobody</span>}</dd>
        {t.projectId && <><dt>Project</dt><dd><Ref r={{ type: 'project', id: t.projectId }} /></dd></>}
        {t.incidentId && <><dt>For</dt><dd><Ref r={{ type: 'incident', id: t.incidentId }} /></dd></>}
        <dt>Team</dt>
        <dd><Ref r={{ type: 'department', id: t.departmentId }} /></dd>
      </dl>

      {msgs.length > 0 && <Block title="On WhatsApp"><Thread messages={msgs} /></Block>}
      {dialog === 'message' && t.assigneeId && <MessageDialog personId={t.assigneeId} taskId={t.id} onClose={() => setDialog(null)} />}
    </>
  )
}

// ---------------- Project ----------------

export function ProjectSheet({ id }: { id: string }) {
  const d = useData()
  const can = useCan()
  const now = useNow()
  const [adding, setAdding] = useState(false)
  const p = lookup.project(d, id)
  if (!p) return <Empty title="This project is gone" />
  const s = projectState(p, d.tasks, now)
  return (
    <>
      <header>
        <div className="small muted num">{s.done} of {s.total} done · deadline {until(p.deadline, now)}</div>
        <h1 className="h1" tabIndex={-1} style={{ marginTop: 10, outline: 'none' }}>{p.name}</h1>
        <p className="lead">{p.description}</p>
      </header>
      {s.status !== 'on_track' && (
        <p className="lead" style={{ margin: 0 }}>
          <span className="on-paper-needs">{s.status === 'delayed' ? 'Behind.' : 'At risk.'}</span>{' '}
          {s.overdue[0] ? <>The hold-up is <Ref r={{ type: 'task', id: s.overdue[0].id }} />.</> : s.blocked[0] ? <><Ref r={{ type: 'task', id: s.blocked[0].id }} /> is waiting.</> : p.risks[0]}
        </p>
      )}
      {can('task.create', p.departmentId) && <div className="actions"><button className="btn" onClick={() => setAdding(true)}>Add a task</button></div>}
      <Block title="Milestones">
        <ol className="timeline">
          {p.milestones.map((m) => (
            <li key={m.id}>
              <time>{clock(m.dueAt)}</time>
              <span>{m.name}{m.done ? <span className="muted"> · done</span> : m.dueAt < now ? <> · <span className="on-paper-needs">{until(m.dueAt, now)}</span></> : null}</span>
            </li>
          ))}
        </ol>
      </Block>
      <Block title="Tasks">
        <div style={{ display: 'grid', gap: 8 }}>
          {s.tasks.map((t) => <div key={t.id}><Ref r={{ type: 'task', id: t.id }} /> <span className="muted small">· {taskPhrase(d, t)}</span></div>)}
        </div>
      </Block>
      <dl className="facts">
        <dt>Owner</dt><dd><Ref r={{ type: 'person', id: p.ownerId }} /></dd>
        <dt>Team</dt><dd><Ref r={{ type: 'department', id: p.departmentId }} /></dd>
      </dl>
      {adding && <TaskFormDialog preset={{ projectId: p.id, departmentId: p.departmentId }} onClose={() => setAdding(false)} />}
    </>
  )
}

// ---------------- Person ----------------

export function PersonSheet({ id }: { id: string }) {
  const d = useData()
  const can = useCan()
  const run = useStore((s) => s.run)
  const now = useNow()
  const [msg, setMsg] = useState(false)
  const p = lookup.person(d, id)
  if (!p) return <Empty title="Not found" />
  const incidents = d.incidents.filter((i) => i.assigneeId === p.id && isOpen(i)).sort(byPriority)
  const tasks = d.tasks.filter((t) => t.assigneeId === p.id && t.status !== 'done')
  const recent = d.messages.filter((m) => m.personId === p.id).sort((a, b) => a.at - b.at)
  const lastIn = [...recent].reverse().find((m) => m.direction === 'in')
  const team = lookup.team(d, p.teamId)
  const canSetAvailability = can('org.edit') || (can('task.edit', p.departmentId) && p.role !== 'manager' && p.role !== 'organizer')
  return (
    <>
      <header>
        <div className="small muted">{p.title}{team ? `, ${team.name}` : ''}</div>
        <h1 className="h1" tabIndex={-1} style={{ marginTop: 10, outline: 'none' }}>{p.name}</h1>
        <p className="lead">
          {p.availability === 'on_shift' ? 'On shift' : p.availability === 'break' ? 'On a break' : 'Off shift'}
          {p.zoneId && p.availability !== 'off_shift' ? <>, last seen in <Ref r={{ type: 'zone', id: p.zoneId }} /></> : null}
          {lastIn ? <span className="muted">. Wrote {agoPhrase(lastIn.at, now)}.</span> : '.'}
        </p>
      </header>
      <div className="actions">
        {can('message.send') && <button className="btn primary" onClick={() => setMsg(true)}>Message on WhatsApp</button>}
        {p.phone && <a className="btn" href={`tel:${p.phone.replace(/\s/g, '')}`}>Call {p.phone}</a>}
      </div>
      <Block title={incidents.length + tasks.length ? `Holding ${incidents.length + tasks.length}` : 'Holding nothing'}>
        <div style={{ display: 'grid', gap: 8 }}>
          {incidents.map((i) => <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Sev p={i.priority} size={14} /><Ref r={{ type: 'incident', id: i.id }} /></div>)}
          {tasks.map((t) => <div key={t.id}><Ref r={{ type: 'task', id: t.id }} /></div>)}
        </div>
      </Block>
      {canSetAvailability && (
        <label className="field">
          <span>Availability (Cortex only routes to people on shift)</span>
          <select className="select" value={p.availability} onChange={(e) => run(() => api.org.upsertPerson({ ...p, availability: e.target.value as Availability }), `${p.name.split(' ')[0]}: ${cap(e.target.value)}`)}>
            <option value="on_shift">On shift</option>
            <option value="break">On a break</option>
            <option value="off_shift">Off shift</option>
          </select>
        </label>
      )}
      {recent.length > 0 && <Block title="On WhatsApp"><Thread messages={recent} /></Block>}
      {msg && <MessageDialog personId={p.id} onClose={() => setMsg(false)} />}
    </>
  )
}

// ---------------- Department & team ----------------

export function DepartmentSheet({ id }: { id: string }) {
  const d = useData()
  const now = useNow()
  const dept = lookup.dept(d, id)
  if (!dept) return <Empty title="Not found" />
  const load = deptLoads(d, now).find((x) => x.dept.id === id)!
  const incidents = d.incidents.filter((i) => i.departmentId === id && isOpen(i)).sort(byPriority)
  const teams = d.teams.filter((t) => t.departmentId === id)
  return (
    <>
      <header>
        <div className="small muted num">{load.onShift} of {load.staff} on shift · {Math.round(load.ratio * 100)}% busy</div>
        <h1 className="h1" tabIndex={-1} style={{ marginTop: 10, outline: 'none' }}>{dept.name}</h1>
        <p className="lead">{dept.description}</p>
      </header>
      <Block title={incidents.length ? `${incidents.length} open` : 'Nothing open'}>
        <div style={{ display: 'grid', gap: 8 }}>
          {incidents.map((i) => <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Sev p={i.priority} size={14} /><Ref r={{ type: 'incident', id: i.id }} /></div>)}
        </div>
      </Block>
      <dl className="facts">
        <dt>Head</dt><dd><Ref r={{ type: 'person', id: dept.leadId }} /></dd>
        <dt>Teams</dt><dd>{teams.map((t, k) => <span key={t.id}>{k > 0 && ', '}<Ref r={{ type: 'team', id: t.id }} /></span>)}</dd>
        <dt>Gets reports</dt><dd>{d.config.categories.filter((c) => c.departmentId === id).map((c) => c.name).join(', ')}</dd>
      </dl>
      <p className="small muted">Cortex sends these kinds of reports here, then picks whoever is on shift in a team covering that zone, with the fewest open items.</p>
    </>
  )
}

export function TeamSheet({ id }: { id: string }) {
  const d = useData()
  const t = lookup.team(d, id)
  if (!t) return <Empty title="Not found" />
  const people = d.people.filter((p) => p.teamId === id)
  return (
    <>
      <header>
        <div className="small muted">{lookup.dept(d, t.departmentId)?.name}</div>
        <h1 className="h1" tabIndex={-1} style={{ marginTop: 10, outline: 'none' }}>{t.name}</h1>
        <p className="lead">Covers {t.zoneIds.map((z, k) => <span key={z}>{k > 0 && ', '}<Ref r={{ type: 'zone', id: z }} /></span>)}.</p>
      </header>
      <Block title="People">
        <div style={{ display: 'grid', gap: 8 }}>
          {people.map((p) => (
            <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className={`avail ${p.availability}`} aria-label={cap(p.availability)} />
              <Ref r={{ type: 'person', id: p.id }} />
              <span className="muted small">{p.id === t.leadId ? 'lead · ' : ''}{personLoad(d, p.id)} open</span>
            </div>
          ))}
        </div>
      </Block>
    </>
  )
}

// ---------------- Zone / point ----------------

export function PlaceSheet({ r }: { r: EntityRef }) {
  const d = useData()
  const zone = r.type === 'zone' ? lookup.zone(d, r.id) : lookup.zone(d, lookup.point(d, r.id)?.zoneId)
  const point = r.type === 'point' ? lookup.point(d, r.id) : undefined
  if (!zone) return <Empty title="Not found" />
  const incidents = d.incidents.filter((i) => isOpen(i) && (point ? i.pointId === point.id : i.zoneId === zone.id)).sort(byPriority)
  const teams = d.teams.filter((t) => t.zoneIds.includes(zone.id))
  const here = d.people.filter((p) => p.zoneId === zone.id && p.availability === 'on_shift')
  return (
    <>
      <header>
        <div className="small muted">{point ? <>{cap(point.kind)} in <Ref r={{ type: 'zone', id: zone.id }} /></> : cap(zone.kind)}</div>
        <h1 className="h1" tabIndex={-1} style={{ marginTop: 10, outline: 'none' }}>{point?.name ?? zone.name}</h1>
        {zone.capacity && !point && <p className="lead num">{(zone.occupancy ?? 0).toLocaleString('en')} people of {zone.capacity.toLocaleString('en')}{(zone.occupancy ?? 0) / zone.capacity > 0.9 ? <span className="on-paper-needs">, nearly full</span> : ''}</p>}
      </header>
      <Block title={incidents.length ? `${incidents.length} open here` : 'All clear here'}>
        <div style={{ display: 'grid', gap: 8 }}>
          {incidents.map((i) => <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Sev p={i.priority} size={14} /><Ref r={{ type: 'incident', id: i.id }} /></div>)}
        </div>
      </Block>
      <dl className="facts">
        <dt>Covered by</dt>
        <dd>{teams.length ? teams.map((t, k) => <span key={t.id}>{k > 0 && ', '}<Ref r={{ type: 'team', id: t.id }} /></span>) : 'No team'}</dd>
        <dt>Here now</dt>
        <dd>{here.length ? here.map((p, k) => <span key={p.id}>{k > 0 && ', '}<Ref r={{ type: 'person', id: p.id }} /></span>) : 'Nobody on shift'}</dd>
      </dl>
    </>
  )
}

// ---------------- Insight ----------------

export function InsightSheet({ id }: { id: string }) {
  const d = useData()
  const x = lookup.insight(d, id)
  if (!x) return <Empty title="Not found" />
  return <InsightBody x={x} full />
}

export function InsightBody({ x, full }: { x: Insight; full?: boolean }) {
  const d = useData()
  const can = useCan()
  const run = useStore((s) => s.run)
  const now = useNow()
  const decide = (decision: 'accepted' | 'dismissed') =>
    run(() => api.insights.decide(x.id, decision), decision === 'accepted' ? `Done: ${x.action?.label ?? 'accepted'}` : 'Dismissed. Cortex will weigh this lower.')
  const decidedBy = lookup.person(d, x.decidedBy)
  return (
    <div className={x.status === 'open' ? 'ai' : undefined}>
      <AIMark sure={x.confidence} label={x.status === 'open' ? 'Cortex suggests' : 'Cortex suggested'} />
      {full ? <h1 className="h1" tabIndex={-1} style={{ margin: '10px 0 0', outline: 'none', fontSize: 30 }}>{x.title}</h1> : <h3 className="h2" style={{ marginTop: 8 }}>{x.title}</h3>}
      <p style={{ margin: '8px 0 0' }}>{x.body}</p>
      {full && x.evidence.length > 0 && (
        <ul className="muted" style={{ margin: '10px 0 0', paddingLeft: 18 }}>
          {x.evidence.map((e, k) => <li key={k}>{e}</li>)}
        </ul>
      )}
      <p className="small" style={{ margin: '10px 0 0' }}>
        About {x.refs.filter((r) => r.type !== 'point').map((r, k) => <span key={r.type + r.id}>{k > 0 && ', '}<Ref r={r} code={r.type === 'incident' || r.type === 'task'} /></span>)}
      </p>
      {x.status === 'open' ? (
        can('insight.decide') && (
          <div className="actions" style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => decide('accepted')}>{x.action?.label ?? 'Accept'}</button>
            <button className="btn" onClick={() => decide('dismissed')}>Not right</button>
          </div>
        )
      ) : (
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          {x.status === 'accepted' ? 'Accepted' : 'Dismissed'}{decidedBy ? ` by ${decidedBy.name}` : ''}{x.decidedAt ? `, ${agoPhrase(x.decidedAt, now)}` : ''}
        </p>
      )}
    </div>
  )
}
