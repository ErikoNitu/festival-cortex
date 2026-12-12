// The public guide behind the festival app's modules: the map's public layer with live service
// status, tonight's schedule with live changes, alerts, lost and found, and the published documents
// the modules quote. Everything here is what the festival would show anyone; live notes are worded
// for the public and derived from open incidents (never their internal details).
import type { AlertKind, AppAlert, AppGuide, AppHome, FoundItem, Guest, Incident, PublicService, SetSlot, Snapshot, Sticker } from '../types'
import { OPEN_STATUSES } from '../types'
import { tonight } from './guests'
import type { VenueKey } from './venues'

const MIN = 60_000

export interface GuestPrefs {
  following: string[]
  subscriptions: AppGuide['subscriptions']
}
export const defaultPrefs = (g: Guest): GuestPrefs => ({
  following: g.role === 'fan' ? ['Playboi Carti', 'Future'] : [],
  subscriptions: { safety: true, schedule: g.role !== 'parent', following: g.role === 'fan', service: g.role === 'fan', transport: true },
})

/** Acts by stage (main stage: before, the headliner, after). Beach, Please! names are from the 2026 line-up; times are samples. */
const LINEUP: Record<VenueKey, { main: string[]; second: string[]; third: string[] }> = {
  'beach-please': { main: ['Tyla', 'Don Toliver'], second: ['Che', 'Homixide Gang', 'Nemzzz', 'Luna Vega (fictional)'], third: ['Sheck Wes', 'Yeat', 'Quavo', 'Ski Mask the Slump God'] },
  nibiru: { main: ['Sea Glass (fictional)', 'Harbour Lights (fictional)'], second: ['Dune Radio (fictional)', 'Salt Club (fictional)', 'Tidal (fictional)', 'Luna Vega (fictional)'], third: ['Night Ferry (fictional)', 'Coral Unit (fictional)', 'Pier 9 (fictional)', 'Afterglow (fictional)'] },
  northline: { main: ['Paper Moons (fictional)', 'North Wind (fictional)'], second: ['Static Bloom (fictional)', 'Cold Coast (fictional)', 'Pine Lane (fictional)', 'Luna Vega (fictional)'], third: ['Low Orbit (fictional)', 'Field Notes (fictional)', 'Glass Hours (fictional)', 'Ember (fictional)'] },
}

const hash = (s: string) => {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0
  return Math.abs(h)
}

/** Public wording for what an open incident means to someone using the place. */
function publicNote(i: Incident): string | undefined {
  switch (i.categoryId) {
    case 'c-payments':
      return 'Cards are down here: pay with cash or top up at the Info point.'
    case 'c-sanitation':
      return 'Being restocked; the team is on it.'
    case 'c-access':
      return 'Long queue at the moment.'
    case 'c-stock':
      return 'Some drinks may be out; restocking.'
    case 'c-power':
      return 'Power problem; may be closed for a while.'
    default:
      return undefined
  }
}

