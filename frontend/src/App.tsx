import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { useStore } from './state/store'
import { savedGuest, useApp } from './state/app'
import { FestivalApp } from './features/festival-app/AppShell'
import { Shell } from './features/shell/Shell'
import { SignIn } from './features/shell/SignIn'
import { Start } from './features/shell/Start'
import { NeedsYou } from './features/needs/NeedsYou'
import { Incidents } from './features/incidents/Incidents'
import { Plan } from './features/plan/Plan'
import { People } from './features/people/People'
import { Messages } from './features/messages/Messages'
import { Settings } from './features/settings/Settings'
import { Requests } from './features/requests/Requests'
import { Groups } from './features/messages/Groups'
import { Reports } from './features/reports/Reports'
import { MyWork } from './features/work/MyWork'

export function App() {
  const status = useStore((s) => s.status)
  const signIn = useStore((s) => s.signIn)
  const appStatus = useApp((s) => s.status)
  const appSignIn = useApp((s) => s.signIn)

  // Come back to whichever surface was used last: the console, or the festival app.
  useEffect(() => {
    const guest = savedGuest()
    const saved = localStorage.getItem('cortex.user')
    if (guest && useApp.getState().status === 'signed_out') void appSignIn(guest)
    else if (saved && useStore.getState().status === 'signed_out') void signIn(saved)
  }, [signIn, appSignIn])

  if (appStatus === 'ready') return <FestivalApp />
  if (status !== 'ready') {
    // Coming back with a saved session: wait for it rather than bouncing to the start page (the URL is kept).
    const restoring = (savedGuest() && appStatus !== 'error') || (localStorage.getItem('cortex.user') && status !== 'error')
    if (restoring && (status === 'loading' || appStatus === 'loading' || (status === 'signed_out' && appStatus === 'signed_out'))) {
      return (
        <main className="restoring" role="status">
          Opening the festival…
        </main>
      )
    }
    // Before signing in: the start page and one sign-in page per surface, each its own page.
    return (
      // A key of its own: React must not reuse the console's router (it would keep the old address).
      <BrowserRouter key="signed-out" basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
        <Routes>
          <Route index element={<Start />} />
          <Route path="sign-in/console" element={<SignIn surface="console" />} />
          <Route path="sign-in/app" element={<SignIn surface="app" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    )
  }

  // basename follows Vite's base, so the app also works under /festival-cortex/ on GitHub Pages
  return (
    <BrowserRouter key="console" basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
      <Routes>
        <Route element={<Shell />}>
          {/* The map (Now) is off on this site; its code stays in features/now. */}
          <Route index element={<Navigate to="/incidents" replace />} />
          <Route path="needs" element={<NeedsYou />} />
          <Route path="incidents" element={<Incidents />} />
          <Route path="incidents/:id" element={<Incidents />} />
          <Route path="requests" element={<Requests />} />
          <Route path="work" element={<MyWork />} />
          <Route path="plan" element={<Plan />} />
          <Route path="plan/tasks" element={<Plan />} />
          <Route path="people" element={<People />} />
          <Route path="people/shifts" element={<People />} />
          <Route path="messages" element={<Messages />} />
          <Route path="messages/groups" element={<Groups />} />
          <Route path="messages/:personId" element={<Messages />} />
          <Route path="settings" element={<Settings />} />
          <Route path="settings/:section" element={<Settings />} />
          <Route path="reports" element={<Reports />} />
          <Route path="setup" element={<Navigate to="/settings" replace />} />
          <Route path="map" element={<Navigate to="/incidents" replace />} />
          <Route path="tasks" element={<Navigate to="/plan" replace />} />
          <Route path="team" element={<Navigate to="/people" replace />} />
          <Route path="comms" element={<Navigate to="/messages" replace />} />
          <Route path="insights" element={<Navigate to="/needs" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
