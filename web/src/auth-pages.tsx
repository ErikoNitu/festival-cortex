// The two pages before the board: logging in, and turning an invitation into an account.
// Same wall and type as the board (web/DESIGN.md), one form, one green button.
import '@fontsource-variable/big-shoulders-display'
import '@fontsource-variable/inter-tight'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from './api'
import './styles.css'

const MIN_PASSWORD = 8 // app/auth.py

function Shell({ children, lead }: { children: React.ReactNode; lead: string }) {
  return (
    <main className="auth-page">
      <div className="auth-box">
        <h1 className="brand">Tichete</h1>
        <p className="auth-lead">{lead}</p>
        {children}
      </div>
    </main>
  )
}

function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Shell lead="Pentru managerii festivalului. Conturile se fac doar prin invitație.">
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            await api.login(email, password)
            location.href = '/'
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
            setBusy(false)
          }
        }}
      >
        <label className="field">
          <span className="label">Email</span>
          <input className="input" type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Parolă</span>
          <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary wide" disabled={busy} aria-busy={busy}>
          Intră
        </button>
        <p className="auth-foot">Nu ai cont? Cere unui manager o invitație.</p>
      </form>
    </Shell>
  )
}

function Invite() {
  const token = new URLSearchParams(location.search).get('token') ?? ''
  const [invite, setInvite] = useState<{ email: string } | null | undefined>(undefined)
  const [lookupError, setLookupError] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!token) return setInvite(null)
    api
      .inviteLookup(token)
      .then(setInvite)
      .catch((e) => (setLookupError(e.message), setInvite(null)))
  }, [token])

  if (invite === undefined) return <Shell lead="Se verifică invitația…">{null}</Shell>
  if (invite === null)
    return (
      <Shell lead={lookupError || 'Linkul nu conține o invitație.'}>
        <p className="auth-foot">Cere managerului care te-a invitat un link nou. Dacă ai deja cont, <a href="/login">intră de aici</a>.</p>
      </Shell>
    )

  const short = password.length > 0 && password.length < MIN_PASSWORD
  const mismatch = again.length > 0 && again !== password
  return (
    <Shell lead={`Ești invitat ca manager. Contul va fi pe ${invite.email}.`}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (short || mismatch || !name.trim()) return
          setBusy(true)
          setError('')
          try {
            await api.acceptInvite(token, name.trim(), password)
            location.href = '/'
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
            setBusy(false)
          }
        }}
      >
        <label className="field">
          <span className="label">Numele tău</span>
          <input className="input" autoComplete="name" required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nume și prenume" />
        </label>
        <label className="field">
          <span className="label">Parolă</span>
          <input className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="pw-hint" />
          <small id="pw-hint" className={short ? 'field-error' : 'hint'}>
            Cel puțin {MIN_PASSWORD} caractere.
          </small>
        </label>
        <label className="field">
          <span className="label">Parola din nou</span>
          <input className="input" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
          {mismatch && <small className="field-error">Parolele nu coincid.</small>}
        </label>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary wide" disabled={busy || short || mismatch || !name.trim() || !password} aria-busy={busy}>
          Fă-mi contul
        </button>
      </form>
    </Shell>
  )
}

const page = document.body.dataset.page
createRoot(document.getElementById('root')!).render(<StrictMode>{page === 'invite' ? <Invite /> : <Login />}</StrictMode>)
