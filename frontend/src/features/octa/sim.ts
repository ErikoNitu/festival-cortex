// "Rulează simularea": playback state and its two drivers. Forecast: every hour of a day is fetched up
// front, then the clock runs 12:00 -> 05:00 at ~1.6 s per hour and people per zone are interpolated every
// frame. Live: the twin's own scenario plays (where /sim is allowed) and we follow zone.occupancy.
import { create } from 'zustand'
import { twin, type Envelope } from './api'
import { utcAt } from './plan'
import { setRoute } from './route'
import { checkSim, simPlay, simStop, toast, useOcta } from './store'
import type { World } from './world'

const FROM = 12
const TO = 29 // 05:00 the next morning, Romania time
const MS_PER_HOUR = 1600

export interface Callout {
  zone: string
  text: string
}
export interface Summary {
  peakHour: string
  peakPeople: number
  over: { id: string; name: string; pct: number }[]
}
interface SimState {
  phase: 'idle' | 'loading' | 'running' | 'done'
  kind: 'forecast' | 'live'
  clock: string
  /** 0..1 for the forecast; null when the length is not known (live) */
  progress: number | null
  people: number
  hot: { id: string; name: string; pct: number }[]
  /** the zones' readings, shaped like zone.occupancy so the map paints them like any other */
  envs: Record<string, Envelope>
  callouts: Callout[]
  summary?: Summary
}
export const useSim = create<SimState>(() => ({ phase: 'idle', kind: 'forecast', clock: '', progress: 0, people: 0, hot: [], envs: {}, callouts: [] }))
const set = useSim.setState
/** Read by the particle engine every frame; mutated, not reactive. */
export const crowdTarget: Record<string, number> = {}

let run = 0
let teardown: (() => void) | null = null
let stats = { peak: 0, peakAt: '', max: {} as Record<string, number>, crossed: new Set<string>() }

