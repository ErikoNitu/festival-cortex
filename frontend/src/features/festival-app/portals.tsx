import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useApp } from '../../state/app'
import type { ItemStatus, Portal, PortalItem } from '../../api'
import { hhmm } from './FestivalApp'

// Portals for artists, partners and suppliers (DESIGN.md 2.1, "Portals"): the same exhibition walls
// as the fan's modules. A checklist row says what it is, its state in a word, and what is happening
// with it; anything with a place can point the sign's arrow there. A request becomes a task for the
// right team in the console and comes back to the sign as a sticker.

function Wall({ sub, title, children }: { sub: string; title: string; children: ReactNode }) {
  return (
    <section className="fa-mod">
      <div className="fa-where">
        <small>{sub}</small>
        <h1 className="fa-place">
          <span>{title}</span>
        </h1>
      </div>
      <div className="fa-mod-body">{children}</div>
    </section>
  )
}

function usePortal(): Portal | undefined {
  return useApp((s) => s.guide?.portal)
}

const STATUS_WORD: Record<ItemStatus, string> = { ready: 'Ready', on_it: 'On it', missing: 'Missing', waiting: 'Waiting' }

function Readiness({ ready, total, what }: { ready: number; total: number; what: string }) {
  return (
    <div className="fa-ready" role="img" aria-label={`${ready} of ${total} ${what} ready`}>
      <span className="fa-big-num">
        {ready}/{total}
      </span>
      <div>
        <b>{ready === total ? `All ${what} ready` : `${total - ready} ${what} not ready yet`}</b>
        <i style={{ width: `${(ready / total) * 100}%` }} />
      </div>
    </div>
  )
}

