// Mock copilot: answers are computed from the same data the UI shows, so every
// claim links back to a real incident, task, project, department or person.
import type { CopilotAction, CopilotAnswer, EntityRef, Incident, Person, Permission, Snapshot, Task } from '../types'
import { OPEN_STATUSES, PRIORITIES } from '../types'
import { normalize, openLoad } from './brain'

const MIN = 60_000
const r = (type: EntityRef['type'], id: string) => `[[${type}:${id}]]`
const mins = (ms: number) => Math.max(1, Math.round(ms / MIN))
let seq = 0

interface Ctx {
  db: Snapshot
  user: Person
  perms: Permission[]
  now: number
  scope: string[] | null // department ids, null = whole festival
}

function inScope(ctx: Ctx, departmentId: string) {
  return !ctx.scope || ctx.scope.includes(departmentId)
}

function openIncidents(ctx: Ctx) {
  return ctx.db.incidents
    .filter((i) => OPEN_STATUSES.includes(i.status) && inScope(ctx, i.departmentId))
    .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.createdAt - b.createdAt)
}

function overdueTasks(ctx: Ctx) {
  return ctx.db.tasks.filter((t) => t.status !== 'done' && t.dueAt && t.dueAt < ctx.now && inScope(ctx, t.departmentId))
}

function blockedTasks(ctx: Ctx) {
  const done = new Set(ctx.db.tasks.filter((t) => t.status === 'done').map((t) => t.id))
  return ctx.db.tasks.filter((t) => t.status !== 'done' && inScope(ctx, t.departmentId) && (t.status === 'blocked' || t.dependsOn.some((d) => !done.has(d))))
}

function deptLoad(ctx: Ctx) {
  return ctx.db.departments
    .filter((d) => inScope(ctx, d.id))
    .map((d) => {
      const open = ctx.db.incidents.filter((i) => i.departmentId === d.id && OPEN_STATUSES.includes(i.status)).length
      const tasks = ctx.db.tasks.filter((t) => t.departmentId === d.id && t.status !== 'done' && (t.kind === 'ops' || (t.dueAt ?? Infinity) < ctx.now + 2 * 60 * MIN)).length
      const onShift = ctx.db.people.filter((p) => p.departmentId === d.id && p.availability === 'on_shift').length
      return { d, open, tasks, onShift, ratio: (open + tasks) / d.capacity }
    })
    .sort((a, b) => b.ratio - a.ratio)
}

function incidentLine(ctx: Ctx, i: Incident) {
  const who = i.assigneeId ? `${r('person', i.assigneeId)}` : '**no assignee yet**'
  const ack = i.status === 'assigned' ? `, not acknowledged after ${mins(ctx.now - i.updatedAt)} min` : ''
  return `- ${r('incident', i.id)} **${i.priority}** · ${who}${ack}`
}

function taskLine(ctx: Ctx, t: Task) {
  const late = t.dueAt && t.dueAt < ctx.now ? ` · **${mins(ctx.now - t.dueAt)} min overdue**` : t.dueAt ? ` · due in ${mins(t.dueAt - ctx.now)} min` : ''
  return `- ${r('task', t.id)}${t.assigneeId ? ` · ${r('person', t.assigneeId)}` : ''}${late}`
}

function collectRefs(text: string): EntityRef[] {
  const out: EntityRef[] = []
  for (const m of text.matchAll(/\[\[(\w+):([\w-]+)\]\]/g)) out.push({ type: m[1] as EntityRef['type'], id: m[2] })
  return out
}

function answer(text: string, basis: string, actions: CopilotAction[] = []): CopilotAnswer {
  return { id: `ans-${++seq}`, text, refs: collectRefs(text), basis, actions }
}

function findPerson(ctx: Ctx, q: string): Person | undefined {
  const t = normalize(q)
  return ctx.db.people.find((p) => {
    const n = normalize(p.name)
    return t.includes(n) || t.includes(n.split(' ')[0] + ' ') || t.endsWith(n.split(' ')[0])
  })
}

function findIncident(ctx: Ctx, q: string): Incident | undefined {
  const m = q.match(/inc-?(\d{3,5})/i)
  if (m) return ctx.db.incidents.find((i) => i.code === `INC-${m[1]}`)
  return undefined
}

// ---------------- intents ----------------

