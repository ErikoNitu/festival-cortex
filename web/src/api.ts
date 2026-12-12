// The ticket API served by FastAPI (app/main.py). Same origin in production; proxied by Vite in dev.
// Managers log in (session cookie); volunteers have no account and are who tickets go to.

export type Status = 'todo' | 'in_progress' | 'done'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'

export interface Ticket {
  id: number
  title: string
  description: string
  priority: Priority
  category: string
  status: Status
  queue_id: number
  queue_name: string | null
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
  open_tickets: number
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

export type TicketChanges = Partial<Pick<Ticket, 'title' | 'description' | 'priority' | 'category' | 'status' | 'assignee_id' | 'queue_id'>>
export interface NewTicket {
  title: string
  description: string
  priority: Priority
  category: string
  queue_id: number
  /** a volunteer, "auto" (the least loaded) or nobody */
  assignee_id: number | 'auto' | null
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
  createQueue: (name: string) => call<Queue>('POST', '/api/queues', { name }),
  renameQueue: (id: number, name: string) => call<Queue>('PATCH', `/api/queues/${id}`, { name }),
  addMember: (name: string, whatsapp_jid?: string) => call<Member>('POST', '/api/volunteers', { name, whatsapp_jid: whatsapp_jid || null }),
  patchMember: (id: number, changes: { name?: string; active?: boolean }) => call<Member>('PATCH', `/api/volunteers/${id}`, changes),
  // managers
  managers: () => call<{ managers: ManagerRow[]; invites: InviteRow[] }>('GET', '/api/managers'),
  invite: (email: string) => call<{ sent: boolean; link: string | null }>('POST', '/api/invites', { email }),
  cancelInvite: (id: number) => call<{ ok: true }>('DELETE', `/api/invites/${id}`),
  setManagerActive: (id: number, active: boolean) => call<{ ok: true }>('PATCH', `/api/managers/${id}`, { active }),
}
