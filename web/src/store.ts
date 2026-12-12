// The board's state: tickets and people from the API, kept fresh by polling, changed optimistically
// (the board moves at once, rolls back and says so if the server refuses).
import { useSyncExternalStore } from 'react'
import { api, type Label, type Me, type Member, type NewTicket, type Project, type ProjectChanges, type Queue, type Ticket, type TicketChanges } from './api'
import { STATUS_LABEL } from './lib'
import { openPanel } from './route'

export interface Toast {
  id: number
  text: string
  action?: { label: string; run: () => void }
  tone?: 'error'
}

interface State {
  tickets: Ticket[]
  /** The volunteers (who tickets go to). */
  members: Member[]
  queues: Queue[]
  projects: Project[]
  labels: Label[]
  /** The manager who is logged in. */
  me: Me | null
  loaded: boolean
  /** Set while the server can't be reached; the board keeps what it had. */
  offline: string | null
  lastSync: number
  /** Ticket ids that just arrived or just changed, with when (green edge for a few seconds). */
  fresh: Record<number, number>
  toasts: Toast[]
}

let state: State = {
  tickets: [],
  members: [],
  queues: [],
  projects: [],
  labels: [],
  me: null,
  loaded: false,
  offline: null,
  lastSync: 0,
  fresh: {},
  toasts: [],
}
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state))
}
export const getState = () => state

// ---------- toasts ----------
let toastId = 0
export function toast(text: string, opts: { action?: Toast['action']; tone?: Toast['tone']; ms?: number } = {}) {
  const t: Toast = { id: ++toastId, text, action: opts.action, tone: opts.tone }
  set({ toasts: [...state.toasts.slice(-2), t] })
  window.setTimeout(() => dismiss(t.id), opts.ms ?? 6000)
}
export const dismiss = (id: number) => set({ toasts: state.toasts.filter((t) => t.id !== id) })

const markFresh = (ids: number[]) => {
  if (!ids.length) return
  const now = Date.now()
  set({ fresh: { ...state.fresh, ...Object.fromEntries(ids.map((id) => [id, now])) } })
  window.setTimeout(() => {
    const keep = Object.fromEntries(Object.entries(state.fresh).filter(([, at]) => Date.now() - at < 8000))
    set({ fresh: keep })
  }, 8200)
}

// ---------- sync ----------
let syncing = false
export async function refresh(): Promise<void> {
  if (syncing) return
  syncing = true
  try {
    const [tickets, members, queues, projects, labels, me] = await Promise.all([
      api.tickets(),
      api.members(),
      api.queues(),
      api.projects(),
      api.labels(),
      state.me ? Promise.resolve(state.me) : api.me(),
    ])
    if (state.loaded) {
      // Tickets that arrived since the last look: from the WhatsApp group, usually.
      const known = new Set(state.tickets.map((t) => t.id))
      const arrived = tickets.filter((t) => !known.has(t.id))
      markFresh(arrived.map((t) => t.id))
      for (const t of arrived.slice(0, 2)) {
        if (t.source === 'whatsapp')
          toast(`De triat, din grup: ${t.key} ${t.title}`, {
            action: { label: 'Deschide', run: () => openPanel(`t${t.id}`) },
          })
      }
    }
    set({ tickets, members, queues, projects, labels, me, loaded: true, offline: null, lastSync: Date.now() })
  } catch (e) {
    set({ offline: e instanceof Error ? e.message : String(e), loaded: state.loaded })
  } finally {
    syncing = false
  }
}

const replaceTicket = (t: Ticket) => set({ tickets: state.tickets.map((x) => (x.id === t.id ? t : x)) })
// Counts per volunteer, queue, project and label move with every assignment, status or queue change.
const refreshMembers = () =>
  Promise.all([api.members(), api.queues(), api.projects(), api.labels()])
    .then(([members, queues, projects, labels]) => set({ members, queues, projects, labels }))
    .catch(() => {})

