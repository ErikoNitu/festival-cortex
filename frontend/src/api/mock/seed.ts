// Seed data for the demo. The grounds come from the chosen venue (venues.ts);
// people and the story are fictional, and every place name is read from the venue.
import type { PersonaConfig, GroupDigest,
  ActivityItem,
  Config,
  Department,
  Festival,
  Incident,
  Insight,
  Message,
  Person,
  Point,
  Project,
  Snapshot,
  Task,
  Team,
  Zone,
} from '../types'
import { DEFAULT_VENUE, getVenue } from './venues'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export const DEFAULT_PERSONAS: PersonaConfig[] = [
  { id: 'p-sunny', name: 'Sunny', note: "the festival's AI character", kind: 'festival', enabled: true, authorised: true },
  { id: 'p-artist', name: 'An artist from the line-up', note: 'speaks like the artist, with their consent', kind: 'artist', enabled: false, authorised: false },
  { id: 'p-sponsor', name: 'Wave Energy mascot (fictional)', note: "a partner's mascot, as part of their deal", kind: 'sponsor', enabled: false, authorised: true },
]

export function buildSeed(now = Date.now(), venueKey: string = DEFAULT_VENUE): Snapshot {
  const ago = (m: number) => now - m * MIN
  const inM = (m: number) => now + m * MIN

  const v = getVenue(venueKey)
  const { startedDaysAgo, endsInDays, ...meta } = v.festival
  const festival: Festival = { ...meta, startsAt: now - startedDaysAgo * DAY, endsAt: now + endsInDays * DAY }
  const zones: Zone[] = structuredClone(v.zones)
  const points: Point[] = structuredClone(v.points)
  // Place names for the story below, so it reads right on every site.
  const N = (id: string) => zones.find((z) => z.id === id)?.name ?? points.find((p) => p.id === id)?.name ?? id
  const occ = (id: string) => {
    const z = zones.find((x) => x.id === id)
    return z?.capacity ? `${(z.occupancy ?? 0).toLocaleString('en-US')} / ${z.capacity.toLocaleString('en-US')}` : 'near capacity'
  }

  const departments: Department[] = [
    { id: 'd-tech', name: 'Technical & IT', short: 'Tech', leadId: 'u-radu', description: 'Power, network, payments infrastructure, stage tech support.', responsibilities: ['Network & Wi-Fi', 'Payment terminals', 'Power distribution', 'Radios'], categoryIds: ['c-payments', 'c-network', 'c-power'], capacity: 8 },
    { id: 'd-prod', name: 'Stage Production', short: 'Production', leadId: 'u-ioana', description: 'Stage build, rigging, audio, lights and artist changeovers.', responsibilities: ['Stage build', 'Audio & lights', 'Changeovers', 'Rigging'], categoryIds: ['c-stage'], capacity: 7 },
    { id: 'd-sec', name: 'Security & Access', short: 'Security', leadId: 'u-andrei', description: 'Gates, crowd management, perimeter and lost children protocol.', responsibilities: ['Gates & ticketing', 'Crowd flow', 'Perimeter', 'Incidents with attendees', 'Shuttles & transport'], categoryIds: ['c-crowd', 'c-access', 'c-transport'], capacity: 9 },
    { id: 'd-med', name: 'Medical', short: 'Medical', leadId: 'u-carmen', description: 'First aid posts, ambulance coordination, heat and hydration.', responsibilities: ['First aid', 'Ambulance liaison', 'Heat plan'], categoryIds: ['c-medical'], capacity: 6 },
    { id: 'd-fnb', name: 'Food & Bars', short: 'F&B', leadId: 'u-vlad', description: 'Bars, food vendors, stock and cash handling.', responsibilities: ['Bars', 'Vendors', 'Stock'], categoryIds: ['c-stock'], capacity: 8 },
    { id: 'd-fac', name: 'Facilities & Cleaning', short: 'Facilities', leadId: 'u-sorin', description: 'Toilets, waste, water, site maintenance.', responsibilities: ['Toilets', 'Waste', 'Water', 'Repairs'], categoryIds: ['c-sanitation', 'c-maintenance'], capacity: 8 },
  ]

  const teams: Team[] = [
    { id: 't-net', name: 'Network & Payments', departmentId: 'd-tech', leadId: 'u-mihai', zoneIds: ['z-food-a', 'z-food-b', 'z-market'] },
    { id: 't-power', name: 'Power', departmentId: 'd-tech', leadId: 'u-dan', zoneIds: ['z-main', 'z-hangar', 'z-backstage'] },
    { id: 't-main', name: `${N('z-main')} Crew`, departmentId: 'd-prod', leadId: 'u-tudor', zoneIds: ['z-main'] },
    { id: 't-main-rig', name: 'Rigging', departmentId: 'd-prod', parentTeamId: 't-main', leadId: 'u-paul', zoneIds: ['z-main'] },
    { id: 't-forest', name: `${N('z-forest')} & ${N('z-hangar')} Crew`, departmentId: 'd-prod', leadId: 'u-ana', zoneIds: ['z-forest', 'z-hangar'] },
    { id: 't-gates', name: 'Gates', departmentId: 'd-sec', leadId: 'u-bogdan', zoneIds: ['z-entrance', 'z-camping'] },
    { id: 't-crowd', name: 'Crowd Response', departmentId: 'd-sec', leadId: 'u-cristi', zoneIds: ['z-main', 'z-hangar', 'z-forest'] },
    { id: 't-firstaid', name: 'First Aid', departmentId: 'd-med', leadId: 'u-irina', zoneIds: ['z-food-a', 'z-forest'] },
    { id: 't-bars', name: 'Bars', departmentId: 'd-fnb', leadId: 'u-alex', zoneIds: ['z-main', 'z-forest', 'z-food-a', 'z-food-b'] },
    { id: 't-clean', name: 'Cleaning & Sanitation', departmentId: 'd-fac', leadId: 'u-george', zoneIds: ['z-market', 'z-camping', 'z-food-a', 'z-food-b'] },
  ]

  const P = (id: string, name: string, role: Person['role'], title: string, departmentId: string, teamId: string | undefined, availability: Person['availability'], zoneId: string | undefined, skills: string[], phone: string): Person => ({
    id, name, role, title, departmentId, teamId, availability, zoneId, skills, phone, whatsapp: phone,
  })

  const people: Person[] = [
    P('u-elena', 'Elena Marin', 'organizer', 'Festival Director', 'd-prod', undefined, 'on_shift', 'z-backstage', ['Command'], '+40 721 100 001'),
    P('u-radu', 'Radu Ionescu', 'manager', 'Head of Technical', 'd-tech', undefined, 'on_shift', 'z-backstage', ['Network', 'Power'], '+40 721 100 010'),
    P('u-ioana', 'Ioana Pop', 'manager', 'Head of Production', 'd-prod', undefined, 'on_shift', 'z-main', ['Stage management'], '+40 721 100 020'),
    P('u-andrei', 'Andrei Stan', 'manager', 'Head of Security', 'd-sec', undefined, 'on_shift', 'z-entrance', ['Crowd safety'], '+40 721 100 030'),
    P('u-carmen', 'Carmen Dobre', 'manager', 'Medical Coordinator', 'd-med', undefined, 'on_shift', 'z-food-a', ['Emergency medicine'], '+40 721 100 040'),
    P('u-vlad', 'Vlad Neagu', 'manager', 'F&B Manager', 'd-fnb', undefined, 'on_shift', 'z-food-b', ['Vendors'], '+40 721 100 050'),
    P('u-sorin', 'Sorin Matei', 'manager', 'Facilities Manager', 'd-fac', undefined, 'break', 'z-camping', ['Sanitation'], '+40 721 100 060'),
    // Tech
    P('u-mihai', 'Mihai Petrescu', 'lead', 'Network Lead', 'd-tech', 't-net', 'on_shift', 'z-food-b', ['Network', 'POS', 'Wi-Fi'], '+40 744 200 101'),
    P('u-larisa', 'Larisa Toma', 'employee', 'Network Technician', 'd-tech', 't-net', 'on_shift', 'z-market', ['POS', 'Wi-Fi'], '+40 744 200 102'),
    P('u-dan', 'Dan Rusu', 'lead', 'Power Lead', 'd-tech', 't-power', 'on_shift', 'z-main', ['Generators', 'Distribution'], '+40 744 200 103'),
    P('u-cosmin', 'Cosmin Vasile', 'employee', 'Electrician', 'd-tech', 't-power', 'on_shift', 'z-hangar', ['Distribution'], '+40 744 200 104'),
    // Production
    P('u-tudor', 'Tudor Enache', 'lead', `${N('z-main')} Manager`, 'd-prod', 't-main', 'on_shift', 'z-main', ['Stage management'], '+40 744 200 201'),
    P('u-paul', 'Paul Ilie', 'lead', 'Head Rigger', 'd-prod', 't-main-rig', 'on_shift', 'z-main', ['Rigging', 'Truss'], '+40 744 200 202'),
    P('u-ana', 'Ana Lungu', 'lead', `${N('z-forest')} & ${N('z-hangar')} Manager`, 'd-prod', 't-forest', 'on_shift', 'z-forest', ['Stage management'], '+40 744 200 203'),
    P('u-razvan', 'Răzvan Moldovan', 'employee', 'Audio Engineer', 'd-prod', 't-main', 'on_shift', 'z-main', ['Audio'], '+40 744 200 204'),
    // Security
    P('u-bogdan', 'Bogdan Ciobanu', 'lead', 'Gates Supervisor', 'd-sec', 't-gates', 'on_shift', 'z-entrance', ['Access control'], '+40 744 200 301'),
    P('u-cristi', 'Cristian Barbu', 'lead', 'Crowd Response Lead', 'd-sec', 't-crowd', 'on_shift', 'z-main', ['Crowd management'], '+40 744 200 302'),
    P('u-stefan', 'Ștefan Pavel', 'employee', 'Steward', 'd-sec', 't-crowd', 'on_shift', 'z-hangar', ['Crowd management'], '+40 744 200 303'),
    P('u-maria', 'Maria Gheorghe', 'volunteer', 'Gate Volunteer', 'd-sec', 't-gates', 'on_shift', 'z-entrance', ['Ticket scanning'], '+40 744 200 304'),
    // Medical
    P('u-irina', 'Irina Constantin', 'lead', 'Paramedic Lead', 'd-med', 't-firstaid', 'on_shift', 'z-food-a', ['Paramedic'], '+40 744 200 401'),
    P('u-victor', 'Victor Popa', 'employee', 'First Aider', 'd-med', 't-firstaid', 'on_shift', 'z-forest', ['First aid'], '+40 744 200 402'),
    // F&B
    P('u-alex', 'Alexandra Dinu', 'lead', 'Bars Lead', 'd-fnb', 't-bars', 'on_shift', 'z-food-b', ['Bar operations'], '+40 744 200 501'),
    P('u-oana', 'Oana Radu', 'employee', 'Bartender', 'd-fnb', 't-bars', 'on_shift', 'z-food-a', ['Bar'], '+40 744 200 502'),
    P('u-luca', 'Luca Marinescu', 'volunteer', 'Merch Volunteer', 'd-fnb', 't-bars', 'on_shift', 'z-market', ['Sales'], '+40 744 200 503'),
    P('u-teo', 'Teodora Nistor', 'employee', 'Vendor Liaison', 'd-fnb', 't-bars', 'on_shift', 'z-food-b', ['Vendors'], '+40 744 200 504'),
    // Facilities
    P('u-george', 'George Avram', 'lead', 'Sanitation Lead', 'd-fac', 't-clean', 'on_shift', 'z-camping', ['Sanitation'], '+40 744 200 601'),
    P('u-bianca', 'Bianca Șerban', 'volunteer', 'Cleaning Volunteer', 'd-fac', 't-clean', 'off_shift', 'z-market', ['Cleaning'], '+40 744 200 602'),
  ]

  const config: Config = {
    categories: [
      { id: 'c-payments', name: 'Payments', departmentId: 'd-tech', defaultPriority: 'high' },
      { id: 'c-network', name: 'Network & Wi-Fi', departmentId: 'd-tech', defaultPriority: 'medium' },
      { id: 'c-power', name: 'Power', departmentId: 'd-tech', defaultPriority: 'high' },
      { id: 'c-stage', name: 'Stage & Production', departmentId: 'd-prod', defaultPriority: 'high' },
      { id: 'c-crowd', name: 'Crowd & Safety', departmentId: 'd-sec', defaultPriority: 'high' },
      { id: 'c-access', name: 'Gates & Access', departmentId: 'd-sec', defaultPriority: 'medium' },
      { id: 'c-transport', name: 'Transport & Shuttles', departmentId: 'd-sec', defaultPriority: 'medium' },
      { id: 'c-medical', name: 'Medical', departmentId: 'd-med', defaultPriority: 'critical' },
      { id: 'c-stock', name: 'Stock & Vendors', departmentId: 'd-fnb', defaultPriority: 'medium' },
      { id: 'c-sanitation', name: 'Sanitation', departmentId: 'd-fac', defaultPriority: 'medium' },
      { id: 'c-maintenance', name: 'Maintenance', departmentId: 'd-fac', defaultPriority: 'low' },
    ],
    slaMinutes: {
      critical: { ack: 2, resolve: 20 },
      high: { ack: 5, resolve: 45 },
      medium: { ack: 10, resolve: 90 },
      low: { ack: 30, resolve: 240 },
    },
    escalationRules: [
      { id: 'r1', name: 'Unacknowledged critical', when: 'Critical incident not acknowledged within SLA (2 min)', then: 'Notify department head on WhatsApp, then organizer on call', enabled: true },
      { id: 'r2', name: 'Correlated reports', when: '3+ reports of the same category within 300 m and 15 min', then: 'Consolidate into one incident, raise priority by one level', enabled: true },
      { id: 'r3', name: 'Medical always critical', when: 'Category is Medical', then: 'Priority critical, notify nearest first aid team and Medical Coordinator', enabled: true },
      { id: 'r4', name: 'Overloaded assignee', when: 'Assignee has 3+ open items', then: 'Route to next available team member in the same zone', enabled: true },
      { id: 'r5', name: 'Stalled task', when: 'Assigned task without reply for 20 min', then: 'Send reminder, then escalate to team lead', enabled: false },
    ],
    roles: [
      { role: 'organizer', label: 'Organizer', permissions: ['incident.create', 'incident.edit', 'incident.assign', 'incident.merge', 'incident.escalate', 'incident.override_ai', 'task.create', 'task.edit', 'message.send', 'insight.decide', 'org.edit', 'config.edit', 'scope.all_departments'] },
      { role: 'manager', label: 'Department manager', permissions: ['incident.create', 'incident.edit', 'incident.assign', 'incident.merge', 'incident.escalate', 'incident.override_ai', 'task.create', 'task.edit', 'message.send', 'insight.decide'] },
      { role: 'lead', label: 'Team lead', permissions: ['incident.create', 'task.edit', 'message.send', 'work.own'] },
      { role: 'employee', label: 'Employee', permissions: ['incident.create', 'work.own'] },
      { role: 'volunteer', label: 'Volunteer', permissions: ['incident.create', 'work.own'] },
    ],
    whatsapp: { businessNumber: '+40 31 900 2026', displayName: v.opsName, connected: true, webhookUrl: 'https://api.cortex.example/whatsapp/webhook', language: 'Romanian + English', voiceTranscription: true, imageAnalysis: true },
    knowledge: [
      { id: 'k1', title: 'Payment terminal outage procedure', departmentId: 'd-tech', updatedAt: now - 3 * DAY, summary: `Switch stalls to offline mode, check access switch in ${N('p-netcore')}, fallback to cash points.` },
      { id: 'k2', title: 'Lost child protocol', departmentId: 'd-sec', updatedAt: now - 5 * DAY, summary: `Gate lock-down sequence, ${N('p-info')} as meeting point, announcement script.` },
      { id: 'k3', title: 'Heat & hydration plan', departmentId: 'd-med', updatedAt: now - 2 * DAY, summary: 'Thresholds for extra water stations and stage announcements above 30°C.' },
      { id: 'k4', title: 'Stage changeover checklist', departmentId: 'd-prod', updatedAt: now - 6 * DAY, summary: 'Line check, rigging sign-off, 15-minute call, artist handover.' },
      { id: 'k5', title: 'Escalation ladder', updatedAt: now - 4 * DAY, summary: 'Team lead → department head → organizer on call → festival director.' },
    ],
  }

  // ----- Incidents -----
  const inc = (o: Partial<Incident> & Pick<Incident, 'id' | 'code' | 'title' | 'categoryId' | 'priority' | 'status' | 'zoneId' | 'departmentId' | 'createdAt'>): Incident => {
    const pt = points.find((p) => p.id === o.pointId)
    return {
      description: '',
      x: pt?.x ?? 0,
      y: pt?.y ?? 0,
      reporterIds: [],
      source: 'whatsapp',
      updatedAt: o.createdAt,
      messageIds: [],
      relatedIds: [],
      history: [],
      attachments: [],
      ai: { summary: '', confidence: 0.8, reasoning: [], suggestedActions: [], overridden: [] },
      ...o,
    }
  }

  const incidents: Incident[] = [
    inc({
      id: 'i-2031', code: 'INC-2031', title: `Barrier section loose at ${N('p-main-stage')} front-left`, categoryId: 'c-crowd', priority: 'high', status: 'in_progress',
      pointId: 'p-main-stage', zoneId: 'z-main', departmentId: 'd-sec', assigneeId: 'u-cristi', reporterIds: ['u-stefan'], createdAt: ago(26), acknowledgedAt: ago(24), updatedAt: ago(8),
      description: 'Two pins missing on the front-of-stage barrier, crowd pressure increasing before the 22:00 headliner.',
      messageIds: ['m-s1'],
      history: [
        { id: 'h1', at: ago(26), actor: { kind: 'ai' }, type: 'created', text: 'Created from WhatsApp report by Ștefan Pavel' },
        { id: 'h2', at: ago(26), actor: { kind: 'ai' }, type: 'assigned', text: 'Assigned to Cristian Barbu (Crowd Response, nearest lead on shift)' },
        { id: 'h3', at: ago(24), actor: { kind: 'person', id: 'u-cristi' }, type: 'acknowledged', text: 'Acknowledged on WhatsApp: “on my way with 2 stewards”' },
        { id: 'h4', at: ago(8), actor: { kind: 'person', id: 'u-cristi' }, type: 'status', text: 'Temporary fix in place, waiting for Rigging to replace pins' },
      ],
      ai: { summary: 'Barrier integrity risk at the busiest point 50 minutes before the headliner. Temporary fix holding; permanent fix depends on Rigging.', confidence: 0.86, reasoning: [`Location matched “scena mare, stanga” → ${N('p-main-stage')} front barrier`, 'Headliner at 22:00 raises crowd density', 'Rigging team required for pin replacement'], suggestedActions: ['Create task for Rigging to replace pins before 21:45', 'Keep 2 stewards on the section until fixed'], overridden: [] },
    }),
    inc({
      id: 'i-2034', code: 'INC-2034', title: `Heat exhaustion, attendee near ${N('z-hangar')}`, categoryId: 'c-medical', priority: 'critical', status: 'resolved',
      pointId: 'p-hangar-stage', zoneId: 'z-hangar', departmentId: 'd-med', assigneeId: 'u-irina', reporterIds: ['u-stefan'], createdAt: ago(58), acknowledgedAt: ago(57), resolvedAt: ago(41), updatedAt: ago(41),
      description: `Attendee collapsed near the ${N('z-hangar')} bar, conscious, taken to ${N('p-medical-1')}.`,
      history: [
        { id: 'h1', at: ago(58), actor: { kind: 'ai' }, type: 'created', text: 'Created from voice message by Ștefan Pavel (transcribed)' },
        { id: 'h2', at: ago(58), actor: { kind: 'ai' }, type: 'assigned', text: 'Assigned to Irina Constantin, notified Carmen Dobre (rule: Medical always critical)' },
        { id: 'h3', at: ago(57), actor: { kind: 'person', id: 'u-irina' }, type: 'acknowledged', text: 'Acknowledged' },
        { id: 'h4', at: ago(41), actor: { kind: 'person', id: 'u-irina' }, type: 'resolved', text: 'Patient stable, released with water and rest advice' },
      ],
      ai: { summary: `Resolved in 17 minutes. Third heat-related call today in the ${N('z-hangar')} area.`, confidence: 0.92, reasoning: ['Voice transcript mentions “leșinat”, “cald” → heat exhaustion', 'Medical rule forces critical'], suggestedActions: [], overridden: [] },
    }),
    inc({
      id: 'i-2036', code: 'INC-2036', title: `Long queue at ${N('p-gate-main')}, scanners slow`, categoryId: 'c-access', priority: 'medium', status: 'acknowledged',
      pointId: 'p-gate-main', zoneId: 'z-entrance', departmentId: 'd-sec', assigneeId: 'u-bogdan', reporterIds: ['u-maria'], createdAt: ago(19), acknowledgedAt: ago(15), updatedAt: ago(15),
      description: 'Queue past the second fence line, two scanners rebooting repeatedly.',
      history: [
        { id: 'h1', at: ago(19), actor: { kind: 'ai' }, type: 'created', text: 'Created from WhatsApp report with photo by Maria Gheorghe' },
        { id: 'h2', at: ago(19), actor: { kind: 'ai' }, type: 'assigned', text: 'Assigned to Bogdan Ciobanu (Gates)' },
        { id: 'h3', at: ago(15), actor: { kind: 'person', id: 'u-bogdan' }, type: 'acknowledged', text: 'Acknowledged: opening lane 6 manually' },
      ],
      attachments: [{ id: 'a1', kind: 'image', label: `Queue photo, ${N('p-gate-main')}` }],
      ai: { summary: 'Entry throughput down ~35%. Scanner reboots may be network-related; worth checking alongside Tech.', confidence: 0.64, reasoning: ['Photo shows queue past second fence line', 'Scanner reboots often follow Wi-Fi drops'], probableCause: `Unstable Wi-Fi at ${N('p-gate-main')}`, suggestedActions: [`Ask Tech to check the ${N('p-gate-main')} access point`], overridden: [] },
    }),
    inc({
      id: 'i-2038', code: 'INC-2038', title: `${N('p-toilets-camp')} out of paper and soap`, categoryId: 'c-sanitation', priority: 'low', status: 'assigned',
      pointId: 'p-toilets-camp', zoneId: 'z-camping', departmentId: 'd-fac', assigneeId: 'u-george', reporterIds: ['u-maria'], createdAt: ago(12), updatedAt: ago(12),
      description: 'Block 2 out of supplies, attendees complaining.',
      history: [
        { id: 'h1', at: ago(12), actor: { kind: 'ai' }, type: 'created', text: 'Created from WhatsApp report' },
        { id: 'h2', at: ago(12), actor: { kind: 'ai' }, type: 'assigned', text: 'Assigned to George Avram (Sanitation Lead)' },
      ],
      ai: { summary: 'Supply run needed. Same block reported yesterday at a similar time.', confidence: 0.81, reasoning: [`Matched “toaletele de la camping” → ${N('p-toilets-camp')}`], suggestedActions: ['Schedule supply check every 2 h for this block'], overridden: [] },
    }),
    inc({
      id: 'i-2039', code: 'INC-2039', title: `${N('p-forest-stage')} monitor wedge crackling`, categoryId: 'c-stage', priority: 'medium', status: 'new',
      pointId: 'p-forest-stage', zoneId: 'z-forest', departmentId: 'd-prod', reporterIds: ['u-ana'], createdAt: ago(4), updatedAt: ago(4),
      description: 'Wedge 3 crackling during soundcheck for 21:30 act.',
      history: [{ id: 'h1', at: ago(4), actor: { kind: 'ai' }, type: 'created', text: 'Created from WhatsApp report by Ana Lungu' }],
      ai: { summary: 'Likely cable or connector fault. Changeover at 21:30.', confidence: 0.72, reasoning: ['Audio fault before changeover'], suggestedActions: ['Assign Răzvan Moldovan with spare wedge'], overridden: [] },
    }),
  ]

  // ----- Projects & tasks -----
  const projects: Project[] = [
    { id: 'pr-main', name: `${N('z-main')} headliner readiness`, description: 'Everything needed for the 22:00 headliner set.', ownerId: 'u-ioana', departmentId: 'd-prod', deadline: inM(48), milestones: [
      { id: 'ms1', name: 'Rigging sign-off', dueAt: inM(-10), done: false },
      { id: 'ms2', name: 'Line check complete', dueAt: inM(20), done: false },
      { id: 'ms3', name: 'Barrier inspection', dueAt: inM(30), done: false },
    ], risks: ['Rigging sign-off is 10 min overdue', 'Barrier incident INC-2031 still open'] },
    { id: 'pr-cashless', name: 'Day 3 cashless top-up points', description: `Two additional top-up points at ${N('z-market')} and ${N('z-camping')}.`, ownerId: 'u-radu', departmentId: 'd-tech', deadline: now + 14 * HOUR, milestones: [
      { id: 'ms4', name: 'Hardware delivered', dueAt: now - 5 * HOUR, done: true },
      { id: 'ms5', name: 'Network drops installed', dueAt: now + 4 * HOUR, done: false },
      { id: 'ms6', name: 'Staff trained', dueAt: now + 12 * HOUR, done: false },
    ], risks: [] },
    { id: 'pr-heat', name: 'Heat plan Day 3', description: 'Extra shade and water ahead of the 33°C forecast.', ownerId: 'u-carmen', departmentId: 'd-med', deadline: now + 16 * HOUR, milestones: [
      { id: 'ms7', name: 'Water stations ordered', dueAt: now - 2 * HOUR, done: true },
      { id: 'ms8', name: 'Shade sails rigged', dueAt: now + 10 * HOUR, done: false },
    ], risks: [`Shade sails depend on Rigging, who are on ${N('z-main')} until 23:00`] },
    { id: 'pr-camp', name: 'Camping night cleaning rota', description: 'Night cleaning loops for camping blocks 1–4.', ownerId: 'u-sorin', departmentId: 'd-fac', deadline: now + 8 * HOUR, milestones: [
      { id: 'ms9', name: 'Rota published', dueAt: now - 1 * HOUR, done: true },
    ], risks: [] },
  ]

  const T = (o: Partial<Task> & Pick<Task, 'id' | 'code' | 'title' | 'departmentId' | 'status' | 'priority'>): Task => ({
    description: '', kind: 'prep', createdAt: ago(240), dependsOn: [], messageIds: [], ...o,
  })

  const tasks: Task[] = [
    T({ id: 'k-1', code: 'TSK-301', title: 'Rigging sign-off for headliner truss', projectId: 'pr-main', departmentId: 'd-prod', assigneeId: 'u-paul', status: 'in_progress', priority: 'high', dueAt: inM(-10), kind: 'ops' }),
    T({ id: 'k-2', code: 'TSK-302', title: 'Line check with headliner FOH engineer', projectId: 'pr-main', departmentId: 'd-prod', assigneeId: 'u-razvan', status: 'blocked', priority: 'high', dueAt: inM(20), dependsOn: ['k-1'], blockedReason: 'Waiting for rigging sign-off', kind: 'ops' }),
    T({ id: 'k-3', code: 'TSK-303', title: 'Replace missing barrier pins, front-left', projectId: 'pr-main', incidentId: 'i-2031', departmentId: 'd-prod', assigneeId: 'u-paul', status: 'assigned', priority: 'high', dueAt: inM(15), kind: 'ops', createdAt: ago(8) }),
    T({ id: 'k-4', code: 'TSK-304', title: 'Barrier inspection walk with Security', projectId: 'pr-main', departmentId: 'd-sec', assigneeId: 'u-cristi', status: 'pending', priority: 'medium', dueAt: inM(30), dependsOn: ['k-3'], kind: 'ops' }),
    T({ id: 'k-5', code: 'TSK-305', title: `Install network drops at ${N('z-market')}`, projectId: 'pr-cashless', departmentId: 'd-tech', assigneeId: 'u-larisa', status: 'acknowledged', priority: 'medium', dueAt: now + 4 * HOUR }),
    T({ id: 'k-6', code: 'TSK-306', title: `Install network drop at ${N('z-camping')}`, projectId: 'pr-cashless', departmentId: 'd-tech', assigneeId: 'u-larisa', status: 'pending', priority: 'medium', dueAt: now + 5 * HOUR, dependsOn: ['k-5'] }),
    T({ id: 'k-7', code: 'TSK-307', title: 'Train top-up staff (2 shifts)', projectId: 'pr-cashless', departmentId: 'd-fnb', assigneeId: 'u-teo', status: 'pending', priority: 'low', dueAt: now + 12 * HOUR, dependsOn: ['k-5', 'k-6'] }),
    T({ id: 'k-8', code: 'TSK-308', title: `Place 6 water stations along the ${N('z-hangar')} path`, projectId: 'pr-heat', departmentId: 'd-fac', assigneeId: 'u-george', status: 'done', priority: 'medium', completedAt: ago(120) }),
    T({ id: 'k-9', code: 'TSK-309', title: `Rig shade sails at ${N('z-food-a')}`, projectId: 'pr-heat', departmentId: 'd-prod', assigneeId: 'u-paul', status: 'pending', priority: 'medium', dueAt: now + 10 * HOUR, dependsOn: ['k-1'], blockedReason: undefined }),
    T({ id: 'k-10', code: 'TSK-310', title: 'Night cleaning loop, camping blocks 1–2', projectId: 'pr-camp', departmentId: 'd-fac', assigneeId: 'u-bianca', status: 'assigned', priority: 'low', dueAt: inM(90), kind: 'ops' }),
    T({ id: 'k-11', code: 'TSK-311', title: `Restock ice at ${N('p-bar-forest')}`, departmentId: 'd-fnb', assigneeId: 'u-alex', status: 'done', priority: 'medium', kind: 'ops', completedAt: ago(30), createdAt: ago(55) }),
    T({ id: 'k-12', code: 'TSK-312', title: `Swap spare radio batteries at ${N('p-gate-main')}`, departmentId: 'd-tech', assigneeId: 'u-cosmin', status: 'assigned', priority: 'low', kind: 'ops', createdAt: ago(35), dueAt: inM(-5) }),
  ]

  // ----- Messages -----
  const messages: Message[] = [
    { id: 'm-s1', at: ago(26), direction: 'in', personId: 'u-stefan', kind: 'text', text: 'Bariera din fata scenei mari, stanga, are 2 pini lipsa. Se misca cand impinge lumea', incidentId: 'i-2031', ai: { state: 'done', intent: 'report', note: 'Created INC-2031' } },
    { id: 'm-s2', at: ago(26), direction: 'out', personId: 'u-cristi', authorId: 'cortex', kind: 'text', text: `New HIGH incident INC-2031: barrier loose at ${N('p-main-stage')} front-left. Reply OK to confirm.`, incidentId: 'i-2031', delivery: 'read' },
    { id: 'm-s3', at: ago(24), direction: 'in', personId: 'u-cristi', kind: 'text', text: 'ok, on my way with 2 stewards', incidentId: 'i-2031', ai: { state: 'done', intent: 'ack', note: 'Acknowledged INC-2031' } },
    { id: 'm-s4', at: ago(19), direction: 'in', personId: 'u-maria', kind: 'image', text: `coada mare la ${N('p-gate-main')}, scannerele se tot restarteaza`, attachmentLabel: `Queue photo, ${N('p-gate-main')}`, incidentId: 'i-2036', ai: { state: 'done', intent: 'report', note: 'Created INC-2036' } },
    { id: 'm-s5', at: ago(15), direction: 'in', personId: 'u-bogdan', kind: 'voice', text: 'Voice message · 0:14', transcript: 'Am văzut, deschid manual banda 6, mai trimiteți doi oameni dacă se poate.', incidentId: 'i-2036', ai: { state: 'done', intent: 'ack', note: 'Acknowledged INC-2036, request for 2 more people flagged' }, needsHuman: true },
    { id: 'm-s6', at: ago(12), direction: 'in', personId: 'u-maria', kind: 'text', text: 'la toaletele de la camping nu mai e hartie nici sapun', incidentId: 'i-2038', ai: { state: 'done', intent: 'report', note: 'Created INC-2038' } },
    { id: 'm-s7', at: ago(12), direction: 'out', personId: 'u-george', authorId: 'cortex', kind: 'text', text: `New LOW incident INC-2038: ${N('p-toilets-camp')} out of paper and soap. Reply OK to confirm.`, incidentId: 'i-2038', delivery: 'delivered' },
    { id: 'm-s8', at: ago(8), direction: 'out', personId: 'u-paul', authorId: 'u-ioana', kind: 'text', text: 'Paul, please replace the 2 missing barrier pins front-left before the headliner. TSK-303.', taskId: 'k-3', delivery: 'delivered' },
    { id: 'm-s9', at: ago(6), direction: 'in', personId: 'u-luca', kind: 'text', text: `Hey, is the ${N('p-merch')} supposed to close at midnight or 1am tonight?`, ai: { state: 'done', intent: 'question', note: 'No procedure found, needs a human answer' }, needsHuman: true },
    { id: 'm-s10', at: ago(4), direction: 'in', personId: 'u-ana', kind: 'text', text: `Wedge 3 pe ${N('p-forest-stage')} crackle la soundcheck, avem nevoie de unul de rezerva pana la 21:30`, incidentId: 'i-2039', ai: { state: 'done', intent: 'report', note: 'Created INC-2039, waiting for assignment' } },
  ]
  incidents.find((i) => i.id === 'i-2031')!.messageIds = ['m-s1', 'm-s2', 'm-s3']
  incidents.find((i) => i.id === 'i-2036')!.messageIds = ['m-s4', 'm-s5']
  incidents.find((i) => i.id === 'i-2038')!.messageIds = ['m-s6', 'm-s7']
  incidents.find((i) => i.id === 'i-2039')!.messageIds = ['m-s10']
  tasks.find((t) => t.id === 'k-3')!.messageIds = ['m-s8']

  // ----- Insights -----
  const insights: Insight[] = [
    { id: 'ins-1', kind: 'dependency_risk', title: 'Headliner line check is blocked by an overdue rigging sign-off', body: 'TSK-302 cannot start until TSK-301 is signed off, which is 10 minutes overdue. Paul Ilie also holds TSK-303 (barrier pins) and TSK-309. If rigging slips past 21:40 the line check will not finish before doors.', confidence: 0.83, status: 'open', createdAt: ago(9),
      refs: [{ type: 'task', id: 'k-1' }, { type: 'task', id: 'k-2' }, { type: 'person', id: 'u-paul' }, { type: 'project', id: 'pr-main' }],
      evidence: ['TSK-301 due 10 min ago, status in progress', 'Paul Ilie has 3 open items', 'Line check needs ~25 min'],
      action: { label: 'Move barrier pins task to Tudor Enache', kind: 'reassign_incident', params: { taskId: 'k-3', personId: 'u-tudor' } } },
    { id: 'ins-2', kind: 'recurring', title: `Heat calls cluster around ${N('z-hangar')} after 20:00`, body: `Three heat-related medical calls today within 80 m of ${N('z-hangar')}, all between 19:40 and 21:00. ${N('z-hangar')} is at 95% capacity with no water point inside.`, confidence: 0.71, status: 'open', createdAt: ago(35),
      refs: [{ type: 'incident', id: 'i-2034' }, { type: 'zone', id: 'z-hangar' }],
      evidence: ['3 medical incidents in 24 h, same zone', `${N('z-hangar')} occupancy ${occ('z-hangar')}`],
      action: { label: `Create task: water point at ${N('z-hangar')} entrance`, kind: 'create_task', params: { title: `Set up water point at ${N('z-hangar')} entrance`, departmentId: 'd-fac', assigneeId: 'u-george', priority: 'high' } } },
    { id: 'ins-3', kind: 'unacknowledged', title: 'INC-2038 assignment not acknowledged', body: `George Avram received the assignment 12 minutes ago (delivered, not read). He is the only on-shift Sanitation lead in ${N('z-camping')}.`, confidence: 0.95, status: 'open', createdAt: ago(2),
      refs: [{ type: 'incident', id: 'i-2038' }, { type: 'person', id: 'u-george' }],
      evidence: ['Delivered 12 min ago, not read', 'SLA for low priority acknowledgement: 30 min'],
      action: { label: 'Send reminder to George', kind: 'nudge_person', params: { personId: 'u-george', incidentId: 'i-2038' } } },
    { id: 'ins-4', kind: 'correlation', title: `${N('p-gate-main')} scanner reboots may share a cause with Wi-Fi drops`, body: `Scanner reboots at ${N('p-gate-main')} started 2 minutes after a Wi-Fi drop logged on its access point. This is a hypothesis: no technician has confirmed it.`, confidence: 0.58, status: 'dismissed', createdAt: ago(18), decidedAt: ago(14), decidedBy: 'u-andrei',
      refs: [{ type: 'incident', id: 'i-2036' }], evidence: ['Timing overlap of 2 min'] },
  ]

  const activity: ActivityItem[] = [
    { id: 'a1', at: ago(41), actor: { kind: 'person', id: 'u-irina' }, text: `resolved INC-2034 heat exhaustion near ${N('z-hangar')}`, refs: [{ type: 'incident', id: 'i-2034' }], tone: 'ok' },
    { id: 'a2', at: ago(30), actor: { kind: 'person', id: 'u-alex' }, text: `completed TSK-311 restock ice at ${N('p-bar-forest')}`, refs: [{ type: 'task', id: 'k-11' }], tone: 'ok' },
    { id: 'a3', at: ago(26), actor: { kind: 'ai' }, text: 'created INC-2031 and assigned Cristian Barbu', refs: [{ type: 'incident', id: 'i-2031' }, { type: 'person', id: 'u-cristi' }], tone: 'high' },
    { id: 'a4', at: ago(19), actor: { kind: 'ai' }, text: `created INC-2036 from a photo report at ${N('p-gate-main')}`, refs: [{ type: 'incident', id: 'i-2036' }], tone: 'medium' },
    { id: 'a5', at: ago(14), actor: { kind: 'person', id: 'u-andrei' }, text: `dismissed a correlation hypothesis for ${N('p-gate-main')}`, refs: [{ type: 'insight', id: 'ins-4' }] },
    { id: 'a6', at: ago(8), actor: { kind: 'person', id: 'u-ioana' }, text: 'assigned TSK-303 barrier pins to Paul Ilie', refs: [{ type: 'task', id: 'k-3' }, { type: 'person', id: 'u-paul' }] },
    { id: 'a7', at: ago(4), actor: { kind: 'ai' }, text: `created INC-2039 at ${N('p-forest-stage')}, waiting for an assignee`, refs: [{ type: 'incident', id: 'i-2039' }], tone: 'medium' },
  ]

  // Site-specific operations knowledge (official sources where they exist).
  for (const d of departments) d.description = v.ops?.departmentNotes?.[d.id] ?? d.description
  // Knowledge that cites a published page ("(beach-please.ro/faq)") is public: the festival app may quote it.
  config.knowledge.unshift(...(v.ops?.knowledge ?? []).map(({ updatedDaysAgo, ...k }) => ({ ...k, updatedAt: now - updatedDaysAgo * DAY, public: /\((?:[a-z0-9-]+\.)+[a-z]{2,}[^)]*\)/i.test(k.summary) })))
  config.escalationRules.push(...(v.ops?.rules ?? []))

  // Authorised WhatsApp groups (every member consented) and Cortex's digest of the last two hours.
  const groups: GroupDigest[] = [
    {
      id: 'g-bars', name: 'Bars & Food crew', departmentId: 'd-fnb', members: 34, window: 'last 2 hours',
      summary: `Ice ran low at ${N('p-bar-main')} from about 19:30; a delivery is due before the headliner. Card terminals at ${N('p-fcb-pos')} dropped twice for about a minute, then came back.`,
      decisions: [{ text: `Move two bartenders from ${N('p-bar-forest')} to ${N('p-bar-main')} from 22:00.`, by: 'u-vlad', at: ago(34) }],
      todos: [
        { text: `Sign for the ice delivery at ${N('p-bar-main')}`, owner: 'u-alex' },
        { text: `Restock ice at ${N('p-bar-forest')}`, owner: 'u-alex', taskId: 'k-11' },
      ],
      questions: [{ text: `Who takes the empty ice crates back to the truck?`, askedBy: 'u-oana', at: ago(18) }],
      knowledge: [{ text: `Wristbands can also be topped up with cash at ${N('p-merch')}.`, saidBy: 'u-vlad' }],
      incidentIds: [],
    },
    {
      id: 'g-gates', name: 'Gates, all shifts', departmentId: 'd-sec', members: 52, window: 'last 2 hours',
      summary: `Lane 6 scanners have been slow since about 19:40 (INC-2036); lanes 1 to 3 are fine. Several fans asked about the parental consent form; three were turned away without the original.`,
      decisions: [{ text: 'Open lane 6 manually; check consent forms at the info point, not in the lane.', by: 'u-andrei', at: ago(22) }],
      todos: [{ text: `Print 50 blank consent forms for ${N('p-info')}`, owner: 'u-maria' }],
      questions: [{ text: 'Can a 15-year-old come in with a photo of the consent form instead of the original?', askedBy: 'u-maria', at: ago(9) }],
      knowledge: [],
      incidentIds: ['i-2036'],
    },
    {
      id: 'g-prod', name: 'Production, stages', departmentId: 'd-prod', members: 21, window: 'last 2 hours',
      summary: `A wedge on ${N('p-forest-stage')} crackled at the line check (INC-2039); a spare is coming from the FOH store. The loose barrier section at ${N('p-main-stage')} front-left was fixed.`,
      decisions: [{ text: 'Swap wedge 3 before the soundcheck; the soundcheck keeps its time.', by: 'u-ioana', at: ago(6) }],
      todos: [{ text: 'Bring the spare wedge from the FOH store', owner: 'u-paul' }],
      questions: [{ text: "Has anyone checked the headliner's extra LED content?", askedBy: 'u-razvan', at: ago(14) }],
      knowledge: [],
      incidentIds: ['i-2039'],
    },
  ]

  config.personas = DEFAULT_PERSONAS.map((x) => ({ ...x }))

  return { festival, zones, points, departments, teams, people, incidents, tasks, projects, messages, insights, activity, config, groups }
}
