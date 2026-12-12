import { useMemo, useState } from 'react'
import { api, PRIORITIES, type Incident, type Priority, type Task } from '../api'
import { lookup, useCan, useData, useMe, useStore } from '../state/store'
import { CortexMark, Dialog } from '../components/ui'
import { byPriority, cap, isOpen, personLoad } from '../lib/derive'

const MIN = 60_000

/** People ranked for an assignment: department, on shift, team covers the zone, already there, lowest load. */
function useCandidates(departmentId: string, zoneId?: string) {
  const d = useData()
  return useMemo(() => {
    const zoneTeams = d.teams.filter((t) => zoneId && t.zoneIds.includes(zoneId)).map((t) => t.id)
    return d.people
      .filter((p) => p.role !== 'organizer')
      .map((p) => ({ p, load: personLoad(d, p.id), sameDept: p.departmentId === departmentId, covers: !!p.teamId && zoneTeams.includes(p.teamId), here: p.zoneId === zoneId }))
      .sort((a, b) => Number(b.sameDept) - Number(a.sameDept) || Number(b.p.availability === 'on_shift') - Number(a.p.availability === 'on_shift') || Number(b.covers) - Number(a.covers) || Number(b.here) - Number(a.here) || a.load - b.load)
  }, [d, departmentId, zoneId])
}

function PersonPicker({ departmentId, zoneId, value, onChange }: { departmentId: string; zoneId?: string; value: string; onChange: (id: string) => void }) {
  const d = useData()
  const [all, setAll] = useState(false)
  const list = useCandidates(departmentId, zoneId)
  const best = list.find((x) => x.sameDept && x.p.availability === 'on_shift' && x.p.role !== 'manager')
  return (
    <div>
      <div className="pick" role="radiogroup" aria-label="Who">
        {(all ? list : list.filter((x) => x.sameDept)).map(({ p, load, here }) => (
          <label key={p.id}>
            <input type="radio" name="who" className="sr-only" checked={value === p.id} onChange={() => onChange(p.id)} />
            <span>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
                {p.name}
                {best?.p.id === p.id && <span className="ai-mark" style={{ fontWeight: 500 }}><CortexMark size={12} /> best fit</span>}
              </span>
              <span className="small muted">
                {p.availability === 'on_shift' ? (here ? 'In the zone' : lookup.zone(d, p.zoneId)?.name ?? 'On shift') : cap(p.availability)}
                {p.id.startsWith('staff:') && ' · reached on real WhatsApp'}
              </span>
            </span>
            <span className={`small num ${load >= 3 ? 'on-paper-needs' : 'muted'}`}>{load ? `${load} open` : 'free'}</span>
          </label>
        ))}
      </div>
      <button type="button" className="textbtn small" style={{ marginTop: 10 }} onClick={() => setAll(!all)}>
        {all ? 'Only this department' : 'Other departments'}
      </button>
    </div>
  )
}

