// Portals for the festival's professional guests: an artist's team, a partner running a brand
// activation, a supplier delivering. Each portal is built from the same operational records the
// console works on (incidents, tasks, the schedule), so a crackling wedge shows on the artist's
// rider and a payments outage on the partner's SLA. Artists, partners and suppliers are fictional.
import type { Guest, Incident, Portal, PortalItem, PortalPerson, Snapshot, Task } from '../types'
import { OPEN_STATUSES } from '../types'
import { tonight } from './guests'
import type { VenueKey } from './venues'

const MIN = 60_000
const slot = (t: number) => Math.ceil(t / (5 * MIN)) * 5 * MIN
const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** What each kind of guest can ask for, and the department that gets it. */
export const REQUEST_KINDS: Record<'artist' | 'partner' | 'supplier', { id: string; label: string; departmentId: string }[]> = {
  artist: [
    { id: 'stage', label: 'Stage or sound', departmentId: 'd-prod' },
    { id: 'hospitality', label: 'Hospitality', departmentId: 'd-fnb' },
    { id: 'transport', label: 'Transport', departmentId: 'd-sec' },
    { id: 'access', label: 'Access and badges', departmentId: 'd-sec' },
  ],
  partner: [
    { id: 'power', label: 'Power or technical', departmentId: 'd-tech' },
    { id: 'stock', label: 'Stock delivery', departmentId: 'd-fnb' },
    { id: 'cleaning', label: 'Cleaning', departmentId: 'd-fac' },
    { id: 'badges', label: 'Badges', departmentId: 'd-sec' },
  ],
  supplier: [
    { id: 'slot', label: 'Change my delivery slot', departmentId: 'd-fac' },
    { id: 'gate', label: 'A problem at the gate', departmentId: 'd-sec' },
  ],
}

export interface PortalState {
  requests: { taskId: string; at: number }[]
  people: PortalPerson[]
  thread: { at: number; mine: boolean; name: string; text: string }[]
}

export function defaultPortalState(g: Guest, db: Snapshot, now: number): PortalState {
  const lead = db.people.find((p) => p.id === db.departments.find((d) => d.id === 'd-fac')?.leadId)
  switch (g.role) {
    case 'artist':
      return {
        requests: [],
        people: [
          { name: 'Luna Vega', role: 'Artist', access: 'All areas', status: 'issued' },
          { name: 'Dan Petrescu', role: 'Tour manager', access: 'All areas', status: 'issued' },
          { name: 'Mara Ilie', role: 'Sound engineer', access: 'Backstage and front of house', status: 'issued' },
        ],
        thread: [],
      }
    case 'partner':
      return {
        requests: [],
        people: [
          { name: 'Irina Matei', role: 'Activation lead', access: 'Partner, all public areas', status: 'issued' },
          ...['Radu', 'Elisa', 'Tudor', 'Ioana', 'Mihai'].map((n) => ({ name: `${n} (booth staff)`, role: 'Booth staff', access: 'Partner booth', status: 'issued' as const })),
        ],
        thread: [],
      }
    case 'supplier':
      return {
        requests: [],
        people: [],
        thread: [{ at: now - 95 * MIN, mine: false, name: lead?.name ?? 'Facilities', text: 'Hi Vlad, today: 120 bags of ice. 80 to the Main Stage Bar, 40 to the Beach Bar. Come through the Camping Gate, I will meet you at the bar.' }],
      }
    default:
      return { requests: [], people: [], thread: [] }
  }
}

const taskStatus = (t: Task) =>
  t.status === 'done' ? { text: 'Done', done: true } : t.status === 'blocked' ? { text: 'Waiting', done: false } : t.status === 'acknowledged' || t.status === 'in_progress' ? { text: 'On it', done: false } : { text: 'Received', done: false }

const fromIncident = (i: Incident | undefined, ok: string, broken: string): Pick<PortalItem, 'status' | 'note'> =>
  i && OPEN_STATUSES.includes(i.status) ? { status: 'on_it', note: broken } : { status: 'ready', note: ok }

