// The festival app's people (public roles) and the homes the mock server builds for them. A home is
// made only of what that person may see: public places, the schedule, official alerts, and their own
// reports, requests and deliveries (followed live from the operational records they touch).
// Artists, partners and suppliers here are fictional; real line-up names appear only as acts on stage.
import type { AppHome, Guest, Incident, PublicPlace, Snapshot, Sticker } from '../types'
import type { VenueKey } from './venues'

export const GUESTS: Guest[] = [
  { id: 'g-fan', name: 'Alex Dumitru', role: 'fan', detail: 'Fan · general access', persona: { name: 'Sunny', note: "the festival's AI character" } },
  { id: 'g-parent', name: 'Mihaela Stoica', role: 'parent', detail: 'Parent of Ana, 16 · at home', persona: null },
  { id: 'g-artist', name: 'Dan Petrescu', role: 'artist', detail: 'Tour manager, Luna Vega (fictional)', persona: null },
  { id: 'g-partner', name: 'Irina Matei', role: 'partner', detail: 'Partner · Wave Energy activation (fictional)', persona: null },
  { id: 'g-supplier', name: 'Vlad Ene', role: 'supplier', detail: 'Driver · Frost Logistics, ice (fictional)', persona: null },
  { id: 'g-staff', name: 'Bianca Toma', role: 'staff', detail: 'Volunteer · Info & Top-up Point', persona: null },
]

/** Acts on the main stage tonight. Beach, Please! names are from the 2026 line-up; times are samples. */
const HEADLINERS: Record<VenueKey, [string, string]> = {
  'beach-please': ['Playboi Carti', 'Future'],
  nibiru: ['Solar Avenue (fictional)', 'Kite Theory (fictional)'],
  northline: ['Northern Wires (fictional)', 'Low Tide Choir (fictional)'],
}

const MIN = 60_000

/** Tonight on the main stage: the same set times the homes show (samples, relative to now). */
export function tonight(venue: VenueKey, db: Snapshot, now: number) {
  const [first, second] = HEADLINERS[venue]
  const stage = db.points.find((p) => p.id === 'p-main-stage')?.id ?? db.points[0].id
  return [
    { name: first, time: slot(now + 76 * MIN), placeId: stage },
    { name: second, time: slot(now + 166 * MIN), placeId: stage },
  ]
}
/** Round to the next 5 minutes, as a schedule would. */
const slot = (t: number) => Math.ceil(t / (5 * MIN)) * 5 * MIN
const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
/** Walking minutes between two places on the plan (about 70 plan units a minute). */
export const walk = (a: PublicPlace, b: PublicPlace) => Math.max(1, Math.round(Math.hypot(a.x - b.x, a.y - b.y) / 70))

const STATUS: Record<Incident['status'], { text: string; done: boolean }> = {
  new: { text: 'Received', done: false },
  assigned: { text: 'Team on it', done: false },
  acknowledged: { text: 'Team on it', done: false },
  in_progress: { text: 'Being fixed', done: false },
  resolved: { text: 'Fixed', done: true },
  merged: { text: 'Team on it', done: false },
}

/** What a guest has done through the app: reports and requests for a person, followed on their home. */
export type GuestRecord =
  | { kind: 'report'; incidentId: string; at: number }
  | { kind: 'handover'; personId: string; at: number; text: string }
  | { kind: 'lost'; at: number; what: string; where: string; personId: string }
  | { kind: 'claim'; at: number; what: string; pickup: string }
  | { kind: 'assist'; at: number; need: string; personId: string; placeId: string }
  | { kind: 'request'; at: number; taskId: string }

