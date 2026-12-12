import { useState } from 'react'
import { api, type Incident, type Message } from '../../api'
import { lookup, useCan, useData, useStore } from '../../state/store'
import { AIMark, CortexMark, Empty, Ref, Sev } from '../../components/ui'
import { agoPhrase, clock, isOpen, useNow } from '../../lib/derive'
import { impactOf } from '../../lib/impact'
import { AssignDialog, EscalateDialog, IncidentFormDialog, MergeDialog, ResolveDialog, TaskFormDialog } from '../dialogs'
import { Block, MoreMenu } from './Sheet'

type DialogKind = 'assign' | 'escalate' | 'resolve' | 'merge' | 'edit' | 'task' | null

export function statusPhrase(d: ReturnType<typeof useData>, i: Incident) {
  const who = lookup.person(d, i.assigneeId)?.name.split(' ')[0]
  switch (i.status) {
    case 'new':
      return 'nobody on it yet'
    case 'assigned':
      return `waiting for ${who} to confirm`
    case 'acknowledged':
      return `${who} is on the way`
    case 'in_progress':
      return `${who} is fixing it`
    case 'resolved':
      return 'closed'
    case 'merged':
      return 'merged'
  }
}

export function IncidentSheet({ id }: { id: string }) {
  const d = useData()
  const can = useCan()
  const run = useStore((s) => s.run)
  const userId = useStore((s) => s.userId)
  const now = useNow(10_000)
  const [dialog, setDialog] = useState<DialogKind>(null)
  const i = lookup.incident(d, id)
  if (!i) return <Empty title="This incident is gone">It may have been removed, or you no longer have access.</Empty>

  const open = isOpen(i)
  const canEdit = can('incident.edit', i.departmentId)
  const canAssign = can('incident.assign', i.departmentId)
  const assignee = lookup.person(d, i.assigneeId)
  const aiAssigned = i.history.some((h) => h.type === 'assigned' && h.actor.kind === 'ai') && !i.ai.overridden.includes('assignee')
  const aiClassified = i.history.some((h) => h.type === 'classified')
  const sla = d.config.slaMinutes[i.priority]
  const resolveBy = i.createdAt + sla.resolve * 60_000
  const messages = i.messageIds.map((m) => d.messages.find((x) => x.id === m)).filter(Boolean) as Message[]
  const related = i.relatedIds.map((r) => lookup.incident(d, r)).filter((x): x is Incident => !!x)
  const tasks = d.tasks.filter((t) => t.incidentId === i.id)

  const nudge = () =>
    run(() => api.messages.send(i.assigneeId!, `Reminder: ${i.code} ${i.title}. Reply OK when you're on it.`, { incidentId: i.id }), `Reminder sent to ${assignee?.name.split(' ')[0]}`)

  // One primary action, chosen by state.
  let primary: { label: string; onClick: () => void } | null = null
  // The person it is assigned to moves it on themselves (staff and volunteers have only this).
  const ownWork = open && i.assigneeId === userId && can('work.own') && !canEdit
  if (ownWork) {
    const step = (status: 'acknowledged' | 'in_progress', label: string) => () => run(() => api.incidents.update(i.id, { status }), label)
    primary =
      i.status === 'assigned' || i.status === 'new'
        ? { label: "I'm on my way", onClick: step('acknowledged', "On your way") }
        : i.status === 'acknowledged'
          ? { label: "I'm fixing it", onClick: step('in_progress', 'Fixing it') }
          : { label: "It's fixed", onClick: () => setDialog('resolve') }
  }
  if (ownWork) {
    /* set above */
  } else if (open && !i.assigneeId && canAssign) primary = { label: 'Assign', onClick: () => setDialog('assign') }
  else if (open && i.status === 'assigned' && can('message.send')) primary = { label: `Nudge ${assignee?.name.split(' ')[0]}`, onClick: nudge }
  else if (open && canEdit) primary = { label: 'Close it', onClick: () => setDialog('resolve') }

  const more = [
    ...(open && canAssign && i.assigneeId ? [{ label: 'Hand to someone else', onSelect: () => setDialog('assign') }] : []),
    ...(open && can('incident.escalate', i.departmentId) && i.priority !== 'critical' ? [{ label: 'Make it more urgent', onSelect: () => setDialog('escalate') }] : []),
    ...(open && can('incident.merge', i.departmentId) ? [{ label: 'Merge with another', onSelect: () => setDialog('merge') }] : []),
    ...(open && canEdit && i.status !== 'assigned' ? [] : open && canEdit ? [{ label: 'Close it', onSelect: () => setDialog('resolve') }] : []),
    ...(open && canEdit ? [{ label: 'Correct details', onSelect: () => setDialog('edit') }] : []),
    ...(open && can('task.create') ? [{ label: 'Give someone a task', onSelect: () => setDialog('task') }] : []),
  ]

  return (
    <>
      <header>
        <div className="small muted num" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Sev p={i.priority} done={!open} size={16} />
          <span>{i.code} · {i.priority} · {statusPhrase(d, i)}</span>
        </div>
        <h1 className="h1" tabIndex={-1} style={{ marginTop: 10, outline: 'none' }}>{i.title}</h1>
        {i.description && i.description !== i.title && <p className="lead">{i.description}</p>}
        {i.mergedIntoId && <p className="lead">Now part of <Ref r={{ type: 'incident', id: i.mergedIntoId }} /></p>}
        {!open && i.resolvedAt && <p className="lead muted">Closed {agoPhrase(i.resolvedAt, now)}, {Math.max(1, Math.round((i.resolvedAt - i.createdAt) / 60_000))} min after the first report.</p>}
      </header>

      {(primary || more.length > 0) && (
        <div className="actions">
          {primary && <button className="btn primary" onClick={primary.onClick}>{primary.label}</button>}
          <MoreMenu items={more} />
        </div>
      )}
      {open && !canEdit && !ownWork && <p className="muted small">Read only. This belongs to {lookup.dept(d, i.departmentId)?.name}.</p>}

      <div className="ai">
        <AIMark sure={i.ai.confidence} />
        <p style={{ margin: '8px 0 0' }}>{i.ai.summary}</p>
        {i.ai.probableCause && <p style={{ margin: '8px 0 0' }}><strong>Probable cause:</strong> {i.ai.probableCause}</p>}
        {open && i.ai.suggestedActions.length > 0 && (
          <ul style={{ margin: '10px 0 0', paddingLeft: 18 }}>
            {i.ai.suggestedActions.map((s, k) => <li key={k}>{s}</li>)}
          </ul>
        )}
        {i.ai.reasoning.length > 0 && (
          <details style={{ marginTop: 12 }}>
            <summary className="small">How Cortex decided</summary>
            <ul className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
              {i.ai.reasoning.map((r, k) => <li key={k}>{r}</li>)}
            </ul>
          </details>
        )}
      </div>

      {open && <ImpactBlock i={i} canEdit={canEdit} />}

      <dl className="facts">
        <dt>Who</dt>
        <dd>
          {assignee ? <Ref r={{ type: 'person', id: assignee.id }} /> : <span className="on-paper-needs">Nobody</span>}
          {aiAssigned && <span className="by-cortex"> · picked by Cortex{canAssign && open ? <> · <button className="textbtn small" onClick={() => setDialog('assign')}>Override</button></> : null}</span>}
          {i.ai.overridden.includes('assignee') && <span className="by-cortex"> · your pick, not Cortex's</span>}
        </dd>
        <dt>Where</dt>
        <dd>{i.pointId ? <><Ref r={{ type: 'point', id: i.pointId }} />, </> : null}<Ref r={{ type: 'zone', id: i.zoneId }} /></dd>
        <dt>Reported by</dt>
        <dd>
          {i.reporterIds.map((r, k) => <span key={r}>{k > 0 && ', '}<Ref r={{ type: 'person', id: r }} /></span>)}
          {i.source === 'web' ? ' (web)' : ''}
          {(i.publicReports ?? []).map((g, k) => (
            <span key={g.guestId + g.at}>
              {(k > 0 || i.reporterIds.length > 0) && ', '}
              {g.name} <span className="muted">({g.role}, festival app)</span>
            </span>
          ))}
        </dd>
        <dt>When</dt>
        <dd className="num">{clock(i.createdAt)}, {agoPhrase(i.createdAt, now)}{open && <> · <span className={now > resolveBy ? 'on-paper-needs' : 'muted'}>{now > resolveBy ? `${Math.round((now - resolveBy) / 60_000)} min past target` : `target ${clock(resolveBy)}`}</span></>}</dd>
        <dt>Team</dt>
        <dd><Ref r={{ type: 'department', id: i.departmentId }} /></dd>
        <dt>Kind</dt>
        <dd>{lookup.category(d, i.categoryId)?.name}{aiClassified && !i.ai.overridden.includes('category') && <span className="by-cortex"> · by Cortex</span>}</dd>
      </dl>

      {(related.length > 0 || tasks.length > 0) && (
        <Block title="Connected">
          <div style={{ display: 'grid', gap: 8 }}>
            {related.map((r) => (
              <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <CortexMark size={13} />
                <span><Ref r={{ type: 'incident', id: r.id }} /> <span className="muted">probably the same fault</span></span>
              </div>
            ))}
            {tasks.map((t) => (
              <div key={t.id}><Ref r={{ type: 'task', id: t.id }} /> <span className="muted">· {t.status === 'done' ? 'done' : t.status.replace('_', ' ')}</span></div>
            ))}
          </div>
        </Block>
      )}

      {messages.length > 0 && (
        <Block title="On WhatsApp">
          <Thread messages={messages} />
        </Block>
      )}

      <details>
        <summary>History</summary>
        <ol className="timeline">
          {i.history.slice().reverse().map((h) => (
            <li key={h.id}>
              <time>{clock(h.at)}</time>
              <span>
                <strong style={{ fontWeight: 600 }}>{h.actor.kind === 'ai' ? 'Cortex' : h.actor.kind === 'person' ? lookup.person(d, h.actor.id)?.name : 'System'}</strong>{' '}
                <span className="muted">{h.type === 'override' ? 'overrode Cortex: ' : ''}{h.text}</span>
              </span>
            </li>
          ))}
        </ol>
        {canEdit && <NoteBox incidentId={i.id} />}
      </details>

      {dialog === 'assign' && <AssignDialog incident={i} onClose={() => setDialog(null)} />}
      {dialog === 'escalate' && <EscalateDialog incident={i} onClose={() => setDialog(null)} />}
      {dialog === 'resolve' && <ResolveDialog incident={i} onClose={() => setDialog(null)} />}
      {dialog === 'merge' && <MergeDialog incident={i} onClose={() => setDialog(null)} />}
      {dialog === 'edit' && <IncidentFormDialog incident={i} onClose={() => setDialog(null)} />}
      {dialog === 'task' && <TaskFormDialog preset={{ incidentId: i.id, departmentId: i.departmentId }} onClose={() => setDialog(null)} />}
    </>
  )
}

function NoteBox({ incidentId }: { incidentId: string }) {
  const [text, setText] = useState('')
  const run = useStore((s) => s.run)
  return (
    <form style={{ display: 'flex', gap: 8, marginTop: 14 }} onSubmit={async (e) => {
      e.preventDefault()
      if (!text.trim()) return
      await run(() => api.incidents.addNote(incidentId, text))
      setText('')
    }}>
      <input className="input" style={{ flex: 1 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note" aria-label="Note" />
      <button className="btn" disabled={!text.trim()}>Add</button>
    </form>
  )
}

/** WhatsApp thread: last three messages, the rest behind a toggle. */
export function Thread({ messages }: { messages: Message[] }) {
  const d = useData()
  const [all, setAll] = useState(false)
  const shown = all ? messages : messages.slice(-3)
  return (
    <div className="thread">
      {!all && messages.length > 3 && <button className="textbtn small" style={{ justifySelf: 'start' }} onClick={() => setAll(true)}>Show {messages.length - 3} earlier</button>}
      {shown.map((m) => {
        const p = lookup.person(d, m.personId)
        const cortex = m.direction === 'out' && m.authorId === 'cortex'
        const author = m.direction === 'in' ? p?.name : cortex ? 'Cortex' : lookup.person(d, m.authorId)?.name
        return (
          <div key={m.id} className={`msg${cortex ? ' cortex' : ''}`}>
            <div className="who num">
              {cortex && <CortexMark size={12} />}
              <span>{author}{m.direction === 'out' ? ` to ${p?.name.split(' ')[0]}` : ''}</span>
              <span>· {clock(m.at)}</span>
              {m.direction === 'out' && m.delivery && <span>· {m.delivery}</span>}
            </div>
            <div className="body">
              {m.kind === 'voice' ? <>Voice note: “{m.transcript}”</> : m.kind === 'image' ? <>Photo. {m.text}</> : m.text}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Who this touches and why it has this priority (feature list §7), with a human override. */
function ImpactBlock({ i, canEdit }: { i: Incident; canEdit: boolean }) {
  const d = useData()
  const run = useStore((s) => s.run)
  const im = impactOf(d, i)
  const differs = im.suggested !== i.priority
  return (
    <section className="impact" aria-labelledby={`impact-${i.id}`}>
      <h2 id={`impact-${i.id}`} className="h2">Impact</h2>
      <dl className="facts">
        <dt>People</dt>
        <dd className="num">
          About {im.people.toLocaleString('en-GB')} <span className="muted">· {im.peopleWhy}</span>
        </dd>
        <dt>Groups</dt>
        <dd>{im.groups.join(', ')}</dd>
        {im.safety && (
          <>
            <dt>Safety</dt>
            <dd>Health and safety: ahead of everything commercial.</dd>
          </>
        )}
        {im.money && (
          <>
            <dt>Money</dt>
            <dd className="num">{im.money}</dd>
          </>
        )}
        {im.delays && (
          <>
            <dt>Delays</dt>
            <dd>{im.delays}</dd>
          </>
        )}
      </dl>
      <div className="ai ai-quiet">
        <AIMark label="Why this priority" />
        <p style={{ margin: '8px 0 0' }}>
          {differs ? (
            <>
              It is <strong>{i.priority}</strong>; by impact Cortex would make it <strong>{im.suggested}</strong>.
            </>
          ) : (
            <>
              <strong>{i.priority}</strong> matches its impact.
            </>
          )}
        </p>
        <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
          {im.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        {differs && canEdit && (
          <button className="btn sm" style={{ marginTop: 10 }} onClick={() => run(() => api.incidents.update(i.id, { priority: im.suggested }, `Set to ${im.suggested} by impact`), `Now ${im.suggested}`)}>
            Make it {im.suggested}
          </button>
        )}
      </div>
    </section>
  )
}
