import { create } from 'zustand'
import { api, ApiError } from '../api'
import type { Collection, EntityRef, Permission, Person, ServerEvent, Snapshot } from '../api'

type Status = 'signed_out' | 'loading' | 'ready' | 'error'

export interface Toast {
  id: number
  tone: 'ok' | 'error' | 'info'
  text: string
}

interface State {
  status: Status
  error?: string
  connection: 'connecting' | 'live' | 'offline'
  userId?: string
  data?: Snapshot
  /** 'mine' limits lists to the user's departments; organizers default to 'all'. */
  scope: 'mine' | 'all'
  inspector: EntityRef[]
  copilotOpen: boolean
  railOpen: boolean
  toasts: Toast[]
  /** id → time it last changed via realtime, used for arrival highlights */
  fresh: Record<string, number>
  ambient: boolean

  signIn(personId: string): Promise<void>
  signOut(): void
  apply(e: ServerEvent): void
  open(ref: EntityRef, mode?: 'push' | 'replace'): void
  back(): void
  closeInspector(): void
  setScope(s: 'mine' | 'all'): void
  setCopilot(open: boolean): void
  setRail(open: boolean): void
  setAmbient(on: boolean): void
  toast(text: string, tone?: Toast['tone']): void
  dismissToast(id: number): void
  /** Run a mutation, surface errors and an optional success message. */
  run<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined>
}

let unsubscribe: (() => void) | undefined
let toastSeq = 0

export const useStore = create<State>((set, get) => ({
  status: 'signed_out',
  connection: 'connecting',
  scope: 'all',
  inspector: [],
  copilotOpen: false,
  railOpen: true,
  toasts: [],
  fresh: {},
  ambient: false,

  async signIn(personId) {
    set({ status: 'loading', error: undefined })
    try {
      const data = await api.signIn(personId)
      const me = data.people.find((p) => p.id === personId)!
      const role = data.config.roles.find((r) => r.role === me.role)
      const all = role?.permissions.includes('scope.all_departments')
      unsubscribe?.()
      set({ data, userId: personId, status: 'ready', scope: all ? 'all' : 'mine', inspector: [], connection: 'connecting' })
      unsubscribe = api.subscribe((e) => get().apply(e))
      localStorage.setItem('cortex.user', personId)
      localStorage.removeItem('cortex.guest') // one surface at a time
    } catch (e) {
      set({ status: 'error', error: e instanceof Error ? e.message : 'Could not sign in' })
    }
  },

  signOut() {
    unsubscribe?.()
    localStorage.removeItem('cortex.user')
    // Back to the console's sign-in page (its own page, not the start page).
    window.history.replaceState(null, '', `${(import.meta.env.BASE_URL.replace(/\/$/, '') || '')}/sign-in/console`)
    set({ status: 'signed_out', data: undefined, userId: undefined, inspector: [] })
  },

  apply(e) {
    if (e.type === 'connection') return set({ connection: e.state })
    const data = get().data
    if (!data) return
    if (e.type === 'config') return set({ data: { ...data, config: e.config } })
    const key = e.collection as Collection
    const list = data[key] as { id: string }[]
    let next: { id: string }[]
    const fresh = { ...get().fresh }
    if (e.type === 'upsert') {
      next = list.slice()
      for (const item of e.items) {
        const idx = next.findIndex((x) => x.id === item.id)
        if (idx === -1) next.push(item)
        else next[idx] = item
        fresh[item.id] = Date.now()
      }
    } else {
      next = list.filter((x) => !e.ids.includes(x.id))
    }
    set({ data: { ...data, [key]: next }, fresh })
  },

  open(ref, mode = 'push') {
    const stack = get().inspector
    const top = stack[stack.length - 1]
    if (top && top.type === ref.type && top.id === ref.id) return
    set({ inspector: mode === 'replace' || !stack.length ? [ref] : [...stack, ref].slice(-12), copilotOpen: get().copilotOpen && window.innerWidth > 1360, railOpen: window.innerWidth < 1100 ? false : get().railOpen })
  },
  back() {
    set({ inspector: get().inspector.slice(0, -1) })
  },
  closeInspector() {
    set({ inspector: [] })
  },
  setScope(scope) {
    set({ scope })
  },
  setCopilot(copilotOpen) {
    set({ copilotOpen })
  },
  setRail(railOpen) {
    set({ railOpen })
  },
  setAmbient(on) {
    api.simulation.setAmbient(on)
    set({ ambient: on })
  },
  toast(text, tone = 'info') {
    const id = ++toastSeq
    set({ toasts: [...get().toasts, { id, text, tone }].slice(-4) })
    setTimeout(() => get().dismissToast(id), tone === 'error' ? 7000 : 4000)
  },
  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  },
  async run(fn, success) {
    try {
      const r = await fn()
      if (success) get().toast(success, 'ok')
      return r
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong'
      get().toast(msg, 'error')
      return undefined
    }
  },
}))

// ---------- selectors & helpers ----------

export function useData(): Snapshot {
  const d = useStore((s) => s.data)
  if (!d) throw new Error('useData called before sign-in')
  return d
}

export function useMe(): Person {
  const d = useData()
  const id = useStore((s) => s.userId)
  return d.people.find((p) => p.id === id)!
}

export function usePermissions(): Permission[] {
  const d = useData()
  const me = useMe()
  return d.config.roles.find((r) => r.role === me.role)?.permissions ?? []
}

/** Mirrors the backend rule: a permission, plus department ownership unless the role spans all departments. */
export function useCan() {
  const perms = usePermissions()
  const me = useMe()
  return (perm: Permission, departmentId?: string) =>
    perms.includes(perm) && (!departmentId || perms.includes('scope.all_departments') || departmentId === me.departmentId)
}

/** Department ids the current view is limited to, or null for the whole festival. */
export function useScopeDepartments(): string[] | null {
  const scope = useStore((s) => s.scope)
  const me = useMe()
  return scope === 'mine' ? [me.departmentId] : null
}

export const lookup = {
  person: (d: Snapshot, id?: string) => d.people.find((p) => p.id === id),
  dept: (d: Snapshot, id?: string) => d.departments.find((x) => x.id === id),
  zone: (d: Snapshot, id?: string) => d.zones.find((x) => x.id === id),
  point: (d: Snapshot, id?: string) => d.points.find((x) => x.id === id),
  category: (d: Snapshot, id?: string) => d.config.categories.find((x) => x.id === id),
  incident: (d: Snapshot, id?: string) => d.incidents.find((x) => x.id === id),
  task: (d: Snapshot, id?: string) => d.tasks.find((x) => x.id === id),
  project: (d: Snapshot, id?: string) => d.projects.find((x) => x.id === id),
  team: (d: Snapshot, id?: string) => d.teams.find((x) => x.id === id),
  insight: (d: Snapshot, id?: string) => d.insights.find((x) => x.id === id),
}

/** Staff and volunteers: they see the map and their own work, report problems, and decide nothing else. */
export function useIsStaff() {
  return useStore((s) => {
    const me = s.data?.people.find((p) => p.id === s.userId)
    return me?.role === 'employee' || me?.role === 'volunteer'
  })
}