/** Change a ticket at once; roll back and say so if the server refuses. Offers undo when asked. */
export async function changeTicket(id: number, changes: TicketChanges, opts: { undo?: string } = {}) {
  const before = state.tickets.find((t) => t.id === id)
  if (!before) return
  const assignee = 'assignee_id' in changes ? state.members.find((m) => m.id === changes.assignee_id) : undefined
  const optimistic: Ticket = {
    ...before,
    ...changes,
    ...('assignee_id' in changes ? { assignee_name: assignee?.name ?? null } : {}),
    ...('queue_id' in changes ? { queue_name: state.queues.find((q) => q.id === changes.queue_id)?.name ?? null } : {}),
    ...('project_id' in changes ? { project_name: state.projects.find((p) => p.id === changes.project_id)?.name ?? null } : {}),
    ...(changes.label_ids ? { labels: state.labels.filter((l) => changes.label_ids!.includes(l.id)).map(({ id, name }) => ({ id, name })) } : {}),
    updated_at: new Date().toISOString(),
  }
  replaceTicket(optimistic)
  try {
    replaceTicket(await api.patchTicket(id, changes))
    if (['assignee_id', 'status', 'queue_id', 'project_id', 'label_ids'].some((k) => k in changes)) void refreshMembers()
    if (opts.undo) {
      // Undo restores the old values; labels come back as ids, and a queue move gets a new number anyway.
      const revert = Object.fromEntries(
        Object.keys(changes).map((k) => [k, k === 'label_ids' ? before.labels.map((l) => l.id) : before[k as keyof Ticket]]),
      ) as TicketChanges
      toast(opts.undo, { action: { label: 'Anulează', run: () => void changeTicket(id, revert) } })
    }
  } catch (e) {
    replaceTicket(before)
    toast(`Nu s-a salvat ${before.key}: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
  }
}

export const advanceLabel = (t: Ticket, status: Ticket['status']) => `${t.key} e acum ${STATUS_LABEL[status]}`

export async function createTicket(input: NewTicket): Promise<Ticket | null> {
  try {
    const t = await api.createTicket(input)
    set({ tickets: [t, ...state.tickets] })
    markFresh([t.id])
    void refreshMembers()
    return t
  } catch (e) {
    toast(`Nu s-a creat tichetul: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return null
  }
}

export async function addMember(name: string, jid?: string): Promise<boolean> {
  try {
    const m = await api.addMember(name, jid)
    set({ members: [...state.members, { ...m, open_tickets: 0 }] })
    toast(`${m.name} e în echipă și poate primi tichete.`)
    return true
  } catch (e) {
    toast(`Nu s-a adăugat: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return false
  }
}

export async function changeMember(id: number, changes: { name?: string; active?: boolean }) {
  const before = state.members.find((m) => m.id === id)
  if (!before) return
  set({ members: state.members.map((m) => (m.id === id ? { ...m, ...changes } : m)) })
  try {
    await api.patchMember(id, changes)
    // A rename shows on their tickets too.
    if (changes.name) void refresh()
  } catch (e) {
    set({ members: state.members.map((m) => (m.id === id ? before : m)) })
    toast(`Nu s-a salvat: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
  }
}

// ---------- queues ----------
export async function createQueue(name: string): Promise<Queue | null> {
  try {
    const q = await api.createQueue(name)
    set({ queues: [...state.queues, { ...q, open_tickets: 0 }] })
    return q
  } catch (e) {
    toast(`Nu s-a creat coada: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return null
  }
}
export async function renameQueue(id: number, name: string): Promise<boolean> {
  const before = state.queues
  set({ queues: state.queues.map((q) => (q.id === id ? { ...q, name } : q)) })
  try {
    await api.renameQueue(id, name)
    void refresh()
    return true
  } catch (e) {
    set({ queues: before })
    toast(`Nu s-a redenumit: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return false
  }
}

export async function setQueueKey(id: number, key: string): Promise<boolean> {
  try {
    await api.setQueueKey(id, key)
    void refresh()
    return true
  } catch (e) {
    toast(`Nu s-a schimbat codul: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return false
  }
}

// ---------- projects ----------
export async function createProject(p: { name: string; description?: string; target_date?: string | null }): Promise<Project | null> {
  try {
    const created = await api.createProject(p)
    set({ projects: [...state.projects, created] })
    return created
  } catch (e) {
    toast(`Nu s-a creat proiectul: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return null
  }
}
export async function changeProject(id: number, changes: ProjectChanges): Promise<boolean> {
  const before = state.projects
  set({ projects: state.projects.map((p) => (p.id === id ? { ...p, ...changes } : p)) })
  try {
    const p = await api.patchProject(id, changes)
    set({ projects: state.projects.map((x) => (x.id === id ? p : x)) })
    if (changes.name) void refresh()
    return true
  } catch (e) {
    set({ projects: before })
    toast(`Nu s-a salvat proiectul: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return false
  }
}
export async function deleteProject(id: number) {
  try {
    await api.deleteProject(id)
    await refresh()
  } catch (e) {
    toast(`Nu s-a șters proiectul: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
  }
}

// ---------- labels ----------
export async function createLabel(name: string): Promise<Label | null> {
  try {
    const l = await api.createLabel(name)
    set({ labels: [...state.labels, l].sort((a, b) => a.name.localeCompare(b.name, 'ro')) })
    return l
  } catch (e) {
    toast(`Nu s-a creat eticheta: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return null
  }
}
export async function renameLabel(id: number, name: string): Promise<boolean> {
  try {
    await api.renameLabel(id, name)
    await refresh()
    return true
  } catch (e) {
    toast(`Nu s-a redenumit: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    return false
  }
}
export async function deleteLabel(id: number) {
  try {
    await api.deleteLabel(id)
    await refresh()
  } catch (e) {
    toast(`Nu s-a șters eticheta: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
  }
}

export async function logout() {
  try {
    await api.logout()
  } finally {
    location.href = '/login'
  }
}
