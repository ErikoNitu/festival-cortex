import { Link } from 'react-router'
import { CortexMark } from '../../components/ui'
import { Brain } from '../brain/Brain'

// The start page: what Cortex is, the brain, and the two ways in. Signing in is its own page.
export function Start() {
  return (
    <main className="start">
      <section className="start-copy">
        <div className="wordmark">
          <CortexMark size={20} /> Cortex
        </div>
        <h1 className="display">Thousands of people. One operational brain.</h1>
        <p className="lead start-lead">Fans, parents, artists, partners, suppliers and the people running the festival, connected through one brain that knows what is happening right now.</p>
        <nav className="start-ways" aria-label="Ways in">
          <Link className="start-way" to="/sign-in/console">
            <b>The console</b>
            <span>For the people who run the festival: managers, staff and volunteers.</span>
          </Link>
          <Link className="start-way" to="/sign-in/app">
            <b>The festival app</b>
            <span>For everyone else: fans, parents, artists, partners and suppliers.</span>
          </Link>
          <a className="start-way" href="/octa">
            <b>The twin</b>
            <span>Forecasts before the festival, the live map and dispatch during it.</span>
          </a>
          <a className="start-way" href="https://hack.alexmicu.site/" target="_blank" rel="noopener noreferrer">
            <b>Tickets ↗</b>
            <span>The ticket board: WhatsApp reports become tickets, queues and assignments.</span>
          </a>
        </nav>
      </section>
      <Brain className="start-brain" />
    </main>
  )
}
