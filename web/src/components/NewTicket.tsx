import { useMemo, useState } from 'react'
import type { Priority } from '../api'
import { firstName, nextAssignee, PRIORITIES } from '../lib'
import { closePanel, openPanel, useRoute } from '../route'
import { createTicket, toast, useStore } from '../store'
import { Avatar, Pri } from './bits'
import { Panel } from './Panel'
import { PersonPicker } from './PersonPicker'

type Who = { kind: 'auto' } | { kind: 'nobody' } | { kind: 'member'; id: number }

export function NewTicket() {
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const queues = useStore((s) => s.queues)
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
  const [who, setWho] = useState<Who>({ kind: 'auto' })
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
    })
    setBusy(false)
    if (!t) return
    toast(`#${t.id} creat în ${t.queue_name}${t.assignee_name ? `, la ${firstName(t.assignee_name)}` : ', fără om deocamdată'}`, {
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
