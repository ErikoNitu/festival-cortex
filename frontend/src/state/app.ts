import { create } from 'zustand'
import { api } from '../api'
import type { AlertKind, AppAnswer, AppGuide, AppHome } from '../api'

/**
 * The festival app's session (public roles). Kept apart from the console store on purpose: the app
 * never holds the console's Snapshot, only the home the server built for this person.
 */
interface AppState {
  status: 'signed_out' | 'loading' | 'ready' | 'error'
  error?: string
  guestId?: string
  home?: AppHome
  /** The public guide behind the modules (map, tonight, alerts, lost and found, documents). */
  guide?: AppGuide
  /** The latest answer, shown as a sticker on top until dismissed. */
  answer?: AppAnswer
  asking: boolean
  /** The persona's voice, or Cortex's neutral official voice (safety answers always use the latter). */
  voice: 'persona' | 'official'
  setVoice(v: 'persona' | 'official'): void
  /** Carry out an action offered on the answer on top. */
  act(actionId: string): Promise<void>
  follow(artist: string, on: boolean): Promise<void>
  subscribe(kind: AlertKind | 'following', on: boolean): Promise<void>
  reportLost(what: string, where: string): Promise<void>
  requestAssistance(need: string): Promise<void>
  request(kindId: string, detail: string): Promise<void>
  report(text: string, placeId: string): Promise<void>
  addPerson(name: string, role: string): Promise<void>
  message(text: string): Promise<void>
  /** Point the sign at a place chosen on the map (shown as a sticker on top). */
  pointAt(placeId: string, name: string): void
  signIn(guestId: string): Promise<void>
  signOut(): void
  refresh(): Promise<void>
  ask(question: string): Promise<void>
  dismissAnswer(): void
}

const KEY = 'cortex.guest'

export const useApp = create<AppState>((set, get) => ({
  status: 'signed_out',
  asking: false,
  voice: (localStorage.getItem('cortex.voice') as 'persona' | 'official' | null) ?? 'persona',

  async signIn(guestId) {
    set({ status: 'loading', error: undefined })
    try {
      const home = await api.app.signIn(guestId)
      const guide = await api.app.guide(guestId)
      set({ status: 'ready', guestId, home, guide, answer: undefined })
      localStorage.setItem(KEY, guestId)
      localStorage.removeItem('cortex.user') // one surface at a time
    } catch (e) {
      set({ status: 'error', error: e instanceof Error ? e.message : 'Could not sign in' })
    }
  },

  signOut() {
    localStorage.removeItem(KEY)
    window.history.replaceState(null, '', `${(import.meta.env.BASE_URL.replace(/\/$/, '') || '')}/sign-in/app`)
    localStorage.setItem('cortex.surface', 'app') // the sign-in screen opens on the festival app's tab
    set({ status: 'signed_out', guestId: undefined, home: undefined, guide: undefined, answer: undefined })
  },

  async refresh() {
    const id = get().guestId
    if (!id) return
    const [home, guide] = await Promise.all([api.app.home(id), api.app.guide(id)])
    set({ home, guide })
  },

  async ask(question) {
    const id = get().guestId
    if (!id || !question.trim()) return
    set({ asking: true })
    try {
      set({ answer: await api.app.ask(id, question.trim(), get().voice) })
    } finally {
      set({ asking: false })
    }
  },

  dismissAnswer() {
    set({ answer: undefined })
  },

  async follow(artist, on) {
    const id = get().guestId
    if (!id) return
    const g = get().guide
    // Optimistic: the toggle answers at once, and comes back if the server says no.
    if (g) set({ guide: { ...g, schedule: g.schedule.map((x) => (x.artist === artist ? { ...x, following: on } : x)) } })
    try {
      await api.app.follow(id, artist, on)
    } catch {
      if (g) set({ guide: g })
    }
  },

  async subscribe(kind, on) {
    const id = get().guestId
    if (!id) return
    const g = get().guide
    if (g) set({ guide: { ...g, subscriptions: { ...g.subscriptions, [kind]: on } } })
    try {
      await api.app.subscribe(id, kind, on)
    } catch {
      if (g) set({ guide: g })
    }
  },

  async reportLost(what, where) {
    const id = get().guestId
    if (!id || !what.trim()) return
    set({ asking: true })
    try {
      set({ answer: await api.app.reportLost(id, what.trim(), where.trim()) })
      await get().refresh()
    } finally {
      set({ asking: false })
    }
  },

  async requestAssistance(need) {
    const id = get().guestId
    if (!id || !need.trim()) return
    set({ asking: true })
    try {
      set({ answer: await api.app.requestAssistance(id, need.trim()) })
      await get().refresh()
    } finally {
      set({ asking: false })
    }
  },

  async report(text, placeId) {
    const id = get().guestId
    if (!id || !text.trim()) return
    set({ asking: true })
    try {
      set({ answer: await api.app.report(id, text.trim(), placeId) })
      await get().refresh()
    } finally {
      set({ asking: false })
    }
  },

  async request(kindId, detail) {
    const id = get().guestId
    if (!id || !detail.trim()) return
    set({ asking: true })
    try {
      set({ answer: await api.app.request(id, kindId, detail.trim()) })
      await get().refresh()
    } finally {
      set({ asking: false })
    }
  },

  async addPerson(name, role) {
    const id = get().guestId
    if (!id || !name.trim()) return
    await api.app.addPerson(id, name, role)
    await get().refresh()
  },

  async message(text) {
    const id = get().guestId
    if (!id || !text.trim()) return
    await api.app.message(id, text.trim())
    await get().refresh()
    // The department's answer comes back a little later.
    window.setTimeout(() => void get().refresh(), 9000)
  },

  pointAt(placeId, name) {
    set({ answer: { question: name, source: 'Festival map', sticker: { id: `ans-map-${placeId}`, label: 'You chose on the map', title: name, body: 'The arrow points there.', placeId, ink: 'yellow', source: 'Festival map · live' } } })
  },

  setVoice(v) {
    localStorage.setItem('cortex.voice', v)
    set({ voice: v })
  },

  async act(actionId) {
    const id = get().guestId
    if (!id) return
    set({ asking: true })
    try {
      const answer = await api.app.act(id, actionId)
      set({ answer })
      await get().refresh()
    } catch (e) {
      set({ answer: { question: '', source: 'Cortex', fallback: e instanceof Error ? e.message : 'That did not work. Ask again.' } })
    } finally {
      set({ asking: false })
    }
  },
}))

export const savedGuest = () => localStorage.getItem(KEY)
