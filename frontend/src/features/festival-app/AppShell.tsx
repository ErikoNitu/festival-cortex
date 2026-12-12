import { useEffect, useRef } from 'react'
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { ArrowRight, Menu as MenuIcon } from 'lucide-react'
import { useApp } from '../../state/app'
import { useStore } from '../../state/store'
import type { GuestRole } from '../../api'
import { SignHome } from './FestivalApp'
import { AccessPage, AlertsPage, AnaPage, LostPage, MapPage, PickupPage, RulesPage, TonightPage } from './modules'
import { DayPage, MessagesPage, PeoplePage, ReportPage, RequestsPage, SectionsPage } from './portals'

/** The modules each role sees in the directory, in order (DESIGN.md 1.1). */
const MODULES: Record<GuestRole, { to: string; label: string; note: string }[]> = {
  fan: [
    { to: '/map', label: 'Map', note: 'Every place, what is open, the queues; any zone in 3D' },
    { to: '/map?report=1', label: 'Report a problem', note: 'Show us where, on the map or in 3D' },
    { to: '/tonight', label: 'Tonight', note: 'Every stage, what changed, the artists you follow' },
    { to: '/lost', label: 'Lost and found', note: 'Report something lost, see what was handed in' },
    { to: '/alerts', label: 'Alerts', note: 'Official updates and what you get told about' },
    { to: '/access', label: 'Accessibility', note: 'Accessible places, and a person to help' },
  ],
  parent: [
    { to: '/ana', label: 'Ana', note: 'Where she shares she is, and if you cannot reach her' },
    { to: '/pickup', label: 'Pickup and transport', note: 'Where and when, the festival buses' },
    { to: '/rules', label: 'Rules for 15–17', note: 'Entry, ID and the consent form, as published' },
    { to: '/alerts', label: 'Alerts', note: 'Safety and transport, from the festival' },
    { to: '/map', label: 'Map', note: 'The festival grounds' },
  ],
  artist: [
    { to: '/day', label: 'Day sheet', note: 'Pickup, soundcheck, set, the car back' },
    { to: '/rider', label: 'Rider', note: 'Technical and hospitality, item by item' },
    { to: '/requests', label: 'Requests', note: 'Ask the festival’s teams, follow it to done' },
    { to: '/team', label: 'Team and access', note: 'Wristbands for your people' },
    { to: '/map', label: 'Map', note: 'Stages, gates, the production office' },
    { to: '/alerts', label: 'Alerts', note: 'Official updates' },
  ],
  partner: [
    { to: '/day', label: 'Today', note: 'Your activation’s day' },
    { to: '/activation', label: 'Activation', note: 'Power, stock, staff, terminals, branding' },
    { to: '/deliverables', label: 'Deliverables', note: 'What the contract promises, and service levels' },
    { to: '/requests', label: 'Requests', note: 'Power, stock, cleaning, badges' },
    { to: '/badges', label: 'Badges', note: 'Accreditation for your staff' },
    { to: '/report', label: 'Report', note: 'Live numbers; the full report after the festival' },
    { to: '/map', label: 'Map', note: 'Your booth and the grounds' },
  ],
  supplier: [
    { to: '/day', label: 'Deliveries', note: 'Your slots and today’s load' },
    { to: '/access', label: 'How to come in', note: 'Gate, code, route, limits' },
    { to: '/messages', label: 'Messages', note: 'With Facilities & Cleaning' },
    { to: '/requests', label: 'Requests', note: 'Change a slot, a problem at the gate' },
    { to: '/map', label: 'Map', note: 'Gates, service lanes, drop points' },
  ],
  staff: [
    { to: '/map', label: 'Map', note: 'Every place and its status' },
    { to: '/alerts', label: 'Alerts', note: 'Official updates' },
  ],
}

/** Maps are off on this site; the code stays (MapPage, features/now) so they can come back. */
const MAPS = false