function Checklist({ items }: { items: PortalItem[] }) {
  const { pointAt } = useApp()
  const nav = useNavigate()
  const places = useApp((s) => s.home?.places ?? [])
  return (
    <ul className="fa-check">
      {items.map((it) => {
        const place = places.find((p) => p.id === it.placeId)
        return (
          <li key={it.id} className={it.status}>
            <span className="fa-chip">{STATUS_WORD[it.status]}</span>
            <div>
              <b>{it.label}</b>
              {it.progress && (
                <span className="fa-progress" role="img" aria-label={`${it.progress[0]} of ${it.progress[1]}`}>
                  <i style={{ width: `${Math.min(100, (it.progress[0] / it.progress[1]) * 100)}%` }} />
                  <small>
                    {it.progress[0].toLocaleString('en-GB')} of {it.progress[1].toLocaleString('en-GB')}
                  </small>
                </span>
              )}
              {it.note && <span>{it.note}</span>}
            </div>
            {/* Only what still needs something gets a way to it; ready rows stay quiet. */}
            {place && it.status !== 'ready' && (
              <button
                className="fa-where-btn"
                aria-label={`Point the arrow at ${place.name}`}
                onClick={() => {
                  pointAt(place.id, place.name)
                  nav('/')
                }}
              >
                Where
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Timeline({ portal }: { portal: Portal }) {
  const places = useApp((s) => s.home?.places ?? [])
  const now = Date.now()
  const nowAt = portal.timeline.findIndex((m) => m.at > now)
  return (
    <ol className="fa-list">
      {portal.timeline.map((m, i) => (
        <li key={m.id} className={m.done ? 'past' : ''}>
          {i === nowAt && (
            <div className="fa-now" aria-label={`Now, ${hhmm(now)}`}>
              <span>now</span>
            </div>
          )}
          <span className="fa-time">{hhmm(m.at)}</span>
          <div>
            <b>{m.label}</b>
            <span>
              {places.find((p) => p.id === m.placeId)?.name}
              {m.done ? ' · done' : ''}
            </span>
            {m.note && <span>{m.note}</span>}
          </div>
        </li>
      ))}
    </ol>
  )
}

// ---------- day sheet / today / deliveries ----------

export function DayPage() {
  const portal = usePortal()
  if (!portal) return null
  const title = portal.role === 'artist' ? 'Day sheet' : portal.role === 'partner' ? 'Today' : 'Deliveries'
  const sub = portal.role === 'artist' ? 'Luna Vega · times in festival time' : portal.role === 'partner' ? 'Wave Energy activation' : 'Frost Logistics · ice'
  return (
    <Wall sub={sub} title={title}>
      {portal.readiness && <Readiness {...portal.readiness} what={portal.role === 'artist' ? 'rider items' : 'checks'} />}
      <Timeline portal={portal} />
      {portal.role === 'supplier' && <Checklist items={portal.sections.find((s) => s.id === 'load')?.items ?? []} />}
    </Wall>
  )
}

// ---------- rider / activation / deliverables / access ----------

export function SectionsPage({ ids, sub, title }: { ids: string[]; sub: string; title: string }) {
  const portal = usePortal()
  if (!portal) return null
  return (
    <Wall sub={sub} title={title}>
      {portal.sections
        .filter((s) => ids.includes(s.id))
        .map((s) => (
          <div key={s.id}>
            <h2 className="fa-h2">{s.title}</h2>
            <Checklist items={s.items} />
          </div>
        ))}
      {ids.includes('deliv') && portal.sla && (
        <>
          <h2 className="fa-h2">Service levels</h2>
          <ul className="fa-check">
            {portal.sla.map((x) => (
              <li key={x.label} className={x.met ? 'ready' : 'missing'}>
                <span className="fa-chip">{x.met ? 'Met' : 'At risk'}</span>
                <div>
                  <b>{x.label}</b>
                  <span>{x.result}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Wall>
  )
}

// ---------- requests ----------

export function RequestsPage() {
  const portal = usePortal()
  const { request, asking } = useApp()
  const nav = useNavigate()
  const [kind, setKind] = useState('')
  const [detail, setDetail] = useState('')
  if (!portal) return null
  return (
    <Wall sub="To the festival's teams" title="Requests">
      <form
        className="fa-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!kind || !detail.trim()) return
          void request(kind, detail).then(() => nav('/'))
        }}
      >
        <h2 className="fa-h2">Ask for something</h2>
        <div className="fa-chips" role="group" aria-label="What is it about?">
          {portal.requestKinds.map((k) => (
            <button type="button" key={k.id} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
              {k.label}
            </button>
          ))}
        </div>
        <label>
          What do you need?
          <input value={detail} onChange={(e) => setDetail(e.target.value)} placeholder={portal.role === 'artist' ? '12 towels in the dressing room before soundcheck' : portal.role === 'partner' ? 'A second power socket at the booth' : 'Can I come 30 minutes later?'} required />
        </label>
        <button className="fa-pill" type="submit" disabled={asking || !kind || !detail.trim()} aria-busy={asking}>
          Send to the team
        </button>
      </form>
      <h2 className="fa-h2">Your requests</h2>
      <ol className="fa-list">
        {portal.requests.map((r) => (
          <li key={r.id}>
            <span className="fa-time">{hhmm(r.at)}</span>
            <div>
              <b>{r.title}</b>
              <span>
                {r.team} · {r.code}
              </span>
            </div>
            <span className={`fa-status${r.status.done ? ' done' : ''}`}>{r.status.text}</span>
          </li>
        ))}
        {!portal.requests.length && <li className="fa-empty">Nothing asked for yet.</li>}
      </ol>
    </Wall>
  )
}

// ---------- team and access / badges ----------

export function PeoplePage() {
  const portal = usePortal()
  const { addPerson } = useApp()
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [busy, setBusy] = useState(false)
  if (!portal?.people) return null
  const artist = portal.role === 'artist'
  return (
    <Wall sub={artist ? 'Wristbands for your team' : 'Badges for your staff'} title={artist ? 'Team and access' : 'Badges'}>
      <ol className="fa-list">
        {portal.people.map((p) => (
          <li key={p.name}>
            <span className="fa-kind">{p.status === 'issued' ? 'Issued' : 'Asked'}</span>
            <div>
              <b>{p.name}</b>
              <span>
                {p.role} · {p.access}
              </span>
            </div>
          </li>
        ))}
      </ol>
      <form
        className="fa-form fa-gap"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          setBusy(true)
          void addPerson(name, role).finally(() => {
            setBusy(false)
            setName('')
            setRole('')
          })
        }}
      >
        <h2 className="fa-h2">Add a person</h2>
        <label>
          Name, as on their ID
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label>
          What they do
          <input value={role} onChange={(e) => setRole(e.target.value)} placeholder={artist ? 'Photographer' : 'Booth staff'} />
        </label>
        <button className="fa-pill" type="submit" disabled={busy || !name.trim()} aria-busy={busy}>
          Ask for a {artist ? 'wristband' : 'badge'}
        </button>
        <p className="fa-hint">Security and Access check it; you see it here as Issued, and they collect it with ID.</p>
      </form>
    </Wall>
  )
}

// ---------- partner report ----------

export function ReportPage() {
  const portal = usePortal()
  if (!portal?.report) return null
  return (
    <Wall sub="Live, estimates" title="Report">
      <ul className="fa-stats">
        {portal.report.map((r) => (
          <li key={r.label}>
            <span className="fa-big-num">{r.value}</span>
            <span>{r.label}</span>
          </li>
        ))}
      </ul>
      <p className="fa-hint">The full report, with deliverables, service levels and visitors per hour, arrives the day after the festival.</p>
    </Wall>
  )
}

// ---------- supplier messages ----------

export function MessagesPage() {
  const portal = usePortal()
  const { message } = useApp()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  if (!portal?.thread) return null
  return (
    <Wall sub="Facilities & Cleaning · they read it on WhatsApp" title="Messages">
      <ol className="fa-thread" aria-live="polite">
        {portal.thread.map((m) => (
          <li key={m.at} className={m.mine ? 'mine' : ''}>
            <small>
              {m.mine ? 'You' : m.name}, {hhmm(m.at)}
            </small>
            <p>{m.text}</p>
          </li>
        ))}
      </ol>
      <form
        className="fa-form fa-gap"
        onSubmit={(e) => {
          e.preventDefault()
          if (!text.trim()) return
          setBusy(true)
          void message(text).finally(() => {
            setBusy(false)
            setText('')
          })
        }}
      >
        <label>
          Write to the team
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="I am at the gate, 5 minutes early" required />
        </label>
        <button className="fa-pill" type="submit" disabled={busy || !text.trim()} aria-busy={busy}>
          Send
        </button>
      </form>
    </Wall>
  )
}
