// The sites the simulated backend can run. Zone and point IDs are stable
// "slots" (z-main, p-fcb-pos, ...) so the seed story works on every site;
// names, shapes and positions come from the site itself.
//
// Beach, Please! 2026 and NIBIRU share one site: the NIBIRU complex between
// Costinești and Tuzla, on the Black Sea. Shapes are traced from the official
// 2026 festival map (beach-please.ro/camping, festival-map-2026.webp), which
// has no labels: which building is which stage is our best reading of it.
import type { EscalationRule, Festival, KnowledgeDoc, Point, Zone } from '../types'

export type VenueKey = 'beach-please' | 'nibiru' | 'northline'

export interface Venue {
  key: VenueKey
  label: string
  sub: string
  festival: Omit<Festival, 'startsAt' | 'endsAt'> & { startedDaysAgo: number; endsInDays: number }
  zones: Zone[]
  points: Point[]
  /** Short spoken name of the network hub, as staff write it on WhatsApp ("hub-ul East"). */
  hubShort: string
  opsName: string
  /** Facts about how this site is run, from official sources where they exist. */
  ops?: VenueOps
}

export interface VenueOps {
  /** Replaces a department's description (by department id). */
  departmentNotes?: Record<string, string>
  knowledge?: (Omit<KnowledgeDoc, 'updatedAt'> & { updatedDaysAgo: number })[]
  rules?: EscalationRule[]
}

// Public authorities on site at the NIBIRU complex during Beach, Please! 2026
// (organisers' press release, Nine O'Clock, 7 July 2026). Contacts are not
// public: the ops team must fill in each liaison's number.
const AUTHORITY_RULES: EscalationRule[] = [
  { id: 'r-jandarmerie', name: 'Public order', when: 'Fight, crowd crush risk, or a Crowd & Safety incident raised to critical', then: 'Security head calls the Jandarmeria Tomis (Mobile Gendarmerie) liaison on site; Police for theft or assault', enabled: true },
  { id: 'r-isu', name: 'Fire, structure or mass casualty', when: 'Fire, smoke, structural damage, or 3+ casualties in one place', then: 'ISU liaison and Medical Coordinator at once, then the organizer on call', enabled: true },
  { id: 'r-coast', name: 'Sea and beach', when: 'Anyone in difficulty in the water, or a report from the Beach or Beach Gate', then: 'Beach lifeguards first, then the Coast Guard (Garda de Coastă)', enabled: true },
  { id: 'r-drugs', name: 'Drug detection', when: 'Drugs found at screening or on the grounds', then: 'Hand over to Police; DIICOT is informed through the Police liaison', enabled: true },
]


export const VENUES: { key: VenueKey; label: string; sub: string }[] = [
  { key: 'beach-please', label: 'Beach, Please! 2026', sub: 'NIBIRU, Costinești · 8–12 July' },
  { key: 'nibiru', label: 'NIBIRU season 2026', sub: 'Resort, 16 July – 30 August' },
  { key: 'northline', label: 'Northline (fictional)', sub: 'The original demo grounds' },
]

export const DEFAULT_VENUE: VenueKey = 'beach-please'

// ---------- NIBIRU site, shared by Beach, Please! and the resort season ----------

/** Map image pixels (800×600 render of the official map) to ground units. */
const S = (x: number, y: number): [number, number] => [Math.round((x - 100) * 1.55), Math.round(y * 1.55)]
const poly = (...pts: [number, number][]) => pts.map(([x, y]) => S(x, y))
const at = (x: number, y: number) => {
  const [X, Y] = S(x, y)
  return { x: X, y: Y }
}

const NIBIRU_GROUNDS = {
  width: 1030,
  height: 870,
  paths: [
    // DN39 access road along the car park, then the avenue that rings the site to the beach
    [S(112, 98), S(340, 160), S(395, 150), S(500, 190), S(600, 250), S(700, 312)],
    // diagonal promenade from the main entrance to the beach gate
    [S(362, 170), S(400, 240), S(430, 300), S(480, 360), S(545, 412), S(580, 530)],
    // railway (Costinești station is a short walk north-west)
    [S(378, 64), S(330, 170), S(290, 300), S(232, 448)],
    // path around the great lawn
    [S(390, 265), S(450, 300), S(455, 372), S(400, 422)],
    // beach walk
    [S(665, 315), S(640, 420), S(590, 520)],
  ] as [number, number][][],
}

