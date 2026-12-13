// Octa's state: the venue, what the twin knows now (live), and what we asked models (scenarios).
// Live data comes once by REST, then the WebSocket keeps it current. Actions publish envelopes.
import { create } from 'zustand'
import { envelope, HttpError, models, stream, twin, ulid, type Candidate, type Envelope, type ScenarioSummary } from './api'
import { layersFrom, type Layer } from './layers'
import { buildWorld, type World } from './world'

export interface Incident {
  id: string
  reported: Envelope
  updated?: Envelope
  taskId?: string
  assignee?: string
  ack?: { accepted: boolean; eta?: number; at: string }
}
export interface Person {
  id: string
  name: string
  role: string
  homeZone?: string
  phone?: string
}
type Conn = 'live' | 'connecting' | 'offline'

interface State {
  world: World | null
  layers: Layer[]
  loadError: string | null
  conn: Conn
  zonesLive: Record<string, Envelope>
  incidents: Record<string, Incident>
  staffStatus: Record<string, Envelope>
  people: Record<string, Person>
  /** message_id -> the WhatsApp message (incident evidence) */
  messages: Record<string, Envelope>
  /** Can this deployment drive the simulation? (blocked on the public site) */
  sim: {
    allowed: boolean
    running: boolean
    scenario?: string
    simTime?: string | null
  }
  modelsUp: boolean | null
  scenarios: ScenarioSummary[]
  toasts: { id: number; text: string; tone?: 'error' }[]
  /** incident id -> when it arrived over the WebSocket (not in a snapshot): its pin drops in */
  fresh: Record<string, number>
  /** assets listed in the Inventar tab, drawn on the map */
  shownAssets: string[]
}

export const useOcta = create<State>(() => ({
  world: null,
  layers: [],
  loadError: null,
  conn: 'connecting',
  zonesLive: {},
  incidents: {},
  staffStatus: {},
  people: {},
  shownAssets: [],
  messages: {},
  sim: { allowed: false, running: false },
  modelsUp: null,
  scenarios: [],
  toasts: [],
  fresh: {},
}))
const set = useOcta.setState
const get = useOcta.getState

let toastId = 0
export function toast(text: string, tone?: 'error') {
  const t = { id: ++toastId, text, tone }
  set({ toasts: [...get().toasts.slice(-2), t] })
  setTimeout(() => set({ toasts: get().toasts.filter((x) => x.id !== t.id) }), 6000)
}

// ---------- applying events (REST snapshot or WebSocket, same code) ----------
const taskIncident: Record<string, string> = {}
let snapshotting = false
function apply(e: Envelope) {
  const s = get()
  switch (e.type) {
    case 'zone.occupancy':
      set({ zonesLive: { ...s.zonesLive, [e.entity]: e } })
      break
    case 'staff.status':
      set({ staffStatus: { ...s.staffStatus, [e.entity]: e } })
      break
    case 'message.received': {
      const id = String((e.payload as Record<string, unknown>).message_id ?? e.id)
      set({ messages: { ...s.messages, [id]: e } })
      break
    }
    case 'incident.reported': {
      const prev = s.incidents[e.entity]
      const isNew = !prev && !snapshotting
      set({
        incidents: {
          ...s.incidents,
          [e.entity]: { ...prev, id: e.entity, reported: e },
        },
        ...(isNew ? { fresh: { ...s.fresh, [e.entity]: Date.now() } } : {}),
      })
      if (isNew) {
        const p = e.payload as { zone?: string; description?: string }
        toast(`Tichet nou · ${s.world?.zoneById[p.zone ?? '']?.name ?? 'zonă necunoscută'}: ${(p.description ?? '').slice(0, 60)}`)
      }
      break
    }
    case 'incident.updated': {
      const prev = s.incidents[e.entity]
      if (!prev) break
      const p = e.payload as { status?: string; assignee?: string }
      set({
        incidents: {
          ...s.incidents,
          [e.entity]: {
            ...prev,
            updated: e,
            assignee: p.assignee ?? (p.status === 'open' ? undefined : prev.assignee),
          },
        },
      })
      break
    }
    case 'task.assigned': {
      const p = e.payload as { incident?: string; assignee?: string }
      if (!p.incident) break
      taskIncident[e.entity] = p.incident
      const prev = s.incidents[p.incident]
      if (prev)
        set({
          incidents: {
            ...s.incidents,
            [p.incident]: {
              ...prev,
              taskId: e.entity,
              assignee: p.assignee,
              ack: undefined,
            },
          },
        })
      break
    }
    case 'task.acknowledged': {
      const inc = taskIncident[e.entity]
      const prev = inc ? s.incidents[inc] : undefined
      const p = e.payload as { accepted?: boolean; eta_min?: number }
      if (prev && prev.taskId === e.entity)
        set({
          incidents: {
            ...s.incidents,
            [inc]: {
              ...prev,
              ack: {
                accepted: p.accepted !== false,
                eta: p.eta_min,
                at: e.time,
              },
            },
          },
        })
      break
    }
  }
}