function critical(ctx: Ctx): CopilotAnswer {
  const open = openIncidents(ctx)
  const top = open.filter((i) => i.priority === 'critical' || i.priority === 'high').slice(0, 5)
  const insights = ctx.db.insights.filter((x) => x.status === 'open').slice(0, 2)
  if (!top.length && !insights.length) return answer('Nothing critical or high is open right now. ' + (open.length ? `${open.length} lower-priority incidents are being handled.` : ''), `${open.length} open incidents`)
  const lines = [`**${top.length} high-impact incident${top.length === 1 ? '' : 's'} open**${ctx.scope ? ' in your departments' : ''}:`, ...top.map((i) => incidentLine(ctx, i))]
  if (insights.length) lines.push('', '**Also flagged by Cortex (hypotheses, not confirmed):**', ...insights.map((x) => `- ${r('insight', x.id)} (${Math.round(x.confidence * 100)}% confidence)`))
  const actions: CopilotAction[] = []
  const unassigned = top.find((i) => !i.assigneeId)
  if (unassigned) {
    actions.push({ id: `act-${++seq}`, kind: 'escalate_incident', summary: `Escalate ${unassigned.code} to its department head`, params: { incidentId: unassigned.id }, permission: 'incident.escalate' })
  }
  return answer(lines.join('\n'), `${open.length} open incidents, ${ctx.db.insights.filter((x) => x.status === 'open').length} open insights`, actions)
}

function behind(ctx: Ctx): CopilotAnswer {
  const rows = ctx.db.projects
    .filter((p) => inScope(ctx, p.departmentId))
    .map((p) => {
      const tasks = ctx.db.tasks.filter((t) => t.projectId === p.id)
      const late = tasks.filter((t) => t.status !== 'done' && t.dueAt && t.dueAt < ctx.now)
      const lateMs = p.milestones.filter((m) => !m.done && m.dueAt < ctx.now)
      return { p, late, lateMs }
    })
    .filter((x) => x.late.length || x.lateMs.length)
  if (!rows.length) return answer('All projects are on schedule: no overdue milestones or tasks.', `${ctx.db.projects.length} projects`)
  const lines = rows.flatMap(({ p, late, lateMs }) => [
    `**${r('project', p.id)}** · ${lateMs.length} overdue milestone${lateMs.length === 1 ? '' : 's'}, ${late.length} overdue task${late.length === 1 ? '' : 's'}`,
    ...late.map((t) => taskLine(ctx, t)),
  ])
  return answer(lines.join('\n'), `${ctx.db.projects.length} projects, milestones and task due dates`)
}

function why(ctx: Ctx, q: string): CopilotAnswer {
  const t = normalize(q)
  const project =
    ctx.db.projects.find((p) => normalize(p.name).split(' ').filter((w) => w.length > 3).some((w) => t.includes(w))) ??
    ctx.db.projects.find((p) => t.includes('main') && p.id === 'pr-main')
  if (!project) return fallback(ctx, q)
  const tasks = ctx.db.tasks.filter((x) => x.projectId === project.id && x.status !== 'done')
  const late = tasks.filter((x) => x.dueAt && x.dueAt < ctx.now)
  const blocked = tasks.filter((x) => x.status === 'blocked' || x.dependsOn.some((d) => ctx.db.tasks.find((y) => y.id === d)?.status !== 'done'))
  const root = late[0] ?? blocked[0]
  const lines = [`${r('project', project.id)} is behind because of a dependency chain:`]
  if (root) {
    lines.push(`- ${r('task', root.id)} is ${root.dueAt && root.dueAt < ctx.now ? `**${mins(ctx.now - root.dueAt)} min overdue**` : 'still open'}${root.assigneeId ? `, held by ${r('person', root.assigneeId)}` : ''}.`)
    const dependents = tasks.filter((x) => x.dependsOn.includes(root.id))
    for (const d of dependents) lines.push(`- ${r('task', d.id)} waits on it${d.status === 'blocked' ? ' and is marked **blocked**' : ''}.`)
    if (root.assigneeId) {
      const load = openLoad(ctx.db, root.assigneeId)
      if (load >= 3) lines.push(`- ${r('person', root.assigneeId)} currently holds **${load} open items**, which is the likely bottleneck.`)
    }
  }
  const relatedIncidents = ctx.db.incidents.filter((i) => OPEN_STATUSES.includes(i.status) && ctx.db.tasks.some((x) => x.projectId === project.id && x.incidentId === i.id))
  for (const i of relatedIncidents) lines.push(`- Open incident ${r('incident', i.id)} adds work for the same crew.`)
  const actions: CopilotAction[] = []
  const pins = tasks.find((x) => x.incidentId && x.assigneeId === root?.assigneeId && x.id !== root?.id)
  if (pins) {
    const alt = ctx.db.people.find((p) => p.departmentId === pins.departmentId && p.role === 'lead' && p.id !== pins.assigneeId && p.availability === 'on_shift')
    if (alt) actions.push({ id: `act-${++seq}`, kind: 'reassign_incident', summary: `Reassign ${pins.code} to ${alt.name} to free up ${ctx.db.people.find((p) => p.id === pins.assigneeId)?.name}`, params: { taskId: pins.id, personId: alt.id }, permission: 'task.edit' })
  }
  return answer(lines.join('\n'), `tasks, dependencies and assignee workload for ${project.name}`, actions)
}

