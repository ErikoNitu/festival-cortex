// Tickets and incidents as red pins on the Live map (the one hue on the map, by the user's request).
// A pin stands at a deterministic point in its zone; one that just arrived drops in with shockwaves, an
// open one keeps a slow ripple, an assigned one is calm with a check. Three or more in a zone also get a count.
import type { Mark } from './OctaMap'
import { isOpen } from './live'
import type { Incident } from './store'
import { scatter, type World } from './world'

const FRESH_MS = 2500
const SCALE = [0.8, 0.8, 1, 1.2, 1.45]

export function pinMarks(world: World, incidents: Record<string, Incident>, fresh: Record<string, number>, minCount = 3): Mark[] {
  const marks: Mark[] = []
  const perZone: Record<string, number> = {}
  const now = Date.now()
  for (const i of Object.values(incidents).filter(isOpen)) {
    const p = i.reported.payload as { zone?: string; severity?: number }
    const z = world.zoneById[p.zone ?? ''] // "unknown" zone: list only, nowhere to stand
    if (!z) continue
    perZone[z.id] = (perZone[z.id] ?? 0) + 1
    marks.push({ id: i.id, at: scatter(z, i.id), look: 'pin', severity: p.severity ?? 3, assigned: !!i.assignee, fresh: now - (fresh[i.id] ?? 0) < FRESH_MS })
  }
  for (const [id, n] of Object.entries(perZone)) if (n >= minCount) marks.push({ id, at: [world.zoneById[id].center[0], world.zoneById[id].center[1] + 36], look: 'count', label: `${n} tichete` })
  return marks
}

const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7) >>> 0

/** Tip of the teardrop at (0,0), head 28 above. */
export function Pin({ m }: { m: Mark }) {
  const sev = Math.min(5, Math.max(1, m.severity ?? 3))
  const sc = SCALE[sev - 1]
  const period = sev >= 5 ? 1400 : 2400
  return (
    <>
      {m.fresh && [0, 250, 500].map((d) => <ellipse key={d} className="pin-shock" rx={70} ry={35} style={{ animationDelay: `${d}ms` }} />)}
      {!m.assigned && <ellipse className="pin-rip" rx={28} ry={14} style={{ animationDuration: `${period}ms`, animationDelay: `-${hash(m.id) % period}ms` }} />}
      <g transform={`scale(${sc})`}>
        <g className={m.fresh ? 'pin-drop' : undefined}>
          <path className="pin-shape" d="M0 0C-4-8-12-16-12-28a12 12 0 1 1 24 0C12-16 4-8 0 0Z" />
          <circle cy={-28} r={4.5} />
          {m.assigned && (
            <>
              <circle className="pin-badge" cx={11} cy={-40} r={7.5} />
              <path className="pin-check" d="M7.5-40l2.6 2.6 4.6-5.2" />
            </>
          )}
        </g>
      </g>
      <circle className="hit" cy={-20 * sc} r={20 * sc} />
    </>
  )
}

export function CountBubble({ m }: { m: Mark }) {
  return (
    <>
      <circle className="pin-count" r={14} />
      <text y={6} textAnchor="middle">
        {m.label?.split(' ')[0]}
      </text>
      <title>{m.label}</title>
    </>
  )
}
