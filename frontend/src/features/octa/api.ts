// The twin (/twin/) and models (/models/) on the same origin: nginx in production, Vite's proxy in
// development (vite.config.ts). Contract: CLAUDE.md. Tolerant reader: unknown fields are ignored.

export interface Envelope<P = Record<string, unknown>> {
  id: string
  type: string
  version: number
  source: string
  entity: string
  time: string
  emitted_at: string
  scenario: string
  payload: P
}

export interface RegistryType {
  type: string
  owner?: string
  description?: string
  display?: {
    layer?: string
    value?: string
    relative_to?: string
    scale?: string
    unit?: string
    band?: string[]
  }
}

export interface Feature {
  type: 'Feature'
  geometry: { type: 'Polygon'; coordinates: [number, number][][] } | { type: 'Point'; coordinates: [number, number] } | { type: 'LineString'; coordinates: [number, number][] }
  properties: Record<string, unknown> & {
    id?: string
    name?: string
    kind?: string
  }
}
export interface TwinMap {
  features: Feature[]
  context?: {
    railway?: [number, number][]
    coastline?: [number, number][]
    osm_polygons?: { name?: string; ring: [number, number][] }[]
    /** the town around (OSM): building footprints and streets, for the 3D view */
    buildings?: { ring: [number, number][]; levels?: number; osm_id?: number }[]
    roads?: { kind: string; line: [number, number][] }[]
  }
  attribution?: string
}

export interface Candidate {
  id: string
  name: string
  role: string
  zone?: string
  distance_m?: number | null
  eta_min?: number | null
  load?: number
  available?: boolean
  reason?: string
}

export interface ScenarioSummary {
  scenario_id: string
  status: string
  revenue_eur?: number | null
  revenue_p10_eur?: number | null
  revenue_p90_eur?: number | null
  tickets?: number | null
  by_type?: Record<string, number> | null
  attendance_days?: { date: string; people: number; p10?: number; p90?: number }[] | null
  summary?: string | null
  error?: string | null
  request?: unknown
  delta_vs_baseline?: {
    revenue_eur: number
    tickets: number
    by_type: Record<string, number>
    attendance: { date: string; people: number }[]
  }
}

export interface Campaign {
  kind: 'discount' | '1+1' | 'fixed_price' | 'flash'
  start: string
  end?: string
  discount_pct?: number
  price_eur?: number
  ticket_types: string[]
}

// The ticket board is its own site: :6767 when run locally, hack.alexmicu.site when deployed.
const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
export const TICKETS_URL = local ? 'http://localhost:6767/' : 'https://hack.alexmicu.site/'

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url)
  if (!r.ok) throw new HttpError(r.status, `${r.status} ${url}`)
  const ct = r.headers.get('content-type') || ''
  // In production an unknown path falls back to the SPA's index.html: that is "not there", not data.
  if (!ct.includes('json')) throw new HttpError(404, `not JSON: ${url}`)
  return r.json() as Promise<T>
}
async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) {
    let msg = `${r.status}`
    try {
      const j = await r.json()
      msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail ?? j)
    } catch {
      /* not JSON */
    }
    throw new HttpError(r.status, msg)
  }
  return r.json() as Promise<T>
}

const qs = (p: Record<string, string | undefined>) =>
  Object.entries(p)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
    .join('&')

export interface InventoryRow {
  id: string
  group: 'asset' | 'item'
  kind: string
  name: string
  zone?: string | null
  zone_name?: string | null
  department?: string | null
  quantity?: number | null
  unit?: string | null
  attrs?: Record<string, unknown>
  order_by?: string | null
  cost_now_eur?: number | null
  cost_late_eur?: number | null
  savings_eur?: number | null
  lead_time_days?: number | null
  rationale?: string | null
  source?: string | null
}
export interface InventoryResponse {
  total: number
  rows: InventoryRow[]
  facets: Record<'group' | 'kind' | 'zone' | 'department', Record<string, number>>
}

/** The official map's vector drawing (GET /twin/map/basemap): surfaces, buildings, 3D props. */
export interface Basemap {
  features: { properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } }[]
}