export function buildGuide(db: Snapshot, venue: VenueKey, guest: Guest, now: number, prefs: GuestPrefs, found: FoundItem[]): AppGuide {
  const open = db.incidents.filter((i) => OPEN_STATUSES.includes(i.status))
  // Public layer: nothing technical or back-of-house.
  const services: PublicService[] = db.points
    .filter((p) => p.kind !== 'tech')
    .map((p) => {
      const issue = open.find((i) => i.pointId === p.id && publicNote(i))
      const queued = ['bar', 'food', 'water', 'toilets', 'entrance', 'merch', 'info'].includes(p.kind)
      const base = queued ? 1 + (hash(p.id + Math.floor(now / (10 * MIN))) % 9) : undefined
      return {
        placeId: p.id,
        name: p.name,
        kind: p.kind,
        x: p.x,
        y: p.y,
        zoneId: p.zoneId,
        open: !(issue && issue.categoryId === 'c-power'),
        queueMin: base !== undefined ? (issue?.categoryId === 'c-access' ? 25 : issue?.categoryId === 'c-payments' ? base + 10 : base) : undefined,
        note: issue ? publicNote(issue) : undefined,
        accessible: ['toilets', 'medical', 'info', 'entrance', 'water'].includes(p.kind),
      }
    })

  // Tonight: the main stage around the headliner the homes show; two more stages.
  const [head, next] = tonight(venue, db, now)
  const T = head.time
  const stages = db.points.filter((p) => p.kind === 'stage')
  const L = LINEUP[venue]
  const plan: { artist: string; stage?: string; start: number }[] = [
    { artist: L.main[0], stage: stages[0]?.id, start: T - 180 * MIN },
    { artist: L.main[1], stage: stages[0]?.id, start: T - 90 * MIN },
    { artist: head.name, stage: head.placeId, start: T },
    { artist: next.name, stage: next.placeId, start: next.time },
    { artist: L.second[0], stage: stages[1]?.id, start: T - 150 * MIN },
    { artist: L.second[1], stage: stages[1]?.id, start: T - 60 * MIN },
    { artist: L.second[2], stage: stages[1]?.id, start: T + 20 * MIN },
    { artist: L.second[3], stage: stages[1]?.id, start: Math.ceil((now + 180 * MIN) / (5 * MIN)) * 5 * MIN },
    { artist: L.third[0], stage: stages[2]?.id, start: T - 120 * MIN },
    { artist: L.third[1], stage: stages[2]?.id, start: T - 30 * MIN },
    { artist: L.third[2], stage: stages[2]?.id, start: T + 60 * MIN },
    { artist: L.third[3], stage: stages[2]?.id, start: T + 150 * MIN },
  ]
  // A live change: an open stage problem delays the next set on that stage.
  const stageTrouble = open.find((i) => i.categoryId === 'c-stage' && i.pointId && stages.some((s) => s.id === i.pointId))
  const delayed = stageTrouble && plan.filter((p) => p.stage === stageTrouble.pointId && p.start > now).sort((a, b) => a.start - b.start)[0]
  const schedule: SetSlot[] = plan
    .filter((p) => p.stage)
    .map((p) => ({
      id: `set-${hash(p.artist + p.stage)}`,
      artist: p.artist,
      stageId: p.stage!,
      start: p === delayed ? p.start + 15 * MIN : p.start,
      end: (p === delayed ? p.start + 15 * MIN : p.start) + 70 * MIN,
      change: p === delayed ? { text: 'Starts 15 minutes late (a stage fix)', minutes: 15 } : undefined,
      following: prefs.following.includes(p.artist),
    }))
    .sort((a, b) => a.start - b.start)

  // Alerts, newest first; a parent gets safety and transport only.
  const alerts: AppAlert[] = []
  const hasBeach = db.zones.some((z) => z.kind === 'service' && /beach|plaj/i.test(z.name))
  if (hasBeach) alerts.push({ id: 'al-swim', kind: 'safety', text: 'The beach is closed for swimming after 22:00.', source: 'Coast Guard', at: now - 16 * MIN })
  else alerts.push({ id: 'al-heat', kind: 'safety', text: 'Heat warning until 19:00. Drink water every hour; it is free at the water points.', source: 'Festival medical team', at: now - 30 * MIN })
  if (delayed) alerts.push({ id: 'al-delay', kind: 'schedule', text: `${delayed.artist} starts 15 minutes late on ${db.points.find((p) => p.id === delayed.stage)?.name}.`, source: 'Festival production', at: now - 3 * MIN })
  for (const s of services.filter((x) => x.note && x.kind !== 'toilets')) alerts.push({ id: `al-${s.placeId}`, kind: 'service', text: `${s.name}: ${s.note}`, source: 'Festival operations', at: now - 5 * MIN })
  alerts.push({ id: 'al-bus', kind: 'transport', text: 'Buses back to the coast run hourly from 00:00 until 03:00, then as often as needed until 06:00.', source: 'beach-please.ro/buses', at: now - 120 * MIN })
  const mine = alerts.filter((a) => (guest.role === 'parent' ? a.kind === 'safety' || a.kind === 'transport' : true)).sort((a, b) => b.at - a.at)

  const doc = (id: string) => db.config.knowledge.find((k) => k.id === id && k.public)
  const docs = ['kb-access', 'kb-tickets', 'kb-buses', 'kb-otp', 'kb-cashless']
    .map(doc)
    .filter((k): k is NonNullable<typeof k> => !!k)
    .map((k) => {
      const cite = k.summary.match(/\(((?:[a-z0-9-]+\.)+[a-z]{2,}[^)]*)\)\s*$/i)?.[1] ?? 'Official information'
      const text = k.summary
        .replace(/\s*\((?:[a-z0-9-]+\.)+[a-z]{2,}[^)]*\)\s*$/i, '')
        .split(/(?<=[.!?])\s+/)
        .filter((x) => !/^(not published|confirm with|internal)/i.test(x))
        .join(' ')
      return { id: k.id, title: k.title, text, source: cite }
    })

  const stage = db.points.find((p) => p.id === 'p-main-stage')
  return {
    zones: db.zones.map((z) => ({ id: z.id, name: z.name, kind: z.kind, polygon: z.polygon, capacity: z.capacity, occupancy: z.occupancy })),
    paths: db.festival.grounds.paths,
    services,
    schedule,
    alerts: mine,
    found,
    subscriptions: prefs.subscriptions,
    docs,
    childTrail:
      guest.role === 'parent'
        ? [
            { placeId: stage?.id ?? db.points[0].id, at: now - 4 * MIN },
            { placeId: 'p-fca-pos', at: now - 38 * MIN },
            { placeId: 'p-gate-main', at: now - 71 * MIN },
          ]
        : undefined,
  }
}