function overloaded(ctx: Ctx): CopilotAnswer {
  const rows = deptLoad(ctx)
  const hot = rows.filter((x) => x.ratio >= 0.6)
  const lines = [hot.length ? `**${hot.length} department${hot.length === 1 ? ' is' : 's are'} near or over capacity:**` : 'No department is near capacity.']
  for (const x of (hot.length ? hot : rows.slice(0, 3))) lines.push(`- ${r('department', x.d.id)} · ${x.open} open incidents + ${x.tasks} active tasks for ${x.onShift} people on shift (${Math.round(x.ratio * 100)}% of planned capacity)`)
  const people = ctx.db.people.filter((p) => inScope(ctx, p.departmentId)).map((p) => ({ p, load: openLoad(ctx.db, p.id) })).filter((x) => x.load >= 3).sort((a, b) => b.load - a.load)
  if (people.length) lines.push('', '**People with 3+ open items:**', ...people.map((x) => `- ${r('person', x.p.id)} · ${x.load} items`))
  return answer(lines.join('\n'), 'open incidents and active tasks per department versus planned capacity')
}

function attendees(ctx: Ctx): CopilotAnswer {
  const facing = ['c-payments', 'c-crowd', 'c-access', 'c-sanitation', 'c-medical', 'c-stock', 'c-stage']
  const open = openIncidents(ctx).filter((i) => facing.includes(i.categoryId))
  if (!open.length) return answer('No open incidents currently affect attendees directly.', 'open incidents by category')
  const lines = ['These open incidents touch the attendee experience, most impactful first:', ...open.map((i) => {
    const zone = ctx.db.zones.find((z) => z.id === i.zoneId)
    const crowd = zone?.occupancy ? ` · ${zone.occupancy.toLocaleString('en')} people in ${r('zone', zone.id)}` : ''
    return `${incidentLine(ctx, i)}${crowd}`
  })]
  return answer(lines.join('\n'), 'open incidents in attendee-facing categories, weighted by zone occupancy')
}

