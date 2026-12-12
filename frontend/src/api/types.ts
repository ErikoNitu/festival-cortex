// Domain model shared by the UI, the state layer and every API adapter.
// Times are epoch milliseconds. IDs are opaque strings.

export type Priority = 'critical' | 'high' | 'medium' | 'low'
export const PRIORITIES: Priority[] = ['critical', 'high', 'medium', 'low']

export type EntityType =
  | 'incident'
  | 'task'
  | 'project'
  | 'person'
  | 'department'
  | 'team'
  | 'zone'
  | 'point'
  | 'insight'
  | 'message'

export interface EntityRef {
  type: EntityType
  id: string
}

// ---------- Festival & grounds ----------

export type ZoneKind = 'stage' | 'food' | 'commercial' | 'camping' | 'backstage' | 'entrance' | 'parking' | 'service'
export type PointKind = 'stage' | 'entrance' | 'medical' | 'security' | 'bar' | 'food' | 'merch' | 'toilets' | 'info' | 'tech' | 'water'

export interface Zone {
  id: string
  name: string
  kind: ZoneKind
  polygon: [number, number][]
  capacity?: number
  occupancy?: number
}

export interface Point {
  id: string
  name: string
  kind: PointKind
  zoneId: string
  x: number
  y: number
  /** How staff refer to this place in messages ("scena mare", "promenada"). Used to locate reports. */
  aliases?: string[]
}

export interface Festival {
  id: string
  name: string
  edition: string
  venue: string
  timezone: string
  startsAt: number
  endsAt: number
  dayLabel: string
  attendance: number
  grounds: { width: number; height: number; paths: [number, number][][] }
}

// ---------- Organization ----------

export type Role = 'organizer' | 'manager' | 'lead' | 'employee' | 'volunteer'
export type Availability = 'on_shift' | 'break' | 'off_shift'

export interface Department {
  id: string
  name: string
  short: string
  leadId: string
  description: string
  responsibilities: string[]
  categoryIds: string[]
  capacity: number // concurrent open items it can absorb comfortably
}

export interface Team {
  id: string
  name: string
  departmentId: string
  parentTeamId?: string
  leadId: string
  zoneIds: string[]
}

export interface Person {
  id: string
  name: string
  role: Role
  title: string
  departmentId: string
  teamId?: string
  phone: string
  whatsapp: string
  availability: Availability
  zoneId?: string
  skills: string[]
}

// ---------- Incidents ----------

export type IncidentStatus = 'new' | 'assigned' | 'acknowledged' | 'in_progress' | 'resolved' | 'merged'
export const OPEN_STATUSES: IncidentStatus[] = ['new', 'assigned', 'acknowledged', 'in_progress']

export interface Category {
  id: string
  name: string
  departmentId: string
  defaultPriority: Priority
}

export type Actor = { kind: 'ai' } | { kind: 'system' } | { kind: 'person'; id: string }

export interface HistoryEntry {
  id: string
  at: number
  actor: Actor
  type: 'created' | 'classified' | 'assigned' | 'acknowledged' | 'escalated' | 'status' | 'merged' | 'linked' | 'override' | 'note' | 'resolved'
  text: string
}

export interface AIAnalysis {
  summary: string
  confidence: number // 0..1
  reasoning: string[]
  probableCause?: string
  suggestedActions: string[]
  /** fields the AI set that a human has since overridden */
  overridden: ('category' | 'priority' | 'location' | 'assignee')[]
}

export interface Incident {
  id: string
  code: string
  title: string
  description: string
  categoryId: string
  priority: Priority
  status: IncidentStatus
  pointId?: string
  zoneId: string
  x: number
  y: number
  reporterIds: string[]
  departmentId: string
  assigneeId?: string
  source: 'whatsapp' | 'web' | 'app'
  /** Reports from the festival app (fans, parents, artists…): people outside the organisation. */
  publicReports?: { guestId: string; name: string; role: GuestRole; at: number; text: string }[]
  createdAt: number
  updatedAt: number
  acknowledgedAt?: number
  resolvedAt?: number
  messageIds: string[]
  relatedIds: string[]
  mergedIntoId?: string
  history: HistoryEntry[]
  ai: AIAnalysis
  attachments: { id: string; kind: 'image' | 'voice'; label: string }[]
}

// ---------- Projects & tasks ----------

