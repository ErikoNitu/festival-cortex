// The ticket API served by FastAPI (app/main.py). Same origin in production; proxied by Vite in dev.
// Managers log in (session cookie); volunteers have no account and are who tickets go to.

export type Status = 'backlog' | 'todo' | 'in_progress' | 'done' | 'canceled'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'

export interface LabelRef {
  id: number
  name: string
}

export interface Ticket {
  id: number
  /** Linear-style code: the queue's key and the ticket's number in that queue (GEN-12). */
  key: string
  number: number
  title: string
  description: string
  priority: Priority
  category: string
  status: Status
  queue_id: number
  queue_name: string | null
  project_id: number | null
  project_name: string | null
  labels: LabelRef[]
  /** YYYY-MM-DD */
  due_date: string | null
  assignee_id: number | null
  assignee_name: string | null
  reporter_name: string
  reporter_jid: string
  source: string
  created_by: number | null
  created_by_name: string | null
  created_at: string
  updated_at: string
  /** Octa ids (app/octa.py): the ticket is this incident, the assignment this task. */
  incident_id?: string | null
  task_id?: string | null
  /** The volunteer accepted the task (task.acknowledged from the twin), with an ETA in minutes. */
  ack_at?: string | null
  ack_eta_min?: number | null
  /** Where on the festival map it happens (zone:main-stage): guessed from the text, corrected here. */
  zone?: string | null
}

/** A zone of the festival map (from the twin, through app/octa.py). */
export interface Zone {
  id: string
  name: string
  kind: string
}

/** A volunteer: gets tickets, has no account. */
export interface Member {
  id: number
  name: string
  whatsapp_jid: string | null
  /** staff:<slug>, the id Octa knows the volunteer by (data/people/staff.yaml). */
  staff_id?: string | null
  /** SQLite returns 0/1. */
  active: number | boolean
  open_tickets: number
}

export interface Queue {
  id: number
  name: string
  /** 'intake': where WhatsApp tickets land, unassigned, for a manager to triage. */
  kind: 'intake' | 'normal'
  /** short code for its tickets (GEN, TEH) */
  key: string
  open_tickets: number
}

export type ProjectStatus = 'planned' | 'active' | 'done'
export interface Project {
  id: number
  name: string
  description: string
  status: ProjectStatus
  target_date: string | null
  total_tickets: number
  done_tickets: number
  open_tickets: number
}
export type ProjectChanges = Partial<Pick<Project, 'name' | 'description' | 'status' | 'target_date'>>

export interface Label {
  id: number
  name: string
  tickets: number
}

export interface Me {
  id: number
  email: string
  name: string
}
export interface ManagerRow {
  id: number
  email: string
  name: string
  active: number | boolean
  created_at: string
}
export interface InviteRow {
  id: number
  email: string
  created_at: string
  expires_at: string
}

export type TicketChanges = Partial<Pick<Ticket, 'title' | 'description' | 'priority' | 'category' | 'status' | 'assignee_id' | 'queue_id' | 'project_id' | 'due_date' | 'zone'>> & {
  label_ids?: number[]
}
export interface NewTicket {
  title: string
  description: string
  priority: Priority
  category: string
  queue_id: number
  /** a volunteer, "auto" (the least loaded) or nobody */
  assignee_id: number | 'auto' | null
  status: 'backlog' | 'todo'
  project_id: number | null
  label_ids: number[]
  due_date: string | null
  /** omitted or null: the server guesses it from the text */
  zone?: string | null
}

