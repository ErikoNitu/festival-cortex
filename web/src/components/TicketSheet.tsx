import { ChevronDown, ChevronUp } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Priority, Status, Ticket } from '../api'
import { ackPhrase, ago, clock, firstName, nextAssignee, PRIORITIES, STATUS_LABEL } from '../lib'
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
  const members = useStore((s) => s.members)
  const queues = useStore((s) => s.queues)
  const tickets = useStore((s) => s.tickets)
  const [picking, setPicking] = useState(false)
  const suggestion = useMemo(() => nextAssignee(members.filter((m) => m.id !== t.assignee_id), tickets), [members, tickets, t.assignee_id])
  const categories = useMemo(() => [...new Set(tickets.map((x) => x.category.toLowerCase()).filter(Boolean))].sort(), [tickets])

  const setStatus = (s: Status) => s !== t.status && void changeTicket(t.id, { status: s }, { undo: advanceLabel(t, s) })
  const setPriority = (p: Priority) => p !== t.priority && void changeTicket(t.id, { priority: p })
  const assign = (id: number | null, msg: string) => void changeTicket(t.id, { assignee_id: id }, { undo: msg })
  const inTriage = queues.find((q) => q.id === t.queue_id)?.kind === 'intake' && t.status !== 'done'
  const nextAction: { label: string; to: Status } = t.status === 'todo' ? { label: 'Încep', to: 'in_progress' } : t.status === 'in_progress' ? { label: 'Gata', to: 'done' } : { label: 'Redeschid', to: 'todo' }

  return (
    <div className={`sheet${t.priority === 'urgent' && t.status !== 'done' ? ' urgent' : ''}`}>
      <div className="sheet-top">
        <span className="big-no num">#{t.id}</span>
        <Flap status={t.status} />
      </div>
      <EditableTitle t={t} />

      {inTriage ? (
        <Triage t={t} />
      ) : (
        <div className="sheet-act">
          <button className="btn primary" onClick={() => setStatus(nextAction.to)}>
            {nextAction.label}
          </button>
          {t.status === 'in_progress' && (
            <button className="textbtn back" onClick={() => setStatus('todo')}>
              Înapoi la {STATUS_LABEL.todo}
            </button>
          )}
        </div>
      )}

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
                  <span>
                    {t.assignee_name}
                    {ackPhrase(t) ? <small className="ack"> · {ackPhrase(t)}, {clock(t.ack_at!)}</small> : t.task_id && t.status !== 'done' ? <small className="muted"> · așteaptă confirmarea pe WhatsApp</small> : null}
                  </span>
                </>
              ) : (
                <Nobody />
              )}
              <button className="textbtn" onClick={() => setPicking(true)}>
                {t.assignee_name ? 'Dă-l altcuiva' : 'Dă-l cuiva'}
              </button>
              {!t.assignee_id && suggestion && !inTriage && (
                <button className="textbtn" onClick={() => assign(suggestion.id, `#${t.id} e acum al lui ${firstName(suggestion.name)}`)}>
                  Cel mai liber: {firstName(suggestion.name)} ({suggestion.open_tickets})
                </button>
              )}
            </div>
          )}
        </dd>

        {!inTriage && (
          <>
        <dt>
          <label htmlFor="queue">Coadă</label>
        </dt>
        <dd>
          <select
            id="queue"
            className="input select-input"
            value={t.queue_id}
            onChange={(e) => {
              const q = queues.find((x) => x.id === Number(e.target.value))
              if (q) void changeTicket(t.id, { queue_id: q.id }, { undo: `#${t.id} e acum în ${q.name}` })
            }}
          >
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {q.kind === 'intake' ? `${q.name} (de triat)` : q.name}
              </option>
            ))}
          </select>
        </dd>
          </>
        )}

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


/**
 * A ticket from the WhatsApp group lands, unassigned, in the intake queue. Triage is the one thing to
 * do with it: choose the queue and who gets it, then send it on, in one step.
 */
function Triage({ t }: { t: Ticket }) {
  const queues = useStore((s) => s.queues)
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const targets = queues.filter((q) => q.kind !== 'intake')
  const [queueId, setQueueId] = useState<number | undefined>(() => (targets.find((q) => q.name === 'General') ?? targets[0])?.id)
  const suggestion = useMemo(() => nextAssignee(members, tickets), [members, tickets])
  const [give, setGive] = useState(!t.assignee_id && Boolean(suggestion))
  const target = targets.find((q) => q.id === queueId)
  if (!targets.length) return <p className="triage-note">Nu există încă altă coadă în afară de WhatsApp. Creează una din Cozi.</p>
  return (
    <div className="triage">
      <p className="triage-note">
        <WhatsApp /> Venit din grup și încă netriat. Alege coada potrivită{t.assignee_id ? '' : ' și cine se ocupă'}.
      </p>
      <div className="triage-row">
        <label className="sr-only" htmlFor="triage-q">
          Coada
        </label>
        <select id="triage-q" className="input select-input" value={queueId} onChange={(e) => setQueueId(Number(e.target.value))}>
          {targets.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name}
            </option>
          ))}
        </select>
        {!t.assignee_id && suggestion && (
          <label className="check">
            <input type="checkbox" checked={give} onChange={(e) => setGive(e.target.checked)} />
            și dă-l lui {firstName(suggestion.name)} <span className="muted">(cel mai liber, {suggestion.open_tickets})</span>
          </label>
        )}
      </div>
      <button
        className="btn primary"
        disabled={!target}
        onClick={() => {
          if (!target) return
          const assignee = give && suggestion && !t.assignee_id ? suggestion : undefined
          void changeTicket(t.id, { queue_id: target.id, ...(assignee ? { assignee_id: assignee.id } : {}) }, { undo: `#${t.id} e în ${target.name}${assignee ? `, la ${firstName(assignee.name)}` : ''}` })
        }}
      >
        Mută în {target?.name ?? '…'}
      </button>
    </div>
  )
}