export type TaskStatus = 'pending' | 'assigned' | 'acknowledged' | 'in_progress' | 'blocked' | 'done'
export const TASK_STATUSES: TaskStatus[] = ['pending', 'assigned', 'acknowledged', 'in_progress', 'blocked', 'done']

export interface Task {
  id: string
  code: string
  title: string
  description: string
  kind: 'prep' | 'ops'
  projectId?: string
  incidentId?: string
  departmentId: string
  assigneeId?: string
  status: TaskStatus
  priority: Priority
  createdAt: number
  dueAt?: number
  completedAt?: number
  dependsOn: string[]
  blockedReason?: string
  messageIds: string[]
  /** Asked for in the festival app by an artist, partner or supplier. */
  requestedBy?: { guestId: string; name: string; role: GuestRole }
}

export interface Milestone {
  id: string
  name: string
  dueAt: number
  done: boolean
}

export interface Project {
  id: string
  name: string
  description: string
  ownerId: string
  departmentId: string
  deadline: number
  milestones: Milestone[]
  risks: string[]
}

// ---------- Communications ----------

export type Delivery = 'queued' | 'sent' | 'delivered' | 'read' | 'failed'

export interface Message {
  id: string
  at: number
  direction: 'in' | 'out'
  personId: string
  /** for outbound: who wrote it (person) or Cortex itself */
  authorId?: string | 'cortex'
  kind: 'text' | 'voice' | 'image'
  text: string
  transcript?: string
  attachmentLabel?: string
  delivery?: Delivery
  incidentId?: string
  taskId?: string
  needsHuman?: boolean
  /** set when the AI has processed an inbound message */
  ai?: { state: 'processing' | 'done'; intent: 'report' | 'ack' | 'update' | 'resolve' | 'question' | 'other'; note?: string }
}

// ---------- AI insights ----------

export type InsightKind = 'correlation' | 'recurring' | 'unacknowledged' | 'overload' | 'delay' | 'dependency_risk'

export interface SuggestedAction {
  label: string
  kind: 'merge_incidents' | 'escalate_incident' | 'reassign_incident' | 'notify_department' | 'create_task' | 'nudge_person'
  params: Record<string, string | string[]>
}

export interface Insight {
  id: string
  kind: InsightKind
  title: string
  body: string
  confidence: number
  status: 'open' | 'accepted' | 'dismissed'
  createdAt: number
  decidedAt?: number
  decidedBy?: string
  refs: EntityRef[]
  evidence: string[]
  action?: SuggestedAction
}

// ---------- Activity ----------

export interface ActivityItem {
  id: string
  at: number
  actor: Actor
  text: string
  refs: EntityRef[]
  tone?: Priority | 'ok' | 'ai'
}

// ---------- Configuration ----------

export interface EscalationRule {
  id: string
  name: string
  when: string
  then: string
  enabled: boolean
}

export type Permission =
  | 'incident.create'
  | 'incident.edit'
  | 'incident.assign'
  | 'incident.merge'
  | 'incident.escalate'
  | 'incident.override_ai'
  | 'task.create'
  | 'task.edit'
  | 'message.send'
  | 'insight.decide'
  | 'org.edit'
  | 'config.edit'
  | 'scope.all_departments'
  /** Update one's own assigned incidents and tasks (confirm, start, close), nothing else. */
  | 'work.own'

export interface RoleDefinition {
  role: Role
  label: string
  permissions: Permission[]
}

export interface KnowledgeDoc {
  id: string
  title: string
  departmentId?: string
  updatedAt: number
  summary: string
  /** Published by the festival (FAQ, rules, buses): the festival app's concierge may quote it. */
  public?: boolean
}

/** A voice for the festival app's concierge (feature list §17). Facts and actions never change with it. */
export interface PersonaConfig {
  id: string
  name: string
  note: string
  kind: 'festival' | 'artist' | 'sponsor'
  enabled: boolean
  /** Artists and sponsors need written permission to use their identity; until then it cannot be turned on. */
  authorised: boolean
}

export interface Config {
  categories: Category[]
  slaMinutes: Record<Priority, { ack: number; resolve: number }>
  escalationRules: EscalationRule[]
  roles: RoleDefinition[]
  whatsapp: { businessNumber: string; displayName: string; connected: boolean; webhookUrl: string; language: string; voiceTranscription: boolean; imageAnalysis: boolean }
  knowledge: KnowledgeDoc[]
  personas?: PersonaConfig[]
}