/** A WhatsApp line the twin saw (app/octa.py): private chats only; groups become tickets. */
export interface ChatMessage {
  id: string
  entity: string
  direction: 'in' | 'out'
  /** ISO, UTC */
  time: string
  text: string
  kind: 'text' | 'voice'
  sender_name?: string
  /** the manager who wrote it, for messages sent from here */
  author?: string
}
export interface Conversation {
  /** staff:<slug> or contact:<hash> */
  entity: string
  name: string
  messages: ChatMessage[]
  last_at: string
}
export interface Inbox {
  conversations: Conversation[]
  /** the team on WhatsApp who haven't written yet: a conversation can start with them */
  people: { entity: string; name: string }[]
  days: number
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function call<T>(method: string, path: string, body?: unknown, opts: { redirectOn401?: boolean } = { redirectOn401: true }): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'serverul nu răspunde')
  }
  if (res.status === 401 && opts.redirectOn401) {
    // The session ended (logged out elsewhere, or deactivated): back to the login page.
    location.href = '/login'
    throw new ApiError(401, 'Nu ești autentificat.')
  }
  if (!res.ok) {
    // Proxies answer 502–504 when the app itself is down: say that, not the status line.
    let msg = res.status >= 502 && res.status <= 504 ? 'serverul nu răspunde' : `${res.status} ${res.statusText}`
    try {
      const j = await res.json()
      if (typeof j.detail === 'string') msg = j.detail
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, msg)
  }
  return res.json() as Promise<T>
}

const open = { redirectOn401: false }

export const api = {
  // session
  me: () => call<Me>('GET', '/api/me'),
  login: (email: string, password: string) => call<{ ok: true }>('POST', '/api/auth/login', { email, password }, open),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout', undefined, open),
  inviteLookup: (token: string) => call<{ email: string }>('GET', `/api/invites/lookup?token=${encodeURIComponent(token)}`, undefined, open),
  acceptInvite: (token: string, name: string, password: string) => call<{ ok: true }>('POST', '/api/invites/accept', { token, name, password }, open),
  // board
  tickets: () => call<Ticket[]>('GET', '/api/tickets'),
  members: () => call<Member[]>('GET', '/api/volunteers'),
  queues: () => call<Queue[]>('GET', '/api/queues'),
  createTicket: (t: NewTicket) => call<Ticket>('POST', '/api/tickets', t),
  patchTicket: (id: number, changes: TicketChanges) => call<Ticket>('PATCH', `/api/tickets/${id}`, changes),
  zones: () => call<Zone[]>('GET', '/api/zones'),
  createQueue: (name: string) => call<Queue>('POST', '/api/queues', { name }),
  renameQueue: (id: number, name: string) => call<Queue>('PATCH', `/api/queues/${id}`, { name }),
  setQueueKey: (id: number, key: string) => call<Queue>('PATCH', `/api/queues/${id}`, { key }),
  // projects and labels
  projects: () => call<Project[]>('GET', '/api/projects'),
  createProject: (p: { name: string; description?: string; status?: ProjectStatus; target_date?: string | null }) => call<Project>('POST', '/api/projects', p),
  patchProject: (id: number, changes: ProjectChanges) => call<Project>('PATCH', `/api/projects/${id}`, changes),
  deleteProject: (id: number) => call<{ ok: true }>('DELETE', `/api/projects/${id}`),
  labels: () => call<Label[]>('GET', '/api/labels'),
  createLabel: (name: string) => call<Label>('POST', '/api/labels', { name }),
  renameLabel: (id: number, name: string) => call<Label>('PATCH', `/api/labels/${id}`, { name }),
  deleteLabel: (id: number) => call<{ ok: true }>('DELETE', `/api/labels/${id}`),
  addMember: (name: string, whatsapp_jid?: string) => call<Member>('POST', '/api/volunteers', { name, whatsapp_jid: whatsapp_jid || null }),
  patchMember: (id: number, changes: { name?: string; active?: boolean }) => call<Member>('PATCH', `/api/volunteers/${id}`, changes),
  // WhatsApp, through the twin
  inbox: () => call<Inbox>('GET', '/api/messages'),
  sendMessage: (to: string, text: string) => call<ChatMessage>('POST', '/api/messages', { to, text }),
  // managers
  managers: () => call<{ managers: ManagerRow[]; invites: InviteRow[] }>('GET', '/api/managers'),
  invite: (email: string) => call<{ sent: boolean; link: string | null }>('POST', '/api/invites', { email }),
  cancelInvite: (id: number) => call<{ ok: true }>('DELETE', `/api/invites/${id}`),
  setManagerActive: (id: number, active: boolean) => call<{ ok: true }>('PATCH', `/api/managers/${id}`, { active }),
}