let started = false
export async function start() {
  if (started) return
  started = true
  try {
    const [map, reg, base] = await Promise.all([twin.map(), twin.registry(), twin.basemap().catch(() => null)]) // no basemap: the plain zone plan
    set({ world: buildWorld(map, reg.types, base), layers: layersFrom(reg.types) })
  } catch (e) {
    set({ loadError: e instanceof Error ? e.message : String(e) })
    started = false
    return
  }
  // What is true now, then everything that changes.
  const snapshot = async () => {
    const [zones, incs, tasks, staff] = await Promise.all([
      twin.batch({ kind: 'zone', types: 'zone.occupancy' }),
      twin.batch({ kind: 'incident', types: 'incident.*' }),
      twin.batch({ kind: 'task', types: 'task.*' }),
      twin.batch({ kind: 'staff', types: 'staff.status,message.received' }),
    ])
    snapshotting = true // synchronous from here to the reset: nothing from the socket can interleave
    for (const group of [zones, incs, tasks, staff]) for (const layers of Object.values(group.entities)) for (const e of Object.values(layers)) apply(e)
    snapshotting = false
    // reported before updated, assigned before acknowledged
    for (const l of Object.values(incs.entities)) if (l['incident.updated']) apply(l['incident.updated'])
    for (const l of Object.values(tasks.entities)) if (l['task.acknowledged']) apply(l['task.acknowledged'])
  }
  await snapshot().catch(() => {})
  stream(['zone.occupancy', 'incident.*', 'task.*', 'staff.status', 'message.received'], apply, (conn) => {
    set({ conn })
    if (conn === 'live') void snapshot().catch(() => {}) // after a reconnect, catch up on what we missed
  })
  void checkSim()
  void loadPeople().catch(() => {}) // names for assignees, not only slugs
  void loadScenarios()
}

export async function checkSim() {
  try {
    const s = await twin.simStatus()
    set({
      sim: {
        allowed: true,
        running: s.running,
        scenario: s.scenario,
        simTime: s.sim_time,
      },
    })
  } catch {
    set({ sim: { allowed: false, running: false } })
  }
}

export async function loadScenarios() {
  try {
    const list = await models.list()
    set({ modelsUp: true, scenarios: list })
    // The list has no request; fetch each scenario once so it can be named by what it changed.
    const known = new Map(get().scenarios.filter((s) => s.request).map((s) => [s.scenario_id, s]))
    const full = await Promise.all(list.slice(-20).map((s) => known.get(s.scenario_id) ?? (s.scenario_id === 'baseline' ? s : models.get(s.scenario_id).catch(() => s))))
    set({ scenarios: [...list.slice(0, -20), ...full] })
  } catch {
    set({ modelsUp: false })
  }
}

export async function loadPeople() {
  if (Object.keys(get().people).length) return
  const list = await twin.entities('staff')
  set({
    people: Object.fromEntries(
      list.map((p) => [
        p.id,
        {
          id: p.id,
          name: String(p.name ?? p.id),
          role: String(p.role ?? ''),
          homeZone: p.home_zone ? String(p.home_zone) : undefined,
        },
      ]),
    ),
  })
}

// ---------- actions (publish to the twin, CLAUDE.md types) ----------
async function publish(events: Envelope[], ok: string) {
  try {
    await twin.publish(events)
    for (const e of events) apply(e)
    toast(ok)
    return true
  } catch (e) {
    // Say it plainly; the detail (which field, which limit) goes to the console for whoever debugs.
    console.warn('twin refused', e)
    toast(e instanceof HttpError && e.status === 429 ? 'Prea multe trimiteri într-un minut; mai încearcă puțin mai târziu.' : 'Nu s-a trimis: twin-ul nu a acceptat. Încearcă din nou.', 'error')
    return false
  }
}

/** Trimite: the person gets the task on WhatsApp (SeiiBot listens to task.assigned). */
export function dispatch(inc: Incident, c: Candidate) {
  const p = inc.reported.payload as { description?: string; zone?: string }
  const zone = get().world?.zoneById[p.zone ?? '']?.name
  const task = `task:${ulid()}`
  return publish(
    [
      envelope('task.assigned', task, {
        assignee: c.id,
        incident: inc.id,
        text: `${p.description ?? 'Incident'}${zone ? ` (${zone})` : ''}`,
      }),
      envelope('incident.updated', inc.id, {
        status: 'assigned',
        assignee: c.id,
      }),
    ],
    `${c.name} a primit sarcina pe WhatsApp`,
  )
}

export const resolve = (inc: Incident) =>
  publish(
    [
      envelope('incident.updated', inc.id, {
        status: 'resolved',
        ...(inc.assignee ? { assignee: inc.assignee } : {}),
      }),
    ],
    'Incident rezolvat',
  )

export const reopen = (inc: Incident) => publish([envelope('incident.updated', inc.id, { status: 'open' })], 'Incident redeschis')

export function report(p: { zone: string; category: string; severity: number; description: string }) {
  return publish(
    [
      envelope('incident.reported', `incident:${ulid()}`, {
        ...p,
        reporter: 'frontend:coordonator',
        evidence: [],
      }),
    ],
    'Incident raportat; apare pe hartă',
  )
}

export const message = (staffId: string, text: string) => publish([envelope('outbound.message', staffId, { text })], 'Mesaj trimis pe WhatsApp')

export async function simPlay(scenario = 'saturday-headliner') {
  try {
    await twin.simPlay(scenario, 60)
    await checkSim()
    toast('Scenariul rulează: ocuparea se mișcă pe hartă')
  } catch (e) {
    toast(`Nu a pornit: ${e instanceof Error ? e.message : e}`, 'error')
  }
}
export async function simStop() {
  await twin.simStop().catch(() => {})
  await checkSim()
}

export type { Candidate, Envelope, ScenarioSummary }
