import { ChevronDown, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Section } from '../board'
import { hasFilters, useTally } from '../board'
import type { Ticket } from '../api'
import { ago, cap, clock, firstName, NEXT_STATUS, PRIORITIES, PRIORITY_LABEL, STATUS_LABEL } from '../lib'
import { openPanel, setFilters, type Filters, type Quick } from '../route'
import { advanceLabel, changeTicket, getState, useStore } from '../store'
import { Avatar, Flap, Kbd, Nobody, Pri, useNow, WhatsApp } from './bits'
import { PersonPicker } from './PersonPicker'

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
  const now = useNow()

  return (
    <main className="board" id="board">
      <Tally filters={filters} />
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
            <button className="btn" onClick={() => setFilters({ q: '', cine: '', cat: '', pri: '', f: '' })}>
              Șterge filtrele
            </button>
          </div>
        )}
        {loaded &&
          total > 0 &&
          sections.map((s) => (
            <StatusSection key={s.status} section={s} now={now} selected={selected} onSelect={onSelect} showDone={showDone} setShowDone={setShowDone} />
          ))}
      </div>
    </main>
  )
}

// ---------- the lit numbers: counts that are also the quickest filters ----------
function Tally({ filters }: { filters: Filters }) {
  const t = useTally()
  const items: { f: Quick; n: number | null; label: string; loud?: boolean; hint?: string }[] = [
    { f: '', n: t.open, label: 'deschise' },
    { f: 'mine', n: t.mine, label: 'ale mele', hint: 'Alege cine ești, sus în dreapta' },
    { f: 'nobody', n: t.nobody, label: 'fără om', loud: t.nobody > 0 },
    { f: 'urgent', n: t.urgent, label: 'urgente', loud: t.urgent > 0 },
  ]
  return (
    <div className="tally" role="group" aria-label="Filtre rapide">
      {items.map((i) => {
        const on = filters.f === i.f
        return (
          <button
            key={i.label}
            className={`tally-item${on ? ' on' : ''}${i.loud ? ' loud' : ''}`}
            aria-pressed={on}
            disabled={i.n === null}
            title={i.n === null ? i.hint : undefined}
            onClick={() => setFilters({ f: on && i.f ? '' : i.f })}
          >
            <b className="num">{i.n ?? '–'}</b>
            <span>{i.label}</span>
          </button>
        )
      })}
    </div>
  )
}

// ---------- search and filters ----------
function Toolbar({ filters }: { filters: Filters }) {
  const members = useStore((s) => s.members)
  const tickets = useStore((s) => s.tickets)
  const [personOpen, setPersonOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const categories = useMemo(() => {
    const seen = new Map<string, string>()
    for (const t of tickets) if (t.category) seen.set(t.category.toLowerCase(), cap(t.category))
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ro'))
  }, [tickets])
  const who = filters.cine === 'nimeni' ? 'Nimeni' : members.find((m) => String(m.id) === filters.cine)?.name
  const count = [filters.cine, filters.cat, filters.pri].filter(Boolean).length

  return (
    <div className={`toolbar${mobileOpen ? ' open' : ''}`}>
      <label className="search">
        <Search size={16} strokeWidth={1.75} aria-hidden="true" />
        <input
          ref={search}
          id="search"
          type="search"
          placeholder="Caută: titlu, #număr, om, categorie"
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
        {hasFilters(filters) && (
          <button className="textbtn" onClick={() => setFilters({ q: '', cine: '', cat: '', pri: '', f: '' })}>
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
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[aria-expanded="true"]') && onClose()
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [onClose])
  return (
    <div className="popover" ref={box}>
      {children}
    </div>
  )
}

// ---------- a status, pinned while you scroll its rows ----------
const DONE_KEY = 'tichete.showDone'
function StatusSection({ section, now, selected, onSelect, showDone, setShowDone }: { section: Section; now: number; selected: number | null; onSelect: (id: number) => void; showDone: boolean; setShowDone: (v: boolean) => void }) {
  const [limit, setLimit] = useState(30)
  const done = section.status === 'done'
  const list = done ? (showDone ? section.tickets.slice(0, limit) : []) : section.tickets
  if (!section.tickets.length && !done) return null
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
            {STATUS_LABEL.done} <span className="num">{section.tickets.length}</span>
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
          <Row key={t.id} t={t} now={now} selected={selected === t.id} onSelect={onSelect} />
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
function Row({ t, now, selected, onSelect }: { t: Ticket; now: number; selected: boolean; onSelect: (id: number) => void }) {
  const fresh = useStore((s) => s.fresh[t.id])
  const me = useStore((s) => s.me)
  const urgent = t.priority === 'urgent' && t.status !== 'done'
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const next = NEXT_STATUS[t.status]
  return (
    <li ref={ref} className={`row${urgent ? ' urgent' : ''}${fresh ? ' fresh' : ''}${selected ? ' selected' : ''}${t.status === 'done' ? ' done' : ''}`} onMouseEnter={() => onSelect(t.id)}>
      <span className="nr num">#{t.id}</span>
      <div className="what">
        <a
          className="row-link"
          href={`#t${t.id}`}
          onClick={(e) => {
            e.preventDefault()
            onSelect(t.id)
            openPanel(`t${t.id}`)
          }}
        >
          {t.title}
        </a>
        <span className="meta">
          <Pri p={t.priority} />
          {t.category && <span>{cap(t.category)}</span>}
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
            <span className="who-name">{t.assignee_name}</span>
          </>
        ) : (
          <>
            <Nobody />
            {me && t.status !== 'done' && (
              <button className="take" onClick={() => void changeTicket(t.id, { assignee_id: me }, { undo: `L-ai luat pe #${t.id}` })}>
                Iau eu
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

/** Next status for the selected ticket (keyboard S). */
export function advance(id: number) {
  const t = getState().tickets.find((x) => x.id === id)
  if (!t) return
  const next = NEXT_STATUS[t.status]
  void changeTicket(id, { status: next }, { undo: advanceLabel(t, next) })
}
