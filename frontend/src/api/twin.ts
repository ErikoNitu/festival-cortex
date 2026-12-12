// Hybrid adapter: the demo engine (mock) stays the base, and WhatsApp goes through the digital twin.
//  - message.received from the twin (SeiiBot) becomes an inbound message here; Cortex turns reports into incidents.
//  - A person in the console messaging or assigning a staff:* person publishes task.assigned / outbound.message,
//    which SeiiBot sends on WhatsApp.
//  - task.acknowledged (the person's reply, parsed by SeiiBot) confirms or flags the assignment here.
import type { CortexApi } from './client'
import { createMockApi } from './mock/mockApi'
import type { Message, Person, Role, ServerEvent } from './types'

type Envelope = { id: string; type: string; entity: string; time: string; payload: Record<string, unknown> }

/** The team, reachable on WhatsApp: each is a staff:* id from staff.yaml (the phone map lives only on the SeiiBot
 *  server), shown under their own name. */
export const WHATSAPP_STAFF: { id: string; name: string; role: string }[] = [
  { id: 'staff:selly', name: 'Alex Micu', role: 'coordonator' },
  { id: 'staff:ruxandra-vlad', name: 'Matei Mihut', role: 'coordonator' },
  { id: 'staff:carina-niculescu-3', name: 'Eriko', role: 'transport' },
  { id: 'staff:sinziana-ciobanu', name: 'Ioan Urs', role: 'artist-relations' },
  { id: 'staff:ana-pop', name: 'Octavian Stanescu', role: 'medic' },
  { id: 'staff:stefan-albu', name: 'Paul Burca', role: 'paza' },
]

/** staff.yaml role -> the console's department (the seed's ids). */
const DEPARTMENT: Record<string, string> = {
  medic: 'd-med', paramedic: 'd-med', 'asistent-medical': 'd-med',
  tehnic: 'd-tech', logistica: 'd-tech',
  productie: 'd-prod', 'artist-relations': 'd-prod',
  vanzari: 'd-fnb', curatenie: 'd-fac',
}
const TITLE: Record<string, string> = {
  coordonator: 'Coordinator', medic: 'Doctor', paramedic: 'Paramedic', 'asistent-medical': 'Nurse', paza: 'Security',
  parcare: 'Parking', transport: 'Transport', tehnic: 'Technician', logistica: 'Logistics', productie: 'Production',
  'artist-relations': 'Artist relations', vanzari: 'Sales', curatenie: 'Cleaning', 'voluntar-info': 'Info volunteer',
}

export function toPerson(id: string, name: string, role: string): Person {
  const r: Role = role === 'coordonator' ? 'lead' : role === 'voluntar-info' || role === 'unknown' ? 'volunteer' : 'employee'
  return {
    id, name: name || 'WhatsApp contact', role: r,
    title: `${TITLE[role] ?? 'Unknown sender'} · WhatsApp`,
    departmentId: DEPARTMENT[role] ?? 'd-sec',
    phone: '', whatsapp: 'via SeiiBot', availability: 'on_shift', skills: [],
  }
}

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function ulid(now = Date.now()): string {
  const rnd = crypto.getRandomValues(new Uint8Array(16))
  let t = now
  let time = ''
  for (let i = 0; i < 10; i++) { time = B32[t % 32] + time; t = Math.floor(t / 32) }
  return time + Array.from(rnd, (b) => B32[b % 32]).join('')
}

export function envelope(type: string, entity: string, payload: Record<string, unknown>): Envelope & Record<string, unknown> {
  const now = new Date()
  const t = now.toISOString()
  return { id: ulid(now.getTime()), type, version: 1, source: 'frontend', entity, time: t, emitted_at: t, scenario: 'live', payload }
}

/** What the inbound twin event means for the console; null = ignore. */
export function inbound(e: Envelope): { personId: string; name: string; role: string; text: string; kind: 'text' | 'voice'; intent?: 'ack' | 'question' } | null {
  const p = e.payload
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '')
  if (e.type === 'message.received') {
    // A reply to a task arrives as task.acknowledged; the raw text would read as a new report.
    if (p.reply_to) return null
    // Group chatter is not a report; the console takes private messages to the bot.
    if (str('chat_id').endsWith('@g.us')) return null
    const text = (str('transcript') || str('text')).trim()
    if (!text) return null
    return { personId: e.entity, name: str('sender_name'), role: str('role') || 'unknown', text, kind: p.kind === 'audio' ? 'voice' : 'text' }
  }
  if (e.type === 'task.acknowledged') {
    const by = str('by')
    if (!by) return null
    const eta = typeof p.eta_min === 'number' ? ` · ajung în ${p.eta_min} min` : ''
    return p.accepted
      ? { personId: by, name: '', role: 'unknown', text: `OK${eta}`, kind: 'text', intent: 'ack' }
      : { personId: by, name: '', role: 'unknown', text: 'Nu pot ajunge. Trimiteți pe altcineva.', kind: 'text', intent: 'question' }
  }
  return null
}