export function AssignDialog({ incident, onClose }: { incident: Incident; onClose: () => void }) {
  const d = useData()
  const run = useStore((s) => s.run)
  const [personId, setPersonId] = useState(incident.assigneeId ?? '')
  const [reason, setReason] = useState('')
  const aiPicked = incident.assigneeId && incident.history.some((h) => h.type === 'assigned' && h.actor.kind === 'ai')
  return (
    <Dialog
      title={incident.assigneeId ? 'Hand it to someone else' : 'Who takes it?'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!personId || personId === incident.assigneeId} onClick={async () => {
          await run(() => api.incidents.assign(incident.id, personId, reason || undefined), `${lookup.person(d, personId)?.name.split(' ')[0]} has it. Sent on WhatsApp.`)
          onClose()
        }}>
          Send on WhatsApp
        </button>
      }
    >
      <PersonPicker departmentId={incident.departmentId} zoneId={incident.zoneId} value={personId} onChange={setPersonId} />
      {aiPicked && personId && personId !== incident.assigneeId && (
        <label className="field" style={{ marginTop: 16 }}>
          <span>Why not {lookup.person(d, incident.assigneeId)?.name.split(' ')[0]}? Cortex learns from this.</span>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
    </Dialog>
  )
}

export function EscalateDialog({ incident, onClose }: { incident: Incident; onClose: () => void }) {
  const d = useData()
  const run = useStore((s) => s.run)
  const [reason, setReason] = useState('')
  const head = lookup.person(d, lookup.dept(d, incident.departmentId)?.leadId)
  const next = PRIORITIES[Math.max(0, PRIORITIES.indexOf(incident.priority) - 1)]
  return (
    <Dialog title={`Make it ${next}`} onClose={onClose} footer={
      <button className="btn primary" onClick={async () => { await run(() => api.incidents.escalate(incident.id, reason), `Now ${next}. ${head?.name.split(' ')[0] ?? 'The head'} was alerted.`); onClose() }}>
        Escalate and alert {head?.name.split(' ')[0]}
      </button>
    }>
      <label className="field">
        <span>What makes it more urgent?</span>
        <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
    </Dialog>
  )
}

export function ResolveDialog({ incident, onClose }: { incident: Incident; onClose: () => void }) {
  const run = useStore((s) => s.run)
  const [note, setNote] = useState('')
  return (
    <Dialog title="Close it" onClose={onClose} footer={
      <button className="btn primary" onClick={async () => { await run(() => api.incidents.resolve(incident.id, note), 'Closed. The people who reported it were told.'); onClose() }}>
        Close and tell reporters
      </button>
    }>
      <label className="field">
        <span>What fixed it?</span>
        <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </Dialog>
  )
}

export function MergeDialog({ incident, onClose }: { incident: Incident; onClose: () => void }) {
  const d = useData()
  const run = useStore((s) => s.run)
  const candidates = d.incidents
    .filter((i) => i.id !== incident.id && isOpen(i))
    .sort((a, b) => Number(incident.relatedIds.includes(b.id)) - Number(incident.relatedIds.includes(a.id)) || Number(b.categoryId === incident.categoryId) - Number(a.categoryId === incident.categoryId) || byPriority(a, b))
  const [picked, setPicked] = useState<string[]>(candidates.filter((c) => incident.relatedIds.includes(c.id)).map((c) => c.id))
  return (
    <Dialog title="Same problem?" onClose={onClose} footer={
      <button className="btn primary" disabled={!picked.length} onClick={async () => { await run(() => api.incidents.merge(incident.id, picked), `Merged into ${incident.code}`); onClose() }}>
        Merge {picked.length > 1 ? `${picked.length} ` : ''}into {incident.code}
      </button>
    }>
      <div className="pick">
        {candidates.length === 0 && <p className="muted">No other open incidents.</p>}
        {candidates.map((c) => (
          <label key={c.id}>
            <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />
              <span>
                <span style={{ display: 'block', fontWeight: 600 }}>{c.title}</span>
                <span className="small muted">{c.code}</span>
              </span>
            </span>
            {incident.relatedIds.includes(c.id) && <span className="ai-mark" style={{ fontWeight: 500 }}><CortexMark size={12} /> likely</span>}
          </label>
        ))}
      </div>
    </Dialog>
  )
}

export function IncidentFormDialog({ incident, onClose }: { incident?: Incident; onClose: () => void }) {
  const d = useData()
  const me = useMe()
  const can = useCan()
  const run = useStore((s) => s.run)
  const open = useStore((s) => s.open)
  const allowed = d.config.categories.filter((c) => can('incident.create', c.departmentId))
  const [title, setTitle] = useState(incident?.title ?? '')
  const [description, setDescription] = useState(incident?.description ?? '')
  const [categoryId, setCategoryId] = useState(incident?.categoryId ?? (allowed.find((c) => c.departmentId === me.departmentId) ?? allowed[0])?.id ?? '')
  const [priority, setPriority] = useState<Priority>(incident?.priority ?? 'medium')
  const [pointId, setPointId] = useState(incident?.pointId ?? '')
  const [zoneId, setZoneId] = useState(incident?.zoneId ?? d.zones[0].id)
  const [reason, setReason] = useState('')
  const editing = !!incident
  const overriding = editing && incident!.history.some((h) => h.type === 'classified') && (categoryId !== incident!.categoryId || priority !== incident!.priority || pointId !== (incident!.pointId ?? ''))

  return (
    <Dialog title={editing ? 'Correct it' : 'Report a problem'} onClose={onClose} footer={
      <button className="btn primary" disabled={!title.trim() || !categoryId} onClick={async () => {
        if (editing) await run(() => api.incidents.update(incident!.id, { title, description, categoryId, priority, pointId: pointId || undefined, zoneId }, reason || undefined), 'Saved')
        else {
          const id = await run(() => api.incidents.create({ title, description, categoryId, priority, pointId: pointId || undefined, zoneId }), 'Reported. Cortex is finding someone.')
          if (id) open({ type: 'incident', id })
        }
        onClose()
      }}>
        {editing ? 'Save' : 'Report and route'}
      </button>
    }>
      <div className="form-grid">
        <label className="field full">
          <span>What's wrong, where</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field full">
          <span>Details</span>
          <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="field">
          <span>Kind</span>
          <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {(editing ? d.config.categories : allowed).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Urgency</span>
          <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{cap(p)}</option>)}
          </select>
        </label>
        <label className="field full">
          <span>Where</span>
          <select className="select" value={pointId || `zone:${zoneId}`} onChange={(e) => {
            const v = e.target.value
            if (v.startsWith('zone:')) { setPointId(''); setZoneId(v.slice(5)) }
            else { setPointId(v); setZoneId(lookup.point(d, v)?.zoneId ?? zoneId) }
          }}>
            {d.zones.map((z) => (
              <optgroup key={z.id} label={z.name}>
                <option value={`zone:${z.id}`}>{z.name}, anywhere</option>
                {d.points.filter((p) => p.zoneId === z.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        {overriding && (
          <label className="field full">
            <span>You're changing what Cortex decided. Why?</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
      </div>
    </Dialog>
  )
}

export function TaskFormDialog({ preset, onClose }: { preset?: Partial<Task>; onClose: () => void }) {
  const d = useData()
  const me = useMe()
  const can = useCan()
  const run = useStore((s) => s.run)
  const open = useStore((s) => s.open)
  const incident = lookup.incident(d, preset?.incidentId)
  const [title, setTitle] = useState(preset?.title ?? '')
  const [description, setDescription] = useState('')
  const [departmentId, setDepartmentId] = useState(preset?.departmentId ?? incident?.departmentId ?? me.departmentId)
  const [assigneeId, setAssigneeId] = useState(preset?.assigneeId ?? '')
  const [priority, setPriority] = useState<Priority>(preset?.priority ?? incident?.priority ?? 'medium')
  const [projectId, setProjectId] = useState(preset?.projectId ?? '')
  const [dueIn, setDueIn] = useState('30')
  const [dependsOn, setDependsOn] = useState<string[]>([])
  const depts = d.departments.filter((x) => can('task.create', x.id))
  const projectTasks = d.tasks.filter((t) => t.projectId === projectId && t.status !== 'done')
  const who = lookup.person(d, assigneeId)

  return (
    <Dialog title="Give someone a task" onClose={onClose} footer={
      <button className="btn primary" disabled={!title.trim()} onClick={async () => {
        const id = await run(
          () => api.tasks.create({ title, description, kind: projectId ? 'prep' : 'ops', projectId: projectId || undefined, incidentId: preset?.incidentId, departmentId, assigneeId: assigneeId || undefined, priority, dueAt: dueIn ? Date.now() + Number(dueIn) * MIN : undefined, dependsOn }),
          who ? `Sent to ${who.name.split(' ')[0]} on WhatsApp` : 'Task created',
        )
        if (id) open({ type: 'task', id })
        onClose()
      }}>
        {who ? `Send to ${who.name.split(' ')[0]}` : 'Create task'}
      </button>
    }>
      <div className="form-grid">
        <label className="field full">
          <span>Instruction, as they'll read it on WhatsApp</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field full">
          <span>More detail (optional)</span>
          <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="field">
          <span>Due</span>
          <select className="select" value={dueIn} onChange={(e) => setDueIn(e.target.value)}>
            <option value="15">In 15 min</option>
            <option value="30">In 30 min</option>
            <option value="60">In 1 hour</option>
            <option value="180">In 3 hours</option>
            <option value="720">In 12 hours</option>
            <option value="">No deadline</option>
          </select>
        </label>
        <label className="field">
          <span>Urgency</span>
          <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{cap(p)}</option>)}
          </select>
        </label>
        <details className="full">
          <summary>Department and project</summary>
          <div className="form-grid">
            <label className="field">
              <span>Department</span>
              <select className="select" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setAssigneeId('') }}>
                {depts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Project</span>
              <select className="select" value={projectId} onChange={(e) => { setProjectId(e.target.value); setDependsOn([]) }}>
                <option value="">None, live operations</option>
                {d.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            {projectTasks.length > 0 && (
              <fieldset className="field full" style={{ border: 0, padding: 0, margin: 0 }}>
                <span>Starts only after</span>
                {projectTasks.map((t) => (
                  <label key={t.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input type="checkbox" checked={dependsOn.includes(t.id)} onChange={(e) => setDependsOn(e.target.checked ? [...dependsOn, t.id] : dependsOn.filter((x) => x !== t.id))} />
                    {t.title}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        </details>
        <div className="field full">
          <span>Who</span>
          <PersonPicker departmentId={departmentId} zoneId={incident?.zoneId} value={assigneeId} onChange={setAssigneeId} />
        </div>
      </div>
    </Dialog>
  )
}

export function MessageDialog({ personId, incidentId, taskId, onClose }: { personId: string; incidentId?: string; taskId?: string; onClose: () => void }) {
  const d = useData()
  const run = useStore((s) => s.run)
  const [text, setText] = useState('')
  const p = lookup.person(d, personId)
  return (
    <Dialog title={`Message ${p?.name.split(' ')[0]}`} onClose={onClose} footer={
      <button className="btn primary" disabled={!text.trim()} onClick={async () => { await run(() => api.messages.send(personId, text, { incidentId, taskId }), 'Sent on WhatsApp'); onClose() }}>
        Send on WhatsApp
      </button>
    }>
      <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} rows={4} aria-label="Message" />
    </Dialog>
  )
}