type ZoneSlot = 'z-main' | 'z-forest' | 'z-hangar' | 'z-food-a' | 'z-food-b' | 'z-market' | 'z-camping' | 'z-backstage' | 'z-entrance' | 'z-parking' | 'z-beach' | 'z-vip'

const NIBIRU_SHAPES: Record<ZoneSlot, [number, number][]> = {
  'z-parking': poly([130, 8], [372, 72], [340, 140], [112, 98]),
  'z-entrance': poly([336, 142], [396, 150], [392, 192], [338, 202]),
  'z-camping': poly([398, 96], [560, 140], [546, 200], [470, 186], [398, 150]),
  'z-market': poly([405, 182], [476, 186], [478, 236], [410, 240]),
  'z-vip': poly([296, 288], [348, 298], [338, 356], [292, 346]),
  'z-main': poly([302, 372], [356, 352], [390, 268], [448, 300], [452, 372], [396, 428], [302, 434]),
  'z-backstage': poly([252, 380], [298, 374], [298, 440], [240, 444]),
  'z-food-a': poly([456, 302], [486, 292], [496, 396], [462, 406]),
  'z-food-b': poly([492, 246], [586, 256], [610, 322], [572, 386], [502, 392]),
  'z-hangar': poly([490, 420], [556, 414], [566, 500], [496, 508]),
  'z-forest': poly([610, 286], [664, 306], [654, 360], [606, 346]),
  'z-beach': poly([652, 402], [698, 414], [662, 502], [602, 534], [586, 508], [630, 444]),
}

const NIBIRU_POINTS: Record<string, [number, number, ZoneSlot]> = {
  'p-main-stage': [335, 405, 'z-main'],
  'p-main-foh': [395, 352, 'z-main'],
  'p-forest-stage': [636, 322, 'z-forest'],
  'p-hangar-stage': [526, 462, 'z-hangar'],
  'p-gate-main': [362, 160, 'z-entrance'],
  'p-gate-east': [582, 538, 'z-beach'],
  'p-gate-camp': [422, 150, 'z-camping'],
  'p-medical-1': [333, 266, 'z-main'],
  'p-medical-2': [470, 442, 'z-hangar'],
  'p-security-hq': [348, 186, 'z-entrance'],
  'p-security-n': [420, 318, 'z-main'],
  'p-bar-main': [378, 384, 'z-main'],
  'p-bar-forest': [650, 352, 'z-forest'],
  'p-fca-pos': [472, 352, 'z-food-a'],
  'p-fcb-pos': [546, 322, 'z-food-b'],
  'p-merch': [442, 226, 'z-market'],
  'p-toilets-c': [560, 372, 'z-food-b'],
  'p-toilets-camp': [500, 166, 'z-camping'],
  'p-info': [382, 176, 'z-entrance'],
  'p-water': [522, 400, 'z-food-b'],
  'p-netcore': [508, 384, 'z-food-b'],
  'p-production': [268, 412, 'z-backstage'],
  'p-center-stage': [536, 356, 'z-food-b'],
}

function nibiruSite(
  zoneMeta: Partial<Record<ZoneSlot, Omit<Zone, 'id' | 'polygon'>>>,
  pointMeta: Record<string, Omit<Point, 'id' | 'x' | 'y' | 'zoneId'>>,
): { zones: Zone[]; points: Point[] } {
  const zones = (Object.keys(zoneMeta) as ZoneSlot[]).map((id) => ({ id, polygon: NIBIRU_SHAPES[id], ...zoneMeta[id]! }))
  const points = Object.entries(pointMeta).map(([id, meta]) => {
    const [x, y, zoneId] = NIBIRU_POINTS[id]
    return { id, zoneId, ...at(x, y), ...meta }
  })
  return { zones, points }
}

// ---------- Beach, Please! 2026 ----------