export const twin = {
  inventory: (p: Record<string, string | undefined>) => get<InventoryResponse>(`/twin/inventory?${qs(p)}`),
  health: () => get<{ ok: boolean }>('/twin/health'),
  map: () => get<TwinMap>('/twin/map'),
  basemap: () => get<Basemap>('/twin/map/basemap'),
  registry: () => get<{ types: RegistryType[] }>('/twin/registry'),
  entities: (kind: string) => get<(Record<string, unknown> & { id: string; name?: string; role?: string })[]>(`/twin/entities?kind=${kind}`),
  state: (entity: string, scenario = 'live', at?: string) => get<{ layers: Record<string, Envelope> }>(`/twin/state?${qs({ entity, scenario, at })}`),
  batch: (p: { kind?: string; types?: string; at?: string; scenario?: string }) =>
    get<{ entities: Record<string, Record<string, Envelope>> }>(`/twin/state/batch?${qs({ kind: p.kind, types: p.types, at: p.at, scenario: p.scenario ?? 'live' })}`),
  series: (entity: string, type: string, scenario = 'live', from?: string, to?: string) =>
    get<{ points: Envelope[] }>(`/twin/timeseries?${qs({ entity, type, scenario, from, to })}`),
  candidates: (incident: string) => get<{ zone?: string; category?: string; candidates: Candidate[] }>(`/twin/dispatch/candidates?incident=${encodeURIComponent(incident)}`),
  publish: (events: Envelope[]) => post<{ accepted: number }>('/twin/events', events),
  simStatus: () =>
    get<{
      running: boolean
      scenario?: string
      speed?: number
      sim_time?: string | null
    }>('/twin/sim/status'),
  simPlay: (scenario: string, speed = 60) => post<{ running: boolean }>('/twin/sim/play', { scenario, speed }),
  simStop: () => post<{ running: boolean }>('/twin/sim/stop', {}),
}

export interface Learning {
  factors: Record<string, number>
  history: { edition: number | string; at: string; evidence: Record<string, { shortage: number; overstock: number; shortage_tickets: number; overstock_tickets: number }> }[]
}

export const models = {
  learning: () => get<Learning>('/models/learning'),
  health: () => get<{ status: string; error?: string | null; baseline?: string | null }>('/models/health'),
  list: () => get<ScenarioSummary[]>('/models/scenarios'),
  get: (id: string) => get<ScenarioSummary>(`/models/scenarios/${encodeURIComponent(id)}`),
  layers: (id: string) => get<ScenarioSummary & { layers?: Record<string, Record<string, unknown>[]> }>(`/models/scenarios/${encodeURIComponent(id)}?layers=all`),
  create: (
    campaigns: Campaign[],
    announcements: {
      date: string
      popularity: number
      artist?: string
      headliner?: boolean
    }[] = [],
  ) =>
    post<{ scenario_id: string }>('/models/scenarios/sales', {
      campaigns,
      announcements,
    }),
  chat: (messages: ChatTurn[], view: Record<string, string>) => post<{ answer: string; sources: string[] }>('/models/assistant/chat', { messages, view }),
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

// ---------- the contract's envelope (CLAUDE.md §2) ----------
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function ulid(now = Date.now()): string {
  let t = now
  let time = ''
  for (let i = 0; i < 10; i++) {
    time = B32[t % 32] + time
    t = Math.floor(t / 32)
  }
  const rnd = crypto.getRandomValues(new Uint8Array(16))
  return time + Array.from(rnd, (b) => B32[b % 32]).join('')
}
export const utcNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
export function envelope(type: string, entity: string, payload: Record<string, unknown>): Envelope {
  const t = utcNow()
  return {
    id: ulid(),
    type,
    version: 1,
    source: 'frontend',
    entity,
    time: t,
    emitted_at: t,
    scenario: 'live',
    payload,
  }
}

/**
 * Live events from the twin, reconnecting with backoff. Calls onState with 'live' | 'connecting' | 'offline'.
 * Returns a function that closes it.
 */
export function stream(types: string[], onEvent: (e: Envelope) => void, onState: (s: 'live' | 'connecting' | 'offline') => void): () => void {
  let ws: WebSocket | null = null
  let closed = false
  let delay = 500
  const url = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/twin/ws?types=${types.join(',')}&scenario=live`
  const connect = () => {
    onState('connecting')
    ws = new WebSocket(url())
    ws.onopen = () => {
      delay = 500
      onState('live')
    }
    ws.onmessage = (m) => {
      try {
        const data = JSON.parse(m.data)
        for (const e of Array.isArray(data) ? data : [data]) if (e && typeof e.type === 'string') onEvent(e)
      } catch {
        /* tolerant reader: skip what we can't read */
      }
    }
    ws.onclose = () => {
      if (closed) return
      onState('offline')
      setTimeout(connect, (delay = Math.min(delay * 2, 15_000)))
    }
  }
  connect()
  return () => {
    closed = true
    ws?.close()
  }
}
