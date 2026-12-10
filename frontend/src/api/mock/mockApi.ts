// In-browser simulation of the Festival Cortex backend: REST-like mutations,
// a realtime event stream, permission checks and the AI pipeline that turns
// WhatsApp messages into incidents, assignments and insights.
import type { CortexApi } from '../client'
import type {
  Actor,
  Collection,
  CopilotAction,
  Config,
  Incident,
  Insight,
  Message,
  NewIncident,
  NewTask,
  Permission,
  Person,
  ServerEvent,
  Snapshot,
  Task,
} from '../types'
import { ApiError, OPEN_STATUSES } from '../types'
import { buildSeed } from './seed'
import { DEFAULT_VENUE, getVenue, type VenueKey } from './venues'
import { classify, detectIntent, distance, findCorrelated, locate, pickAssignee, prioritize, raise, titleFor, type Intent } from './brain'
import { ask } from './copilot'

const MIN = 60_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const jitter = (a: number, b: number) => a + Math.random() * (b - a)
const clone = <T,>(x: T): T => structuredClone(x)

const STORE_KEY = 'cortex.mock.v1'
const VENUE_KEY = 'cortex.mock.venue'

/** Which site the demo runs on (survives reloads and resets in this tab). */
export function currentVenue(): VenueKey {
  try {
    return getVenue(sessionStorage.getItem(VENUE_KEY)).key
  } catch {
    return DEFAULT_VENUE
  }
}

/** Demo state survives page reloads within the tab (sessionStorage). */
function loadSaved(): { db: Snapshot; incCode: number; taskCode: number } | null {
  try {
    const raw = sessionStorage.getItem(STORE_KEY)
    if (!raw) return null
    const saved = JSON.parse(raw)
    for (const m of saved.db.messages as Message[]) if (m.ai?.state === 'processing') m.ai = { state: 'done', intent: 'other', note: 'Processed' }
    return saved
  } catch {
    return null
  }
}

