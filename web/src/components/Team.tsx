// The volunteers, for hundreds of people: find by name, see load, add, rename, switch on and off.
// They have no account: tickets go to them, and the bot knows them by their WhatsApp number.
import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { byLoad, isActive, matchesPerson, nextAssignee, plural } from '../lib'
import { closePanel, setFilters } from '../route'
import { addMember, changeMember, useStore } from '../store'
import { Avatar } from './bits'
import { Panel } from './Panel'

export function Team() {
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const [jid, setJid] = useState('')
  const [showOff, setShowOff] = useState(false)
  const next = useMemo(() => nextAssignee(members, tickets), [members, tickets])
  const found = useMemo(() => members.filter((m) => matchesPerson(m, q)).sort(byLoad), [members, q])
  const active = found.filter(isActive)
  const off = found.filter((m) => !isActive(m))
  const maxLoad = Math.max(3, ...members.map((m) => m.open_tickets))

  return (
    <Panel label="Voluntari" wide>
      <div className="sheet team">
        <h2 className="panel-title">Voluntari</h2>
        <p className="lead">
          {plural(members.filter(isActive).length, 'voluntar activ', 'voluntari activi')}
          {next && (
            <>
              {' '}
              · „Automat” dă următorul tichet lui <b className="accent-word">{next.name}</b>
            </>
          )}
        </p>

        <form
          className="add"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!name.trim()) return
            if (await addMember(name.trim(), jid.trim() || undefined)) (setName(''), setJid(''))
          }}
        >
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nume și prenume" aria-label="Nume" maxLength={100} />
          <input className="input" value={jid} onChange={(e) => setJid(e.target.value)} placeholder="Număr WhatsApp (opțional)" aria-label="Număr WhatsApp, opțional" />
          <button className="btn primary" disabled={!name.trim()}>
            Adaugă
          </button>
        </form>

        <label className="search team-search">
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Caută printre ${plural(members.length, 'voluntar', 'voluntari')}`} aria-label="Caută voluntari" />
        </label>

        <ul className="people">
          {active.map((m) => (
            <Person key={m.id} id={m.id} name={m.name} staffId={m.staff_id} load={m.open_tickets} max={maxLoad} active isNext={m.id === next?.id} />
          ))}
          {!found.length && <li className="empty">Niciun voluntar cu numele ăsta.</li>}
        </ul>
        {off.length > 0 && (
          <>
            <button className="textbtn fold-off" aria-expanded={showOff} onClick={() => setShowOff((v) => !v)}>
              {showOff ? 'Ascunde' : 'Arată'} inactivii ({off.length}): nu primesc tichete automat
            </button>
            {showOff && (
              <ul className="people off">
                {off.map((m) => (
                  <Person key={m.id} id={m.id} name={m.name} staffId={m.staff_id} load={m.open_tickets} max={maxLoad} active={false} isNext={false} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Panel>
  )
}

function Person({ id, name, staffId, load, max, active, isNext }: { id: number; name: string; staffId?: string | null; load: number; max: number; active: boolean; isNext: boolean }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(name)
  const save = () => {
    setEditing(false)
    if (v.trim() && v.trim() !== name) void changeMember(id, { name: v.trim() })
    else setV(name)
  }
  return (
    <li className={`person${active ? '' : ' inactive'}`}>
      <Avatar name={name} size={32} />
      <div className="pn">
        {editing ? (
          <input className="input" autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === 'Enter' ? save() : e.key === 'Escape' && (e.stopPropagation(), setV(name), setEditing(false)))} aria-label="Nume nou" />
        ) : (
          <button className="name-btn" onClick={() => setEditing(true)} title="Redenumește">
            {name}
            {isNext && <small className="accent-word"> · următorul la Automat</small>}
          </button>
        )}
        {!editing && staffId && (
          <small className="staff-id" title="Id-ul din Octa (data/people/staff.yaml)">
            {staffId}
          </small>
        )}
      </div>
      <button
        className="load-cell"
        onClick={() => {
          setFilters({ cine: String(id), f: '' })
          closePanel()
        }}
        title="Vezi tichetele lui pe board"
      >
        <span className="bar" aria-hidden="true">
          <i style={{ width: `${Math.min(100, (load / max) * 100)}%` }} />
        </span>
        <span className="num">{load}</span>
        <span className="sr-only">tichete deschise; vezi-le</span>
      </button>
      <label className="switch" title={active ? 'Primește tichete' : 'Nu primește tichete'}>
        <input type="checkbox" checked={active} onChange={(e) => void changeMember(id, { active: e.target.checked })} />
        <span aria-hidden="true" />
        <span className="sr-only">Activ</span>
      </label>
    </li>
  )
}