const beachPlease: Venue = {
  key: 'beach-please',
  label: 'Beach, Please! 2026',
  sub: 'NIBIRU, Costinești · 8–12 July',
  hubShort: 'Promenada',
  opsName: 'Beach, Please! Ops',
  ops: {
    departmentNotes: {
      'd-sec': 'Gates, screening, crowd, perimeter, festival buses. 2026: about 1,000 security staff, 150+ cameras, pyrotechnic and anti-terror screening at the entrances, detection dogs (organisers).',
      'd-med': 'Medical centre, mobile hospitals, ambulance liaison, heat and hydration. 2026: one permanent medical centre, two mobile hospitals, three private ambulances alongside the emergency services; free drinking water at hydration stations (organisers).',
      'd-tech': 'Power, network, cashless wristband top-ups and payment terminals, stage tech support.',
    },
    knowledge: [
      { id: 'kb-access', title: 'Entry, age and ID rules', departmentId: 'd-sec', updatedDaysAgo: 9, summary: 'Under 14: no entry. Age 14: only with a parent or legal guardian who also has a ticket. Ages 15–17: alone only with the signed Parental Consent Declaration, in original, shown at wristband pickup. 18+: ticket and ID. ID = original ID card, passport or driving licence, and the name must match the ticket. (beach-please.ro/faq, 2027 wording)' },
      { id: 'kb-tickets', title: 'Named tickets and wristbands', departmentId: 'd-sec', updatedDaysAgo: 9, summary: 'Tickets are nominal and not transferable (name free within 7 days of purchase, then €15). Wristbands belong to one person: nobody enters on someone else’s. No unnamed invitations exist, so anyone selling one is a scam; official sales only at tickets.beach-please.ro. (beach-please.ro/faq)' },
      { id: 'kb-cashless', title: 'Cashless wristband', departmentId: 'd-tech', updatedDaysAgo: 9, summary: 'The festival is cashless: attendees top up the wristband online or on site, and unused balance can be refunded. VIP areas have dedicated credit points. Not published: provider, refund deadline, and the fallback when top-ups fail. Confirm with the organiser before using this procedure. (beach-please.ro/faq, /vip)' },
      { id: 'kb-buses', title: 'Festival buses', departmentId: 'd-sec', updatedDaysAgo: 9, summary: '100+ buses and minibuses with the Beach, Please! logo in the windshield, stopping only at official stops. To the festival: hourly 12:00–21:00 from Constanța railway station, hourly 14:00–20:00 from Mangalia railway station. Back: 00:00–06:00, hourly until 03:00, then as often as needed. Stops: Constanța, Agigea, Eforie Nord, Eforie Sud, Tuzla, 23 August, Mangalia, Saturn, Venus, Cap Aurora, Jupiter, Neptun 1–2, Olimp 1–2, ending at the Beach, Please! bus station. (beach-please.ro/buses, 2027 wording)' },
      { id: 'kb-otp', title: 'Otopeni airport shuttle', departmentId: 'd-sec', updatedDaysAgo: 9, summary: 'From Bucharest Otopeni (OTP) to the festival, 11 departures a day: 00:30, 02:00, 04:00, 07:30, 10:00, 12:00, 14:00, 15:00, 17:00, 19:00, 22:00. (beach-please.ro/buses, 2027 wording)' },
      { id: 'kb-camping', title: 'Camping', departmentId: 'd-fac', updatedDaysAgo: 9, summary: 'On the field next to the main entrance, about 200 m from the gates, across from the car park. Every guest needs a 5-day festival ticket and a Camping Pass. Camping Pass: 3×3 m plot, up to 4 people, shared showers and flush toilets, secure parking, 24/7 village security. Also pre-pitched tents, glamping, campervan pitches with power, water and waste water, cabins, container homes and tiny houses. (beach-please.ro/camping)' },
      { id: 'kb-lineup', title: 'Line-up 2026', departmentId: 'd-prod', updatedDaysAgo: 30, summary: 'Playboi Carti, Future, Don Toliver, Tyla, Yeat, Quavo, Ski Mask the Slump God, Nemzzz, Sheck Wes, Che, Homixide Gang. Stages, days and set times were published only in the official app. (beach-please.ro/previous-editions)' },
      { id: 'kb-help', title: 'Attendee support contact', updatedDaysAgo: 9, summary: 'Questions about tickets, accounts and refunds go to help@beach-please.ro. (beach-please.ro/faq)' },
    ],
    rules: AUTHORITY_RULES,
  },
  festival: {
    id: 'fest-beach-please-2026',
    name: 'Beach, Please!',
    edition: '2026',
    venue: 'NIBIRU, Costinești',
    timezone: 'Europe/Bucharest',
    startedDaysAgo: 2.2,
    endsInDays: 2,
    dayLabel: 'Day 3 of 5',
    // Organisers: 600,000+ over five days, peak 155,000 on site at once.
    attendance: 124_000,
    grounds: NIBIRU_GROUNDS,
  },
  ...nibiruSite(
    {
      // Capacities are planning estimates except NIBIRU Arena (declared ~30,000).
      'z-main': { name: 'Main Stage', kind: 'stage', capacity: 90_000, occupancy: 71_000 },
      'z-hangar': { name: 'NIBIRU Arena', kind: 'stage', capacity: 30_000, occupancy: 28_500 },
      'z-forest': { name: 'The Essence Stage', kind: 'stage', capacity: 15_000, occupancy: 9_800 },
      'z-vip': { name: 'VIP & Golden Circle', kind: 'commercial', capacity: 6_000, occupancy: 4_700 },
      'z-food-a': { name: 'Food Court', kind: 'food' },
      'z-food-b': { name: 'Promenade', kind: 'food' },
      'z-market': { name: 'Merch & Fun Park', kind: 'commercial' },
      'z-camping': { name: 'Camping', kind: 'camping', capacity: 12_000, occupancy: 10_400 },
      'z-backstage': { name: 'Backstage & Production', kind: 'backstage' },
      'z-entrance': { name: 'Main Entrance', kind: 'entrance' },
      'z-parking': { name: 'Car Park', kind: 'parking' },
      'z-beach': { name: 'Beach', kind: 'service' },
    },
    {
      'p-main-stage': { name: 'Main Stage', kind: 'stage', aliases: ['main stage', 'scena mare', 'scena principal'] },
      'p-main-foh': { name: 'Main Stage FOH', kind: 'tech', aliases: ['foh'] },
      'p-forest-stage': { name: 'The Essence Stage', kind: 'stage', aliases: ['essence'] },
      'p-hangar-stage': { name: 'NIBIRU Arena', kind: 'stage', aliases: ['arena'] },
      'p-gate-main': { name: 'Main Gate (Fast Lane)', kind: 'entrance', aliases: ['poarta principala', 'intrarea principala', 'fast lane', 'main gate'] },
      'p-gate-east': { name: 'Beach Gate', kind: 'entrance', aliases: ['poarta de la plaja', 'beach gate'] },
      'p-gate-camp': { name: 'Camping Gate', kind: 'entrance', aliases: ['poarta camping', 'camping gate'] },
      'p-medical-1': { name: 'Medical Centre', kind: 'medical', aliases: ['centrul medical', 'medical centre'] },
      'p-medical-2': { name: 'Mobile Hospital South', kind: 'medical', aliases: ['spitalul mobil', 'mobile hospital'] },
      'p-security-hq': { name: 'Security Control Room', kind: 'security', aliases: ['dispecerat', 'control room'] },
      'p-security-n': { name: 'Security Post Main Stage', kind: 'security' },
      'p-bar-main': { name: 'Main Stage Bar', kind: 'bar', aliases: ['barul de la main', 'main stage bar', 'main bar'] },
      'p-bar-forest': { name: 'Beach Bar', kind: 'bar', aliases: ['beach bar', 'barul de pe plaja'] },
      'p-fca-pos': { name: 'Food Court stalls', kind: 'food', aliases: ['food court', 'foodcourt'] },
      'p-fcb-pos': { name: 'Promenade stalls', kind: 'food', aliases: ['promenada', 'promenade'] },
      'p-merch': { name: 'Merch Store', kind: 'merch', aliases: ['merch'] },
      'p-toilets-c': { name: 'Toilets Promenade', kind: 'toilets', aliases: ['toaletele de la promenada', 'toilets promenade'] },
      'p-toilets-camp': { name: 'Toilets Camping', kind: 'toilets', aliases: ['toaletele de la camping', 'toilets camping'] },
      'p-info': { name: 'Info & Top-up Point', kind: 'info', aliases: ['info point', 'top-up', 'info'] },
      'p-water': { name: 'Hydration Station', kind: 'water', aliases: ['apa gratuita', 'hydration'] },
      'p-netcore': { name: 'Network Hub Promenade', kind: 'tech', aliases: ['hub', 'network hub'] },
      'p-production': { name: 'Production Office', kind: 'tech' },
    },
  ),
}

