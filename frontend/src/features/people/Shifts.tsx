import type { Person } from '../../api'
import { lookup, useData, useScopeDepartments, useStore } from '../../state/store'
import { clock, useNow } from '../../lib/derive'

// Shifts (feature list §14): who works when, on one time spine per department, 4 hours back and
// 8 hours ahead. Shift times come from each person's availability (the demo has no rota yet): on
// shift now, on a break, or off and due back later. Gaps show where nobody is on.

const HOUR = 3_600_000
const BACK = 4 * HOUR
const AHEAD = 8 * HOUR

const hash = (s: string) => {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0
  return Math.abs(h)
}

/** A person's shift (start, end) and break, placed around now from their availability. */
export function shiftOf(p: Person, now: number) {
  const h = hash(p.id)
  const len = 8 * HOUR
  if (p.availability === 'off_shift') {
    const start = now + (1 + (h % 6)) * HOUR
    return { start, end: start + len, breakAt: start + 4 * HOUR }
  }
  const start = now - (1 + (h % 5)) * HOUR - (h % 4) * 15 * 60_000
  const breakAt = p.availability === 'break' ? now - 10 * 60_000 : start + 4 * HOUR
  return { start, end: start + len, breakAt }
}

export function Shifts() {
  const d = useData()
  const scope = useScopeDepartments()
  const open = useStore((s) => s.open)
  const now = useNow(60_000)
  const from = now - BACK
  const span = BACK + AHEAD
  const x = (t: number) => `${Math.max(0, Math.min(100, ((t - from) / span) * 100))}%`
  const w = (a: number, b: number) => `${Math.max(0, ((Math.min(b, from + span) - Math.max(a, from)) / span) * 100)}%`
  const ticks = Array.from({ length: 7 }, (_, k) => Math.ceil(from / (2 * HOUR)) * 2 * HOUR + k * 2 * HOUR).filter((t) => t < from + span)
  const depts = d.departments.filter((x2) => !scope || scope.includes(x2.id))

  return (
    <div className="shifts">
      <div className="shift-scale" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ left: x(t) }}>
            {clock(t)}
          </span>
        ))}
      </div>
      {depts.map((dept) => {
        const people = d.people.filter((p) => p.departmentId === dept.id)
        const later = people.filter((p) => shiftOf(p, now).start > now)
        const on = people.filter((p) => p.availability === 'on_shift').length
        // The next hour with nobody on from this department, if any.
        let gap: number | undefined
        for (let t = now; t < now + AHEAD; t += 30 * 60_000) {
          if (!people.some((p) => {
            const s = shiftOf(p, now)
            return s.start <= t && s.end > t
          })) { gap = t; break }
        }
        return (
          <section key={dept.id} className="shift-dept" aria-labelledby={`sd-${dept.id}`}>
            <h2 id={`sd-${dept.id}`} className="shift-head">
              <span className="sign">{dept.name}</span>
              <span className="muted small num">
                {on} on now{later.length ? `, ${later.length} later` : ''}
                {gap ? (
                  <>
                    {' · '}
                    <span className="on-paper-needs">nobody on from {clock(gap)}</span>
                  </>
                ) : null}
              </span>
            </h2>
            {people.map((p) => {
              const s = shiftOf(p, now)
              return (
                <button key={p.id} className="shift-row" onClick={() => open({ type: 'person', id: p.id }, 'replace')} aria-label={`${p.name}, ${clock(s.start)} to ${clock(s.end)}${p.availability === 'break' ? ', on a break now' : ''}`}>
                  <span className="shift-name">
                    {p.name}
                    <small>{p.title}</small>
                  </span>
                  <span className="shift-track">
                    <i className={`shift-block ${p.availability}`} style={{ left: x(s.start), width: w(s.start, s.end) }} />
                    <i className="shift-break" style={{ left: x(s.breakAt), width: w(s.breakAt, s.breakAt + 30 * 60_000) }} />
                    <i className="shift-now" style={{ left: x(now) }} />
                  </span>
                </button>
              )
            })}
          </section>
        )
      })}
      <p className="small muted">Times follow each person’s availability until the rota is connected. {lookup.person(d, 'u-elena') ? 'Breaks are 30 minutes.' : ''}</p>
    </div>
  )
}
