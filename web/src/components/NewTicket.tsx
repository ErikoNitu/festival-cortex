import { useMemo, useState } from 'react'
import type { Priority } from '../api'
import { firstName, nextAssignee, PRIORITIES } from '../lib'
import { closePanel, openPanel } from '../route'
import { createTicket, toast, useStore } from '../store'
import { Pri } from './bits'
import { Panel } from './Panel'

export function NewTicket() {
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const goesTo = useMemo(() => nextAssignee(members, tickets), [members, tickets])
  const categories = useMemo(() => [...new Set(tickets.map((x) => x.category.toLowerCase()).filter(Boolean))].sort(), [tickets])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    const t = await createTicket({ title: title.trim(), description: description.trim(), priority, category: category.trim().toLowerCase() })
    setBusy(false)
    if (!t) return
    toast(`#${t.id} creat${t.assignee_name ? `, merge la ${firstName(t.assignee_name)}` : ', fără om deocamdată'}`, {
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
        <label className="field">
          <span className="label">Categorie</span>
          <input className="input" list="new-cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="ex. tehnic, logistică, acces" />
          <datalist id="new-cats">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <p className="goes-to">
          {goesTo ? (
            <>
              Merge automat la <b>{goesTo.name}</b>, cel mai liber acum ({goesTo.open_tickets} deschise). Îl poți da altcuiva după.
            </>
          ) : (
            <>Nu e nimeni activ în echipă, așa că va rămâne fără om. Adaugă oameni din Echipa.</>
          )}
        </p>
        <div className="form-act">
          <button className="btn primary" type="submit" disabled={!title.trim() || busy} aria-busy={busy}>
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