export function createMockApi(): CortexApi {
  const venue = getVenue(currentVenue())
  // A saved demo from another site (or an older build) is thrown away.
  const saved = ((s) => (s?.db.festival.id === venue.festival.id ? s : null))(loadSaved())
  const db: Snapshot = saved?.db ?? buildSeed(Date.now(), venue.key)
  /** Live place name by zone or point id, for the story text. */
  const N = (id: string) => db.zones.find((z) => z.id === id)?.name ?? db.points.find((p) => p.id === id)?.name ?? id
  const paymentZones = () => `${N('z-food-a')}, ${N('z-food-b')} and ${N('z-market')}`
  let userId = 'u-elena'
  let seq = 0
  let incCode = saved?.incCode ?? 2040
  let taskCode = saved?.taskCode ?? 312
  let saveTimer: number | undefined
  let persistDisabled = false
  const persist = () => {
    if (persistDisabled) return
    window.clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
      try {
        sessionStorage.setItem(STORE_KEY, JSON.stringify({ db, incCode, taskCode }))
      } catch {
        /* storage full or disabled: demo still works, just not across reloads */
      }
    }, 300)
  }
  const listeners = new Set<(e: ServerEvent) => void>()
  let ambientTimer: number | undefined
  const timers = new Set<number>()

  const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(++seq).toString(36)}`
  const later = (ms: number, fn: () => void) => {
    const t = window.setTimeout(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
  }
  const emit = (e: ServerEvent) => {
    listeners.forEach((l) => l(e))
    persist()
  }
  const push = (collection: Collection, ...items: { id: string }[]) => emit({ type: 'upsert', collection, items: clone(items) })

  const person = (id?: string) => db.people.find((p) => p.id === id)
  const me = () => person(userId)!
  const perms = (u: Person = me()): Permission[] => db.config.roles.find((r) => r.role === u.role)?.permissions ?? []
  const guard = (perm: Permission, departmentId?: string) => {
    const p = perms()
    if (!p.includes(perm)) throw new ApiError(403, `Your role can't do this (${perm}).`)
    if (departmentId && !p.includes('scope.all_departments') && departmentId !== me().departmentId) {
      const d = db.departments.find((x) => x.id === departmentId)
      throw new ApiError(403, `${d?.name ?? 'That department'} is outside your departments.`)
    }
  }
  const latency = () => sleep(jitter(140, 380))
  const actorMe = (): Actor => ({ kind: 'person', id: userId })
  const incident = (id: string) => {
    const i = db.incidents.find((x) => x.id === id)
    if (!i) throw new ApiError(404, 'Incident not found')
    return i
  }
  const task = (id: string) => {
    const t = db.tasks.find((x) => x.id === id)
    if (!t) throw new ApiError(404, 'Task not found')
    return t
  }

  function history(i: Incident, actor: Actor, type: Incident['history'][number]['type'], text: string) {
    i.history.push({ id: uid('h'), at: Date.now(), actor, type, text })
    i.updatedAt = Date.now()
  }

  function activity(actor: Actor, text: string, refs: { type: any; id: string }[], tone?: any) {
    const item = { id: uid('a'), at: Date.now(), actor, text, refs, tone }
    db.activity.push(item)
    push('activity', item)
  }

  // ---------- WhatsApp outbound with delivery receipts ----------
  function sendOutbound(personId: string, text: string, opts: { authorId: string; incidentId?: string; taskId?: string; autoRead?: boolean }): Message {
    const m: Message = { id: uid('m'), at: Date.now(), direction: 'out', personId, authorId: opts.authorId, kind: 'text', text, delivery: 'queued', incidentId: opts.incidentId, taskId: opts.taskId }
    db.messages.push(m)
    if (opts.incidentId) db.incidents.find((i) => i.id === opts.incidentId)?.messageIds.push(m.id)
    if (opts.taskId) db.tasks.find((t) => t.id === opts.taskId)?.messageIds.push(m.id)
    push('messages', m)
    later(jitter(400, 800), () => { m.delivery = 'sent'; push('messages', m) })
    later(jitter(1200, 2000), () => { m.delivery = 'delivered'; push('messages', m) })
    if (opts.autoRead !== false) later(jitter(4000, 9000), () => { if (m.delivery === 'delivered') { m.delivery = 'read'; push('messages', m) } })
    return m
  }

  function markReadFrom(personId: string) {
    for (const m of db.messages) {
      if (m.direction === 'out' && m.personId === personId && (m.delivery === 'delivered' || m.delivery === 'sent')) {
        m.delivery = 'read'
        push('messages', m)
      }
    }
  }

  // ---------- AI pipeline ----------
  function assign(i: Incident, p: Person, actor: Actor, why: string) {
    const prev = i.assigneeId
    i.assigneeId = p.id
    i.departmentId = p.departmentId
    i.status = 'assigned'
    history(i, actor, 'assigned', `${prev ? 'Reassigned' : 'Assigned'} to ${p.name}${why ? ` (${why})` : ''}`)
    sendOutbound(p.id, `${i.priority.toUpperCase()} incident ${i.code}: ${i.title}. ${i.description ? i.description + ' ' : ''}Reply OK to confirm.`, { authorId: actor.kind === 'person' ? actor.id : 'cortex', incidentId: i.id, autoRead: false })
  }

  function createIncidentFromReport(m: Message, reporter: Person, content: string): Incident {
    const now = Date.now()
    const cls = classify(content, db.config.categories)
    const loc = locate(content, reporter, db.points)
    let priority = prioritize(content, cls.category)
    if (cls.category.id === 'c-medical' && db.config.escalationRules.find((r) => r.id === 'r3')?.enabled) priority = 'critical'
    const place = loc.point?.name ?? db.zones.find((z) => z.id === loc.zoneId)?.name ?? 'unknown location'
    const i: Incident = {
      id: uid('i'), code: `INC-${++incCode}`, title: titleFor(cls.category.id, place, content), description: content,
      categoryId: cls.category.id, priority, status: 'new', pointId: loc.point?.id, zoneId: loc.zoneId,
      x: (loc.point?.x ?? 500) + jitter(-6, 6), y: (loc.point?.y ?? 320) + jitter(-6, 6),
      reporterIds: [reporter.id], departmentId: cls.category.departmentId, source: 'whatsapp', createdAt: now, updatedAt: now,
      messageIds: [m.id], relatedIds: [], history: [],
      attachments: m.kind === 'image' ? [{ id: uid('att'), kind: 'image', label: m.attachmentLabel ?? 'Photo' }] : m.kind === 'voice' ? [{ id: uid('att'), kind: 'voice', label: m.text }] : [],
      ai: {
        summary: `${cls.category.name} problem reported by ${reporter.name} at ${place}.`,
        confidence: Math.round(((cls.confidence + loc.confidence) / 2) * 100) / 100,
        reasoning: [
          cls.matched.length ? `Category ${cls.category.name}: matched ${cls.matched.map((w) => `“${w}”`).join(', ')}` : `Category ${cls.category.name}: no strong keywords, low confidence`,
          `Location ${place}: ${loc.via}`,
          `Priority ${priority}: ${priority === cls.category.defaultPriority ? 'category default' : 'raised by urgency cues or rules'}`,
        ],
        suggestedActions: [],
        overridden: [],
      },
    }
    m.incidentId = i.id
    db.incidents.push(i)
    history(i, { kind: 'ai' }, 'created', `Created from ${m.kind === 'voice' ? 'voice message (transcribed)' : m.kind === 'image' ? 'photo report' : 'WhatsApp report'} by ${reporter.name}`)
    history(i, { kind: 'ai' }, 'classified', `Classified as ${cls.category.name} · ${priority} · ${place}`)
    const pick = pickAssignee(db, i.departmentId, i.zoneId)
    if (pick.person) assign(i, pick.person, { kind: 'ai' }, pick.why)
    if (i.priority === 'critical') {
      const head = person(db.departments.find((d) => d.id === i.departmentId)?.leadId)
      if (head && head.id !== i.assigneeId) sendOutbound(head.id, `FYI critical ${i.code}: ${i.title}. Assigned to ${person(i.assigneeId)?.name ?? 'nobody yet'}.`, { authorId: 'cortex', incidentId: i.id })
    }
    push('incidents', i)
    activity({ kind: 'ai' }, `created ${i.code} and assigned ${person(i.assigneeId)?.name ?? 'nobody'}`, [{ type: 'incident', id: i.id }], i.priority)
    return i
  }

  function attachReport(target: Incident, m: Message, reporter: Person, content: string) {
    if (!target.reporterIds.includes(reporter.id)) target.reporterIds.push(reporter.id)
    target.messageIds.push(m.id)
    if (m.kind === 'image') target.attachments.push({ id: uid('att'), kind: 'image', label: m.attachmentLabel ?? 'Photo' })
    if (m.kind === 'voice') target.attachments.push({ id: uid('att'), kind: 'voice', label: m.text })
    m.incidentId = target.id
    const place = locate(content, reporter, db.points).point?.name ?? 'nearby'
    history(target, { kind: 'ai' }, 'linked', `Report from ${reporter.name} (${place}) linked as the same problem`)
    target.ai.reasoning.push(`Report ${target.reporterIds.length} from ${place}: same category within ${Math.round(distance(target, locate(content, reporter, db.points).point ?? target) * 1.4)} m, ${Math.round((Date.now() - target.createdAt) / MIN)} min after the first`)
    target.ai.summary = `${target.reporterIds.length} reports of the same ${db.config.categories.find((c) => c.id === target.categoryId)?.name.toLowerCase()} problem across nearby locations.`
    push('incidents', target)
    activity({ kind: 'ai' }, `linked a new report from ${reporter.name} to ${target.code}`, [{ type: 'incident', id: target.id }], 'ai')
  }

  function clusterSize(i: Incident) {
    return i.reporterIds.length + i.relatedIds.map((id) => db.incidents.find((x) => x.id === id)).filter((x) => x && OPEN_STATUSES.includes(x.status)).reduce((n, x) => n + x!.reporterIds.length, 0)
  }

  function maybeEscalateCluster(primary: Incident) {
    const rule = db.config.escalationRules.find((r) => r.id === 'r2')
    if (!rule?.enabled || clusterSize(primary) < 3 || primary.history.some((h) => h.type === 'escalated' && h.actor.kind === 'ai')) return
    const from = primary.priority
    primary.priority = raise(primary.priority)
    if (primary.categoryId === 'c-payments' || primary.categoryId === 'c-network') {
      primary.ai.probableCause = `${N('p-netcore')} access switch (serves ${paymentZones()})`
      primary.ai.suggestedActions = [`Send Network Lead to ${N('p-netcore')}`, 'Tell vendors to switch terminals to offline mode', `Open cash fallback at ${N('p-info')}`]
    }
    primary.ai.confidence = Math.max(primary.ai.confidence, 0.78)
    history(primary, { kind: 'ai' }, 'escalated', `Priority ${from} → ${primary.priority}: ${clusterSize(primary)} correlated reports (rule “${rule.name}”)`)
    const head = person(db.departments.find((d) => d.id === primary.departmentId)?.leadId)
    if (head) {
      sendOutbound(head.id, `Escalation ${primary.code}: ${clusterSize(primary)} reports of payment failures across ${paymentZones()}. Probable shared cause: ${primary.ai.probableCause ?? 'unknown'}. ${person(primary.assigneeId)?.name ?? 'Nobody'} is assigned.`, { authorId: 'cortex', incidentId: primary.id })
      history(primary, { kind: 'ai' }, 'escalated', `Notified ${head.name} (department head) on WhatsApp`)
    }
    push('incidents', primary)
    activity({ kind: 'ai' }, `escalated ${primary.code} to ${primary.priority}: ${clusterSize(primary)} correlated reports`, [{ type: 'incident', id: primary.id }], 'critical')
  }

  function correlationInsight(primary: Incident, other: Incident) {
    const exists = db.insights.find((x) => x.kind === 'correlation' && x.status === 'open' && x.refs.some((r) => r.id === other.id))
    if (exists) return
    const zones = [...new Set([primary.zoneId, other.zoneId])].map((z) => db.zones.find((x) => x.id === z)?.name).join(' and ')
    const ins: Insight = {
      id: uid('ins'), kind: 'correlation', status: 'open', createdAt: Date.now(), confidence: 0.78,
      title: `${other.code} looks like the same outage as ${primary.code}`,
      body: `Payment failures reported in ${zones} within ${Math.round((other.createdAt - primary.createdAt) / MIN) || 1} min. All three locations sit behind the ${N('p-netcore')} access switch, so a shared network fault is more likely than three separate terminal faults. Merging keeps one owner and one thread.`,
      refs: [{ type: 'incident', id: primary.id }, { type: 'incident', id: other.id }, { type: 'point', id: 'p-netcore' }],
      evidence: [`${clusterSize(primary)} reports in under 20 min`, 'Same category: Payments', `Locations share one upstream switch (${N('p-netcore')})`, 'No power incidents in the area'],
      action: { label: `Merge ${other.code} into ${primary.code}`, kind: 'merge_incidents', params: { targetId: primary.id, sourceIds: [other.id] } },
    }
    db.insights.push(ins)
    push('insights', ins)
  }

  function ackFor(p: Person, m: Message) {
    const items: { at: number; ack: () => string }[] = []
    for (const i of db.incidents) if (i.assigneeId === p.id && i.status === 'assigned') items.push({ at: i.updatedAt, ack: () => {
      i.status = 'acknowledged'; i.acknowledgedAt = Date.now(); i.messageIds.push(m.id); m.incidentId = i.id
      history(i, { kind: 'person', id: p.id }, 'acknowledged', `Acknowledged on WhatsApp: “${m.transcript ?? m.text}”`)
      push('incidents', i)
      activity({ kind: 'person', id: p.id }, `acknowledged ${i.code}`, [{ type: 'incident', id: i.id }])
      return `Acknowledged ${i.code}`
    } })
    for (const t of db.tasks) if (t.assigneeId === p.id && t.status === 'assigned') items.push({ at: t.createdAt, ack: () => {
      t.status = 'acknowledged'; t.messageIds.push(m.id); m.taskId = t.id
      push('tasks', t)
      activity({ kind: 'person', id: p.id }, `confirmed ${t.code} on WhatsApp`, [{ type: 'task', id: t.id }])
      return `Confirmed ${t.code}`
    } })
    items.sort((a, b) => b.at - a.at)
    return items[0]?.ack() ?? 'Nothing pending to acknowledge'
  }

  function resolveFor(p: Person, m: Message, content: string) {
    const mine = db.incidents.filter((i) => i.assigneeId === p.id && OPEN_STATUSES.includes(i.status)).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (mine) {
      resolve(mine, { kind: 'person', id: p.id }, content)
      mine.messageIds.push(m.id); m.incidentId = mine.id
      return `Resolved ${mine.code}`
    }
    const reported = db.incidents.filter((i) => i.reporterIds.includes(p.id) && i.status !== 'merged').sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (reported && OPEN_STATUSES.includes(reported.status)) {
      resolve(reported, { kind: 'person', id: p.id }, `Confirmed fixed by reporter: “${content}”`)
      reported.messageIds.push(m.id); m.incidentId = reported.id
      return `Reporter confirmed, resolved ${reported.code}`
    }
    if (reported) {
      reported.messageIds.push(m.id); m.incidentId = reported.id
      history(reported, { kind: 'person', id: p.id }, 'note', `Reporter confirmed it works: “${content}”`)
      push('incidents', reported)
      return `Reporter confirmation logged on ${reported.code}`
    }
    const t = db.tasks.filter((x) => x.assigneeId === p.id && x.status !== 'done').sort((a, b) => b.createdAt - a.createdAt)[0]
    if (t) {
      completeTask(t, p)
      t.messageIds.push(m.id); m.taskId = t.id
      return `Marked ${t.code} done`
    }
    return 'No open item found'
  }

  function resolve(i: Incident, actor: Actor, note: string) {
    i.status = 'resolved'
    i.resolvedAt = Date.now()
    history(i, actor, 'resolved', note)
    for (const rid of i.reporterIds) if (rid !== (actor.kind === 'person' ? actor.id : '')) sendOutbound(rid, `Update on ${i.code}: resolved. ${actor.kind === 'person' && actor.id === i.assigneeId ? `${person(i.assigneeId)?.name}: “${note}”` : ''}`.trim(), { authorId: 'cortex', incidentId: i.id })
    push('incidents', i)
    activity(actor, `resolved ${i.code} ${i.title.charAt(0).toLowerCase() + i.title.slice(1)}`, [{ type: 'incident', id: i.id }], 'ok')
    // Related open incidents probably share the fix: ask their reporters.
    for (const rid of i.relatedIds) {
      const rel = db.incidents.find((x) => x.id === rid)
      if (!rel || !OPEN_STATUSES.includes(rel.status)) continue
      history(rel, { kind: 'ai' }, 'note', `Related ${i.code} was just resolved. Asked the reporter to confirm whether this is fixed too.`)
      for (const rep of rel.reporterIds) sendOutbound(rep, `Is it working again at your location? ${i.code} was fixed at the source. Reply “merge acum” or describe what's still wrong.`, { authorId: 'cortex', incidentId: rel.id })
      push('incidents', rel)
    }
  }

  function completeTask(t: Task, by: Person) {
    t.status = 'done'
    t.completedAt = Date.now()
    push('tasks', t)
    activity({ kind: 'person', id: by.id }, `completed ${t.code} ${t.title.charAt(0).toLowerCase() + t.title.slice(1)}`, [{ type: 'task', id: t.id }], 'ok')
    for (const d of db.tasks.filter((x) => x.dependsOn.includes(t.id) && x.status === 'blocked')) {
      if (d.dependsOn.every((id) => db.tasks.find((y) => y.id === id)?.status === 'done')) {
        d.status = d.assigneeId ? 'assigned' : 'pending'
        d.blockedReason = undefined
        push('tasks', d)
        if (d.assigneeId) sendOutbound(d.assigneeId, `${d.code} is unblocked: ${d.title}. You can start now.`, { authorId: 'cortex', taskId: d.id })
        activity({ kind: 'ai' }, `unblocked ${d.code} after ${t.code} was completed`, [{ type: 'task', id: d.id }], 'ai')
      }
    }
  }

  function ingest(personId: string, content: string, kind: Message['kind'] = 'text', forced?: Intent) {
    const p = person(personId)
    if (!p) return
    const m: Message = {
      id: uid('m'), at: Date.now(), direction: 'in', personId, kind,
      text: kind === 'voice' ? `Voice message · 0:${String(Math.round(jitter(6, 22))).padStart(2, '0')}` : content,
      transcript: kind === 'voice' ? content : undefined,
      attachmentLabel: kind === 'image' ? (content.match(/“(.+)”/)?.[1] ? `Photo: “${content.match(/“(.+)”/)![1]}”` : 'Photo') : undefined,
      ai: { state: 'processing', intent: 'other' },
    }
    db.messages.push(m)
    push('messages', m)
    markReadFrom(personId)

    later(jitter(1100, 1700), () => {
      const hasOpen = db.incidents.some((i) => i.assigneeId === p.id && OPEN_STATUSES.includes(i.status)) || db.tasks.some((t) => t.assigneeId === p.id && t.status !== 'done')
      const intent = forced ?? detectIntent(content, hasOpen)
      let note = ''
      if (intent === 'ack') note = ackFor(p, m)
      else if (intent === 'resolve') note = resolveFor(p, m, content)
      else if (intent === 'update') {
        const i = db.incidents.filter((x) => x.assigneeId === p.id && OPEN_STATUSES.includes(x.status)).sort((a, b) => b.updatedAt - a.updatedAt)[0]
        if (i) { i.status = 'in_progress'; i.messageIds.push(m.id); m.incidentId = i.id; history(i, { kind: 'person', id: p.id }, 'status', content); push('incidents', i); note = `Progress update on ${i.code}` }
        else note = 'Update logged'
      } else if (intent === 'question') {
        m.needsHuman = true
        note = 'No procedure covers this. Needs a human answer.'
      } else if (intent === 'other') {
        note = 'Reply logged'
      } else {
        const cls = classify(content, db.config.categories)
        const loc = locate(content, p, db.points)
        const at = loc.point ?? { x: 500, y: 320 }
        const correlated = findCorrelated(db, cls.category.id, at, Date.now()).sort((a, b) => distance(a, at) - distance(b, at))
        const near = correlated.find((i) => distance(i, at) < 200)
        if (near) {
          attachReport(near, m, p, content)
          maybeEscalateCluster(near)
          note = `Same problem as ${near.code}, linked as report #${near.reporterIds.length}`
        } else {
          const created = createIncidentFromReport(m, p, content)
          const primary = correlated[0]
          if (primary) {
            created.relatedIds.push(primary.id)
            primary.relatedIds.push(created.id)
            history(created, { kind: 'ai' }, 'linked', `Possibly related to ${primary.code} (hypothesis)`)
            history(primary, { kind: 'ai' }, 'linked', `Possibly related to ${created.code} (hypothesis)`)
            push('incidents', created, primary)
            correlationInsight(primary, created)
            maybeEscalateCluster(primary)
            note = `Created ${created.code}, possibly related to ${primary.code}`
          } else note = `Created ${created.code}`
        }
      }
      m.ai = { state: 'done', intent, note }
      push('messages', m)
    })
  }

  // ---------- watchers ----------
  window.setInterval(() => {
    const now = Date.now()
    for (const i of db.incidents) {
      if (i.status !== 'assigned') continue
      const sla = db.config.slaMinutes[i.priority].ack * MIN
      if (now - i.updatedAt < sla) continue
      if (db.insights.some((x) => x.kind === 'unacknowledged' && x.refs.some((r) => r.id === i.id))) continue
      const who = person(i.assigneeId)
      const ins: Insight = {
        id: uid('ins'), kind: 'unacknowledged', status: 'open', createdAt: now, confidence: 0.95,
        title: `${i.code} assignment not acknowledged`,
        body: `${who?.name ?? 'The assignee'} has not confirmed ${i.code} after ${Math.round((now - i.updatedAt) / MIN)} min (SLA for ${i.priority}: ${db.config.slaMinutes[i.priority].ack} min).`,
        refs: [{ type: 'incident', id: i.id }, ...(who ? [{ type: 'person' as const, id: who.id }] : [])],
        evidence: ['No reply on WhatsApp', `SLA ${db.config.slaMinutes[i.priority].ack} min exceeded`],
        action: who ? { label: `Send reminder to ${who.name.split(' ')[0]}`, kind: 'nudge_person', params: { personId: who.id, incidentId: i.id } } : undefined,
      }
      db.insights.push(ins)
      push('insights', ins)
    }
  }, 10_000)

  const AMBIENT: [string, string, Message['kind']][] = [
    ['u-oana', `Se termina gheata la ${N('p-bar-main')}, mai avem pentru 20 min`, 'text'],
    ['u-maria', `O persoana a gasit un portofel, il duc la ${N('p-info')}`, 'text'],
    ['u-bianca', `Cosurile de gunoi de la ${N('z-market')} sunt pline`, 'text'],
    ['u-stefan', `Lume multa la intrarea in ${N('p-hangar-stage')}, aglomerat dar ok deocamdata`, 'voice'],
    ['u-victor', `Am un pacient cu glezna luxata la ${N('p-forest-stage')}, il duc la ${N('p-medical-2')}`, 'text'],
    ['u-luca', `S-au terminat tricourile marimea M la ${N('p-merch')}`, 'text'],
  ]
  let ambientIdx = 0
  function scheduleAmbient() {
    ambientTimer = window.setTimeout(() => {
      const [pid, text, kind] = AMBIENT[ambientIdx++ % AMBIENT.length]
      ingest(pid, text, kind)
      scheduleAmbient()
    }, jitter(55_000, 90_000))
  }

  // ---------- public API ----------
  const api: CortexApi = {
    mode: 'mock',

    async signIn(personId) {
      await sleep(450)
      if (!person(personId)) throw new ApiError(401, 'Unknown user')
      userId = personId
      return clone(db)
    },

    subscribe(handler) {
      listeners.add(handler)
      later(300, () => handler({ type: 'connection', state: 'live' }))
      return () => listeners.delete(handler)
    },

    incidents: {
      async create(input: NewIncident) {
        await latency()
        const cat = db.config.categories.find((c) => c.id === input.categoryId)
        const departmentId = input.departmentId ?? cat?.departmentId ?? me().departmentId
        guard('incident.create', perms().includes('scope.all_departments') ? undefined : departmentId)
        const point = db.points.find((p) => p.id === input.pointId)
        const zone = db.zones.find((z) => z.id === input.zoneId)
        const cx = point?.x ?? (zone ? zone.polygon.reduce((s, p) => s + p[0], 0) / zone.polygon.length : 500)
        const cy = point?.y ?? (zone ? zone.polygon.reduce((s, p) => s + p[1], 0) / zone.polygon.length : 320)
        const now = Date.now()
        const i: Incident = {
          id: uid('i'), code: `INC-${++incCode}`, title: input.title, description: input.description, categoryId: input.categoryId, priority: input.priority,
          status: 'new', pointId: input.pointId, zoneId: input.zoneId, x: cx, y: cy, reporterIds: [userId], departmentId, source: 'web', createdAt: now, updatedAt: now,
          messageIds: [], relatedIds: [], history: [], attachments: [],
          ai: { summary: 'Created manually. Cortex will add analysis as reports arrive.', confidence: 1, reasoning: ['Fields set by a human'], suggestedActions: [], overridden: [] },
        }
        db.incidents.push(i)
        history(i, actorMe(), 'created', `Created manually by ${me().name}`)
        const assignee = person(input.assigneeId)
        if (assignee) assign(i, assignee, actorMe(), '')
        else {
          const pick = pickAssignee(db, departmentId, input.zoneId)
          if (pick.person) assign(i, pick.person, { kind: 'ai' }, pick.why)
        }
        push('incidents', i)
        activity(actorMe(), `created ${i.code} ${i.title}`, [{ type: 'incident', id: i.id }], i.priority)
        return i.id
      },

      async update(id, patch, reason) {
        await latency()
        const i = incident(id)
        guard('incident.edit', i.departmentId)
        const changes: string[] = []
        for (const [k, v] of Object.entries(patch) as [keyof typeof patch, any][]) {
          if (v === undefined || (i as any)[k] === v) continue
          const aiField = k === 'categoryId' ? 'category' : k === 'priority' ? 'priority' : k === 'zoneId' || k === 'pointId' ? 'location' : null
          if (aiField && i.history.some((h) => h.actor.kind === 'ai' && h.type === 'classified') && !i.ai.overridden.includes(aiField)) i.ai.overridden.push(aiField)
          const label = k === 'categoryId' ? db.config.categories.find((c) => c.id === v)?.name : k === 'zoneId' ? db.zones.find((z) => z.id === v)?.name : k === 'pointId' ? db.points.find((p) => p.id === v)?.name : String(v)
          changes.push(`${k.replace('Id', '')} → ${label}`)
          ;(i as any)[k] = v
          if (k === 'pointId') {
            const p = db.points.find((x) => x.id === v)
            if (p) { i.x = p.x; i.y = p.y; i.zoneId = p.zoneId }
          }
        }
        if (!changes.length) return
        const overrides = ['categoryId', 'priority', 'zoneId', 'pointId'].some((k) => k in patch)
        history(i, actorMe(), overrides ? 'override' : 'note', `${changes.join(', ')}${reason ? ` · “${reason}”` : ''}`)
        if (patch.status === 'resolved') i.resolvedAt = Date.now()
        push('incidents', i)
        activity(actorMe(), `updated ${i.code}: ${changes.join(', ')}`, [{ type: 'incident', id: i.id }])
      },

      async assign(id, personId, reason) {
        await latency()
        const i = incident(id)
        guard('incident.assign', i.departmentId)
        const p = person(personId)
        if (!p) throw new ApiError(404, 'Person not found')
        const aiAssigned = i.history.some((h) => h.type === 'assigned' && h.actor.kind === 'ai')
        if (aiAssigned && !i.ai.overridden.includes('assignee')) i.ai.overridden.push('assignee')
        assign(i, p, actorMe(), reason ?? '')
        push('incidents', i)
        activity(actorMe(), `assigned ${i.code} to ${p.name}`, [{ type: 'incident', id: i.id }, { type: 'person', id: p.id }])
      },

      async escalate(id, reason) {
        await latency()
        const i = incident(id)
        guard('incident.escalate', i.departmentId)
        const from = i.priority
        i.priority = raise(i.priority)
        const head = person(db.departments.find((d) => d.id === i.departmentId)?.leadId)
        history(i, actorMe(), 'escalated', `Escalated ${from} → ${i.priority}${reason ? `: ${reason}` : ''}${head ? `. Notified ${head.name}.` : ''}`)
        if (head) sendOutbound(head.id, `Escalated by ${me().name}: ${i.code} ${i.title} is now ${i.priority.toUpperCase()}. ${reason ?? ''}`.trim(), { authorId: userId, incidentId: i.id })
        push('incidents', i)
        activity(actorMe(), `escalated ${i.code} to ${i.priority}`, [{ type: 'incident', id: i.id }], i.priority)
      },

      async resolve(id, note) {
        await latency()
        const i = incident(id)
        guard('incident.edit', i.departmentId)
        resolve(i, actorMe(), note || 'Resolved from the command center')
        if (i.assigneeId) sendOutbound(i.assigneeId, `${i.code} closed by ${me().name}. Thanks!`, { authorId: userId, incidentId: i.id })
      },

      async merge(targetId, sourceIds) {
        await latency()
        const target = incident(targetId)
        guard('incident.merge', target.departmentId)
        for (const sid of sourceIds) {
          const s = incident(sid)
          s.status = 'merged'
          s.mergedIntoId = target.id
          for (const r of s.reporterIds) if (!target.reporterIds.includes(r)) target.reporterIds.push(r)
          target.messageIds.push(...s.messageIds)
          target.attachments.push(...s.attachments)
          target.relatedIds = target.relatedIds.filter((x) => x !== s.id)
          s.relatedIds = []
          history(s, actorMe(), 'merged', `Merged into ${target.code}`)
          history(target, actorMe(), 'merged', `Merged ${s.code} (${s.title}) into this incident`)
          if (s.assigneeId && s.assigneeId !== target.assigneeId) sendOutbound(s.assigneeId, `${s.code} was merged into ${target.code} (owner: ${person(target.assigneeId)?.name ?? 'unassigned'}). You can stand down on it.`, { authorId: userId, incidentId: s.id })
          push('incidents', s)
        }
        target.ai.summary = `${target.reporterIds.length} reports consolidated into one incident.`
        push('incidents', target)
        for (const ins of db.insights) {
          if (ins.status === 'open' && ins.action?.kind === 'merge_incidents' && ins.action.params.targetId === targetId) {
            ins.status = 'accepted'; ins.decidedAt = Date.now(); ins.decidedBy = userId
            push('insights', ins)
          }
        }
        activity(actorMe(), `merged ${sourceIds.length} incident${sourceIds.length === 1 ? '' : 's'} into ${target.code}`, [{ type: 'incident', id: target.id }])
      },

      async addNote(id, text) {
        await latency()
        const i = incident(id)
        guard('incident.edit', i.departmentId)
        history(i, actorMe(), 'note', text)
        push('incidents', i)
      },
    },

    tasks: {
      async create(input: NewTask) {
        await latency()
        guard('task.create', input.departmentId)
        const now = Date.now()
        const t: Task = {
          id: uid('k'), code: `TSK-${++taskCode}`, title: input.title, description: input.description, kind: input.kind, projectId: input.projectId, incidentId: input.incidentId,
          departmentId: input.departmentId, assigneeId: input.assigneeId, status: input.assigneeId ? 'assigned' : 'pending', priority: input.priority,
          createdAt: now, dueAt: input.dueAt, dependsOn: input.dependsOn ?? [], messageIds: [],
        }
        const unmet = t.dependsOn.filter((d) => db.tasks.find((x) => x.id === d)?.status !== 'done')
        if (unmet.length) { t.status = 'blocked'; t.blockedReason = `Waiting for ${unmet.map((d) => db.tasks.find((x) => x.id === d)?.code).join(', ')}` }
        db.tasks.push(t)
        push('tasks', t)
        activity(actorMe(), `created ${t.code} ${t.title}${t.assigneeId ? ` for ${person(t.assigneeId)?.name}` : ''}`, [{ type: 'task', id: t.id }])
        const a = person(t.assigneeId)
        if (a) {
          const due = t.dueAt ? ` Due ${new Date(t.dueAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` : ''
          sendOutbound(a.id, `New task ${t.code} from ${me().name}: ${t.title}.${t.description ? ' ' + t.description : ''}${due} Reply OK to confirm.`, { authorId: userId, taskId: t.id })
          if (t.status === 'assigned') later(jitter(6000, 9000), () => ingest(a.id, 'OK, am preluat', 'text', 'ack'))
        }
        return t.id
      },

      async update(id, patch) {
        await latency()
        const t = task(id)
        guard('task.edit', t.departmentId)
        const prevAssignee = t.assigneeId
        Object.assign(t, patch)
        if (patch.assigneeId && patch.assigneeId !== prevAssignee) {
          if (t.status !== 'blocked') t.status = 'assigned'
          const a = person(patch.assigneeId)
          if (a) {
            t.departmentId = a.departmentId
            sendOutbound(a.id, `Task ${t.code} reassigned to you by ${me().name}: ${t.title}. Reply OK to confirm.`, { authorId: userId, taskId: t.id })
            if (prevAssignee) sendOutbound(prevAssignee, `${t.code} was moved to ${a.name}. No action needed from you.`, { authorId: userId, taskId: t.id })
            later(jitter(6000, 9000), () => ingest(a.id, 'Ok, preiau eu', 'text', 'ack'))
          }
          activity(actorMe(), `reassigned ${t.code} to ${a?.name}`, [{ type: 'task', id: t.id }, { type: 'person', id: patch.assigneeId }])
          // Suggestions that proposed this exact move are now done.
          for (const ins of db.insights) {
            if (ins.status === 'open' && ins.action?.params.taskId === t.id && ins.action.params.personId === patch.assigneeId) {
              ins.status = 'accepted'; ins.decidedAt = Date.now(); ins.decidedBy = userId
              push('insights', ins)
            }
          }
        }
        if (patch.status === 'done') completeTask(t, me())
        else push('tasks', t)
      },
    },

    org: {
      async upsertPerson(input) {
        await latency()
        const existing = person(input.id)
        const onlyAvailability = !!existing && (Object.keys(input) as (keyof Person)[]).every((k) => k === 'availability' || existing[k] === input[k])
        if (!(onlyAvailability && existing!.departmentId === me().departmentId && perms().includes('task.edit'))) guard('org.edit')
        if (existing) Object.assign(existing, input)
        else db.people.push({ ...input })
        push('people', existing ?? input)
        activity(actorMe(), existing ? `updated ${input.name}${onlyAvailability ? ` to ${input.availability.replace('_', ' ')}` : ''}` : `added ${input.name} to the organization`, [{ type: 'person', id: input.id }])
      },
    },

    messages: {
      async send(personId, text, ref) {
        await latency()
        guard('message.send')
        sendOutbound(personId, text, { authorId: userId, incidentId: ref?.incidentId, taskId: ref?.taskId })
        later(jitter(7000, 11000), () => ingest(personId, 'Am înțeles, revin imediat.', 'text', 'other'))
      },
      async markHandled(messageId) {
        await latency()
        guard('message.send')
        const m = db.messages.find((x) => x.id === messageId)
        if (m) { m.needsHuman = false; push('messages', m) }
      },
    },

    insights: {
      async decide(id, decision) {
        await latency()
        guard('insight.decide')
        const ins = db.insights.find((x) => x.id === id)
        if (!ins) throw new ApiError(404, 'Insight not found')
        if (decision === 'accepted' && ins.action) {
          const a = ins.action
          if (a.kind === 'merge_incidents') await api.incidents.merge(a.params.targetId as string, a.params.sourceIds as string[])
          if (a.kind === 'reassign_incident' && a.params.taskId) await api.tasks.update(a.params.taskId as string, { assigneeId: a.params.personId as string })
          if (a.kind === 'reassign_incident' && a.params.incidentId) await api.incidents.assign(a.params.incidentId as string, a.params.personId as string, 'Accepted Cortex suggestion')
          if (a.kind === 'create_task') await api.tasks.create({ title: a.params.title as string, description: '', kind: 'ops', departmentId: a.params.departmentId as string, assigneeId: a.params.assigneeId as string, priority: (a.params.priority as any) ?? 'medium', dueAt: Date.now() + 30 * MIN })
          if (a.kind === 'nudge_person') {
            const i = db.incidents.find((x) => x.id === a.params.incidentId)
            sendOutbound(a.params.personId as string, `Reminder: ${i?.code} ${i?.title} is waiting for your confirmation. Reply OK when you're on it.`, { authorId: userId, incidentId: i?.id })
            later(jitter(5000, 8000), () => ingest(a.params.personId as string, 'ok, am primit, ma ocup acum', 'text', 'ack'))
          }
          if (a.kind === 'escalate_incident') await api.incidents.escalate(a.params.incidentId as string, 'Accepted Cortex suggestion')
        }
        ins.status = decision
        ins.decidedAt = Date.now()
        ins.decidedBy = userId
        push('insights', ins)
        activity(actorMe(), `${decision} Cortex suggestion: ${ins.title.charAt(0).toLowerCase() + ins.title.slice(1)}`, [{ type: 'insight', id: ins.id }], decision === 'accepted' ? 'ai' : undefined)
      },
    },

    config: {
      async update(patch: Partial<Config>) {
        await latency()
        guard('config.edit')
        Object.assign(db.config, patch)
        emit({ type: 'config', config: clone(db.config) })
      },
    },

    copilot: {
      async ask(question) {
        await sleep(jitter(650, 1200))
        return ask(db, me(), perms(), question)
      },
      async execute(action: CopilotAction) {
        const p = action.params
        if (action.kind === 'reassign_incident' && p.incidentId) { await api.incidents.assign(p.incidentId, p.personId, 'Via Copilot'); return `Reassigned. ${person(p.personId)?.name} was notified on WhatsApp.` }
        if (action.kind === 'reassign_incident' && p.taskId) { await api.tasks.update(p.taskId, { assigneeId: p.personId }); return `Task moved to ${person(p.personId)?.name}. Notified on WhatsApp.` }
        if (action.kind === 'escalate_incident') { await api.incidents.escalate(p.incidentId, 'Via Copilot'); return 'Escalated and department head notified.' }
        if (action.kind === 'create_task') {
          const id = await api.tasks.create({ title: p.title.charAt(0).toUpperCase() + p.title.slice(1), description: '', kind: 'ops', departmentId: p.departmentId, assigneeId: p.personId, priority: 'medium', dueAt: Date.now() + 30 * MIN })
          return `Created ${db.tasks.find((t) => t.id === id)?.code}. Instructions sent on WhatsApp.`
        }
        if (action.kind === 'message_person') { await api.messages.send(p.personId, p.text); return 'Message sent on WhatsApp.' }
        throw new ApiError(400, 'Unknown action')
      },
    },

    simulation: {
      runScenario() {
        const steps: [number, string, string, Message['kind']][] = [
          [0, 'u-teo', `Terminalele de card de la ${N('p-fcb-pos')} nu mai merg, oamenii nu pot plati`, 'text'],
          [9000, 'u-oana', `Nici la ${N('p-fca-pos')} nu mai trece plata cu cardul, doar cash`, 'voice'],
          [18000, 'u-luca', `POS-ul de la ${N('p-merch')} zice “No connection” de 5 minute`, 'image'],
          [27000, 'u-mihai', `Am primit, merg la hub-ul de retea ${venue.hubShort}`, 'text'],
          [41000, 'u-mihai', `Switch-ul din hub-ul ${venue.hubShort} era picat, l-am repornit. Terminalele merg din nou`, 'text'],
          [50000, 'u-luca', 'Da, merge acum, plata trece', 'text'],
        ]
        for (const [at, pid, text, kind] of steps) later(at, () => ingest(pid, text, kind))
      },
      setAmbient(on) {
        window.clearTimeout(ambientTimer)
        if (on) scheduleAmbient()
      },
      injectInbound(personId, text, kind = 'text') {
        ingest(personId, text, kind)
      },
      setVenue(key) {
        sessionStorage.setItem(VENUE_KEY, key)
        api.simulation.reset()
      },
      reset() {
        timers.forEach((t) => window.clearTimeout(t))
        sessionStorage.removeItem(STORE_KEY)
        window.clearTimeout(saveTimer)
        saveTimer = undefined
        persistDisabled = true
        location.reload()
      },
    },
  }
  return api
}
