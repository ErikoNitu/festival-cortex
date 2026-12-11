// The "needs you" queue: the only things a human has to decide right now,
// in the order they should be decided. Used by Now, Needs you and the nav count.
import type { EntityRef, Incident, Insight, Snapshot } from '../api'
import { lookup } from '../state/store'
import { byPriority, isOpen } from './derive'

export type DecisionAction =
  | { type: 'insight'; id: string; label: string }
  | { type: 'assign'; incidentId: string; label: string }
  | { type: 'open'; ref: EntityRef; label: string }
  | { type: 'reply'; personId: string; label: string }
  /** Staff moving their own work on: confirm, start, finish. */
  | { type: 'progress'; ref: EntityRef; status: 'acknowledged' | 'in_progress' | 'resolved' | 'done'; label: string }

export interface Decision {
  key: string
  tone: 'critical' | 'ai' | 'normal'
  kicker: string[]
  title: string
  body: string
  primary: DecisionAction
  secondary?: DecisionAction
  ref?: EntityRef
  at: number
}

const mins = (ms: number) => Math.max(1, Math.round(ms / 60_000))

/** Zones the reports came from (a reporter's zone, else the incident's). */
function reportZones(d: Snapshot, incidents: Incident[]) {
  return [...new Set(incidents.flatMap((i) => i.reporterIds.map((r) => lookup.person(d, r)?.zoneId ?? i.zoneId)))]
}

