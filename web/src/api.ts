// The ticket API served by FastAPI (app/main.py). Same origin in production; proxied by Vite in dev.

export type Status = 'todo' | 'in_progress' | 'done'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'

export interface Ticket {
  id: number
  title: string
  description: string
  priority: Priority
  category: string
  status: Status
  assignee_id: number | null
  assignee_name: string | null
  reporter_name: string
  reporter_jid: string
  source: string
  created_at: string
  updated_at: string
}

export interface Member {
  id: number
  name: string
  whatsapp_jid: string | null
  /** SQLite returns 0/1. */
  active: number | boolean
  open_tickets: number
}

export type TicketChanges = Partial<Pick<Ticket, 'title' | 'description' | 'priority' | 'category' | 'status' | 'assignee_id'>>
export interface NewTicket {
  title: string
  description: string
  priority: Priority
  category: string
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('serverul nu răspunde')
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
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export const api = {
  tickets: () => call<Ticket[]>('GET', '/api/tickets'),
  members: () => call<Member[]>('GET', '/api/members'),
  createTicket: (t: NewTicket) => call<Ticket>('POST', '/api/tickets', t),
  patchTicket: (id: number, changes: TicketChanges) => call<Ticket>('PATCH', `/api/tickets/${id}`, changes),
  addMember: (name: string, whatsapp_jid?: string) => call<Member>('POST', '/api/members', { name, whatsapp_jid: whatsapp_jid || null }),
  patchMember: (id: number, changes: { name?: string; active?: boolean }) => call<Member>('PATCH', `/api/members/${id}`, changes),
}