const hhmm = (h: number) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`

/** One tick of the show: people per zone (and the clock) go to the map, the HUD and the statistics. */
function feed(world: World, people: Record<string, number>, clock: string, progress: number | null) {
  for (const k of Object.keys(crowdTarget)) delete crowdTarget[k]
  Object.assign(crowdTarget, people)
  const envs: Record<string, Envelope> = {}
  const rows: { id: string; name: string; pct: number }[] = []
  const callouts: Callout[] = []
  let total = 0
  for (const [id, n] of Object.entries(people)) {
    const z = world.zoneById[id]
    if (!z || !z.capacity) continue
    total += n
    envs[id] = { id, type: 'zone.occupancy', version: 1, source: 'sim', entity: id, time: '', emitted_at: '', scenario: '', payload: { people: n, capacity: z.capacity } }
    const pct = Math.round((n / z.capacity) * 100)
    rows.push({ id, name: z.name, pct })
    stats.max[id] = Math.max(stats.max[id] ?? 0, pct)
    if (pct > 100 && !stats.crossed.has(id)) {
      stats.crossed.add(id)
      callouts.push({ zone: id, text: `${z.name} ${pct} %` })
    }
  }
  if (total > stats.peak) ((stats.peak = total), (stats.peakAt = clock))
  rows.sort((a, b) => b.pct - a.pct)
  set((s) => ({ clock, progress, people: Math.round(total), hot: rows.slice(0, 3), envs, callouts: [...s.callouts, ...callouts] }))
  for (const c of callouts) setTimeout(() => set((s) => ({ callouts: s.callouts.filter((x) => x !== c) })), 3500)
}

function begin(kind: SimState['kind']) {
  stopSim(false)
  stats = { peak: 0, peakAt: '', max: {}, crossed: new Set() }
  set({ phase: 'loading', kind, clock: '', progress: kind === 'live' ? null : 0, people: 0, hot: [], envs: {}, callouts: [], summary: undefined })
  return ++run
}

function finish(world: World) {
  teardown?.()
  teardown = null
  const over = Object.entries(stats.max)
    .filter(([, pct]) => pct > 100)
    .sort((a, b) => b[1] - a[1])
    .map(([id, pct]) => ({ id, name: world.zoneById[id].name, pct }))
  set({ phase: 'done', progress: 1, summary: { peakHour: stats.peakAt, peakPeople: Math.round(stats.peak), over } })
}

export function stopSim(alsoLive = true) {
  run++
  teardown?.()
  teardown = null
  if (alsoLive && useSim.getState().kind === 'live' && useSim.getState().phase !== 'idle') void simStop()
  for (const k of Object.keys(crowdTarget)) delete crowdTarget[k]
  set({ phase: 'idle', envs: {}, callouts: [], summary: undefined })
}

export async function runForecast(world: World, day: number, scenario: string) {
  const id = begin('forecast')
  setRoute({ day, hour: FROM })
  const hours = Array.from({ length: TO - FROM + 1 }, (_, i) => FROM + i)
  const frames = await Promise.all(
    hours.map((h) =>
      twin
        .batch({ kind: 'zone', types: 'zone.forecast.occupancy', scenario, at: utcAt(day, h) })
        .then((b) => Object.fromEntries(Object.entries(b.entities).map(([z, l]) => [z, Number(l['zone.forecast.occupancy']?.payload.people ?? 0)])))
        .catch(() => ({}) as Record<string, number>),
    ),
  )
  if (id !== run) return
  if (!frames.some((f) => Object.keys(f).length)) {
    toast('Nu există prognoză pentru ziua asta, nu am ce rula.', 'error')
    return stopSim()
  }
  set({ phase: 'running' })
  let t = FROM
  let last = performance.now()
  let sent = 0
  let hour = FROM
  const tick = (now: number) => {
    if (id !== run) return
    // rAF stamps can precede performance.now(); a hidden tab pauses the show instead of skipping it
    t += Math.min(100, Math.max(0, now - last)) / MS_PER_HOUR
    last = now
    if (t >= TO) return finish(world)
    const i = Math.floor(t) - FROM
    const f = t - Math.floor(t)
    if (now - sent > 100) {
      sent = now
      const people: Record<string, number> = {}
      for (const z of new Set([...Object.keys(frames[i]), ...Object.keys(frames[i + 1])])) people[z] = (frames[i][z] ?? 0) * (1 - f) + (frames[i + 1][z] ?? 0) * f
      feed(world, people, hhmm(t), (t - FROM) / (TO - FROM))
    }
    if (Math.floor(t) !== hour) setRoute({ hour: Math.min(28, (hour = Math.floor(t))) })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

export async function runLive(world: World) {
  const id = begin('live')
  await simPlay()
  if (id !== run) return
  if (!useOcta.getState().sim.running) return stopSim(false)
  set({ phase: 'running' })
  let timer = 0
  const push = () => {
    timer = 0
    const s = useOcta.getState()
    const people = Object.fromEntries(Object.entries(s.zonesLive).map(([z, e]) => [z, Number(e.payload.people ?? 0)]))
    const at = s.sim.simTime
    feed(world, people, at ? new Date(at).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }) : '', null)
  }
  push()
  const unsub = useOcta.subscribe((s, prev) => s.zonesLive !== prev.zonesLive && !timer && (timer = window.setTimeout(push, 120)))
  const poll = setInterval(() => {
    void checkSim().then(() => id === run && !useOcta.getState().sim.running && finish(world))
  }, 5000)
  teardown = () => (unsub(), clearInterval(poll), clearTimeout(timer))
}

/** The header button: live where the server allows it, otherwise the forecast of Saturday. */
export function startSim(world: World, route: { mode: string; day: number; scenario: string }) {
  if (route.mode === 'live') {
    if (useOcta.getState().sim.allowed) return void runLive(world)
    toast('Pe site-ul public rulez prognoza de sâmbătă; simularea live pornește doar de pe server')
    setRoute({ mode: 'plan', day: 3, sel: '' }, true)
    return void runForecast(world, 3, route.scenario)
  }
  void runForecast(world, route.day, route.scenario)
}
