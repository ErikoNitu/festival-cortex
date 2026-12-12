import { MapPin } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Priority } from '../api'
import { firstName, nextAssignee, PRIORITIES } from '../lib'
import { closePanel, openPanel, useRoute } from '../route'
import { createTicket, toast, useStore } from '../store'
import { Avatar, Labels, Pri } from './bits'
import { LabelPicker } from './LabelPicker'
import { Panel } from './Panel'
import { PersonPicker } from './PersonPicker'
import { pickZoneOnMap, useZones } from '../zones'

type Who = { kind: 'auto' } | { kind: 'nobody' } | { kind: 'member'; id: number }

export function NewTicket() {
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const queues = useStore((s) => s.queues)
  const projects = useStore((s) => s.projects)
  const allLabels = useStore((s) => s.labels)
  const { filters } = useRoute()
  const targets = queues.filter((q) => q.kind !== 'intake')
  // The queue you are looking at, unless it is the WhatsApp intake (new tickets from here go somewhere real).
  const [queueId, setQueueId] = useState<number | undefined>(
    () => targets.find((q) => String(q.id) === filters.coada)?.id ?? (targets.find((q) => q.name === 'General') ?? targets[0])?.id,
  )
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [category, setCategory] = useState('')
  const [zone, setZone] = useState('')
  const zones = useZones()
  const [who, setWho] = useState<Who>({ kind: 'auto' })
  // From the Backlog view a new ticket goes to the backlog; from a project filter, into that project.
  const [status, setStatus] = useState<'todo' | 'backlog'>(filters.v === 'backlog' ? 'backlog' : 'todo')
  const [projectId, setProjectId] = useState<number | null>(() => projects.find((x) => String(x.id) === filters.proiect)?.id ?? null)
  const [labelIds, setLabelIds] = useState<number[]>(() => allLabels.filter((l) => String(l.id) === filters.eticheta).map((l) => l.id))
  const [pickingLabels, setPickingLabels] = useState(false)
  const [due, setDue] = useState('')
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const auto = useMemo(() => nextAssignee(members, tickets), [members, tickets])
  const chosen = who.kind === 'member' ? members.find((m) => m.id === who.id) : undefined
  const categories = useMemo(() => [...new Set(tickets.map((x) => x.category.toLowerCase()).filter(Boolean))].sort(), [tickets])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || busy || !queueId) return
    setBusy(true)
    const t = await createTicket({
      title: title.trim(),
      description: description.trim(),
      priority,
      category: category.trim().toLowerCase(),
      queue_id: queueId,
      assignee_id: who.kind === 'auto' ? 'auto' : who.kind === 'nobody' ? null : who.id,
      status,
      project_id: projectId,
      label_ids: labelIds,
      due_date: due || null,
      zone: zone || null,
    })
    setBusy(false)
    if (!t) return
    toast(`${t.key} creat în ${t.queue_name}${t.assignee_name ? `, la ${firstName(t.assignee_name)}` : ', fără om deocamdată'}`, {
      action: { label: 'Deschide', run: () => openPanel(`t${t.id}`) },
    })
    closePanel()
  }

  return (
    <Panel label="Tichet nou">
      <form className="sheet form" onSubmit={submit}>
        <h2 className="panel-title">Tichet nou</h2>
        <label className="field">
          <span className="label">Ce trebuie făcut</span>
          <input className="input big" autoFocus required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex. Generator de rezervă la food court" />
        </label>
        <label className="field">
          <span className="label">Detalii</span>
          <textarea className="input" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Unde, până când, cu cine să vorbească" />
        </label>
        <div className="form-2">
          <label className="field">
            <span className="label">Coadă</span>
            <select className="input select-input" value={queueId} onChange={(e) => setQueueId(Number(e.target.value))} required>
              {targets.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <label className="label" htmlFor="new-zone">
              Zonă
            </label>
            <div className="zone-row">
              <select id="new-zone" className="input select-input" value={zone} onChange={(e) => setZone(e.target.value)}>
                <option value="">Ghicită din text</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
              <button type="button" className="btn" onClick={() => pickZoneOnMap(setZone)}>
                <MapPin size={14} aria-hidden="true" /> Alege pe hartă
              </button>
            </div>
          </div>
          <label className="field">
            <span className="label">Categorie</span>
            <input className="input" list="new-cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="ex. tehnic, logistică" />
            <datalist id="new-cats">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
        <div className="form-2">
          <label className="field">
            <span className="label">Proiect</span>
            <select className="input select-input" value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Fără proiect</option>
              {projects
                .filter((x) => x.status !== 'done')
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Termen</span>
            <input className="input date-input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
        </div>
        <div className="field">
          <span className="label" id="nl">
            Etichete
          </span>
          {pickingLabels ? (
            <LabelPicker selected={labelIds} onChange={setLabelIds} onClose={() => setPickingLabels(false)} />
          ) : (
            <div className="labels-line" aria-labelledby="nl">
              <Labels labels={allLabels.filter((l) => labelIds.includes(l.id))} />
              <button type="button" className="textbtn" onClick={() => setPickingLabels(true)}>
                {labelIds.length ? 'Schimbă' : 'Adaugă etichete'}
              </button>
            </div>
          )}
        </div>
        <div className="field">
          <span className="label" id="ns">
            Când
          </span>
          <div className="seg" role="radiogroup" aria-labelledby="ns">
            <button type="button" role="radio" aria-checked={status === 'todo'} onClick={() => setStatus('todo')}>
              De făcut acum
            </button>
            <button type="button" role="radio" aria-checked={status === 'backlog'} onClick={() => setStatus('backlog')}>
              Backlog (mai târziu)
            </button>
          </div>
        </div>
        <div className="field">
          <span className="label" id="np">
            Prioritate
          </span>
          <div className="seg pri-seg" role="radiogroup" aria-labelledby="np">
            {PRIORITIES.map((p) => (
              <button type="button" key={p} role="radio" aria-checked={priority === p} onClick={() => setPriority(p)}>
                {p === 'urgent' ? 'Urgentă' : <Pri p={p} withLabel />}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="label" id="nw">
            Cine se ocupă
          </span>
          <div className="seg" role="radiogroup" aria-labelledby="nw">
            <button type="button" role="radio" aria-checked={who.kind === 'auto'} onClick={() => (setWho({ kind: 'auto' }), setPicking(false))} disabled={!auto}>
              Automat{auto ? `: ${firstName(auto.name)}` : ''}
            </button>
            <button type="button" role="radio" aria-checked={who.kind === 'member'} onClick={() => setPicking(true)}>
              {chosen ? chosen.name : 'Aleg eu'}
            </button>
            <button type="button" role="radio" aria-checked={who.kind === 'nobody'} onClick={() => (setWho({ kind: 'nobody' }), setPicking(false))}>
              Nimeni încă
            </button>
          </div>
          {picking && (
            <PersonPicker
              label="Cine se ocupă"
              includeInactive={false}
              current={chosen?.id}
              onPick={(p) => {
                setWho(p.kind === 'member' ? { kind: 'member', id: p.id } : { kind: 'nobody' })
                setPicking(false)
              }}
              onCancel={() => setPicking(false)}
            />
          )}
          <p className="hint">
            {who.kind === 'auto' && auto && (
              <>
                <Avatar name={auto.name} size={22} /> {auto.name} e cel mai liber acum ({auto.open_tickets} deschise).
              </>
            )}
            {who.kind === 'auto' && !auto && <>Nu e niciun voluntar activ, așa că va rămâne fără om. Adaugă voluntari din Voluntari.</>}
            {who.kind === 'nobody' && <>Rămâne fără om; apare la „fără om” până îl dă cineva.</>}
          </p>
        </div>
        <div className="form-act">
          <button className="btn primary" type="submit" disabled={!title.trim() || busy || !queueId} aria-busy={busy}>
            Creează tichetul
          </button>
          <button className="btn" type="button" onClick={closePanel}>
            Renunț
          </button>
        </div>
      </form>
    </Panel>
  )
}