// ---------- Snapshot & realtime ----------

/** An authorised WhatsApp group, as Cortex reads it (feature list §4): only with every member's consent. */
export interface GroupDigest {
  id: string
  name: string
  departmentId: string
  members: number
  /** The window the digest covers, e.g. "last 2 hours". */
  window: string
  summary: string
  decisions: { text: string; by?: string; at: number }[]
  /** Work people promised or asked for in the chat; linked to a task once one exists. */
  todos: { text: string; owner?: string; taskId?: string }[]
  /** Questions nobody answered yet. */
  questions: { text: string; askedBy?: string; at: number }[]
  /** Facts said in the group that are not in the official knowledge yet. */
  knowledge: { text: string; saidBy?: string }[]
  incidentIds: string[]
}

export interface Snapshot {
  festival: Festival
  zones: Zone[]
  points: Point[]
  departments: Department[]
  teams: Team[]
  people: Person[]
  incidents: Incident[]
  tasks: Task[]
  projects: Project[]
  messages: Message[]
  insights: Insight[]
  activity: ActivityItem[]
  config: Config
  /** Authorised WhatsApp groups and Cortex's digest of each. */
  groups?: GroupDigest[]
}

export type Collection = 'incidents' | 'tasks' | 'projects' | 'messages' | 'insights' | 'people' | 'teams' | 'departments' | 'activity'

export type ServerEvent =
  | { type: 'upsert'; collection: Collection; items: { id: string }[] }
  | { type: 'remove'; collection: Collection; ids: string[] }
  | { type: 'config'; config: Config }
  | { type: 'connection'; state: 'connecting' | 'live' | 'offline' }

// ---------- Mutations ----------

export interface NewIncident {
  title: string
  description: string
  categoryId: string
  priority: Priority
  pointId?: string
  zoneId: string
  departmentId?: string
  assigneeId?: string
}

export interface NewTask {
  title: string
  description: string
  kind: 'prep' | 'ops'
  projectId?: string
  incidentId?: string
  departmentId: string
  assigneeId?: string
  priority: Priority
  dueAt?: number
  dependsOn?: string[]
}

export type IncidentPatch = Partial<Pick<Incident, 'title' | 'description' | 'categoryId' | 'priority' | 'status' | 'zoneId' | 'pointId' | 'departmentId'>>
export type TaskPatch = Partial<Pick<Task, 'title' | 'description' | 'status' | 'priority' | 'dueAt' | 'assigneeId' | 'blockedReason' | 'dependsOn'>>

// ---------- Copilot ----------

export interface CopilotAction {
  id: string
  kind: 'create_task' | 'reassign_incident' | 'escalate_incident' | 'message_person'
  summary: string
  params: Record<string, string>
  permission: Permission
}