const AFTER_KEY = 'cortex.twin.after'
const REPLAY_MS = 6 * 60 * 60_000

/** The console's own assignments end like this (mock engine); everything else about an incident is a plain message. */
export const isAssignment = (text: string) => /Reply OK to confirm\.$/.test(text)

export function createHybridApi(twinUrl: string): CortexApi {
  const api = createMockApi()
  const base = new URL(twinUrl.replace(/\/?$/, '/'), location.href)
  const url = (path: string) => new URL(path, base).toString()
  // Watermark: the newest event time applied to the saved demo. A fresh demo (no saved state) replays the last hours.
  let after = sessionStorage.getItem('cortex.mock.v1') ? sessionStorage.getItem(AFTER_KEY) ?? '' : ''
  const seen = new Set<string>()

  api.simulation.addPeople(WHATSAPP_STAFF.map((s) => toPerson(s.id, s.name, s.role)), true)

  // Duplicates within a page are caught by `seen`; across reloads, the replay asks only for what is after the watermark.
  const apply = (e: Envelope) => {
    if (seen.has(e.id)) return
    seen.add(e.id)
    if (e.type === 'message.received' && e.time > after) sessionStorage.setItem(AFTER_KEY, (after = e.time))
    const m = inbound(e)
    if (!m) return
    api.simulation.addPeople([toPerson(m.personId, m.name, m.role)])
    api.simulation.injectInbound(m.personId, m.text, m.kind, m.intent)
  }

  const publish = (env: Envelope) =>
    fetch(url('events'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(env) })
      .then((r) => { if (r.status !== 202) throw new Error(`twin: HTTP ${r.status}`) })

  // Outbound written by a person in the console to someone on WhatsApp. Cortex's own automatic messages stay
  // in the console: every open browser runs the demo engine, and each would send them again.
  const forwarded = new Set<string>()
  const outbound = (m: Message) => {
    if (m.direction !== 'out' || m.delivery !== 'queued' || !m.authorId || m.authorId === 'cortex') return
    if (!/^(staff|contact):/.test(m.personId) || forwarded.has(m.id)) return
    forwarded.add(m.id)
    const env = (m.incidentId || m.taskId) && isAssignment(m.text) && m.personId.startsWith('staff:')
      ? envelope('task.assigned', `task:${ulid()}`, { assignee: m.personId, text: m.text })
      : envelope('outbound.message', m.personId, { text: m.text })
    publish(env).catch((err) => console.warn('WhatsApp send failed', err))
  }
  api.subscribe((e: ServerEvent) => {
    if (e.type === 'upsert' && e.collection === 'messages') for (const m of e.items as Message[]) outbound(m)
  })

  // shortcut: replayed messages get the time they are replayed at, not when they were sent; fine for a live demo.
  const replay = async () => {
    try {
      const mark = after
      const since = [new Date(Date.now() - REPLAY_MS).toISOString(), mark].sort().pop()!
      const batch = await fetch(url('state/batch?types=message.received&scenario=live')).then((r) => r.json())
      const series = await Promise.all(
        Object.keys(batch.entities ?? {}).map((ent) =>
          fetch(url(`timeseries?entity=${encodeURIComponent(ent)}&type=message.received&scenario=live&from=${encodeURIComponent(since)}`))
            .then((r) => r.json())
            .then((j) => (j.points ?? []) as Envelope[]),
        ),
      )
      series.flat().filter((p) => p.time > mark).sort((a, b) => a.time.localeCompare(b.time)).forEach(apply)
    } catch (err) {
      console.warn('twin replay failed', err)
    }
  }
  // The socket opens first and each (re)connect catches up from the watermark, so nothing sent meanwhile is lost.
  const ws = new URL('ws?types=message.received,task.acknowledged&scenario=live', base)
  ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:'
  let retry = 1000
  const connect = () => {
    const sock = new WebSocket(ws)
    sock.onopen = () => { retry = 1000; void replay() }
    sock.onmessage = (ev) => { try { apply(JSON.parse(ev.data)) } catch { /* not an envelope */ } }
    sock.onclose = () => setTimeout(connect, (retry = Math.min(retry * 2, 30_000)))
  }
  connect()

  return api
}
