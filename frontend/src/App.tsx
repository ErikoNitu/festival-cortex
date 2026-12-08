import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { useStore } from './state/store'
import { Shell } from './features/shell/Shell'
import { SignIn } from './features/shell/SignIn'
import { Now } from './features/now/Now'
import { NeedsYou } from './features/needs/NeedsYou'
import { Incidents } from './features/incidents/Incidents'
import { Plan } from './features/plan/Plan'
import { People } from './features/people/People'
import { Messages } from './features/messages/Messages'
import { Settings } from './features/settings/Settings'

export function App() {
  const status = useStore((s) => s.status)
  const signIn = useStore((s) => s.signIn)

  useEffect(() => {
    const saved = localStorage.getItem('cortex.user')
    if (saved && useStore.getState().status === 'signed_out') void signIn(saved)
  }, [signIn])

  if (status !== 'ready') return <SignIn />

  // basename follows Vite's base, so the app also works under /festival-cortex/ on GitHub Pages
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Now />} />
          <Route path="needs" element={<NeedsYou />} />
          <Route path="incidents" element={<Incidents />} />
          <Route path="incidents/:id" element={<Incidents />} />
          <Route path="plan" element={<Plan />} />
          <Route path="people" element={<People />} />
          <Route path="messages" element={<Messages />} />
          <Route path="messages/:personId" element={<Messages />} />
          <Route path="settings" element={<Settings />} />
          <Route path="map" element={<Navigate to="/" replace />} />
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
