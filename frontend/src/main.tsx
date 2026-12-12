import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/big-shoulders-display/wght'
import '@fontsource-variable/inter-tight/wght'
import './styles.css'
import { App } from './App'

// Octa, the twin's dashboard (DESIGN.md §0), is its own app at /octa: no console sign-in, its own bundle.
const OctaApp = lazy(() => import('./features/octa/OctaApp').then((m) => ({ default: m.OctaApp })))
const octa = /^\/octa(\/|$)/.test(location.pathname)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {octa ? (
      <Suspense fallback={null}>
        <OctaApp />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