/** Items handed in today (demo data). */
export const FOUND_SEED = (now: number, place: (id: string) => string): FoundItem[] => [
  { id: 'f-1', what: 'Black backpack with a festival patch', where: place('p-fca-pos'), at: now - 55 * MIN },
  { id: 'f-2', what: 'Phone in a blue case', where: place('p-bar-main'), at: now - 32 * MIN },
  { id: 'f-3', what: 'Keys with a bottle-opener keyring', where: place('p-toilets-c'), at: now - 18 * MIN },
  { id: 'f-4', what: 'Sunglasses, black frame', where: place('p-water'), at: now - 9 * MIN },
]

export const ALERT_KINDS: (AlertKind | 'following')[] = ['safety', 'schedule', 'following', 'service', 'transport']

/**
 * Suggestions for a fan, as stickers near the end of the stack: something playing now that they do
 * not follow yet, and the shortest queue for a drink nearby. Labelled as suggestions, never ads.
 */
export function addRecommendations(home: AppHome, guide: AppGuide, now: number): AppHome {
  if (home.guest.role !== 'fan') return home
  const here = home.places.find((p) => p.id === home.where.placeId)
  const recs: Sticker[] = []
  const playing = guide.schedule.find((s) => s.start <= now && s.end > now && !s.following)
  if (playing) {
    const stage = guide.services.find((x) => x.placeId === playing.stageId)
    recs.push({ id: `rec-play-${playing.id}`, label: 'Suggestion · playing now', title: playing.artist.replace(' (fictional)', ''), time: playing.start, body: `${stage?.name ?? ''}, until ${new Date(playing.end).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Fans of the artists you follow go too.`, placeId: playing.stageId, ink: 'white' })
  }
  const drinks = guide.services.filter((s) => (s.kind === 'bar' || s.kind === 'food') && s.open && !s.note && s.queueMin !== undefined)
  const dist = (s: PublicService) => (here ? Math.hypot(s.x - here.x, s.y - here.y) / 70 : 0)
  const best = drinks.sort((a, b) => a.queueMin! + dist(a) - (b.queueMin! + dist(b)))[0]
  if (best) recs.push({ id: `rec-queue-${best.placeId}`, label: 'Suggestion · shortest wait for a drink', title: best.name, body: `Queue about ${best.queueMin} min right now${here ? `, ${Math.max(1, Math.round(dist(best)))} min from you` : ''}.`, placeId: best.placeId, ink: 'white' })
  // Before "later tonight", which stays last.
  const later = home.stickers.findIndex((s) => s.id === 'st-later')
  home.stickers.splice(later < 0 ? home.stickers.length : later, 0, ...recs)
  return home
}
