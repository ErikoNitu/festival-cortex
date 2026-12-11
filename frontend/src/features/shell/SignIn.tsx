import { Link } from 'react-router'
import { useStore } from '../../state/store'
import { useApp } from '../../state/app'
import { CortexMark } from '../../components/ui'

// Signing in, one page per surface (the start page, with the brain, is separate).
// Demo accounts: with the real backend the console becomes SSO, the festival app a phone login.
const CONSOLE = [
  { id: 'u-elena', name: 'Elena Marin', role: 'Organizer, sees the whole festival' },
  { id: 'u-radu', name: 'Radu Ionescu', role: 'Head of Technical' },
  { id: 'u-ioana', name: 'Ioana Pop', role: 'Head of Production' },
  { id: 'u-andrei', name: 'Andrei Stan', role: 'Head of Security' },
  { id: 'u-maria', name: 'Maria Gheorghe', role: 'Gate volunteer: her own work and the map' },
  { id: 'u-stefan', name: 'Ștefan Pavel', role: 'Steward: his own work and the map' },
  { id: 'u-razvan', name: 'Răzvan Moldovan', role: 'Audio engineer: his own work and the map' },
]
const FESTIVAL_APP = [
  { id: 'g-fan', name: 'Alex Dumitru', role: 'Fan' },
  { id: 'g-parent', name: 'Mihaela Stoica', role: 'Parent of a 16-year-old, at home' },
  { id: 'g-artist', name: 'Dan Petrescu', role: "An artist's tour manager" },
  { id: 'g-partner', name: 'Irina Matei', role: 'Partner, brand activation' },
  { id: 'g-supplier', name: 'Vlad Ene', role: 'Supplier, delivering ice' },
]

export function SignIn({ surface }: { surface: 'console' | 'app' }) {
  const { status, error, signIn } = useStore()
  const app = useApp()
  const loading = status === 'loading' || app.status === 'loading'
  const accounts = surface === 'console' ? CONSOLE : FESTIVAL_APP
  const go = (id: string) => {
    localStorage.setItem('cortex.surface', surface)
    return surface === 'console' ? signIn(id) : app.signIn(id)
  }
  const failure = error ?? app.error
  return (
    <main className="signin-page">
      <header className="signin-head">
        <Link to="/" className="wordmark" aria-label="Cortex, start page">
          <CortexMark size={18} /> Cortex
        </Link>
        <Link to="/" className="textbtn">
          ← Back
        </Link>
      </header>
      <section className="signin-body" aria-labelledby="signin-h">
        <h1 id="signin-h" className="display signin-title">
          {surface === 'console' ? 'Sign in to the console' : 'The festival app'}
        </h1>
        <p className="lead muted">{surface === 'console' ? 'For the people who run the festival: managers, staff and volunteers.' : 'For everyone else: fans, parents, artists, partners and suppliers.'}</p>
        <div className="rows signin-list">
          {accounts.map((a) => (
            <button key={a.id} className="row" disabled={loading} onClick={() => go(a.id)}>
              <span>
                <span className="t">{a.name}</span>
                <span className="c">{a.role}</span>
              </span>
              <span aria-hidden="true" style={{ fontSize: 20 }}>
                →
              </span>
            </button>
          ))}
        </div>
        {loading && (
          <p role="status" className="muted">
            Opening the festival…
          </p>
        )}
        {failure && (
          <p role="alert" className="on-paper-needs">
            {failure}
          </p>
        )}
        <p className="small muted">
          {surface === 'console' ? (
            <>
              Not running the festival? <Link to="/sign-in/app">Open the festival app</Link>.
            </>
          ) : (
            <>
              Working at the festival? <Link to="/sign-in/console">Sign in to the console</Link>.
            </>
          )}
        </p>
      </section>
    </main>
  )
}
