import type { Member, Priority, ProjectStatus, Status, Ticket } from './api'

export const STATUS_LABEL: Record<Status, string> = { backlog: 'Backlog', todo: 'De făcut', in_progress: 'În lucru', done: 'Gata', canceled: 'Anulat' }
export const STATUSES: Status[] = ['backlog', 'todo', 'in_progress', 'done', 'canceled']
export const NEXT_STATUS: Record<Status, Status> = { backlog: 'todo', todo: 'in_progress', in_progress: 'done', done: 'todo', canceled: 'todo' }
/** Still needs someone (backlog included): counts towards load and the queue's number. */
export const isOpen = (t: Ticket) => t.status === 'backlog' || t.status === 'todo' || t.status === 'in_progress'
/** On the board now: planned work, not the backlog. */
export const isActiveWork = (t: Ticket) => t.status === 'todo' || t.status === 'in_progress'
export const isClosed = (t: Ticket) => t.status === 'done' || t.status === 'canceled'

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = { planned: 'Planificat', active: 'În lucru', done: 'Terminat' }
export const PRIORITY_LABEL: Record<Priority, string> = { urgent: 'Urgentă', high: 'Mare', medium: 'Medie', low: 'Scăzută' }
export const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low']
const RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 }

export const isActive = (m: { active: number | boolean }) => Boolean(m.active)
export const time = (iso: string) => new Date(iso).getTime()

/** "acum 5 min", "acum 2 h", "ieri" ... */
export function ago(iso: string, now: number): string {
  const min = Math.max(0, Math.floor((now - time(iso)) / 60_000))
  if (min < 1) return 'acum'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h`
  const d = Math.floor(h / 24)
  return d === 1 ? 'ieri' : `${d} zile`
}

/** Times are stored in UTC and always shown in Romania's time, wherever the browser is (Octa contract). */
export const TZ = 'Europe/Bucharest'
const day = (d: Date) => d.toLocaleDateString('ro-RO', { timeZone: TZ })

export function clock(iso: string): string {
  const d = new Date(iso)
  const today = day(new Date()) === day(d)
  const hm = d.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: TZ })
  return today ? hm : `${d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short', timeZone: TZ })}, ${hm}`
}

/** "acceptat · ETA 3 min" once the volunteer answered the task on WhatsApp. */
export function ackPhrase(t: { ack_at?: string | null; ack_eta_min?: number | null }): string | null {
  if (!t.ack_at) return null
  return t.ack_eta_min != null ? `acceptat · ETA ${t.ack_eta_min} min` : 'acceptat'
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

export const firstName = (name: string | null) => (name ?? '').split(' ')[0]
export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** Inside a status: urgent first, then by priority, then whoever has waited longest. */
export function byUrgency(a: Ticket, b: Ticket): number {
  return RANK[a.priority] - RANK[b.priority] || time(a.created_at) - time(b.created_at)
}
/** Done: most recently finished first. */
export const byRecent = (a: Ticket, b: Ticket) => time(b.updated_at) - time(a.updated_at)

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Search across code (GEN-12, 12), title, description, category, project, labels and people. */
export function matches(t: Ticket, q: string): boolean {
  const query = fold(q.trim())
  if (!query) return true
  if (/^#?\d+$/.test(query)) {
    const n = query.replace('#', '')
    return String(t.number) === n || String(t.id) === n
  }
  if (/^[a-z][a-z0-9]{1,5}-\d+$/.test(query)) return fold(t.key) === query
  const hay = fold([t.key, t.title, t.description, t.category, t.project_name ?? '', ...t.labels.map((l) => l.name), t.assignee_name ?? 'nimeni', t.reporter_name].join(' '))
  return query.split(/\s+/).every((w) => hay.includes(w))
}

export function matchesPerson(m: Member, q: string): boolean {
  const query = fold(q.trim())
  return !query || fold(m.name).includes(query)
}

/**
 * Who the server will give the next ticket to: the active member with the fewest open tickets;
 * ties go to whoever was assigned a ticket least recently, then the lowest id (app/db.py).
 */
export function nextAssignee(members: Member[], tickets: Ticket[]): Member | undefined {
  const lastId = new Map<number, number>()
  for (const t of tickets) if (t.assignee_id != null) lastId.set(t.assignee_id, Math.max(lastId.get(t.assignee_id) ?? 0, t.id))
  return members
    .filter(isActive)
    .sort((a, b) => a.open_tickets - b.open_tickets || (lastId.get(a.id) ?? 0) - (lastId.get(b.id) ?? 0) || a.id - b.id)[0]
}

/** People sorted for picking: active first, least loaded first, then by name. */
export const byLoad = (a: Member, b: Member) =>
  Number(isActive(b)) - Number(isActive(a)) || a.open_tickets - b.open_tickets || a.name.localeCompare(b.name, 'ro')

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// ---------- due dates (YYYY-MM-DD, the team's local day) ----------
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const dayMs = (iso: string) => new Date(`${iso}T00:00:00`).getTime()
/** Days from today to the date: 0 today, negative when it has passed. */
export const daysLeft = (iso: string) => Math.round((dayMs(iso) - dayMs(today())) / 86_400_000)
export const isOverdue = (t: Ticket) => Boolean(t.due_date && !isClosed(t) && daysLeft(t.due_date) < 0)

/** "azi", "mâine", "ieri", "3 zile întârziere", "12 dec" */
export function dueLabel(iso: string): string {
  const n = daysLeft(iso)
  if (n === 0) return 'azi'
  if (n === 1) return 'mâine'
  if (n === -1) return 'de ieri'
  if (n < 0) return `de ${-n} zile`
  const d = new Date(`${iso}T00:00:00`)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
}
