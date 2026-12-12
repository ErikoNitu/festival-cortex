import { ChevronDown, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Section } from '../board'
import { FOLDED, hasFilters, NO_FILTERS, useTally } from '../board'
import type { Member, Ticket } from '../api'
import { ackPhrase, ago, cap, clock, dueLabel, firstName, isClosed, isOpen, isOverdue, nextAssignee, NEXT_STATUS, PRIORITIES, PRIORITY_LABEL, STATUS_LABEL } from '../lib'
import { openPanel, setFilters, swapPanel, type Filters } from '../route'
import { advanceLabel, changeTicket, getState, useStore } from '../store'
import { Avatar, Code, Due, Flap, Kbd, Labels, Nobody, Pri, useNow, WhatsApp } from './bits'
import { PersonPicker } from './PersonPicker'
import { useZones, zoneName } from '../zones'

interface Props {
  filters: Filters
  sections: Section[]
  total: number
  selected: number | null
  onSelect: (id: number) => void
  showDone: boolean
  setShowDone: (v: boolean) => void
}

export function Board({ filters, sections, total, selected, onSelect, showDone, setShowDone }: Props) {
  const loaded = useStore((s) => s.loaded)
  const all = useStore((s) => s.tickets.length)
  const offline = useStore((s) => s.offline)
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const now = useNow()
  // Who a ticket with nobody on it would go to in one click: the same rule as the server's "auto".
  const suggestion = useMemo(() => nextAssignee(members, tickets), [members, tickets])

  return (
    <main className="board" id="board">
      <div className="board-bar">
        <Tally filters={filters} />
        <QueueBar filters={filters} />
        <ViewTabs filters={filters} />
      </div>
      <Toolbar filters={filters} />
      <div className="cols" aria-hidden="true">
        <span>Nr</span>
        <span>Ce</span>
        <span>Cine</span>
        <span>Stare</span>
        <span>De când</span>
      </div>
      <div className="rows" tabIndex={-1}>
        {!loaded && !offline && <Skeleton />}
        {!loaded && offline && (
          <div className="empty-state">
            <h2>Serverul nu răspunde</h2>
            <p>Încerc din nou la câteva secunde. Dacă durează, verifică dacă aplicația de tichete rulează.</p>
          </div>
        )}
        {loaded && all === 0 && (
          <div className="empty-state">
            <h2>Niciun tichet încă</h2>
            <p>
              Scrie în grupul de WhatsApp <code>/tichet ce trebuie făcut</code>, sau creează unul de aici.
            </p>
            <a className="btn primary" href="#nou" onClick={(e) => (e.preventDefault(), openPanel('nou'))}>
              Tichet nou
            </a>
          </div>
        )}
        {loaded && all > 0 && total === 0 && (
          <div className="empty-state">
            <h2>Nimic pentru filtrele astea</h2>
            <p>Niciun tichet nu se potrivește cu ce ai ales.</p>
            <button className="btn" onClick={() => setFilters({ ...NO_FILTERS, coada: '', v: 'toate' })}>
              Arată tot
            </button>
          </div>
        )}
        {loaded &&
          total > 0 &&
          sections.map((s) => (
            <StatusSection key={s.status} section={s} now={now} selected={selected} onSelect={onSelect} showDone={showDone} setShowDone={setShowDone} suggestion={suggestion} showQueue={!filters.coada} />
          ))}
      </div>
    </main>
  )
}

// ---------- the lit numbers: counts that are also the quickest filters ----------
function Tally({ filters }: { filters: Filters }) {
  const t = useTally()
  const intake = useStore((s) => s.queues.find((q) => q.kind === 'intake'))
  const inTriage = Boolean(intake && filters.coada === String(intake.id))
  // "de triat" is the WhatsApp queue itself (the one route to it); urgent and nobody are the only loud ones.
  const items: { key: string; n: number; label: string; on: boolean; go: () => void; loud?: boolean; waiting?: boolean }[] = [
    { key: 'open', n: t.open, label: 'deschise', on: !filters.f && !inTriage, go: () => setFilters({ f: '', coada: '' }) },
    { key: 'triage', n: t.triage, label: 'de triat', on: inTriage, waiting: t.triage > 0, go: () => intake && setFilters({ coada: inTriage ? '' : String(intake.id), f: '' }) },
    { key: 'nobody', n: t.nobody, label: 'fără om', on: filters.f === 'nobody', loud: t.nobody > 0, go: () => setFilters({ f: filters.f === 'nobody' ? '' : 'nobody' }) },
    { key: 'urgent', n: t.urgent, label: 'urgente', on: filters.f === 'urgent', loud: t.urgent > 0, go: () => setFilters({ f: filters.f === 'urgent' ? '' : 'urgent' }) },
  ]
  return (
    <div className="tally" role="group" aria-label="Filtre rapide">
      {items.map((i) => {
        const on = i.on
        return (
          <button
            key={i.key}
            className={`tally-item${on ? ' on' : ''}${i.loud ? ' loud' : ''}${i.waiting ? ' waiting' : ''}`}
            aria-pressed={on}
            onClick={i.go}
          >
            <b className="num">{i.n}</b>
            <span>{i.label}</span>
          </button>
        )
      })}
    </div>
  )
}

