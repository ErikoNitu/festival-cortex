// Labels: free tags across queues and projects (bug, sunet, acces). Many per ticket.
import { useState } from 'react'
import type { Label } from '../api'
import { plural } from '../lib'
import { closePanel, setFilters } from '../route'
import { createLabel, deleteLabel, renameLabel, useStore } from '../store'
import { Panel } from './Panel'

export function LabelsPanel() {
  const labels = useStore((s) => s.labels)
  const [name, setName] = useState('')
  return (
    <Panel label="Etichete">
      <div className="sheet team">
        <h2 className="panel-title">Etichete</h2>
        <p className="lead">Etichetele trec peste cozi și proiecte. Un tichet poate avea oricâte.</p>
        <form
          className="add add-2"
          onSubmit={async (e) => {
            e.preventDefault()
            if (name.trim() && (await createLabel(name.trim()))) setName('')
          }}
        >
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. bug, sunet, acces" maxLength={40} aria-label="Eticheta nouă" />
          <button className="btn primary" disabled={!name.trim()}>
            Creează
          </button>
        </form>
        {!labels.length && <p className="panel-note">Nicio etichetă încă.</p>}
        <ul className="people">
          {labels.map((l) => (
            <LabelRow key={l.id} l={l} />
          ))}
        </ul>
      </div>
    </Panel>
  )
}

function LabelRow({ l }: { l: Label }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(l.name)
  const save = async () => {
    setEditing(false)
    if (v.trim() && v.trim() !== l.name) {
      if (!(await renameLabel(l.id, v.trim()))) setV(l.name)
    } else setV(l.name)
  }
  return (
    <li className="person queue-row label-row">
      <div className="pn">
        {editing ? (
          <input className="input" autoFocus value={v} maxLength={40} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === 'Enter' ? void save() : e.key === 'Escape' && (e.stopPropagation(), setV(l.name), setEditing(false)))} aria-label="Numele nou" />
        ) : (
          <button className="name-btn" onClick={() => setEditing(true)} title="Redenumește">
            <span className="tag">{l.name}</span>
          </button>
        )}
      </div>
      <button
        className="textbtn"
        onClick={() => {
          setFilters({ eticheta: String(l.id), v: 'toate' })
          closePanel()
        }}
      >
        {plural(l.tickets, 'tichet', 'tichete')}
      </button>
      <button
        className="textbtn quiet"
        onClick={() => {
          if (confirm(`Șterg eticheta „${l.name}”? Dispare de pe ${plural(l.tickets, 'tichet', 'tichete')}.`)) void deleteLabel(l.id)
        }}
      >
        Șterge
      </button>
    </li>
  )
}
