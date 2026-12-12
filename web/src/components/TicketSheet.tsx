import { ChevronDown, ChevronUp } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Priority, Status, Ticket } from '../api'
import { ago, clock, firstName, nextAssignee, PRIORITIES, STATUS_LABEL } from '../lib'
import { swapPanel } from '../route'
import { advanceLabel, changeTicket, useStore } from '../store'
import { Avatar, Flap, Nobody, Pri, useNow, WhatsApp } from './bits'
import { Panel } from './Panel'
import { PersonPicker } from './PersonPicker'

/** One ticket, big (the part kept from direction C): what it is, who has it, the next step. */
export function TicketSheet({ id, order }: { id: number; order: number[] }) {
  const t = useStore((s) => s.tickets.find((x) => x.id === id))
  const loaded = useStore((s) => s.loaded)
  const i = order.indexOf(id)
  const prev = i > 0 ? order[i - 1] : undefined
  const next = i >= 0 && i < order.length - 1 ? order[i + 1] : undefined
  const nav = (
    <div className="pager">
      <button className="icon-btn" disabled={prev === undefined} onClick={() => prev && swapPanel(`t${prev}`)} aria-label="Tichetul de deasupra (K)" title="Tichetul de deasupra (K)">
        <ChevronUp size={18} strokeWidth={1.75} />
      </button>
      <button className="icon-btn" disabled={next === undefined} onClick={() => next && swapPanel(`t${next}`)} aria-label="Tichetul de dedesubt (J)" title="Tichetul de dedesubt (J)">
        <ChevronDown size={18} strokeWidth={1.75} />
      </button>
    </div>
  )
  return (
    <Panel label={t ? `Tichetul #${t.id}` : 'Tichet'} actions={nav}>
      {t ? <Body key={t.id} t={t} /> : loaded ? <Missing id={id} /> : <p className="panel-note">Se încarcă…</p>}
    </Panel>
  )
}

function Missing({ id }: { id: number }) {
  return (
    <div className="sheet">
      <p className="big-no num">#{id}</p>
      <p className="panel-note">Tichetul ăsta nu există. Poate numărul e greșit, sau baza de date a fost golită.</p>
    </div>
  )
}

