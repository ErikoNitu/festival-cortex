import { ArrowLeft, ChevronDown, FileText, FolderKanban, LogOut, MessageSquare, Plus, ShieldCheck, Tag, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useBoard } from './board'
import { advance, autoAssign, Board, initialShowDone, Popover } from './components/Board'
import { Avatar, Kbd } from './components/bits'
import { LabelsPanel } from './components/LabelsPanel'
import { Managers } from './components/Managers'
import { MessagesPanel } from './components/MessagesPanel'
import { MiniMap } from './components/MiniMap'
import { NewTicket } from './components/NewTicket'
import { Projects } from './components/Projects'
import { Queues } from './components/Queues'
import { Report } from './components/Report'
import { Team } from './components/Team'
import { TicketSheet } from './components/TicketSheet'
import { closePanel, openPanel, swapPanel, useRoute } from './route'
import { dismiss, logout, refresh, useStore } from './store'

const POLL = 8000
/** The main site (the start page with the brain); the ticket board is also its own site (hack.alexmicu.site).
 *  Run locally, it points at the main site's dev server. */
const HOME_URL = location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'http://localhost:5173/' : 'https://mountainthankyou.alexmicu.site/'

export function App() {
  const { filters, panel } = useRoute()
  const [showDone, setShowDone] = useState(initialShowDone)
  const { sections, order, total } = useBoard(filters, showDone)
  const [selected, setSelected] = useState<number | null>(null)
  const [help, setHelp] = useState(false)

  // Live without reloading: every 8s while the tab is visible, and at once when it comes back.
  useEffect(() => {
    void refresh()
    const t = window.setInterval(() => document.visibilityState === 'visible' && void refresh(), POLL)
    const back = () => document.visibilityState === 'visible' && void refresh()
    document.addEventListener('visibilitychange', back)
    return () => (clearInterval(t), document.removeEventListener('visibilitychange', back))
  }, [])

  // The open ticket is the selected row, so J/K and the sheet's arrows agree.
  useEffect(() => {
    if (panel.kind === 'ticket') setSelected(panel.id)
  }, [panel])

  // Keyboard (DESIGN.md 7b).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest('input, textarea, select, [contenteditable]')) return
      const move = (d: number) => {
        if (!order.length) return
        const i = selected == null ? -1 : order.indexOf(selected)
        const id = order[Math.max(0, Math.min(order.length - 1, i + d))]
        setSelected(id)
        if (panel.kind === 'ticket') swapPanel(`t${id}`)
      }
      const k = e.key
      if (k === '/') (e.preventDefault(), document.getElementById('search')?.focus())
      else if (k === 'n' || k === 'N') (e.preventDefault(), openPanel('nou'))
      else if (k === 'j' || k === 'ArrowDown') (e.preventDefault(), move(1))
      else if (k === 'k' || k === 'ArrowUp') (e.preventDefault(), move(-1))
      else if (k === 'Enter' && selected != null && panel.kind !== 'ticket') (e.preventDefault(), openPanel(`t${selected}`))
      else if ((k === 's' || k === 'S') && selected != null) (e.preventDefault(), advance(selected))
      else if ((k === 'a' || k === 'A') && selected != null) (e.preventDefault(), autoAssign(selected))
      else if (k === '?') setHelp((h) => !h)
      else if (k === 'Escape') (setHelp(false), panel.kind === 'ticket' && closePanel())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [order, selected, panel])

  return (
    <div className="app">
      <div className="behind" inert={(panel.kind !== 'none' && panel.kind !== 'ticket') || help}>
        <Header onHelp={() => setHelp(true)} />
        <Board filters={filters} sections={sections} total={total} selected={selected} onSelect={setSelected} showDone={showDone} setShowDone={setShowDone} />
      </div>
      <MiniMap focusId={panel.kind === 'ticket' ? panel.id : selected} panelOpen={panel.kind !== 'none'} />
      {panel.kind === 'ticket' && <TicketSheet id={panel.id} order={order} />}
      {panel.kind === 'new' && <NewTicket />}
      {panel.kind === 'team' && <Team />}
      {panel.kind === 'managers' && <Managers />}
      {panel.kind === 'queues' && <Queues />}
      {panel.kind === 'projects' && <Projects />}
      {panel.kind === 'labels' && <LabelsPanel />}
      {panel.kind === 'messages' && <MessagesPanel withEntity={panel.with} />}
      {panel.kind === 'report' && <Report />}
      {help && <Help onClose={() => setHelp(false)} />}
      <Toasts />
    </div>
  )
}

