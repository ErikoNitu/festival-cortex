import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { Start } from './features/shell/Start'

// The main site is the start page: the brain and the ways in (the twin at /octa, the ticket board).
// basename follows Vite's base, so the site also works under a sub-path.
export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
      <Routes>
        <Route index element={<Start />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
