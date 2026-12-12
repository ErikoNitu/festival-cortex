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
import { buildSeed, DEFAULT_PERSONAS } from './seed'
import { DEFAULT_VENUE, getVenue, type VenueKey } from './venues'
import { classify, detectIntent, distance, findCorrelated, locate, pickAssignee, prioritize, raise, titleFor, type Intent } from './brain'
import { ask } from './copilot'
import { GUESTS, buildHome, type GuestRecord } from './guests'
import { reply, type ConciergeAction } from './concierge'
import { addRecommendations, buildGuide, defaultPrefs, FOUND_SEED, type GuestPrefs } from './public'
import { buildPortal, defaultPortalState, REQUEST_KINDS, type PortalState } from './portals'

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
  // A demo saved before groups existed gets them from the seed.
  db.groups ??= buildSeed(Date.now(), venue.key).groups
  db.config.personas ??= DEFAULT_PERSONAS.map((x) => ({ ...x }))
  // Staff and volunteers can report and update their own work (saved demos predate it).
  for (const r of db.config.roles) {
    if (r.role === 'lead' || r.role === 'employee' || r.role === 'volunteer') for (const p of ['incident.create', 'work.own'] as Permission[]) if (!r.permissions.includes(p)) r.permissions.push(p)
  }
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
  /** Full permission for the department, or one's own assigned work with 'work.own'. */
  const guardWork = (perm: Permission, item: { departmentId: string; assigneeId?: string }) => {
    if (item.assigneeId === userId && perms().includes('work.own')) return
    guard(perm, item.departmentId)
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

  // ---------- the festival app: guests' reports, alerts and requests for a person ----------
  const RECORDS_KEY = 'cortex.mock.guestRecords'
  const records: Record<string, GuestRecord[]> = (() => {
    try {
      return saved ? JSON.parse(sessionStorage.getItem(RECORDS_KEY) ?? '{}') : {}
    } catch {
      return {}
    }
  })()
  const remember = (guestId: string, r: GuestRecord) => {
    ;(records[guestId] ??= []).push(r)
    try {
      sessionStorage.setItem(RECORDS_KEY, JSON.stringify(records))
    } catch {
      /* the demo still works without it */
    }
  }
  const PREFS_KEY = 'cortex.mock.guestPrefs'
  const prefs: Record<string, GuestPrefs> = (() => {
    try {
      return saved ? JSON.parse(sessionStorage.getItem(PREFS_KEY) ?? '{}') : {}
    } catch {
      return {}
    }
  })()
  const prefsFor = (guestId: string) => (prefs[guestId] ??= defaultPrefs(GUESTS.find((g) => g.id === guestId)!))
  const savePrefs = () => {
    try {
      sessionStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
    } catch {
      /* fine */
    }
  }
  let found = FOUND_SEED(Date.now(), (id) => N(id))
  const PORTAL_KEY = 'cortex.mock.portals'
  const portals: Record<string, PortalState> = (() => {
    try {
      return saved ? JSON.parse(sessionStorage.getItem(PORTAL_KEY) ?? '{}') : {}
    } catch {
      return {}
    }
  })()
  const portalFor = (guestId: string) => (portals[guestId] ??= defaultPortalState(GUESTS.find((g) => g.id === guestId)!, db, Date.now()))
  const savePortals = () => {
    try {
      sessionStorage.setItem(PORTAL_KEY, JSON.stringify(portals))
    } catch {
      /* fine */
    }
  }
  /** A guest's request becomes a task for the right team, assigned and sent on WhatsApp like any other. */
  function taskFromGuest(guestId: string, departmentId: string, title: string, detail: string): Task {
    const g = GUESTS.find((x) => x.id === guestId)!
    const now = Date.now()
    const zone = db.points.find((p) => p.id === buildHome(db, venue.key, guestId, now).where.placeId)?.zoneId ?? db.zones[0].id
    const pick = pickAssignee(db, departmentId, zone)
    const t: Task = {
      id: uid('k'), code: `TSK-${++taskCode}`, title, description: `${detail ? detail + ' ' : ''}From ${g.name} (${g.detail}) in the festival app.`, kind: 'ops',
      departmentId, assigneeId: pick.person?.id, status: pick.person ? 'assigned' : 'pending', priority: 'medium', createdAt: now, dueAt: now + 45 * MIN, dependsOn: [], messageIds: [],
      requestedBy: { guestId, name: g.name, role: g.role },
    }
    db.tasks.push(t)
    push('tasks', t)
    activity({ kind: 'ai' }, `created ${t.code} from a ${g.role}'s request in the festival app${pick.person ? ` for ${pick.person.name}` : ''}`, [{ type: 'task', id: t.id }])
    if (pick.person) {
      sendOutbound(pick.person.id, `New task ${t.code} from the festival app (${g.name}, ${g.role}): ${t.title}. ${detail} Reply OK to confirm.`, { authorId: 'cortex', taskId: t.id })
      const who = pick.person.id
      later(jitter(6000, 9000), () => ingest(who, 'OK, am preluat', 'text', 'ack'))
    }
    return t
  }

  /** A guest's home with what they did through the app and, for fans, a couple of suggestions. */
  const homeFor = (guestId: string) => {
    const now = Date.now()
    const home = buildHome(db, venue.key, guestId, now, records[guestId])
    return addRecommendations(home, buildGuide(db, venue.key, home.guest, now, prefsFor(guestId), found), now)
  }
  /** Whoever is on shift at the info point: front-line people first, not department heads. */
  const infoPerson = () => {
    const infoZone = db.points.find((x) => x.id === 'p-info')?.zoneId
    const onShift = db.people.filter((x) => x.zoneId === infoZone && x.availability === 'on_shift')
    return onShift.find((x) => x.role === 'volunteer' || x.role === 'employee') ?? onShift.find((x) => x.role === 'lead') ?? onShift[0] ?? person('u-elena')!
  }
  const tokensOf = (t: string) => new Set(t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2))

  /** Actions offered on answers, until the guest chooses one. */
  const pendingActions = new Map<string, { guestId: string; action: ConciergeAction }>()
  const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

  /** A report from the festival app: a new incident, or one more report on the same problem nearby. */
  function reportFromGuest(guestId: string, text: string, placeId: string, forced?: { categoryId: string; priority: Incident['priority'] }): Incident {
    const g = GUESTS.find((x) => x.id === guestId)!
    const now = Date.now()
    const pt = db.points.find((p) => p.id === placeId)
    const cls = classify(text, db.config.categories)
    const category = db.config.categories.find((c) => c.id === (forced?.categoryId ?? cls.category.id)) ?? cls.category
    const report = { guestId, name: g.name, role: g.role, at: now, text }
    const at = { x: pt?.x ?? 500, y: pt?.y ?? 320 }
    const same = forced ? undefined : findCorrelated(db, category.id, at, now, 120).find((i) => OPEN_STATUSES.includes(i.status))
    if (same) {
      ;(same.publicReports ??= []).push(report)
      history(same, { kind: 'ai' }, 'linked', `Report from ${g.name} (${g.role}, festival app) linked as the same problem`)
      same.ai.reasoning.push(`Festival app report from a ${g.role} at ${pt?.name ?? 'the same area'}: same category, ${Math.round((now - same.createdAt) / MIN)} min after the first`)
      push('incidents', same)
      activity({ kind: 'ai' }, `linked a ${g.role}'s report from the festival app to ${same.code}`, [{ type: 'incident', id: same.id }], 'ai')
      return same
    }
    let priority = forced?.priority ?? prioritize(text, category)
    if (category.id === 'c-medical') priority = 'critical'
    const place = pt?.name ?? 'unknown location'
    const i: Incident = {
      id: uid('i'), code: `INC-${++incCode}`, title: titleFor(category.id, place, text), description: text,
      categoryId: category.id, priority, status: 'new', pointId: pt?.id, zoneId: pt?.zoneId ?? db.zones[0].id,
      x: at.x + jitter(-6, 6), y: at.y + jitter(-6, 6), reporterIds: [], publicReports: [report], departmentId: category.departmentId, source: 'app',
      createdAt: now, updatedAt: now, messageIds: [], relatedIds: [], history: [], attachments: [],
      ai: {
        summary: `${category.name} problem reported by a ${g.role} in the festival app at ${place}.`,
        confidence: forced ? 0.95 : Math.round(cls.confidence * 100) / 100,
        reasoning: [
          forced ? 'Sent as an emergency from the festival app' : cls.matched.length ? `Category ${category.name}: matched ${cls.matched.map((w) => `“${w}”`).join(', ')}` : `Category ${category.name}: no strong keywords`,
          `Location ${place}: where the ${g.role} said they are`,
        ],
        suggestedActions: [],
        overridden: [],
      },
    }
    db.incidents.push(i)
    history(i, { kind: 'ai' }, 'created', `Created from a ${g.role}'s report in the festival app (${g.name})`)
    const pick = pickAssignee(db, i.departmentId, i.zoneId)
    if (pick.person) assign(i, pick.person, { kind: 'ai' }, pick.why)
    if (i.priority === 'critical') {
      const head = person(db.departments.find((d) => d.id === i.departmentId)?.leadId)
      if (head && head.id !== i.assigneeId) sendOutbound(head.id, `FYI critical ${i.code}: ${i.title}. From a ${g.role} in the festival app. Assigned to ${person(i.assigneeId)?.name ?? 'nobody yet'}.`, { authorId: 'cortex', incidentId: i.id })
    }
    push('incidents', i)
    activity({ kind: 'ai' }, `created ${i.code} from a ${g.role}'s report in the festival app`, [{ type: 'incident', id: i.id }], i.priority)
    return i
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
        // Anyone who may report can report any kind of problem; acting on it stays with its team.
        guard('incident.create')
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
        // On one's own incident, only the status may change (confirm, start); the rest stays with the team.
        if (Object.keys(patch).every((k) => k === 'status')) guardWork('incident.edit', i)
        else guard('incident.edit', i.departmentId)
        if (patch.status === 'acknowledged' && !i.acknowledgedAt) i.acknowledgedAt = Date.now()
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
        guardWork('incident.edit', i)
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
        if (Object.keys(patch).every((k) => k === 'status')) guardWork('task.edit', t)
        else guard('task.edit', t.departmentId)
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

    app: {
      async signIn(guestId) {
        await sleep(450)
        try {
          return clone(homeFor(guestId))
        } catch {
          throw new ApiError(401, 'Unknown user')
        }
      },
      async home(guestId) {
        await latency()
        return clone(homeFor(guestId))
      },
      async ask(guestId, question, voice = 'persona') {
        await sleep(650)
        const now = Date.now()
        const r = reply(db, venue.key, buildHome(db, venue.key, guestId, now, records[guestId]), question, voice, now)
        for (const [id, action] of r.pending) pendingActions.set(id, { guestId, action })
        return clone(r.answer)
      },
      async guide(guestId) {
        await latency()
        const g = GUESTS.find((x) => x.id === guestId)
        if (!g) throw new ApiError(401, 'Unknown user')
        const now = Date.now()
        return clone({ ...buildGuide(db, venue.key, g, now, prefsFor(guestId), found), portal: buildPortal(db, venue.key, g, now, portalFor(guestId)) })
      },
      async follow(guestId, artist, on) {
        await latency()
        const p = prefsFor(guestId)
        p.following = on ? [...new Set([...p.following, artist])] : p.following.filter((a) => a !== artist)
        savePrefs()
      },
      async subscribe(guestId, kind, on) {
        await latency()
        if (kind === 'safety') throw new ApiError(400, 'Safety alerts cannot be turned off.')
        prefsFor(guestId).subscriptions[kind] = on
        savePrefs()
      },
      async reportLost(guestId, what, where) {
        await latency()
        const g = GUESTS.find((x) => x.id === guestId)!
        const now = Date.now()
        const want = tokensOf(what)
        const match = found.find((f) => [...tokensOf(f.what)].some((w) => want.has(w)))
        const human = infoPerson()
        sendOutbound(human.id, `Lost item from ${g.name} (${g.role}, festival app): ${what}. Last seen: ${where || 'not sure'}.${match ? ` Possible match handed in: ${match.what} (${match.where}).` : ''}`, { authorId: 'cortex' })
        remember(guestId, { kind: 'lost', at: now, what, where: where || 'not sure', personId: human.id })
        return clone({
          question: what,
          source: `Lost and found, ${clock(now)}`,
          sticker: match
            ? { id: `ans-lost-${now}`, label: 'Lost and found', title: 'This might be yours', body: `${match.what}, handed in at ${match.where} ${Math.max(1, Math.round((now - match.at) / MIN))} min ago.`, placeId: 'p-info', ink: 'yellow' as const, source: 'Lost and found · live', actions: [{ id: `claim:${match.id}`, label: "It's mine", primary: true }, { id: 'dismiss', label: 'Not mine' }] }
            : { id: `ans-lost-${now}`, label: 'Lost and found', title: 'We are looking out for it', body: `${human.name} at Info has your description. If it is handed in, you'll hear here first.`, placeId: 'p-info', ink: 'white' as const, source: `Lost and found, ${clock(now)}`, status: { text: 'Looking', done: false } },
        })
      },
      async claim(guestId, itemId) {
        await latency()
        const item = found.find((f) => f.id === itemId)
        if (!item) throw new ApiError(404, 'Someone has already collected it.')
        found = found.filter((f) => f.id !== itemId)
        const now = Date.now()
        const pickup = N('p-info')
        remember(guestId, { kind: 'claim', at: now, what: item.what, pickup })
        return clone({ question: item.what, source: `Lost and found, ${clock(now)}`, sticker: { id: `ans-claim-${now}`, label: 'Lost and found', title: 'Kept for you', body: `${item.what}. Pick it up at ${pickup} with your ID and describe it to the staff.`, placeId: 'p-info', ink: 'yellow' as const, source: `Lost and found, ${clock(now)}`, status: { text: 'Ready to collect', done: true } } })
      },
      async requestAssistance(guestId, need) {
        await latency()
        const g = GUESTS.find((x) => x.id === guestId)!
        const now = Date.now()
        const home = buildHome(db, venue.key, guestId, now, records[guestId])
        const human = infoPerson()
        sendOutbound(human.id, `Accessibility help for ${g.name} (${g.role}, festival app) at ${home.where.name}: ${need}. Please go to them.`, { authorId: 'cortex' })
        activity({ kind: 'ai' }, `asked ${human.name} to help a ${g.role} at ${home.where.name}`, [{ type: 'person', id: human.id }])
        remember(guestId, { kind: 'assist', at: now, need, personId: human.id, placeId: home.where.placeId })
        return clone({ question: need, source: `Cortex, ${clock(now)}`, sticker: { id: `ans-assist-${now}`, label: 'Accessibility help', title: `${human.name} is coming`, body: `To ${home.where.name}, for: ${need}. Stay where you are if you can.`, placeId: home.where.placeId, ink: 'blue' as const, source: `Cortex, ${clock(now)}`, status: { text: 'On the way', done: false } } })
      },
      async report(guestId, text, placeId) {
        await latency()
        if (!text.trim()) throw new ApiError(400, 'Say what is wrong.')
        const now = Date.now()
        const i = reportFromGuest(guestId, text.trim(), placeId)
        remember(guestId, { kind: 'report', incidentId: i.id, at: now })
        const team = db.departments.find((d) => d.id === i.departmentId)?.name ?? 'The team'
        const many = (i.publicReports?.length ?? 0) + i.reporterIds.length > 1
        return clone({
          question: text,
          source: `${i.code}, ${clock(now)}`,
          sticker: { id: `ans-done-${i.id}`, label: 'Sent', title: many ? 'Already on it' : 'Team on it', body: many ? `Others reported this too; ${team} are on it. You'll see every step here.` : `${team} have it, at the spot you chose. You'll see every step here.`, placeId: i.pointId ?? placeId, ink: 'white' as const, source: `${i.code}, ${clock(now)}`, status: { text: 'Received', done: false } },
        })
      },
      async request(guestId, kindId, detail) {
        await latency()
        const g = GUESTS.find((x) => x.id === guestId)!
        if (g.role !== 'artist' && g.role !== 'partner' && g.role !== 'supplier') throw new ApiError(403, 'Requests are for artists, partners and suppliers.')
        const kind = REQUEST_KINDS[g.role].find((k) => k.id === kindId)
        if (!kind) throw new ApiError(400, 'Choose what it is about.')
        const now = Date.now()
        const t = taskFromGuest(guestId, kind.departmentId, `${kind.label}: ${detail.slice(0, 70)}`, detail)
        portalFor(guestId).requests.push({ taskId: t.id, at: now })
        savePortals()
        remember(guestId, { kind: 'request', at: now, taskId: t.id })
        const team = db.departments.find((d) => d.id === t.departmentId)?.name ?? 'The team'
        return clone({ question: detail, source: `${t.code}, ${clock(now)}`, sticker: { id: `ans-req-${t.id}`, label: 'Request sent', title: `${team} have it`, body: `${person(t.assigneeId)?.name ?? 'Someone'} got it on WhatsApp. You'll see every step here.`, placeId: '', ink: 'white' as const, source: `${t.code}, ${clock(now)}`, status: { text: 'Received', done: false } } })
      },
      async addPerson(guestId, name, role) {
        await latency()
        const g = GUESTS.find((x) => x.id === guestId)!
        if (!name.trim()) throw new ApiError(400, 'A name is needed.')
        const st = portalFor(guestId)
        const access = g.role === 'artist' ? 'Backstage' : 'Partner booth'
        st.people.push({ name: name.trim(), role: role.trim() || 'Team', access, status: 'requested' })
        savePortals()
        const t = taskFromGuest(guestId, 'd-sec', `Badge for ${name.trim()} (${role.trim() || 'team'})`, `${access} access, requested by ${g.name}.`)
        st.requests.push({ taskId: t.id, at: Date.now() })
        savePortals()
      },
      async message(guestId, text) {
        await latency()
        const g = GUESTS.find((x) => x.id === guestId)!
        const st = portalFor(guestId)
        const lead = person(db.departments.find((d) => d.id === 'd-fac')?.leadId) ?? person('u-elena')!
        st.thread.push({ at: Date.now(), mine: true, name: g.name, text })
        savePortals()
        sendOutbound(lead.id, `Message from ${g.name} (${g.detail}) in the festival app: “${text}”. Reply here and Cortex passes it on.`, { authorId: 'cortex' })
        // A demo reply from the department, the way their WhatsApp answer would come back.
        later(jitter(5000, 8000), () => {
          st.thread.push({ at: Date.now(), mine: false, name: lead.name, text: 'Got it, thanks. I will meet you at the gate.' })
          savePortals()
        })
      },
      async act(guestId, actionId) {
        await latency()
        if (actionId.startsWith('claim:')) return api.app.claim(guestId, actionId.slice(6))
        const pending = pendingActions.get(actionId)
        if (!pending || pending.guestId !== guestId) throw new ApiError(410, 'That offer has expired. Ask again.')
        pendingActions.delete(actionId)
        const g = GUESTS.find((x) => x.id === guestId)!
        const now = Date.now()
        const a = pending.action
        if (a.kind === 'report' || a.kind === 'alert') {
          const forced = a.kind === 'alert' ? { categoryId: a.team === 'medical' ? 'c-medical' : 'c-crowd', priority: 'critical' as const } : undefined
          const i = reportFromGuest(guestId, a.text, a.placeId, forced)
          remember(guestId, { kind: 'report', incidentId: i.id, at: now })
          const team = db.departments.find((d) => d.id === i.departmentId)?.name ?? 'The team'
          const place = db.points.find((x) => x.id === i.pointId)?.name
          const many = (i.publicReports?.length ?? 0) + i.reporterIds.length > 1
          return clone({
            question: a.text,
            source: `${i.code}, ${clock(now)}`,
            sticker:
              a.kind === 'alert'
                ? { id: `ans-done-${i.id}`, label: 'Official · Cortex', title: `${team} alerted`, body: `Someone is coming to ${place ?? 'you'}. Stay there if you can. If it gets worse, call 112.`, placeId: i.pointId ?? '', ink: 'signal' as const, source: `${i.code}, ${clock(now)}`, actions: [{ id: 'call-112', label: 'Call 112', href: 'tel:112' }], status: { text: 'Alerted', done: false } }
                : { id: `ans-done-${i.id}`, label: 'Sent', title: many ? 'Already on it' : 'Team on it', body: many ? `Others reported this too; ${team} are on it. You'll see every step here.` : `${team} have it. You'll see every step here.`, placeId: i.pointId ?? '', ink: 'white' as const, source: `${i.code}, ${clock(now)}`, status: { text: 'Received', done: false } },
          })
        }
        // A person: whoever is on shift at the info point (else the organizer on call).
        const human = infoPerson()
        sendOutbound(human.id, `${g.name} (${g.role}, festival app) asks for a person: “${a.text}”. Reply in the festival app.`, { authorId: 'cortex' })
        activity({ kind: 'ai' }, `handed a ${g.role}'s question from the festival app to ${human.name}`, [{ type: 'person', id: human.id }])
        remember(guestId, { kind: 'handover', personId: human.id, at: now, text: a.text })
        return clone({
          question: a.text,
          source: `Cortex, ${clock(now)}`,
          sticker: { id: `ans-done-h-${now}`, label: 'Handed over', title: `${human.name} will answer`, body: 'Your question is with a person now. The answer arrives here.', placeId: '', ink: 'white' as const, source: `Cortex, ${clock(now)}`, status: { text: 'Waiting', done: false } },
        })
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
      injectInbound(personId, text, kind = 'text', intent) {
        ingest(personId, text, kind, intent)
      },
      addPeople(people, refresh = false) {
        const fresh = people.filter((p) => !person(p.id))
        if (fresh.length) {
          db.people.push(...clone(fresh))
          push('people', ...fresh)
        }
        if (!refresh) return
        for (const p of people) {
          const cur = person(p.id)
          if (cur && (cur.name !== p.name || cur.title !== p.title)) {
            Object.assign(cur, { name: p.name, title: p.title })
            push('people', cur)
          }
        }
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