function Header({ onHelp }: { onHelp: () => void }) {
  return (
    <header className="top">
      <div className="brand-wrap">
        <a className="home-link" href={HOME_URL} title="Pagina principală (Cortex)">
          <ArrowLeft size={16} strokeWidth={2} aria-hidden="true" /> Pagina principală
        </a>
        <h1 className="brand">Tichete</h1>
      </div>
      <Sync />
      <div className="top-act">
        <a className="btn ghost" href="#raport" onClick={(e) => (e.preventDefault(), openPanel('raport'))} title="Raport: dispecerat, model, simulări, cifre">
          <FileText size={16} strokeWidth={1.75} aria-hidden="true" /> <span className="hide-md">Raport</span>
        </a>
        <a className="btn ghost" href="#mesaje" onClick={(e) => (e.preventDefault(), openPanel('mesaje'))} title="Mesaje">
          <MessageSquare size={16} strokeWidth={1.75} aria-hidden="true" /> <span className="hide-md">Mesaje</span>
        </a>
        <a className="btn ghost" href="#proiecte" onClick={(e) => (e.preventDefault(), openPanel('proiecte'))} title="Proiecte">
          <FolderKanban size={16} strokeWidth={1.75} aria-hidden="true" /> <span className="hide-md">Proiecte</span>
        </a>
        <a className="btn ghost" href="#etichete" onClick={(e) => (e.preventDefault(), openPanel('etichete'))} title="Etichete">
          <Tag size={16} strokeWidth={1.75} aria-hidden="true" /> <span className="hide-md">Etichete</span>
        </a>
        <a className="btn ghost" href="#voluntari" onClick={(e) => (e.preventDefault(), openPanel('voluntari'))} title="Voluntari">
          <Users size={16} strokeWidth={1.75} aria-hidden="true" /> <span className="hide-md">Voluntari</span>
        </a>
        <a className="btn ghost" href="#manageri" onClick={(e) => (e.preventDefault(), openPanel('manageri'))} title="Manageri">
          <ShieldCheck size={16} strokeWidth={1.75} aria-hidden="true" /> <span className="hide-md">Manageri</span>
        </a>
        <a className="btn primary new-btn" href="#nou" onClick={(e) => (e.preventDefault(), openPanel('nou'))} title="Tichet nou (N)" aria-label="Tichet nou">
          <Plus size={16} strokeWidth={2.25} aria-hidden="true" /> <span className="hide-sm">Tichet</span>
        </a>
        <button className="icon-btn hide-sm" onClick={onHelp} aria-label="Scurtături (?)" title="Scurtături (?)">
          ?
        </button>
        <Account />
      </div>
    </header>
  )
}

/** Live, or why not. */
function Sync() {
  const offline = useStore((s) => s.offline)
  const lastSync = useStore((s) => s.lastSync)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 5000)
    return () => clearInterval(t)
  }, [])
  if (offline)
    return (
      <span className="sync off" role="status">
        Serverul nu răspunde · reîncerc
      </span>
    )
  if (!lastSync) return null
  const s = Math.round((Date.now() - lastSync) / 1000)
  return (
    <span className="sync" role="status" aria-live="off">
      <i aria-hidden="true" /> live · {s < 10 ? 'la zi' : `acum ${s} s`}
    </span>
  )
}

/** The manager who is logged in, and the way out. */
function Account() {
  const me = useStore((s) => s.me)
  const [open, setOpen] = useState(false)
  if (!me) return null
  return (
    <div className="pop-wrap">
      <button className="me" aria-expanded={open} onClick={() => setOpen((o) => !o)} aria-label={`Contul tău: ${me.name}`}>
        <Avatar name={me.name} size={26} /> <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)}>
          <div className="account">
            <b>{me.name}</b>
            <span>{me.email}</span>
            <button className="btn" onClick={() => void logout()}>
              <LogOut size={16} strokeWidth={1.75} aria-hidden="true" /> Ieși din cont
            </button>
          </div>
        </Popover>
      )}
    </div>
  )
}

function Toasts() {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast${t.tone === 'error' ? ' error' : ''}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              className="textbtn"
              onClick={() => {
                t.action!.run()
                dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function Help({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['/', 'caută'],
    ['N', 'tichet nou'],
    ['J  ↓', 'următorul tichet'],
    ['K  ↑', 'tichetul de deasupra'],
    ['Enter', 'deschide'],
    ['S', 'mută starea mai departe'],
    ['A', 'dă-l celui mai liber voluntar'],
    ['Esc', 'închide'],
  ]
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="help" role="dialog" aria-label="Scurtături">
        <h2>Scurtături</h2>
        <dl>
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>
                {k.split('  ').map((x) => (
                  <Kbd key={x}>{x}</Kbd>
                ))}
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <button className="btn" onClick={onClose} autoFocus>
          Am înțeles
        </button>
      </div>
    </>
  )
}