export interface CopilotAnswer {
  id: string
  /** Markdown-lite. Entity references are written as [[type:id]] and rendered as links. */
  text: string
  refs: EntityRef[]
  basis: string // what data the answer was grounded on
  actions: CopilotAction[]
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// ---------- the festival app (public roles; DESIGN.md 1.1) ----------
// The app never sees the console's Snapshot: the server builds each person's home from what they
// are allowed to know (public places, the schedule, their own reports and requests).

export type GuestRole = 'fan' | 'parent' | 'artist' | 'partner' | 'supplier' | 'staff'

export interface Guest {
  id: string
  name: string
  role: GuestRole
  /** One line under the name, e.g. "Fan · general access". */
  detail: string
  /** The persona that answers them (null: Cortex's own neutral voice). */
  persona: { name: string; note: string } | null
}

export interface PublicPlace {
  id: string
  name: string
  x: number
  y: number
}

/** Something about this person, tied to a place: drawn as a sticker; the arrow points at its place. */
export interface Sticker {
  id: string
  /** Short heading in sentence case, e.g. "Next for you", "Your report · 6 min ago". */
  label: string
  title: string
  /** A time to show big (ms since epoch), when the sticker is about a moment. */
  time?: number
  body: string
  placeId: string
  /** signal: act on this now (an emergency); the only sticker in the signal colour. */
  ink: 'blue' | 'yellow' | 'white' | 'signal'
  /** What the person can do from the sticker. `href` links out (a phone call); others go to api.app.act. */
  actions?: { id: string; label: string; primary?: boolean; href?: string }[]
  /** The live record it follows (a report the person made, a request, a delivery). */
  status?: { text: string; done: boolean }
  /** Where an answer comes from, and when (DESIGN.md 1.2: every answer shows it). */
  source?: string
}

export interface PublicAlert {
  id: string
  text: string
  source: string
  at: number
}

export interface AppHome {
  festival: { name: string; day: string }
  guest: Guest
  /** Where the sign is: the person's position, or (for a parent at home) the place a child shares. */
  where: { placeId: string; name: string; remote?: { who: string; sharedAt: number } }
  alert?: PublicAlert
  stickers: Sticker[]
  places: PublicPlace[]
}

export interface AppAnswer {
  question: string
  /** The answer as a sticker (it points at a place when the answer is a place). */
  sticker?: Sticker
  /** When Cortex could not answer: what it can do instead. */
  fallback?: string
  source: string
}

// ---------- the festival app's modules (phase 3: fan and parent) ----------

export interface SetSlot {
  id: string
  artist: string
  stageId: string
  start: number
  end: number
  /** A live change: a delay, a cancellation. */
  change?: { text: string; minutes?: number }
  following: boolean
}

export interface PublicService {
  placeId: string
  name: string
  kind: PointKind
  x: number
  y: number
  zoneId: string
  open: boolean
  /** Estimated wait in minutes, when there is data for it. */
  queueMin?: number
  /** What is wrong right now, in public words ("Cards down: pay with cash at the Info point"). */
  note?: string
  accessible?: boolean
}

export interface FoundItem {
  id: string
  what: string
  where: string
  at: number
}

export type AlertKind = 'safety' | 'schedule' | 'service' | 'transport'
export interface AppAlert extends PublicAlert {
  kind: AlertKind
}

/** Everything public the app's modules need, filtered for this person. */
export interface AppGuide {
  zones: { id: string; name: string; kind: ZoneKind; polygon: [number, number][]; capacity?: number; occupancy?: number }[]
  /** The site's walkways, for the 3D close-up. */
  paths: [number, number][][]
  services: PublicService[]
  schedule: SetSlot[]
  alerts: AppAlert[]
  found: FoundItem[]
  /** Notification categories this person gets (safety cannot be turned off). */
  subscriptions: Record<AlertKind | 'following', boolean>
  /** Published documents the modules quote (rules for minors, buses), with their source. */
  docs: { id: string; title: string; text: string; source: string }[]
  /** Parent: the places the child shared over the last hour, newest first. */
  childTrail?: { placeId: string; at: number }[]
  /** Artist, partner, supplier: their portal. */
  portal?: Portal
}

// ---------- portals for artists, partners and suppliers (phase 4) ----------

export type ItemStatus = 'ready' | 'on_it' | 'missing' | 'waiting'

export interface PortalItem {
  id: string
  label: string
  status: ItemStatus
  /** What is happening with it, in plain words. */
  note?: string
  /** For counted deliverables: done of total. */
  progress?: [number, number]
  placeId?: string
}

export interface PortalSection {
  id: string
  title: string
  items: PortalItem[]
}

export interface PortalMoment {
  id: string
  label: string
  at: number
  placeId: string
  note?: string
  done?: boolean
}

export interface PortalPerson {
  name: string
  role: string
  access: string
  status: 'issued' | 'requested'
}

export interface GuestRequestView {
  id: string
  code: string
  title: string
  team: string
  at: number
  status: { text: string; done: boolean }
}

export interface Portal {
  role: 'artist' | 'partner' | 'supplier'
  /** The day in order: a day sheet, an activation's day, the deliveries. */
  timeline: PortalMoment[]
  /** Checklists: rider, activation readiness, deliverables, access instructions, the load. */
  sections: PortalSection[]
  readiness?: { ready: number; total: number }
  people?: PortalPerson[]
  sla?: { label: string; target: string; result: string; met: boolean }[]
  report?: { label: string; value: string }[]
  /** Supplier: the thread with the responsible department. */
  thread?: { at: number; mine: boolean; name: string; text: string }[]
  /** What can be asked for, and which team gets it. */
  requestKinds: { id: string; label: string }[]
  requests: GuestRequestView[]
}
