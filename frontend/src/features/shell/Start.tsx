import { CortexMark } from '../../components/CortexMark'
import { Brain } from '../brain/Brain'

// The ticket board is its own site; run locally (python -m uvicorn app.main:app --port 6767), it is on :6767.
const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
const TICKETS_URL = local ? 'http://localhost:6767/' : 'https://hack.alexmicu.site/'

// The start page: what Cortex is, the brain, and the ways in.
export function Start() {
  return (
    <main className="start">
      <section className="start-copy">
        <div className="wordmark">
          <CortexMark size={20} /> Cortex
        </div>
        <h1 className="display">Thousands of people. One operational brain.</h1>
        <p className="lead start-lead">The people running the festival, connected through one brain that knows what is happening right now.</p>
        <nav className="start-ways" aria-label="Ways in">
          <a className="start-way" href="/octa">
            <b>The twin</b>
            <span>Forecasts before the festival, the live map and dispatch during it.</span>
          </a>
          <a className="start-way" href={TICKETS_URL}>
            <b>Tickets</b>
            <span>The ticket board: WhatsApp reports become tickets, and the team's messages.</span>
          </a>
        </nav>
      </section>
      <Brain className="start-brain" />
    </main>
  )
}
