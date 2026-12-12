import { ChevronDown, Plus, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useBoard } from './board'
import { advance, Board, initialShowDone, Popover } from './components/Board'
import { Avatar, Kbd } from './components/bits'
import { NewTicket } from './components/NewTicket'
import { PersonPicker } from './components/PersonPicker'
import { Team } from './components/Team'
import { TicketSheet } from './components/TicketSheet'
import { firstName } from './lib'
import { openPanel, swapPanel, useRoute } from './route'
import { changeTicket, dismiss, getState, refresh, setMe, useStore } from './store'

const POLL = 8000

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
      else if ((k === 'i' || k === 'I') && selected != null) {
        const me = getState().me
        if (me) (e.preventDefault(), void changeTicket(selected, { assignee_id: me }, { undo: `L-ai luat pe #${selected}` }))
      } else if (k === '?') setHelp((h) => !h)
      else if (k === 'Escape') setHelp(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [order, selected, panel])

  return (
    <div className="app">
      <div className="behind" inert={panel.kind !== 'none' || help}>
        <Header onHelp={() => setHelp(true)} />
        <Board filters={filters} sections={sections} total={total} selected={selected} onSelect={setSelected} showDone={showDone} setShowDone={setShowDone} />
      </div>
      {panel.kind === 'ticket' && <TicketSheet id={panel.id} order={order} />}
      {panel.kind === 'new' && <NewTicket />}
      {panel.kind === 'team' && <Team />}
      {help && <Help onClose={() => setHelp(false)} />}
      <Toasts />
    </div>
  )
}

function Header({ onHelp }: { onHelp: () => void }) {
  return (
    <header className="top">
      <h1 className="brand">Tichete</h1>
      <Sync />
      <div className="top-act">
        <Me />
        <a className="btn ghost" href="#echipa" onClick={(e) => (e.preventDefault(), openPanel('echipa'))}>
          <Users size={16} strokeWidth={1.75} aria-hidden="true" /> <span className="hide-sm">Echipa</span>
        </a>
        <a className="btn primary new-btn" href="#nou" onClick={(e) => (e.preventDefault(), openPanel('nou'))} title="Tichet nou (N)" aria-label="Tichet nou">
          <Plus size={16} strokeWidth={2.25} aria-hidden="true" /> <span className="hide-sm">Tichet</span>
        </a>
        <button className="icon-btn hide-sm" onClick={onHelp} aria-label="Scurtături (?)" title="Scurtături (?)">
          ?
        </button>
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

/** Who am I on this device: enables "ale mele" and "Iau eu". No login is pretended. */
function Me() {
  const me = useStore((s) => s.me)
  const member = useStore((s) => s.members.find((m) => m.id === s.me))
  const [open, setOpen] = useState(false)
  return (
    <div className="pop-wrap">
      <button className={`me${me ? '' : ' unset'}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {member ? (
          <>
            <Avatar name={member.name} size={26} /> <span className="hide-sm">{firstName(member.name)}</span>
          </>
        ) : (
          'Cine ești?'
        )}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)}>
          <p className="pop-note">Alege-te o dată pe dispozitivul ăsta. Apoi vezi ce e al tău și poți lua tichete cu un clic.</p>
          <PersonPicker
            label="Cine ești"
            current={me}
            allowNobody={me ? 'Nu mă alege pe mine' : undefined}
            onPick={(p) => {
              setMe(p.kind === 'member' ? p.id : null)
              setOpen(false)
            }}
            onCancel={() => setOpen(false)}
          />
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
    ['I', 'iau eu tichetul'],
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