export function FestivalApp() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<SignHome />} />
          <Route path="directory" element={<Directory />} />
          <Route path="map" element={MAPS ? <MapPage /> : <Navigate to="/directory" replace />} />
          <Route path="alerts" element={<AlertsPage />} />
          <Route path="tonight" element={<Only role="fan"><TonightPage /></Only>} />
          <Route path="lost" element={<Only role="fan"><LostPage /></Only>} />
          <Route path="ana" element={<Only role="parent"><AnaPage /></Only>} />
          <Route path="pickup" element={<Only role="parent"><PickupPage /></Only>} />
          <Route path="rules" element={<Only role="parent"><RulesPage /></Only>} />
          <Route path="day" element={<Only role={['artist', 'partner', 'supplier']}><DayPage /></Only>} />
          <Route path="requests" element={<Only role={['artist', 'partner', 'supplier']}><RequestsPage /></Only>} />
          <Route path="rider" element={<Only role="artist"><SectionsPage ids={['tech', 'hosp']} sub="Luna Vega · item by item" title="Rider" /></Only>} />
          <Route path="team" element={<Only role="artist"><PeoplePage /></Only>} />
          <Route path="activation" element={<Only role="partner"><SectionsPage ids={['ready']} sub="Wave Energy booth" title="Activation" /></Only>} />
          <Route path="deliverables" element={<Only role="partner"><SectionsPage ids={['deliv']} sub="From your contract" title="Deliverables" /></Only>} />
          <Route path="badges" element={<Only role="partner"><PeoplePage /></Only>} />
          <Route path="report" element={<Only role="partner"><ReportPage /></Only>} />
          <Route path="access" element={<Only role={['fan', 'supplier']}><AccessRoute /></Only>} />
          <Route path="messages" element={<Only role="supplier"><MessagesPage /></Only>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

/** A module only its roles can open; others go back to the sign. */
function Only({ role, children }: { role: GuestRole | GuestRole[]; children: React.ReactNode }) {
  const r = useApp((s) => s.home?.guest.role)
  return r && (Array.isArray(role) ? role.includes(r) : r === role) ? <>{children}</> : <Navigate to="/" replace />
}

/** /access: accessibility for a fan, how to come in for a supplier. */
function AccessRoute() {
  const r = useApp((s) => s.home?.guest.role)
  return r === 'supplier' ? <SectionsPage ids={['access']} sub="Frost Logistics" title="How to come in" /> : <AccessPage />
}

function Layout() {
  const { home, refresh } = useApp()
  const loc = useLocation()

  // Statuses of reports and requests move on: refresh now and then.
  useEffect(() => {
    const t = window.setInterval(() => void refresh(), 20_000)
    return () => window.clearInterval(t)
  }, [refresh])

  if (!home) return null
  return (
    <div className="fa">
      <div className="fa-page">
        <header className="fa-head">
          {loc.pathname === '/' ? (
            <span className="fa-fest">
              {home.festival.name} · {home.festival.day}
            </span>
          ) : (
            <Link className="fa-back" to="/">
              ← Back to the sign
            </Link>
          )}
          {/* On the directory itself, "Back to the sign" on the left is the one way out. */}
          {loc.pathname !== '/directory' && (
            <Link className="fa-menu-btn" to="/directory">
              Directory <MenuIcon size={16} strokeWidth={1.75} aria-hidden="true" />
            </Link>
          )}
        </header>
        <Outlet />
      </div>
    </div>
  )
}

/** The directory: the festival's wayfinding board, one line per module, the account at the foot. */
function Directory() {
  const { home, signOut } = useApp()
  const consoleOut = useStore((s) => s.signOut)
  const first = useRef<HTMLAnchorElement>(null)
  useEffect(() => first.current?.focus(), [])
  if (!home) return null
  return (
    <nav id="fa-directory" className="fa-dir" aria-label="Directory">
      <h1 className="fa-place">
        <span>Directory</span>
      </h1>
      <ul>
        <li>
          <Link ref={first} to="/">
            <b>The sign</b>
            <span>Where you are, and what is next for you</span>
            <ArrowRight size={22} strokeWidth={2} aria-hidden="true" />
          </Link>
        </li>
        {MODULES[home.guest.role].filter((m) => MAPS || !m.to.startsWith('/map')).map((m) => (
          <li key={m.to}>
            <Link to={m.to}>
              <b>{m.label}</b>
              <span>{m.note}</span>
              <ArrowRight size={22} strokeWidth={2} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      <div className="fa-dir-me">
        <b>{home.guest.name}</b>
        <span>{home.guest.detail}</span>
        <button
          className="fa-ghost"
          onClick={() => {
            consoleOut()
            signOut() // lands on the festival app's sign-in page
          }}
        >
          Switch account
        </button>
      </div>
    </nav>
  )
}