function Body({ t }: { t: Ticket }) {
  const now = useNow()
  const me = useStore((s) => s.me)
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const [picking, setPicking] = useState(false)
  const suggestion = useMemo(() => nextAssignee(members.filter((m) => m.id !== t.assignee_id), tickets), [members, tickets, t.assignee_id])
  const categories = useMemo(() => [...new Set(tickets.map((x) => x.category.toLowerCase()).filter(Boolean))].sort(), [tickets])

  const setStatus = (s: Status) => s !== t.status && void changeTicket(t.id, { status: s }, { undo: advanceLabel(t, s) })
  const setPriority = (p: Priority) => p !== t.priority && void changeTicket(t.id, { priority: p })
  const assign = (id: number | null, msg: string) => void changeTicket(t.id, { assignee_id: id }, { undo: msg })
  const nextAction: { label: string; to: Status } = t.status === 'todo' ? { label: 'Încep', to: 'in_progress' } : t.status === 'in_progress' ? { label: 'Gata', to: 'done' } : { label: 'Redeschid', to: 'todo' }

  return (
    <div className={`sheet${t.priority === 'urgent' && t.status !== 'done' ? ' urgent' : ''}`}>
      <div className="sheet-top">
        <span className="big-no num">#{t.id}</span>
        <Flap status={t.status} />
      </div>
      <EditableTitle t={t} />

      <div className="sheet-act">
        <button className="btn primary" onClick={() => setStatus(nextAction.to)}>
          {nextAction.label}
        </button>
        {t.status === 'in_progress' && (
          <button className="textbtn back" onClick={() => setStatus('todo')}>
            Înapoi la {STATUS_LABEL.todo}
          </button>
        )}
        {!t.assignee_id && me && t.status !== 'done' && (
          <button className="btn" onClick={() => assign(me, `L-ai luat pe #${t.id}`)}>
            Iau eu
          </button>
        )}
      </div>

      <dl className="facts">
        <dt>Cine îl are</dt>
        <dd>
          {picking ? (
            <PersonPicker
              label="Dă tichetul cuiva"
              allowNobody="Nimeni (îl las liber)"
              current={t.assignee_id}
              includeInactive={false}
              onPick={(p) => {
                setPicking(false)
                if (p.kind === 'nobody') assign(null, `#${t.id} nu mai e al nimănui`)
                else if (p.id !== t.assignee_id) assign(p.id, `#${t.id} e acum al lui ${firstName(members.find((m) => m.id === p.id)?.name ?? '')}`)
              }}
              onCancel={() => setPicking(false)}
            />
          ) : (
            <div className="assignee">
              {t.assignee_name ? (
                <>
                  <Avatar name={t.assignee_name} size={32} />
                  <span>{t.assignee_name}</span>
                </>
              ) : (
                <Nobody />
              )}
              <button className="textbtn" onClick={() => setPicking(true)}>
                {t.assignee_name ? 'Dă-l altcuiva' : 'Dă-l cuiva'}
              </button>
              {!t.assignee_id && suggestion && (
                <button className="textbtn" onClick={() => assign(suggestion.id, `#${t.id} e acum al lui ${firstName(suggestion.name)}`)}>
                  Cel mai liber: {firstName(suggestion.name)} ({suggestion.open_tickets})
                </button>
              )}
            </div>
          )}
        </dd>

        <dt id="lbl-pri">Prioritate</dt>
        <dd>
          <div className="seg pri-seg" role="radiogroup" aria-labelledby="lbl-pri">
            {PRIORITIES.map((p) => (
              <button key={p} role="radio" aria-checked={t.priority === p} onClick={() => setPriority(p)}>
                {p === 'urgent' ? 'Urgentă' : <Pri p={p} withLabel />}
              </button>
            ))}
          </div>
        </dd>

        <dt>
          <label htmlFor="cat">Categorie</label>
        </dt>
        <dd>
          <InlineText id="cat" value={t.category} placeholder="fără categorie" list="cats" onSave={(v) => void changeTicket(t.id, { category: v.trim().toLowerCase() })} />
          <datalist id="cats">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </dd>

        <dt>A venit</dt>
        <dd className="came">
          {t.source === 'whatsapp' ? (
            <span className="wa">
              <WhatsApp /> din grup, de la {t.reporter_name || 'cineva'}
            </span>
          ) : (
            <span>creat pe board</span>
          )}
          , {clock(t.created_at)} · {ago(t.created_at, now)}
          {t.updated_at !== t.created_at && <span className="muted"> · schimbat {ago(t.updated_at, now)}</span>}
        </dd>
      </dl>

      <div className="desc-block">
        <label htmlFor="desc" className="label">
          Detalii
        </label>
        <InlineText id="desc" multiline value={t.description === t.title ? '' : t.description} placeholder="Ce trebuie făcut, unde, până când" onSave={(v) => void changeTicket(t.id, { description: v })} />
      </div>
    </div>
  )
}

function EditableTitle({ t }: { t: Ticket }) {
  return <InlineText id="title" className="sheet-title" multiline value={t.title} required onSave={(v) => void changeTicket(t.id, { title: v.trim() })} aria-label="Titlu" />
}

/** Edits in place and saves when you leave the field (Enter for one-liners); Esc puts it back. */
function InlineText({ id, value, onSave, multiline, placeholder, list, className, required, ...rest }: { id: string; value: string; onSave: (v: string) => void; multiline?: boolean; placeholder?: string; list?: string; className?: string; required?: boolean; 'aria-label'?: string }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => {
    if (required && !v.trim()) return setV(value)
    if (v !== value) onSave(v)
  }
  const common = {
    id,
    value: v,
    placeholder,
    className: `inline ${className ?? ''}`,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV(e.target.value),
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setV(value)
        ;(e.target as HTMLElement).blur()
      }
      if (e.key === 'Enter' && (!multiline || id === 'title')) {
        e.preventDefault()
        ;(e.target as HTMLElement).blur()
      }
    },
    ...rest,
  }
  return multiline ? <textarea rows={id === 'title' ? 1 : 4} {...common} /> : <input list={list} {...common} />
}

