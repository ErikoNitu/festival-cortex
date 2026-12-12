// Queues: where tickets live (Tehnic, Logistică…). WhatsApp is the intake: tickets from the group
// land there, unassigned, until a manager triages them.
import { useState } from 'react'
import { plural } from '../lib'
import { closePanel, setFilters } from '../route'
import { createQueue, renameQueue, setQueueKey, useStore } from '../store'
import { WhatsApp } from './bits'
import { Panel } from './Panel'

export function Queues() {
  const queues = useStore((s) => s.queues)
  const [name, setName] = useState('')
  const sorted = [...queues].sort((a, b) => (a.kind === 'intake' ? -1 : b.kind === 'intake' ? 1 : a.name.localeCompare(b.name, 'ro')))
  return (
    <Panel label="Cozi">
      <div className="sheet team">
        <h2 className="panel-title">Cozi</h2>
        <p className="lead">Tichetele din grup intră în WhatsApp și de acolo le muți în coada potrivită. Codul cozii apare în fața numărului tichetului (GEN-12).</p>
        <form
          className="add add-2"
          onSubmit={async (e) => {
            e.preventDefault()
            if (name.trim() && (await createQueue(name.trim()))) setName('')
          }}
        >
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Numele cozii, ex. Logistică" maxLength={60} aria-label="Numele cozii noi" />
          <button className="btn primary" disabled={!name.trim()}>
            Creează
          </button>
        </form>
        <ul className="people">
          {sorted.map((q) => (
            <QueueRow key={q.id} id={q.id} name={q.name} code={q.key} intake={q.kind === 'intake'} open={q.open_tickets} />
          ))}
        </ul>
      </div>
    </Panel>
  )
}

function QueueRow({ id, name, code, intake, open }: { id: number; name: string; code: string; intake: boolean; open: number }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(name)
  const [editingKey, setEditingKey] = useState(false)
  const [k, setK] = useState(code)
  const saveKey = async () => {
    setEditingKey(false)
    const next = k.trim().toUpperCase()
    if (next && next !== code) {
      if (!(await setQueueKey(id, next))) setK(code)
    } else setK(code)
  }
  const save = async () => {
    setEditing(false)
    if (v.trim() && v.trim() !== name) {
      if (!(await renameQueue(id, v.trim()))) setV(name)
    } else setV(name)
  }
  return (
    <li className="person queue-row">
      <div className="pn">
        {editing ? (
          <input className="input" autoFocus value={v} maxLength={60} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === 'Enter' ? void save() : e.key === 'Escape' && (e.stopPropagation(), setV(name), setEditing(false)))} aria-label="Numele nou" />
        ) : (
          <button className="name-btn" onClick={() => setEditing(true)} title="Redenumește">
            {intake && <WhatsApp />} {name}
            {intake && <small> · aici intră tichetele din grup</small>}
          </button>
        )}
      </div>
      {editingKey ? (
        <input
          className="input key-input"
          autoFocus
          value={k}
          maxLength={6}
          onChange={(e) => setK(e.target.value.toUpperCase())}
          onBlur={saveKey}
          onKeyDown={(e) => (e.key === 'Enter' ? void saveKey() : e.key === 'Escape' && (e.stopPropagation(), setK(code), setEditingKey(false)))}
          aria-label={`Codul cozii ${name}`}
        />
      ) : (
        <button className="key-btn num" onClick={() => setEditingKey(true)} title="Schimbă codul (schimbă codurile tuturor tichetelor din coadă)">
          {code}
        </button>
      )}
      <button
        className="textbtn"
        onClick={() => {
          setFilters({ coada: String(id), f: '' })
          closePanel()
        }}
      >
        {plural(open, 'deschis', 'deschise')}
      </button>
    </li>
  )
}
