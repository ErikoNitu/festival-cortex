import { Link } from 'react-router'
import type { Incident } from '../../api'
import { lookup, useData, useScopeDepartments, useStore } from '../../state/store'
import { isOpen, useNow } from '../../lib/derive'
import { impactOf } from '../../lib/impact'

// Reports (feature list §15): today in numbers, set as sentences and plain tables (no KPI tiles,
// DESIGN.md "Don't"). Live during the festival; the post-festival report is generated at the end.

const median = (xs: number[]) => {
  if (!xs.length) return undefined
  const s = xs.slice().sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
const mins = (ms?: number) => (ms === undefined ? '–' : `${Math.max(1, Math.round(ms / 60_000))} min`)

export function Reports() {
  const d = useData()
  const scope = useScopeDepartments()
  const open = useStore((s) => s.open)
  const now = useNow(60_000)
  const incidents = d.incidents.filter((i) => i.status !== 'merged' && (!scope || scope.includes(i.departmentId)))

  // Attendee impact minutes: people affected × minutes open, per incident.
  const impactMin = (i: Incident) => impactOf(d, i, now).people * Math.max(1, Math.round(((i.resolvedAt ?? now) - i.createdAt) / 60_000))
  const byImpact = incidents.map((i) => ({ i, m: impactMin(i) })).sort((a, b) => b.m - a.m)
  const totalImpact = byImpact.reduce((n, x) => n + x.m, 0)

  const depts = d.departments.filter((x) => !scope || scope.includes(x.id))
  const rows = depts.map((dept) => {
    const mine = incidents.filter((i) => i.departmentId === dept.id)
    const sla = (i: Incident) => d.config.slaMinutes[i.priority]
    return {
      dept,
      open: mine.filter(isOpen).length,
      closed: mine.filter((i) => i.status === 'resolved').length,
      ack: median(mine.filter((i) => i.acknowledgedAt).map((i) => i.acknowledgedAt! - i.createdAt)),
      fix: median(mine.filter((i) => i.resolvedAt).map((i) => i.resolvedAt! - i.createdAt)),
      late: mine.filter((i) => ((i.resolvedAt ?? now) - i.createdAt) / 60_000 > sla(i).resolve).length,
    }
  })

  // Where problems happen, and what keeps coming back (same kind, same place).
  const byZone = d.zones
    .map((z) => ({ z, n: incidents.filter((i) => i.zoneId === z.id).length }))
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n)
  const recurring = Object.values(
    incidents.reduce<Record<string, Incident[]>>((acc, i) => {
      const k = `${i.categoryId}|${i.pointId ?? i.zoneId}`
      ;(acc[k] ??= []).push(i)
      return acc
    }, {}),
  ).filter((g) => g.length > 1 || g.some((i) => /same block reported|again|recurring/i.test(i.ai.summary)))

  const fromApp = incidents.reduce((n, i) => n + (i.publicReports?.length ?? 0), 0) + d.tasks.filter((t) => t.requestedBy).length

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">Reports</h1>
          <p className="muted">Today so far, live. The post-festival report (every department, each partner's report, a comparison with the last edition and what to change) is written when the festival ends.</p>
        </div>
      </div>

      <section className="report">
        <h2 className="h2">Who it touched</h2>
        <p className="lead num">
          About <strong>{Math.round(totalImpact).toLocaleString('en-GB')}</strong> attendee-minutes affected today: people affected by a problem, times the minutes it lasted.
        </p>
        <ol className="report-list">
          {byImpact.slice(0, 3).map(({ i, m }) => (
            <li key={i.id}>
              <button className="textbtn" onClick={() => open({ type: 'incident', id: i.id }, 'replace')}>
                {i.title}
              </button>{' '}
              <span className="muted num">{Math.round(m).toLocaleString('en-GB')} attendee-minutes{isOpen(i) ? ', still open' : ''}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="report">
        <h2 className="h2">How fast, by team</h2>
        <table className="report-table">
          <thead>
            <tr>
              <th scope="col">Team</th>
              <th scope="col">Open</th>
              <th scope="col">Closed</th>
              <th scope="col">First answer</th>
              <th scope="col">Fixed in</th>
              <th scope="col">Over target</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.dept.id}>
                <th scope="row">{r.dept.name}</th>
                <td>{r.open}</td>
                <td>{r.closed}</td>
                <td>{mins(r.ack)}</td>
                <td>{mins(r.fix)}</td>
                <td className={r.late ? 'on-paper-needs' : ''}>{r.late}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted">Medians. Targets come from Setup, “How fast, in minutes”.</p>
      </section>

      <section className="report">
        <h2 className="h2">Where</h2>
        <p>
          {byZone.map((x, k) => (
            <span key={x.z.id}>
              {k > 0 && ', '}
              {x.z.name} <span className="num">{x.n}</span>
            </span>
          ))}
          .
        </p>
        {recurring.length > 0 && (
          <>
            <h3 className="h3">Keeps coming back</h3>
            <ul className="report-list">
              {recurring.map((g) => (
                <li key={g[0].id}>
                  {lookup.category(d, g[0].categoryId)?.name} at {lookup.point(d, g[0].pointId)?.name ?? lookup.zone(d, g[0].zoneId)?.name}:{' '}
                  <span className="muted">{g.length > 1 ? `${g.length} times today` : 'also yesterday at a similar time'}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="report">
        <h2 className="h2">From the festival app</h2>
        <p>
          {fromApp} reports and requests from fans, parents, artists, partners and suppliers today. <Link to="/requests">See them in Requests</Link>.
        </p>
      </section>
    </div>
  )
}
