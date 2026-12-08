import { useStore } from '../../state/store'
import { CortexMark } from '../../components/ui'

// Demo accounts. With the real backend this becomes SSO or phone login.
const ACCOUNTS = [
  { id: 'u-elena', name: 'Elena Marin', role: 'Organizer, sees the whole festival' },
  { id: 'u-radu', name: 'Radu Ionescu', role: 'Head of Technical' },
  { id: 'u-ioana', name: 'Ioana Pop', role: 'Head of Production' },
  { id: 'u-andrei', name: 'Andrei Stan', role: 'Head of Security' },
]

export function SignIn() {
  const { status, error, signIn } = useStore()
  const loading = status === 'loading'
  return (
    <main className="signin">
      <section>
        <div className="wordmark" style={{ marginBottom: 40 }}>
          <CortexMark size={20} /> Cortex
        </div>
        <h1 className="display">Thousands of people. One operational brain.</h1>
      </section>
      <section aria-labelledby="signin-h">
        <h2 id="signin-h" className="h2" style={{ marginBottom: 12 }}>Sign in as</h2>
        <div className="rows signin-list">
          {ACCOUNTS.map((a) => (
            <button key={a.id} className="row" disabled={loading} onClick={() => signIn(a.id)}>
              <span>
                <span className="t">{a.name}</span>
                <span className="c">{a.role}</span>
              </span>
              <span aria-hidden="true" style={{ fontSize: 20 }}>→</span>
            </button>
          ))}
        </div>
        {loading && <p role="status" className="muted">Opening the festival…</p>}
        {error && <p role="alert" className="on-paper-needs">{error}</p>}
      </section>
    </main>
  )
}