export function buildPortal(db: Snapshot, venue: VenueKey, g: Guest, now: number, st: PortalState): Portal | undefined {
  if (g.role !== 'artist' && g.role !== 'partner' && g.role !== 'supplier') return undefined
  const P = (id: string) => db.points.find((p) => p.id === id)
  const open = db.incidents.filter((i) => OPEN_STATUSES.includes(i.status))
  const requests = st.requests
    .map((r) => {
      const t = db.tasks.find((x) => x.id === r.taskId)
      if (!t) return null
      return { id: t.id, code: t.code, title: t.title, team: db.departments.find((d) => d.id === t.departmentId)?.name ?? '', at: r.at, status: taskStatus(t) }
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .reverse()
  const kinds = REQUEST_KINDS[g.role].map(({ id, label }) => ({ id, label }))
  const count = (items: PortalItem[]) => ({ ready: items.filter((i) => i.status === 'ready').length, total: items.length })

  if (g.role === 'artist') {
    const essence = P('p-forest-stage')?.id ?? db.points[0].id
    const wedge = db.incidents.find((i) => i.id === 'i-2039')
    const tech: PortalItem[] = [
      { id: 'r-wedges', label: '4 wedge monitors', ...fromIncident(wedge, 'All four checked at the line check.', 'One crackled at the line check; a spare is on its way.'), placeId: essence },
      { id: 'r-djm', label: 'DJ booth: 2 players and a mixer, at stage left', status: 'ready', note: 'Set up and tested.', placeId: essence },
      { id: 'r-mic', label: 'Wireless microphone with spare batteries', status: 'ready', placeId: essence },
      { id: 'r-plot', label: 'Stage plot printed at front of house', status: 'ready', placeId: 'p-main-foh' },
    ]
    const hosp: PortalItem[] = [
      { id: 'h-room', label: 'Dressing room for 6', status: 'ready', note: 'Room 4, behind the production office.', placeId: 'p-production' },
      { id: 'h-meal', label: 'Hot meals for 6 at 20:00', status: 'ready', placeId: 'p-production' },
      { id: 'h-water', label: 'Still water, 24 bottles', status: 'waiting', note: 'Arrives with the ice delivery.', placeId: 'p-production' },
      { id: 'h-towels', label: 'Towels, 12', status: 'missing', note: 'Not delivered yet. Ask below if you need them before soundcheck.', placeId: 'p-production' },
    ]
    return {
      role: 'artist',
      timeline: [
        { id: 't-hotel', label: 'Hotel pickup', at: now - 75 * MIN, placeId: 'p-production', done: true },
        { id: 't-arrive', label: 'Arrival, production office', at: now - 30 * MIN, placeId: 'p-production', done: true, note: 'Wristbands collected.' },
        { id: 't-sound', label: 'Soundcheck', at: slot(now + 40 * MIN), placeId: essence, note: 'Stage manager meets you at the side stairs.' },
        { id: 't-dinner', label: 'Dinner', at: slot(now + 100 * MIN), placeId: 'p-production' },
        { id: 't-set', label: 'Set, 60 minutes', at: slot(now + 180 * MIN), placeId: essence },
        { id: 't-car', label: 'Car back to the hotel', at: slot(now + 255 * MIN), placeId: 'p-production', note: 'Behind the production office.' },
      ],
      sections: [
        { id: 'tech', title: 'Technical rider', items: tech },
        { id: 'hosp', title: 'Hospitality rider', items: hosp },
      ],
      readiness: count([...tech, ...hosp]),
      people: st.people,
      requestKinds: kinds,
      requests,
    }
  }

  if (g.role === 'partner') {
    const booth = P('p-fcb-pos')?.id ?? db.points[0].id
    const payments = open.find((i) => i.categoryId === 'c-payments')
    const [head] = tonight(venue, db, now)
    const readiness: PortalItem[] = [
      { id: 'a-power', label: 'Power', status: 'ready', placeId: booth },
      { id: 'a-stock', label: 'Stock in', status: 'ready', note: 'Refill at 22:00.', placeId: booth },
      { id: 'a-staff', label: 'Staff checked in', status: 'ready', progress: [6, 6], placeId: booth },
      { id: 'a-cards', label: 'Card terminals', ...fromIncident(payments, 'Working.', 'Card payments are down in this area; the technical team is on it. Cash works.'), placeId: booth },
      { id: 'a-brand', label: 'Branding up', status: 'ready', placeId: booth },
      { id: 'a-clean', label: 'Cleaning round', status: 'on_it', note: `Next at ${hhmm(slot(now + 35 * MIN))}.`, placeId: booth },
    ]
    const deliverables: PortalItem[] = [
      { id: 'd-logo', label: 'Logo on the main stage screens, 4 times', status: 'on_it', progress: [3, 4], note: `The fourth before ${head.name.replace(' (fictional)', '')}.`, placeId: 'p-main-stage' },
      { id: 'd-host', label: 'Mention by the host before the headliner', status: 'waiting', note: `At ${hhmm(head.time - 5 * MIN)}.`, placeId: 'p-main-stage' },
      { id: 'd-sampling', label: 'Sampling, 2,000 cans', status: 'on_it', progress: [1340, 2000], placeId: booth },
      { id: 'd-social', label: "Post from the festival's account", status: 'ready', note: 'Posted at 14:00.' },
    ]
    return {
      role: 'partner',
      timeline: [
        { id: 'p-open', label: 'Booth opens', at: now - 240 * MIN, placeId: booth, done: true },
        { id: 'p-demo', label: 'Live demo with the host', at: slot(now + 50 * MIN), placeId: booth },
        { id: 'p-logo', label: 'Logo on the screens (4th)', at: head.time - 10 * MIN, placeId: 'p-main-stage' },
        { id: 'p-close', label: 'Booth closes', at: slot(now + 420 * MIN), placeId: booth },
      ],
      sections: [
        { id: 'ready', title: 'Activation readiness', items: readiness },
        { id: 'deliv', title: 'Contract deliverables', items: deliverables },
      ],
      readiness: count(readiness),
      sla: [
        { label: 'Power back within 30 minutes', target: '30 min', result: 'Met: once today, back in 12 minutes', met: true },
        { label: 'Card terminals fixed within 20 minutes', target: '20 min', result: payments ? `Open now: ${Math.round((now - payments.createdAt) / MIN)} minutes so far` : 'Met: no outage today', met: !payments || now - payments.createdAt < 20 * MIN },
        { label: 'Cleaning every 2 hours', target: '2 h', result: 'Met: 4 of 4 rounds', met: true },
      ],
      report: [
        { label: 'Visitors at the booth so far (estimate)', value: '2,340' },
        { label: 'Cans sampled', value: '1,340' },
        { label: 'Busiest hour so far', value: '21:00–22:00' },
      ],
      people: st.people,
      requestKinds: kinds,
      requests,
    }
  }

  // supplier
  const gate = P('p-gate-camp')?.id ?? db.points[0].id
  const due = slot(now + 35 * MIN)
  const gateQueue = open.find((i) => i.categoryId === 'c-access')
  return {
    role: 'supplier',
    timeline: [
      { id: 's-morning', label: 'Delivery: 100 bags of ice', at: now - 300 * MIN, placeId: 'p-bar-main', done: true, note: 'Signed for by the bar.' },
      { id: 's-now', label: `Delivery slot until ${hhmm(due + 30 * MIN)}`, at: due, placeId: gate, note: 'Show code FL-2214 at the gate.' },
      { id: 's-tomorrow', label: 'Tomorrow, delivery slot', at: slot(now + 18 * 60 * MIN), placeId: gate },
    ],
    sections: [
      {
        id: 'load',
        title: 'Today’s load',
        items: [
          { id: 'l-main', label: '80 bags of ice to the Main Stage Bar', status: 'waiting', placeId: 'p-bar-main' },
          { id: 'l-beach', label: '40 bags of ice to the Beach Bar', status: 'waiting', placeId: 'p-bar-forest' },
          { id: 'l-water', label: '24 bottles of still water to the production office', status: 'waiting', note: 'For an artist’s rider.', placeId: 'p-production' },
        ],
      },
      {
        id: 'access',
        title: 'How to come in',
        items: [
          { id: 'x-gate', label: `Gate: ${P('p-gate-camp')?.name ?? 'the service gate'}, code FL-2214`, status: gateQueue ? 'on_it' : 'ready', note: gateQueue ? 'Queue at the main gate; the service gate is clear.' : undefined, placeId: gate },
          { id: 'x-route', label: 'Service lane behind the main stage, 10 km/h', status: 'ready' },
          { id: 'x-unload', label: 'Unloading: 20 minutes at most per stop', status: 'ready' },
          { id: 'x-vehicle', label: 'Vehicles up to 3.5 t and 3.2 m high', status: 'ready' },
        ],
      },
    ],
    thread: st.thread,
    requestKinds: kinds,
    requests,
  }
}