// ---------- queues: where you are on the board (Toate · General · …), drawn like the lit numbers ----------
function QueueBar({ filters }: { filters: Filters }) {
  const queues = useStore((s) => s.queues)
  const open = useStore((s) => s.tickets.filter(isOpen).length)
  // The WhatsApp intake is "de triat" in the lit numbers; here are the queues work lives in.
  const sorted = queues.filter((q) => q.kind !== 'intake').sort((a, b) => a.name.localeCompare(b.name, 'ro'))
  return (
    <nav className="tally" aria-label="Cozi">
      <button className={`tally-item${!filters.coada ? ' on' : ''}`} aria-pressed={!filters.coada} onClick={() => setFilters({ coada: '' })}>
        <b className="num">{open}</b>
        <span>toate cozile</span>
      </button>
      {sorted.map((q) => {
        const on = filters.coada === String(q.id)
        return (
          <button key={q.id} className={`tally-item${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setFilters({ coada: on ? '' : String(q.id) })}>
            <b className="num">{q.open_tickets}</b>
            <span>{q.name.toLowerCase()}</span>
          </button>
        )
      })}
      <a className="tally-item tally-add" href="#cozi" onClick={(e) => (e.preventDefault(), openPanel('cozi'))} title="Cozi noi și redenumire">
        <b aria-hidden="true">+</b>
        <span>coadă</span>
      </a>
    </nav>
  )
}

// ---------- which statuses: Active · Backlog · Toate (Linear's tabs), drawn like the lit numbers ----------
function ViewTabs({ filters }: { filters: Filters }) {
  const t = useTally()
  const tabs: { v: Filters['v']; label: string; n: number; hint: string }[] = [
    { v: '', label: 'active', n: t.open, hint: 'De făcut și În lucru' },
    { v: 'backlog', label: 'backlog', n: t.backlog, hint: 'Ce nu e planificat încă' },
    { v: 'toate', label: 'toate stările', n: t.all, hint: 'Toate stările, și cele anulate' },
  ]
  return (
    <nav className="tally" aria-label="Ce stări arăt">
      {tabs.map((tab) => {
        const on = (filters.v || '') === tab.v
        return (
          <button key={tab.label} className={`tally-item${on ? ' on' : ''}`} aria-pressed={on} title={tab.hint} onClick={() => setFilters({ v: tab.v })}>
            <b className="num">{tab.n}</b>
            <span>{tab.label}</span>
          </button>
        )
      })}
    </nav>
  )
}

// ---------- search and filters ----------
function Toolbar({ filters }: { filters: Filters }) {
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const projects = useStore((s) => s.projects)
  const labels = useStore((s) => s.labels)
  const [personOpen, setPersonOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const categories = useMemo(() => {
    const seen = new Map<string, string>()
    for (const t of tickets) if (t.category) seen.set(t.category.toLowerCase(), cap(t.category))
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ro'))
  }, [tickets])
  const who = filters.cine === 'nimeni' ? 'Nimeni' : members.find((m) => String(m.id) === filters.cine)?.name
  const count = [filters.cine, filters.cat, filters.pri, filters.proiect, filters.eticheta, filters.termen, filters.zona].filter(Boolean).length
  const zones = useZones()

  return (
    <div className={`toolbar${mobileOpen ? ' open' : ''}`}>
      <label className="search">
        <Search size={16} strokeWidth={1.75} aria-hidden="true" />
        <input
          ref={search}
          id="search"
          type="search"
          placeholder="Caută: titlu, cod (GEN-12), om, proiect, etichetă"
          value={filters.q}
          onChange={(e) => setFilters({ q: e.target.value })}
          onKeyDown={(e) => e.key === 'Escape' && (setFilters({ q: '' }), search.current?.blur())}
          aria-label="Caută tichete"
        />
        {!filters.q && <Kbd>/</Kbd>}
      </label>
      <button className="btn ghost filters-btn" aria-expanded={mobileOpen} onClick={() => setMobileOpen((o) => !o)}>
        Filtre{count ? ` · ${count}` : ''}
      </button>
      <div className="filters">
        <div className="pop-wrap">
          <button className={`chip${filters.cine ? ' on' : ''}`} aria-expanded={personOpen} onClick={() => setPersonOpen((o) => !o)}>
            {who ? `Cine: ${who}` : 'Cine'} <ChevronDown size={14} aria-hidden="true" />
          </button>
          {personOpen && (
            <Popover onClose={() => setPersonOpen(false)}>
              <PersonPicker
                label="Arată tichetele cuiva"
                allowNobody="Nimeni (fără om)"
                current={Number(filters.cine) || null}
                onPick={(p) => {
                  setFilters({ cine: p.kind === 'nobody' ? 'nimeni' : String(p.id), f: '' })
                  setPersonOpen(false)
                }}
                onCancel={() => setPersonOpen(false)}
              />
            </Popover>
          )}
        </div>
        <label className={`chip select${filters.zona ? ' on' : ''}`}>
          <span className="sr-only">Zonă</span>
          <select value={filters.zona} onChange={(e) => setFilters({ zona: e.target.value })}>
            <option value="">Zonă</option>
            {filters.zona && !zones.some((z) => z.id === filters.zona) && <option value={filters.zona}>{zoneName(zones, filters.zona)}</option>}
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        <label className={`chip select${filters.cat ? ' on' : ''}`}>
          <span className="sr-only">Categorie</span>
          <select value={filters.cat} onChange={(e) => setFilters({ cat: e.target.value })}>
            <option value="">Categorie</option>
            {categories.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        <label className={`chip select${filters.pri ? ' on' : ''}`}>
          <span className="sr-only">Prioritate</span>
          <select value={filters.pri} onChange={(e) => setFilters({ pri: e.target.value as Filters['pri'] })}>
            <option value="">Prioritate</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        <label className={`chip select${filters.proiect ? ' on' : ''}`}>
          <span className="sr-only">Proiect</span>
          <select value={filters.proiect} onChange={(e) => setFilters({ proiect: e.target.value })}>
            <option value="">Proiect</option>
            <option value="fara">Fără proiect</option>
            {projects.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        <label className={`chip select${filters.eticheta ? ' on' : ''}`}>
          <span className="sr-only">Etichetă</span>
          <select value={filters.eticheta} onChange={(e) => setFilters({ eticheta: e.target.value })}>
            <option value="">Etichetă</option>
            {labels.map((l) => (
              <option key={l.id} value={String(l.id)}>
                {l.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        <label className={`chip select${filters.termen ? ' on' : ''}`}>
          <span className="sr-only">Termen</span>
          <select value={filters.termen} onChange={(e) => setFilters({ termen: e.target.value as Filters['termen'] })}>
            <option value="">Termen</option>
            <option value="intarziate">Întârziate</option>
            <option value="saptamana">În 7 zile</option>
            <option value="fara">Fără termen</option>
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        {hasFilters(filters) && (
          <button className="textbtn" onClick={() => setFilters(NO_FILTERS)} title="Coada și vederea alese rămân">
            <X size={14} aria-hidden="true" /> Șterge filtrele
          </button>
        )}
      </div>
    </div>
  )
}

export function Popover({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    if (!box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>('input, button, a[href]')?.focus()
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[aria-expanded="true"]') && onClose()
    document.addEventListener('pointerdown', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      if (box.current?.contains(document.activeElement) || document.activeElement === document.body) opener?.focus()
    }
  }, [onClose])
  return (
    <div
      className="popover"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      {children}
    </div>
  )
}

// ---------- a status, pinned while you scroll its rows ----------
const DONE_KEY = 'tichete.showDone'
function StatusSection({ section, now, selected, onSelect, showDone, setShowDone, suggestion, showQueue }: { section: Section; now: number; selected: number | null; onSelect: (id: number) => void; showDone: boolean; setShowDone: (v: boolean) => void; suggestion?: Member; showQueue: boolean }) {
  const [limit, setLimit] = useState(30)
  const done = FOLDED.includes(section.status)
  const list = done ? (showDone ? section.tickets.slice(0, limit) : []) : section.tickets
  if (!section.tickets.length && (!done || section.status === 'canceled')) return null
  return (
    <section className={`status ${section.status}`} aria-labelledby={`h-${section.status}`}>
      <h2 id={`h-${section.status}`} className="status-head">
        {done ? (
          <button
            className="fold"
            aria-expanded={showDone}
            onClick={() => {
              localStorage.setItem(DONE_KEY, showDone ? '0' : '1')
              setShowDone(!showDone)
            }}
          >
            {STATUS_LABEL[section.status]} <span className="num">{section.tickets.length}</span>
            <ChevronDown size={18} aria-hidden="true" className="chev" />
          </button>
        ) : (
          <>
            {STATUS_LABEL[section.status]} <span className="num">{section.tickets.length}</span>
          </>
        )}
      </h2>
      <ul className="list">
        {list.map((t) => (
          <Row key={t.id} t={t} now={now} selected={selected === t.id} onSelect={onSelect} suggestion={suggestion} showQueue={showQueue} />
        ))}
      </ul>
      {done && showDone && section.tickets.length > limit && (
        <button className="textbtn more" onClick={() => setLimit((l) => l + 50)}>
          Arată încă {Math.min(50, section.tickets.length - limit)} din {section.tickets.length - limit}
        </button>
      )}
    </section>
  )
}
export const initialShowDone = () => localStorage.getItem(DONE_KEY) === '1'

// ---------- one ticket, read like a flight ----------
function Row({ t, now, selected, onSelect, suggestion, showQueue }: { t: Ticket; now: number; selected: boolean; onSelect: (id: number) => void; suggestion?: Member; showQueue: boolean }) {
  const fresh = useStore((s) => s.fresh[t.id])
  const intake = useStore((s) => s.queues.find((q) => q.kind === 'intake')?.id)
  const closed = isClosed(t)
  const urgent = t.priority === 'urgent' && !closed
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const next = NEXT_STATUS[t.status]
  return (
    <li ref={ref} className={`row${urgent ? ' urgent' : ''}${fresh ? ' fresh' : ''}${selected ? ' selected' : ''}${closed ? ' done' : ''}`} onMouseEnter={() => onSelect(t.id)}>
      <Code t={t} />
      <div className="what">
        <a
          className="row-link"
          href={`#t${t.id}`}
          onClick={(e) => {
            e.preventDefault()
            onSelect(t.id)
            // A ticket already open: switch the sheet in place (one Back step closes it).
            if (/^#t\d+$/.test(location.hash)) swapPanel(`t${t.id}`)
            else openPanel(`t${t.id}`)
          }}
        >
          {t.title}
        </a>
        <span className="meta">
          <Pri p={t.priority} />
          {showQueue && t.queue_name && <span className={t.queue_id === intake ? 'q-intake' : undefined}>{t.queue_id === intake ? 'De triat' : t.queue_name}</span>}
          {t.project_name && <span className="proj">{t.project_name}</span>}
          {t.category && <span>{cap(t.category)}</span>}
          <Labels labels={t.labels} />
          {t.due_date && <Due date={t.due_date} closed={closed} overdue={isOverdue(t)} label={dueLabel(t.due_date)} />}
          {t.source === 'whatsapp' && (
            <span className="wa" title={`Din grupul de WhatsApp, de la ${t.reporter_name}`}>
              <WhatsApp /> {firstName(t.reporter_name) || 'grup'}
            </span>
          )}
        </span>
      </div>
      <div className="who">
        {t.assignee_name ? (
          <>
            <Avatar name={t.assignee_name} />
            <span className="who-name">
              {t.assignee_name}
              {!isClosed(t) && ackPhrase(t) && <small className="ack">{ackPhrase(t)}</small>}
            </span>
          </>
        ) : (
          <>
            <Nobody />
            {suggestion && !closed && (
              <button
                className="take"
                title={`Dă-l celui mai liber voluntar: ${suggestion.name} (${suggestion.open_tickets} deschise)`}
                onClick={() => void changeTicket(t.id, { assignee_id: suggestion.id }, { undo: `${t.key} e acum al lui ${firstName(suggestion.name)}` })}
              >
                → {firstName(suggestion.name)}
              </button>
            )}
          </>
        )}
      </div>
      <div className="st">
        <Flap
          status={t.status}
          label={`${STATUS_LABEL[t.status]}. Mută în ${STATUS_LABEL[next]}`}
          onClick={() => void changeTicket(t.id, { status: next }, { undo: advanceLabel(t, next) })}
        />
      </div>
      <span className="when num" title={`Creat ${clock(t.created_at)}`}>
        {ago(t.created_at, now)}
      </span>
    </li>
  )
}

function Skeleton() {
  return (
    <ul className="list skeleton" aria-label="Se încarcă tichetele">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="row">
          <span className="nr" />
          <span className="what">
            <i />
            <i />
          </span>
          <span className="who">
            <i />
          </span>
          <span className="st">
            <i />
          </span>
          <span className="when" />
        </li>
      ))}
    </ul>
  )
}

/** Give the selected ticket to the least loaded volunteer (keyboard A). */
export function autoAssign(id: number) {
  const { tickets, members } = getState()
  const t = tickets.find((x) => x.id === id)
  const to = nextAssignee(members, tickets)
  if (!t || !to || t.assignee_id === to.id) return
  void changeTicket(id, { assignee_id: to.id }, { undo: `${t.key} e acum al lui ${firstName(to.name)}` })
}

/** Next status for the selected ticket (keyboard S). */
export function advance(id: number) {
  const t = getState().tickets.find((x) => x.id === id)
  if (!t) return
  const next = NEXT_STATUS[t.status]
  void changeTicket(id, { status: next }, { undo: advanceLabel(t, next) })
}