export function buildHome(db: Snapshot, venue: VenueKey, guestId: string, now: number, records: GuestRecord[] = []): AppHome {
  const home = baseHome(db, venue, guestId, now)
  const ago = (t: number) => Math.max(1, Math.round((now - t) / MIN))
  const mine: Sticker[] = []
  for (const r of records.slice().reverse()) {
    if (r.kind === 'report') {
      const i = db.incidents.find((x) => x.id === r.incidentId)
      if (!i) continue
      const target = i.mergedIntoId ? db.incidents.find((x) => x.id === i.mergedIntoId) ?? i : i
      const st = STATUS[target.status]
      if (home.stickers.some((x) => x.id === `rec-${target.id}`) || mine.some((x) => x.id === `rec-${target.id}`)) continue
      mine.push({ id: `rec-${target.id}`, label: `Your report · ${ago(r.at)} min ago`, title: st.text, body: `${target.title}. ${st.done ? 'Thanks for telling us.' : "We'll tell you when it's fixed."}`, placeId: target.pointId ?? home.where.placeId, ink: 'white', status: st })
    } else if (r.kind === 'request') {
      const t = db.tasks.find((x) => x.id === r.taskId)
      if (!t) continue
      const st = t.status === 'done' ? { text: 'Done', done: true } : t.status === 'acknowledged' || t.status === 'in_progress' ? { text: 'On it', done: false } : t.status === 'blocked' ? { text: 'Waiting', done: false } : { text: 'Received', done: false }
      const team = db.departments.find((d) => d.id === t.departmentId)?.name ?? 'The team'
      mine.push({ id: `rec-t-${t.id}`, label: `Your request · ${ago(r.at)} min ago`, title: st.text, body: `${t.title}. ${team}${st.done ? ' marked it done.' : ' have it.'}`, placeId: home.where.placeId, ink: 'white', status: st })
    } else if (r.kind === 'lost') {
      mine.push({ id: `rec-l-${r.at}`, label: `You lost something · ${ago(r.at)} min ago`, title: r.what, body: `Last seen: ${r.where}. Info is looking out for it; you'll hear here if it is handed in.`, placeId: 'p-info', ink: 'white', status: { text: 'Looking', done: false } })
    } else if (r.kind === 'claim') {
      mine.push({ id: `rec-c-${r.at}`, label: 'Found · waiting for you', title: r.what, body: `Pick it up at ${r.pickup} with your ID. Describe it to the staff there.`, placeId: 'p-info', ink: 'yellow', status: { text: 'Ready to collect', done: true } })
    } else if (r.kind === 'assist') {
      const p = db.people.find((x) => x.id === r.personId)
      mine.push({ id: `rec-a-${r.at}`, label: `Help on the way · ${ago(r.at)} min ago`, title: `${p?.name ?? 'Someone'} is coming`, body: `For: ${r.need}. Stay where you are if you can.`, placeId: r.placeId, ink: 'blue', status: { text: 'On the way', done: false } })
    } else {
      const p = db.people.find((x) => x.id === r.personId)
      mine.push({ id: `rec-h-${r.at}`, label: `You asked for a person · ${ago(r.at)} min ago`, title: `${p?.name ?? 'Info'} will answer`, body: `„${r.text}”. The answer arrives here.`, placeId: home.where.placeId, ink: 'white', status: { text: 'Waiting', done: false } })
    }
  }
  home.stickers.splice(1, 0, ...mine)
  return home
}

