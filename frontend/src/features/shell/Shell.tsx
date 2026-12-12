import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { Inbox, ListChecks, Map as MapIcon, MessagesSquare, Siren, X } from 'lucide-react'
import { api } from '../../api'
import { VENUES } from '../../api/mock/venues'
import { currentVenue } from '../../api/mock/mockApi'
import { useIsStaff, useCan, useData, useMe, useScopeDepartments, useStore } from '../../state/store'
import { CortexMark } from '../../components/ui'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { buildMyQueue, buildQueue } from '../../lib/queue'
import { clock, useNow } from '../../lib/derive'
import { Sheet } from '../sheet/Sheet'
import { Copilot } from '../copilot/Copilot'

// The ticket board (WhatsApp intake, queues) is its own site; the console links to it.
const TICKETS_URL = 'https://hack.alexmicu.site/'

export function Shell() {
  const d = useData()
  const can = useCan()
  const scope = useScopeDepartments()
  const now = useNow(10_000)
  const { inspector, copilotOpen, setCopilot, closeInspector, toasts, dismissToast, userId } = useStore()
  const location = useLocation()
  const needs = useMemo(() => buildQueue(d, scope, now).length, [d, scope, now])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCopilot(!useStore.getState().copilotOpen)
      }
      if (e.key === 'Escape' && !document.querySelector('.scrim')) {
        if (useStore.getState().inspector.length) closeInspector()
        else if (useStore.getState().copilotOpen) setCopilot(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setCopilot, closeInspector])

  const staff = useIsStaff()
  const role = d.people.find((p) => p.id === userId)?.role
  const mine = useMemo(() => (userId ? buildMyQueue(d, userId, now).length : 0), [d, userId, now])
  const full = [
    { to: '/', label: 'Now', icon: MapIcon, end: true },
    { to: '/needs', label: 'Needs you', icon: Inbox, count: needs },
    { to: '/incidents', label: 'Incidents', icon: Siren },
    { to: '/requests', label: 'Requests', icon: null },
    { to: '/plan', label: 'Plan', icon: ListChecks },
    { to: '/people', label: 'People', icon: null },
    { to: '/messages', label: 'Messages', icon: MessagesSquare },
    ...(role === 'lead' ? [{ to: '/work', label: 'My work', icon: null, count: mine }] : []),
  ]
  // Staff and volunteers: the map (with the 3D close-up) and their own work. Nothing else is theirs to decide.
  const nav = staff
    ? [
        { to: '/', label: 'Now', icon: MapIcon, end: true },
        { to: '/work', label: 'My work', icon: ListChecks, count: mine },
      ]
    : full

  return (
    <div className={`app${inspector.length ? ' has-sheet' : ''}`}>
      <header className="top">
        <Link to="/" className="wordmark" aria-label="Cortex, now">
          <CortexMark size={18} />
          Cortex
        </Link>
        <nav className="nav" aria-label="Main">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end}>
              {n.label}
              {!!n.count && <span className="count" aria-label={`${n.count} waiting`}>{n.count}</span>}
            </NavLink>
          ))}
          {!staff && (
            <a href={TICKETS_URL} target="_blank" rel="noopener noreferrer" title="Opens the ticket board in a new tab">
              Tickets ↗
            </a>
          )}
        </nav>
        <time className="clock" aria-label={`Festival time ${clock(now)}`}>{clock(now)}</time>
        <div className="end">
          {!can('scope.all_departments') && <ScopeToggle />}
          <button className="btn sm" onClick={() => setCopilot(!copilotOpen)} aria-expanded={copilotOpen} title="Ctrl+K">
            Ask Cortex
          </button>
          <UserMenu />
        </div>
      </header>

      <main className="main" id="main">
        <ErrorBoundary key={location.pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>

      {inspector.length > 0 && <ErrorBoundary label="Details"><Sheet /></ErrorBoundary>}
      {copilotOpen && <ErrorBoundary label="Ask Cortex"><Copilot /></ErrorBoundary>}

      <nav className="bottom-nav" aria-label="Main">
        {nav.filter((n) => n.icon).map((n) => {
          const Icon = n.icon!
          return (
            <NavLink key={n.to} to={n.to} end={n.end}>
              <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
              {n.label}
              {!!n.count && <span className="count">{n.count}</span>}
            </NavLink>
          )
        })}
      </nav>

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <span style={{ flex: 1 }}>{t.text}</span>
            <button className="btn icon sm" style={{ color: 'inherit' }} onClick={() => dismissToast(t.id)} aria-label="Dismiss">
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

function ScopeToggle() {
  const d = useData()
  const me = useMe()
  const { scope, setScope } = useStore()
  const dept = d.departments.find((x) => x.id === me.departmentId)
  return (
    <button className="textbtn hide-sm" onClick={() => setScope(scope === 'mine' ? 'all' : 'mine')} title="Switch between your department and the whole festival">
      {scope === 'mine' ? `${dept?.short} only` : 'Whole festival'}
    </button>
  )
}

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

function UserMenu() {
  const me = useMe()
  const d = useData()
  const can = useCan()
  const staff = useIsStaff()
  const { signOut, ambient, setAmbient, toast } = useStore()
  const [open, setOpen] = useState(false)
  const ref = useOutside(open, () => setOpen(false))
  const role = d.config.roles.find((r) => r.role === me.role)
  return (
    <div className="menu-anchor" ref={ref}>
      <button className="btn icon" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" aria-label={`Menu for ${me.name}`} style={{ borderColor: 'var(--ink)', width: 44 }}>
        <span style={{ font: '700 14px var(--text)' }}>{me.name.split(' ').map((x) => x[0]).join('')}</span>
      </button>
      {open && (
        <div className="menu" role="menu">
          <div style={{ padding: '8px 12px 10px' }}>
            <div style={{ fontWeight: 650 }}>{me.name}</div>
            <div className="small muted">{role?.label}, {d.departments.find((x) => x.id === me.departmentId)?.name}</div>
          </div>
          <hr />
          <Link role="menuitem" className="only-sm" to="/people" onClick={() => setOpen(false)}>People</Link>
          <Link role="menuitem" to="/reports" onClick={() => setOpen(false)}>Reports</Link>
          {!staff && (
            <a role="menuitem" href={TICKETS_URL} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>Tickets ↗</a>
          )}
          {can('config.edit') && (
            <Link role="menuitem" to="/settings" onClick={() => setOpen(false)}>Setup</Link>
          )}
          {api.mode === 'mock' && (
            <>
              <button role="menuitem" onClick={() => { api.simulation.runScenario('payments-outage'); setOpen(false); toast('Demo running: three WhatsApp reports arrive over the next minute.') }}>
                <span>Play the payments outage<span className="sub">3 reports, correlation, fix confirmed</span></span>
              </button>
              <label>
                <input type="checkbox" checked={ambient} onChange={(e) => setAmbient(e.target.checked)} />
                <span>Background chatter<span className="sub">A minor report every minute</span></span>
              </label>
              <button role="menuitem" onClick={() => api.simulation.reset()}>Reset demo data</button>
              <hr />
              {VENUES.map((v) => (
                <button key={v.key} role="menuitemradio" aria-checked={v.key === currentVenue()} disabled={v.key === currentVenue()} onClick={() => api.simulation.setVenue(v.key)}>
                  <span>{v.label}<span className="sub">{v.key === currentVenue() ? 'Running now' : v.sub}</span></span>
                </button>
              ))}
            </>
          )}
          <hr />
          <button role="menuitem" onClick={signOut}>Switch account</button>
        </div>
      )}
    </div>
  )
}