// ---------- NIBIRU resort season ----------

const nibiru: Venue = {
  key: 'nibiru',
  label: 'NIBIRU season 2026',
  sub: 'Resort, 16 July – 30 August',
  hubShort: 'Promenada',
  opsName: 'NIBIRU Ops',
  ops: {
    // NIBIRU has no official website we could find; these come from the
    // developers' statements as reported (Wikipedia, Nine O'Clock).
    knowledge: [
      { id: 'kb-nibiru', title: 'NIBIRU season 2026', updatedDaysAgo: 24, summary: 'Open daily 16 July – 30 August 2026. NIBIRU Promenade: 30+ restaurants, cafés and shops, NIBIRU Center Stage with daily shows, play and sports areas. NIBIRU Arena: about 30,000. Beer Garden with URSUS: about 1,000 seats. Also The Fool comedy club, Hype Play family zone (about 5,000 m²), Amusement Park and Planet Museum. (developers, via Wikipedia)' },
      { id: 'kb-nibiru-events', title: 'Season events 2026', departmentId: 'd-prod', updatedDaysAgo: 24, summary: 'Galaxia 17–19 Jul, Nebula X 23–26 Jul, K-Pop Days 1–2 Aug, Rock Days 7–8 Aug, Porc Fest 22–23 Aug, Retrograde 28–30 Aug. (via Wikipedia)' },
    ],
    rules: AUTHORITY_RULES,
  },
  festival: {
    id: 'fest-nibiru-2026',
    name: 'NIBIRU',
    edition: 'Season 2026',
    venue: 'NIBIRU, Costinești',
    timezone: 'Europe/Bucharest',
    startedDaysAgo: 23.2,
    endsInDays: 22,
    dayLabel: 'Day 24 of 46',
    attendance: 38_000,
    grounds: NIBIRU_GROUNDS,
  },
  ...nibiruSite(
    {
      'z-hangar': { name: 'NIBIRU Arena', kind: 'stage', capacity: 30_000, occupancy: 28_500 },
      'z-main': { name: 'Festival Field', kind: 'stage', capacity: 40_000, occupancy: 6_200 },
      'z-forest': { name: 'Beach Stage', kind: 'stage', capacity: 5_000, occupancy: 3_100 },
      'z-food-b': { name: 'NIBIRU Promenade', kind: 'food', capacity: 20_000, occupancy: 14_300 },
      'z-food-a': { name: 'Beer Garden', kind: 'food', capacity: 1_000, occupancy: 870 },
      'z-market': { name: 'Amusement Park', kind: 'commercial', capacity: 4_000, occupancy: 2_900 },
      'z-camping': { name: 'Camping & Glamping', kind: 'camping', capacity: 6_000, occupancy: 4_100 },
      'z-backstage': { name: 'Production Yard', kind: 'backstage' },
      'z-entrance': { name: 'Main Entrance', kind: 'entrance' },
      'z-parking': { name: 'Car Park', kind: 'parking' },
      'z-beach': { name: 'Beach', kind: 'service' },
    },
    {
      'p-hangar-stage': { name: 'NIBIRU Arena', kind: 'stage', aliases: ['arena'] },
      'p-center-stage': { name: 'NIBIRU Center Stage', kind: 'stage', aliases: ['center stage', 'scena din centru'] },
      'p-main-stage': { name: 'Festival Field Stage', kind: 'stage', aliases: ['festival field', 'scena mare'] },
      'p-main-foh': { name: 'Festival Field FOH', kind: 'tech', aliases: ['foh'] },
      'p-forest-stage': { name: 'Beach Stage', kind: 'stage', aliases: ['beach stage', 'scena de pe plaja'] },
      'p-gate-main': { name: 'Main Gate', kind: 'entrance', aliases: ['poarta principala', 'intrarea principala', 'main gate'] },
      'p-gate-east': { name: 'Beach Gate', kind: 'entrance', aliases: ['poarta de la plaja', 'beach gate'] },
      'p-gate-camp': { name: 'Camping Gate', kind: 'entrance', aliases: ['poarta camping', 'camping gate'] },
      'p-medical-1': { name: 'Medical Centre', kind: 'medical', aliases: ['centrul medical', 'medical centre'] },
      'p-medical-2': { name: 'First Aid Arena', kind: 'medical', aliases: ['prim ajutor', 'first aid'] },
      'p-security-hq': { name: 'Security Control Room', kind: 'security', aliases: ['dispecerat', 'control room'] },
      'p-security-n': { name: 'Security Post Lawn', kind: 'security' },
      'p-bar-main': { name: 'Festival Field Bar', kind: 'bar', aliases: ['festival field bar'] },
      'p-bar-forest': { name: 'Beach Bar', kind: 'bar', aliases: ['beach bar', 'barul de pe plaja'] },
      'p-fca-pos': { name: 'Beer Garden bar', kind: 'bar', aliases: ['beer garden', 'berarie', 'beraria'] },
      'p-fcb-pos': { name: 'Promenade restaurants', kind: 'food', aliases: ['promenada', 'promenade', 'restaurant'] },
      'p-merch': { name: 'Planet Museum shop', kind: 'merch', aliases: ['planet museum', 'magazin', 'shop'] },
      'p-toilets-c': { name: 'Toilets Promenade', kind: 'toilets', aliases: ['toaletele de la promenada', 'toilets promenade'] },
      'p-toilets-camp': { name: 'Toilets Camping', kind: 'toilets', aliases: ['toaletele de la camping', 'toilets camping'] },
      'p-info': { name: 'Info Point', kind: 'info', aliases: ['info point', 'info'] },
      'p-water': { name: 'Water Point', kind: 'water', aliases: ['punctul de apa', 'water point'] },
      'p-netcore': { name: 'Network Hub Promenade', kind: 'tech', aliases: ['hub', 'network hub'] },
      'p-production': { name: 'Production Office', kind: 'tech' },
    },
  ),
}