function baseHome(db: Snapshot, venue: VenueKey, guestId: string, now: number): AppHome {
  const known = GUESTS.find((g) => g.id === guestId)
  if (!known) throw new Error('Unknown guest')
  // A persona speaks only while the organisers have it switched on in Setup.
  const sunny = db.config.personas?.find((x) => x.id === 'p-sunny')
  const guest: Guest = { ...known, persona: known.persona && sunny?.enabled !== false ? known.persona : null }
  const places: PublicPlace[] = db.points.map((p) => ({ id: p.id, name: p.name, x: p.x, y: p.y }))
  const P = (id: string) => places.find((p) => p.id === id) ?? places[0]
  const [first, second] = HEADLINERS[venue]
  const stage = P('p-main-stage')
  const ago = (t: number) => Math.max(1, Math.round((now - t) / MIN))
  const hasBeach = db.zones.some((z) => z.kind === 'service' && /beach|plaj/i.test(z.name))
  const alert = hasBeach
    ? { id: 'al-swim', text: 'The beach is closed for swimming after 22:00.', source: 'Coast Guard', at: now - 16 * MIN }
    : { id: 'al-heat', text: `Heat warning until 19:00. Free water at ${P('p-water').name}.`, source: 'Festival medical team', at: now - 30 * MIN }

  const home = (whereId: string, stickers: Sticker[], extra: Partial<AppHome> = {}): AppHome => ({
    festival: { name: db.festival.name, day: db.festival.dayLabel },
    guest,
    where: { placeId: whereId, name: P(whereId).name },
    alert,
    stickers,
    places,
    ...extra,
  })

  switch (guest.role) {
    case 'fan': {
      const here = P('p-bar-forest')
      const set = slot(now + 76 * MIN)
      const report = db.incidents.find((i) => i.id === 'i-2038')
      const stickers: Sticker[] = [
        { id: 'st-next', label: 'Next for you', title: first, time: set, body: `${stage.name}. Leave ${here.name} by ${hhmm(set - (walk(here, stage) + 15) * MIN)}.`, placeId: stage.id, ink: 'blue' },
      ]
      if (report)
        stickers.push({
          id: `rec-${report.id}`, // one sticker per incident, however many times it is reported
          label: `Your report · ${ago(report.createdAt)} min ago`,
          title: STATUS[report.status].text,
          body: `No paper in ${P('p-toilets-camp').name}. ${STATUS[report.status].done ? 'Thanks for telling us.' : "We'll tell you when it's fixed."}`,
          placeId: 'p-toilets-camp',
          ink: 'white',
          status: STATUS[report.status],
        })
      stickers.push({ id: 'st-later', label: 'Later tonight · you follow this artist', title: second, time: slot(now + 166 * MIN), body: `${stage.name}.`, placeId: stage.id, ink: 'yellow' })
      return home(here.id, stickers)
    }
    case 'parent': {
      const shared = now - 4 * MIN
      const pickup = slot(now + 260 * MIN)
      return home(
        stage.id,
        [
          { id: 'st-child', label: 'Ana shares her location with you', title: `Near ${stage.name}`, body: `Shared ${ago(shared)} min ago. Ana can stop sharing at any time.`, placeId: stage.id, ink: 'blue', status: { text: 'Sharing', done: false } },
          { id: 'st-pickup', label: 'Pickup tonight', title: P('p-gate-main').name, time: pickup, body: 'Parents wait outside the gate; Ana gets a reminder 30 minutes before.', placeId: 'p-gate-main', ink: 'yellow' },
          { id: 'st-rules', label: 'Rules for 15–17 year olds', title: 'Signed consent', body: 'Alone only with the signed Parental Consent Declaration, in original, shown at wristband pickup.', placeId: 'p-info', ink: 'white' },
        ],
        { where: { placeId: stage.id, name: stage.name, remote: { who: 'Ana', sharedAt: shared } } },
      )
    }
    case 'artist': {
      const essence = P('p-forest-stage')
      const wedge = db.incidents.find((i) => i.id === 'i-2039')
      const stickers: Sticker[] = [
        { id: 'st-sound', label: 'Soundcheck', title: essence.name, time: slot(now + 40 * MIN), body: 'Stage manager meets you at the side stairs.', placeId: essence.id, ink: 'blue' },
      ]
      if (wedge)
        stickers.push({
          id: 'st-rider',
          label: 'Rider · stage monitors',
          title: STATUS[wedge.status].done ? 'All 4 wedges ready' : 'Spare wedge on its way',
          body: STATUS[wedge.status].done ? 'The crackling wedge was replaced.' : 'One wedge crackled at the line check; the crew is bringing a spare before your soundcheck.',
          placeId: essence.id,
          ink: 'white',
          status: STATUS[wedge.status],
        })
      stickers.push(
        { id: 'st-set', label: 'Your set', title: 'Luna Vega', time: slot(now + 180 * MIN), body: `${essence.name}, 60 minutes.`, placeId: essence.id, ink: 'yellow' },
        { id: 'st-car', label: 'Back to the hotel', title: P('p-production').name, time: slot(now + 255 * MIN), body: 'The car waits behind the production office.', placeId: 'p-production', ink: 'white' },
      )
      return home('p-production', stickers)
    }
    case 'partner': {
      const booth = P('p-fcb-pos')
      return home(booth.id, [
        { id: 'st-booth', label: 'Your activation', title: 'Ready', body: `Booth at ${booth.name}: power on, stock in, staff checked in.`, placeId: booth.id, ink: 'blue', status: { text: 'Ready', done: true } },
        { id: 'st-logo', label: 'Deliverable · logo on the main stage screens', title: '3 of 4 tonight', body: `Next one before ${first}'s set.`, placeId: stage.id, ink: 'yellow', status: { text: 'On track', done: false } },
        { id: 'st-pay', label: 'Card payments at your booth', title: 'Working', body: 'We watch the terminals; you hear from us first if they stop.', placeId: booth.id, ink: 'white', status: { text: 'Working', done: true } },
      ])
    }
    case 'supplier': {
      const gate = P('p-gate-camp')
      const due = slot(now + 35 * MIN)
      const lead = db.people.find((p) => p.id === db.departments.find((d) => d.id === 'd-fac')?.leadId)
      return home(gate.id, [
        { id: 'st-slot', label: 'Delivery slot', title: gate.name, time: due, body: `Until ${hhmm(due + 30 * MIN)}. Show code FL-2214 at the gate.`, placeId: gate.id, ink: 'blue', status: { text: 'On time', done: false } },
        { id: 'st-drop', label: 'Drop the ice at', title: P('p-bar-main').name, body: 'Behind the bar. Use the service lane, not the crowd side.', placeId: 'p-bar-main', ink: 'yellow' },
        { id: 'st-contact', label: 'Your contact today', title: lead?.name ?? 'Facilities', body: `${db.departments.find((d) => d.id === 'd-fac')?.name ?? 'Facilities'}. Reply here and they get it on WhatsApp.`, placeId: 'p-production', ink: 'white' },
      ])
    }
    case 'staff': {
      const info = P('p-info')
      return home(info.id, [
        { id: 'st-shift', label: 'Your shift', title: info.name, body: `Until ${hhmm(slot(now + 120 * MIN))}. Break at ${hhmm(slot(now + 50 * MIN))}.`, placeId: info.id, ink: 'blue' },
        { id: 'st-task', label: 'Task from Cortex', title: 'Help at the water point', time: slot(now + 45 * MIN), body: `${P('p-water').name}, 20 minutes, while the queue is long. Reply OK on WhatsApp or here.`, placeId: 'p-water', ink: 'yellow', status: { text: 'Waiting for your OK', done: false } },
        { id: 'st-proc', label: 'Procedure · a lost child', title: P('p-security-hq').name, body: 'Stay with the child, call Security, bring them to the control room together. Never hand them to someone you cannot verify.', placeId: 'p-security-hq', ink: 'white' },
      ])
    }
  }
}