function next30(ctx: Ctx): CopilotAnswer {
  const soon = ctx.now + 30 * MIN
  const crit = openIncidents(ctx).filter((i) => i.priority === 'critical' || (i.priority === 'high' && i.status !== 'in_progress'))
  const unassigned = openIncidents(ctx).filter((i) => !i.assigneeId)
  const due = ctx.db.tasks.filter((t) => t.status !== 'done' && t.dueAt && t.dueAt < soon && inScope(ctx, t.departmentId)).sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))
  const lines: string[] = ['**Suggested order for the next 30 minutes:**']
  let n = 1
  for (const i of crit.slice(0, 2)) lines.push(`${n++}. Close out ${r('incident', i.id)} (${i.priority})${i.assigneeId ? ` with ${r('person', i.assigneeId)}` : ''}.`)
  for (const i of unassigned.slice(0, 2)) lines.push(`${n++}. Assign ${r('incident', i.id)}: it has no owner yet.`)
  for (const t of due.slice(0, 3)) lines.push(`${n++}. ${t.dueAt! < ctx.now ? 'Unblock' : 'Land'} ${r('task', t.id)}${t.dueAt! < ctx.now ? ` (${mins(ctx.now - t.dueAt!)} min overdue)` : ` before ${new Date(t.dueAt!).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}.`)
  if (n === 1) lines.push('Nothing urgent. Good moment to review open insights.')
  return answer(lines.join('\n'), 'priority, SLA, unassigned incidents and task due dates in the next 30 minutes')
}

function actionIntent(ctx: Ctx, q: string): CopilotAnswer | null {
  const t = normalize(q)
  const person = findPerson(ctx, q)
  const incident = findIncident(ctx, q)
  if (/(reassign|assign|muta|aloca)/.test(t) && incident && person) {
    return answer(`I can reassign ${r('incident', incident.id)} to ${r('person', person.id)}. They currently hold ${openLoad(ctx.db, person.id)} open items. Confirm to apply; they will be notified on WhatsApp.`, 'incident and assignee workload', [
      { id: `act-${++seq}`, kind: 'reassign_incident', summary: `Reassign ${incident.code} to ${person.name}`, params: { incidentId: incident.id, personId: person.id }, permission: 'incident.assign' },
    ])
  }
  if (/(escalate|escaleaz)/.test(t) && incident) {
    return answer(`Escalating ${r('incident', incident.id)} raises its priority one level and notifies the head of ${r('department', incident.departmentId)}.`, 'escalation rules', [
      { id: `act-${++seq}`, kind: 'escalate_incident', summary: `Escalate ${incident.code}`, params: { incidentId: incident.id }, permission: 'incident.escalate' },
    ])
  }
  if (/(create|creeaza|add|new) (a )?task/.test(t) || t.startsWith('task')) {
    const title = q.replace(/.*task(:| to| for)?/i, '').replace(/\s+(for|to|pentru)\s+[A-ZĂÂÎȘȚ][\wÀ-ɏ]+(\s[A-ZĂÂÎȘȚ][\wÀ-ɏ]+)?\s*$/u, '').trim() || 'Follow-up task'
    const who = person ?? ctx.db.people.find((p) => p.id === ctx.db.departments.find((d) => d.id === ctx.user.departmentId)?.leadId)
    if (!who) return null
    return answer(`Draft task for ${r('person', who.id)} in ${r('department', who.departmentId)}:\n- **${title.charAt(0).toUpperCase() + title.slice(1)}**\nConfirm to create it. The instructions go out on WhatsApp.`, 'organization structure', [
      { id: `act-${++seq}`, kind: 'create_task', summary: `Create task “${title}” for ${who.name}`, params: { title, personId: who.id, departmentId: who.departmentId }, permission: 'task.create' },
    ])
  }
  if (/(message|send|scrie|trimite)/.test(t) && person) {
    const body = q.replace(/.*?(message|send|scrie|trimite)\s+\S+(\s\S+)?\s*(:|that|ca)?/i, '').trim() || 'Please give me a status update.'
    return answer(`Message to ${r('person', person.id)} on WhatsApp:\n> ${body}`, 'contact directory', [
      { id: `act-${++seq}`, kind: 'message_person', summary: `Send WhatsApp to ${person.name}`, params: { personId: person.id, text: body }, permission: 'message.send' },
    ])
  }
  return null
}

function fallback(ctx: Ctx, q: string): CopilotAnswer {
  const t = normalize(q)
  const inc = findIncident(ctx, q)
  if (inc) {
    return answer(`${r('incident', inc.id)} · **${inc.priority}**, ${inc.status.replace('_', ' ')}.\n${inc.ai.summary}${inc.ai.probableCause ? `\nProbable cause (hypothesis): ${inc.ai.probableCause}.` : ''}`, 'incident record and AI analysis')
  }
  const person = findPerson(ctx, q)
  if (person) {
    const items = [
      ...ctx.db.incidents.filter((i) => i.assigneeId === person.id && OPEN_STATUSES.includes(i.status)).map((i) => `- ${r('incident', i.id)}`),
      ...ctx.db.tasks.filter((x) => x.assigneeId === person.id && x.status !== 'done').map((x) => taskLine(ctx, x)),
    ]
    return answer(`${r('person', person.id)} is ${person.availability.replace('_', ' ')}${items.length ? ` and holds ${items.length} open items:\n${items.join('\n')}` : ' with nothing open.'}`, 'assignments')
  }
  const zone = ctx.db.zones.find((z) => t.includes(normalize(z.name).split(' ')[0]))
  if (zone) {
    const open = openIncidents(ctx).filter((i) => i.zoneId === zone.id)
    return answer(`${r('zone', zone.id)}: ${open.length ? `${open.length} open incident${open.length === 1 ? '' : 's'}\n${open.map((i) => incidentLine(ctx, i)).join('\n')}` : 'no open incidents.'}`, 'incidents by zone')
  }
  const open = openIncidents(ctx)
  return answer(`I couldn't match that to a specific question, so here is the current picture: **${open.length} open incidents** (${open.filter((i) => i.priority === 'critical').length} critical), **${overdueTasks(ctx).length} overdue tasks**, **${blockedTasks(ctx).length} blocked tasks**. Try asking about a zone, a person, an incident code or a project.`, 'live counts')
}

export function ask(db: Snapshot, user: Person, perms: Permission[], question: string, now = Date.now()): CopilotAnswer {
  const ctx: Ctx = { db, user, perms, now, scope: perms.includes('scope.all_departments') ? null : [user.departmentId] }
  const t = normalize(question)
  const act = actionIntent(ctx, question)
  if (act) return act
  if (/(why|de ce)/.test(t)) return why(ctx, question)
  if (/(critical|critic|most important|urgent|biggest problem|problems right now)/.test(t)) return critical(ctx)
  if (/(behind|delayed|late|intarzi|schedule)/.test(t)) return behind(ctx)
  if (/(overload|busy|capacity|supraincarc|workload)/.test(t)) return overloaded(ctx)
  if (/(attendee|experience|visitor|public|participant)/.test(t)) return attendees(ctx)
  if (/(prioriti|next 30|next half|what should we|focus)/.test(t)) return next30(ctx)
  return fallback(ctx, question)
}
