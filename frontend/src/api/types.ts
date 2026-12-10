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
  source: 'whatsapp' | 'web'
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
}

export interface Config {
  categories: Category[]
  slaMinutes: Record<Priority, { ack: number; resolve: number }>
  escalationRules: EscalationRule[]
  roles: RoleDefinition[]
  whatsapp: { businessNumber: string; displayName: string; connected: boolean; webhookUrl: string; language: string; voiceTranscription: boolean; imageAnalysis: boolean }
  knowledge: KnowledgeDoc[]
}

// ---------- Snapshot & realtime ----------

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
