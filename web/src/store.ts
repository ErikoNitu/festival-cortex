// The board's state: tickets and people from the API, kept fresh by polling, changed optimistically
// (the board moves at once, rolls back and says so if the server refuses).
import { useSyncExternalStore } from 'react'
import { api, type Member, type NewTicket, type Ticket, type TicketChanges } from './api'
import { firstName, STATUS_LABEL } from './lib'
import { openPanel } from './route'

export interface Toast {
  id: number
  text: string
  action?: { label: string; run: () => void }
  tone?: 'error'
}

interface State {
  tickets: Ticket[]
  members: Member[]
  loaded: boolean
  /** Set while the server can't be reached; the board keeps what it had. */
  offline: string | null
  lastSync: number
  /** Ticket ids that just arrived or just changed, with when (green edge for a few seconds). */
  fresh: Record<number, number>
  toasts: Toast[]
  me: number | null
}

const ME_KEY = 'tichete.me'
let state: State = {
  tickets: [],
  members: [],
  loaded: false,
  offline: null,
  lastSync: 0,
  fresh: {},
  toasts: [],
  me: Number(localStorage.getItem(ME_KEY)) || null,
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
    const [tickets, members] = await Promise.all([api.tickets(), api.members()])
    if (state.loaded) {
      // Tickets that arrived since the last look: from the WhatsApp group, usually.
      const known = new Set(state.tickets.map((t) => t.id))
      const arrived = tickets.filter((t) => !known.has(t.id))
      markFresh(arrived.map((t) => t.id))
      for (const t of arrived.slice(0, 2)) {
        if (t.source === 'whatsapp')
          toast(`Din grup: #${t.id} ${t.title}${t.assignee_name ? ` → ${firstName(t.assignee_name)}` : ''}`, {
            action: { label: 'Deschide', run: () => openPanel(`t${t.id}`) },
          })
      }
    }
    set({ tickets, members, loaded: true, offline: null, lastSync: Date.now() })
  } catch (e) {
    set({ offline: e instanceof Error ? e.message : String(e), loaded: state.loaded })
  } finally {
    syncing = false
  }
}

const replaceTicket = (t: Ticket) => set({ tickets: state.tickets.map((x) => (x.id === t.id ? t : x)) })
const refreshMembers = () => api.members().then((members) => set({ members })).catch(() => {})

/** Change a ticket at once; roll back and say so if the server refuses. Offers undo when asked. */
export async function changeTicket(id: number, changes: TicketChanges, opts: { undo?: string } = {}) {
  const before = state.tickets.find((t) => t.id === id)
  if (!before) return
  const assignee = 'assignee_id' in changes ? state.members.find((m) => m.id === changes.assignee_id) : undefined
  const optimistic: Ticket = {
    ...before,
    ...changes,
    ...('assignee_id' in changes ? { assignee_name: assignee?.name ?? null } : {}),
    updated_at: new Date().toISOString(),
  }
  replaceTicket(optimistic)
  try {
    replaceTicket(await api.patchTicket(id, changes))
    if ('assignee_id' in changes || 'status' in changes) void refreshMembers()
    if (opts.undo) {
      const revert = Object.fromEntries(Object.keys(changes).map((k) => [k, before[k as keyof TicketChanges]])) as TicketChanges
      toast(opts.undo, { action: { label: 'Anulează', run: () => void changeTicket(id, revert) } })
    }
  } catch (e) {
    replaceTicket(before)
    toast(`Nu s-a salvat #${id}: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
  }
}

export const advanceLabel = (t: Ticket, status: Ticket['status']) => `#${t.id} e acum ${STATUS_LABEL[status]}`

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

export function setMe(id: number | null) {
  if (id) localStorage.setItem(ME_KEY, String(id))
  else localStorage.removeItem(ME_KEY)
  set({ me: id })
}