function placeList(d: Snapshot, incidents: Incident[]) {
  const names = reportZones(d, incidents).map((z) => lookup.zone(d, z)?.name).filter(Boolean) as string[]
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function ownerPhrase(d: Snapshot, i: Incident) {
  const p = lookup.person(d, i.assigneeId)
  if (!p) return 'nobody on it yet'
  const first = p.name.split(' ')[0]
  if (i.status === 'assigned') return `${first} hasn't confirmed`
  if (i.status === 'acknowledged') return `${first} is on the way`
  if (i.status === 'in_progress') return `${first} is fixing it`
  return first
}

function relevant(d: Snapshot, x: Insight, scope: string[] | null) {
  if (!scope) return true
  return x.refs.some((r) => {
    if (r.type === 'incident') return scope.includes(lookup.incident(d, r.id)?.departmentId ?? '')
    if (r.type === 'task') return scope.includes(lookup.task(d, r.id)?.departmentId ?? '')
    if (r.type === 'person') return scope.includes(lookup.person(d, r.id)?.departmentId ?? '')
    return false
  })
}

export function buildQueue(d: Snapshot, scope: string[] | null, now = Date.now()): Decision[] {
  const out: Decision[] = []
  const used = new Set<string>()
  const open = d.incidents.filter((i) => isOpen(i) && (!scope || scope.includes(i.departmentId))).sort(byPriority)
  // A suggestion about incidents that are all closed no longer needs anyone.
  const stillLive = (x: Insight) => { const inc = x.refs.filter((r) => r.type === 'incident').map((r) => lookup.incident(d, r.id)); return !inc.length || inc.some((i) => i && isOpen(i)) }
  const insights = d.insights.filter((x) => x.status === 'open' && relevant(d, x, scope) && stillLive(x)).sort((a, b) => b.createdAt - a.createdAt)

  // 1. Critical incidents. If Cortex suspects related reports, the decision is the merge.
  for (const i of open.filter((x) => x.priority === 'critical')) {
    const related = i.relatedIds.map((id) => lookup.incident(d, id)).filter((x): x is Incident => !!x && isOpen(x))
    const merge = insights.find((x) => x.action?.kind === 'merge_incidents' && x.action.params.targetId === i.id)
    const cluster = [i, ...related]
    const reports = cluster.reduce((n, x) => n + x.reporterIds.length + (x.publicReports?.length ?? 0), 0)
    if (merge) used.add(merge.id)
    out.push({
      key: i.id,
      tone: 'critical',
      kicker: ['Critical', `${reports} report${reports === 1 ? '' : 's'} in ${mins(now - i.createdAt)} min`, ownerPhrase(d, i)],
      title: (() => {
        const n = reportZones(d, cluster).length
        return n > 1 ? `${i.title.replace(/ at .*$/, '')} in ${n} places` : i.title
      })(),
      body: merge
        ? `${placeList(d, cluster)}. Cortex thinks it's one fault${i.ai.probableCause ? `: ${i.ai.probableCause.split(' (')[0]}` : ''}.`
        : i.ai.probableCause
          ? `${placeList(d, cluster)}. Probable cause: ${i.ai.probableCause.split(' (')[0]}.`
          : `${lookup.point(d, i.pointId)?.name ?? lookup.zone(d, i.zoneId)?.name}. ${i.description}`,
      primary: merge ? { type: 'insight', id: merge.id, label: 'Merge into one incident' } : !i.assigneeId ? { type: 'assign', incidentId: i.id, label: 'Assign' } : { type: 'open', ref: { type: 'incident', id: i.id }, label: 'Open' },
      secondary: merge || !i.assigneeId ? { type: 'open', ref: { type: 'incident', id: i.id }, label: 'Open' } : undefined,
      ref: { type: 'incident', id: i.id },
      at: i.createdAt,
    })
  }

  // 2. Incidents nobody owns.
  for (const i of open.filter((x) => !x.assigneeId && x.priority !== 'critical')) {
    out.push({
      key: i.id,
      tone: 'normal',
      kicker: [`${i.priority.charAt(0).toUpperCase()}${i.priority.slice(1)}`, `reported ${mins(now - i.createdAt)} min ago`, 'no owner'],
      title: i.title,
      body: i.ai.suggestedActions[0] ? `Cortex suggests: ${i.ai.suggestedActions[0]}.` : i.description,
      primary: { type: 'assign', incidentId: i.id, label: 'Assign' },
      secondary: { type: 'open', ref: { type: 'incident', id: i.id }, label: 'Open' },
      ref: { type: 'incident', id: i.id },
      at: i.createdAt,
    })
  }

  // 3. Cortex suggestions waiting for a yes or no.
  for (const x of insights.filter((y) => !used.has(y.id))) {
    out.push({
      key: x.id,
      tone: 'ai',
      kicker: [`Cortex · ${Math.round(x.confidence * 100)}% sure`],
      title: x.title,
      body: x.body.split('. ')[0] + '.',
      primary: { type: 'insight', id: x.id, label: x.action?.label ?? 'Accept' },
      secondary: { type: 'open', ref: { type: 'insight', id: x.id }, label: 'Why?' },
      ref: x.refs.find((r) => r.type === 'incident' || r.type === 'zone') ?? { type: 'insight', id: x.id },
      at: x.createdAt,
    })
  }

  // 4. WhatsApp questions Cortex couldn't answer.
  for (const m of d.messages.filter((y) => y.needsHuman).sort((a, b) => b.at - a.at)) {
    const p = lookup.person(d, m.personId)
    if (scope && p && !scope.includes(p.departmentId)) continue
    out.push({
      key: m.id,
      tone: 'normal',
      kicker: [`${p?.name ?? 'Someone'} asked ${mins(now - m.at)} min ago`],
      title: `Answer ${p?.name.split(' ')[0] ?? 'them'}`,
      body: `“${m.transcript ?? m.text}”`,
      primary: { type: 'reply', personId: m.personId, label: 'Reply on WhatsApp' },
      ref: { type: 'person', id: m.personId },
      at: m.at,
    })
  }
  return out
}

/**
 * A staff member's or volunteer's own work, next first: what they have not confirmed yet, then what
 * they are on. The only decisions that are theirs; everything else stays with their managers.
 */
export function buildMyQueue(d: Snapshot, userId: string, now = Date.now()): Decision[] {
  const out: Decision[] = []
  const incidents = d.incidents.filter((i) => i.assigneeId === userId && isOpen(i)).sort(byPriority)
  for (const i of incidents) {
    const place = lookup.point(d, i.pointId)?.name ?? lookup.zone(d, i.zoneId)?.name ?? ''
    const step =
      i.status === 'assigned' || i.status === 'new'
        ? { status: 'acknowledged' as const, label: "I'm on my way" }
        : i.status === 'acknowledged'
          ? { status: 'in_progress' as const, label: "I'm fixing it" }
          : { status: 'resolved' as const, label: "It's fixed" }
    out.push({
      key: `mine-${i.id}`,
      tone: i.priority === 'critical' ? 'critical' : 'normal',
      kicker: [i.priority === 'critical' ? 'Critical' : i.status === 'assigned' ? 'New for you' : 'Yours', `${i.code}`, `${mins(now - i.createdAt)} min ago`],
      title: i.title,
      body: `${place}. ${i.description && i.description !== i.title ? i.description : ''}`.trim(),
      primary: { type: 'progress', ref: { type: 'incident', id: i.id }, ...step },
      secondary: { type: 'open', ref: { type: 'incident', id: i.id }, label: 'Open' },
      ref: { type: 'incident', id: i.id },
      at: i.createdAt,
    })
  }
  for (const t of d.tasks.filter((x) => x.assigneeId === userId && x.status !== 'done')) {
    const step = t.status === 'assigned' || t.status === 'pending' ? { status: 'acknowledged' as const, label: 'OK, I have it' } : t.status === 'acknowledged' ? { status: 'in_progress' as const, label: 'Starting' } : { status: 'done' as const, label: 'Done' }
    out.push({
      key: `mine-${t.id}`,
      tone: 'normal',
      kicker: [t.status === 'assigned' ? 'New task' : 'Your task', t.code, t.dueAt ? `due ${new Date(t.dueAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''].filter(Boolean),
      title: t.title,
      body: t.description,
      primary: { type: 'progress', ref: { type: 'task', id: t.id }, ...step },
      secondary: { type: 'open', ref: { type: 'task', id: t.id }, label: 'Open' },
      ref: { type: 'task', id: t.id },
      at: t.createdAt,
    })
  }
  return out
}