// ---------- Northline (the original fictional grounds) ----------

const northline: Venue = {
  key: 'northline',
  label: 'Northline (fictional)',
  sub: 'The original demo grounds',
  hubShort: 'East',
  opsName: 'Northline Ops',
  festival: {
    id: 'fest-northline',
    name: 'Northline Festival',
    edition: '2026',
    venue: 'Lakeside Fields',
    timezone: 'Europe/Bucharest',
    startedDaysAgo: 1.25,
    endsInDays: 2,
    dayLabel: 'Day 2',
    attendance: 18_420,
    grounds: {
      width: 1000,
      height: 640,
      paths: [
        [[90, 600], [180, 520], [330, 470], [500, 430], [660, 410], [820, 330], [900, 210]],
        [[330, 470], [300, 330], [260, 200]],
        [[500, 430], [520, 300], [560, 170]],
        [[660, 410], [760, 520], [860, 590]],
      ],
    },
  },
  zones: [
    { id: 'z-main', name: 'Main Stage Arena', kind: 'stage', polygon: [[120, 60], [400, 50], [430, 260], [150, 290]], capacity: 12000, occupancy: 9100 },
    { id: 'z-forest', name: 'Forest Stage', kind: 'stage', polygon: [[700, 80], [930, 110], [920, 280], [720, 300]], capacity: 4000, occupancy: 2600 },
    { id: 'z-hangar', name: 'Hangar', kind: 'stage', polygon: [[470, 90], [640, 90], [640, 220], [470, 220]], capacity: 3000, occupancy: 2850 },
    { id: 'z-food-a', name: 'Food Court A', kind: 'food', polygon: [[340, 300], [470, 290], [480, 390], [350, 400]] },
    { id: 'z-food-b', name: 'Food Court B', kind: 'food', polygon: [[520, 260], [660, 250], [670, 360], [530, 370]] },
    { id: 'z-market', name: 'Makers Market', kind: 'commercial', polygon: [[400, 440], [600, 450], [590, 540], [410, 545]] },
    { id: 'z-camping', name: 'Camping', kind: 'camping', polygon: [[700, 420], [960, 380], [970, 610], [720, 620]] },
    { id: 'z-backstage', name: 'Backstage & Production', kind: 'backstage', polygon: [[30, 40], [115, 40], [140, 300], [30, 320]] },
    { id: 'z-entrance', name: 'Main Entrance', kind: 'entrance', polygon: [[30, 520], [200, 470], [230, 610], [40, 620]] },
    { id: 'z-parking', name: 'Parking P1', kind: 'parking', polygon: [[240, 560], [380, 560], [380, 630], [240, 630]] },
  ],
  points: [
    { id: 'p-main-stage', name: 'Main Stage', kind: 'stage', zoneId: 'z-main', x: 270, y: 110, aliases: ['scena mare', 'scena principal', 'main stage'] },
    { id: 'p-main-foh', name: 'Main Stage FOH', kind: 'tech', zoneId: 'z-main', x: 285, y: 215 },
    { id: 'p-forest-stage', name: 'Forest Stage', kind: 'stage', zoneId: 'z-forest', x: 820, y: 140, aliases: ['forest'] },
    { id: 'p-hangar-stage', name: 'Hangar Stage', kind: 'stage', zoneId: 'z-hangar', x: 555, y: 130, aliases: ['hangar'] },
    { id: 'p-gate-main', name: 'Gate A (Main)', kind: 'entrance', zoneId: 'z-entrance', x: 120, y: 560, aliases: ['poarta a', 'gate a'] },
    { id: 'p-gate-east', name: 'Gate C (East)', kind: 'entrance', zoneId: 'z-forest', x: 930, y: 210, aliases: ['poarta c', 'gate c'] },
    { id: 'p-gate-camp', name: 'Gate B (Camping)', kind: 'entrance', zoneId: 'z-camping', x: 860, y: 590, aliases: ['poarta b', 'gate b'] },
    { id: 'p-medical-1', name: 'Medical Tent 1', kind: 'medical', zoneId: 'z-food-a', x: 360, y: 370 },
    { id: 'p-medical-2', name: 'Medical Post East', kind: 'medical', zoneId: 'z-forest', x: 735, y: 270 },
    { id: 'p-security-hq', name: 'Security HQ', kind: 'security', zoneId: 'z-entrance', x: 185, y: 505 },
    { id: 'p-security-n', name: 'Security Post North', kind: 'security', zoneId: 'z-main', x: 410, y: 70 },
    { id: 'p-bar-main', name: 'Main Bar', kind: 'bar', zoneId: 'z-main', x: 170, y: 250, aliases: ['main bar', 'barul mare'] },
    { id: 'p-bar-forest', name: 'Forest Bar', kind: 'bar', zoneId: 'z-forest', x: 880, y: 255, aliases: ['forest bar'] },
    { id: 'p-fca-pos', name: 'Food Court A stalls', kind: 'food', zoneId: 'z-food-a', x: 420, y: 335, aliases: ['food court a', 'foodcourt a', 'fca', 'zona a'] },
    { id: 'p-fcb-pos', name: 'Food Court B stalls', kind: 'food', zoneId: 'z-food-b', x: 595, y: 305, aliases: ['food court b', 'foodcourt b', 'fcb', 'zona b'] },
    { id: 'p-merch', name: 'Merch Tent', kind: 'merch', zoneId: 'z-market', x: 500, y: 490, aliases: ['merch'] },
    { id: 'p-toilets-c', name: 'Toilets Central', kind: 'toilets', zoneId: 'z-market', x: 440, y: 520, aliases: ['toalete central', 'toilets central'] },
    { id: 'p-toilets-camp', name: 'Toilets Camping', kind: 'toilets', zoneId: 'z-camping', x: 800, y: 470, aliases: ['toaletele de la camping', 'toilets camping'] },
    { id: 'p-info', name: 'Info Point', kind: 'info', zoneId: 'z-entrance', x: 215, y: 545, aliases: ['info point', 'info'] },
    { id: 'p-water', name: 'Water Station', kind: 'water', zoneId: 'z-camping', x: 760, y: 540 },
    { id: 'p-netcore', name: 'Network Hub East', kind: 'tech', zoneId: 'z-food-b', x: 660, y: 345, aliases: ['hub', 'network hub'] },
    { id: 'p-production', name: 'Production Office', kind: 'tech', zoneId: 'z-backstage', x: 75, y: 160 },
  ],
}

const ALL: Record<VenueKey, Venue> = { 'beach-please': beachPlease, nibiru, northline }

export function getVenue(key: string | null | undefined): Venue {
  return ALL[(key as VenueKey) ?? DEFAULT_VENUE] ?? ALL[DEFAULT_VENUE]
}
