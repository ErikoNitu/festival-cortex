// Impact-aware prioritisation (feature list §7), explained. An estimate of who an incident touches
// and how much, built only from what the console knows (zone occupancy, the kind of problem, the
// place, open time). Health and safety always come first; commercial impact never outranks them.
import type { Incident, Priority, Snapshot } from '../api'

export interface Impact {
  people: number
  peopleWhy: string
  groups: string[]
  safety: boolean
  money?: string
  /** What this can delay, when it can. */
  delays?: string
  suggested: Priority
  reasons: string[]
}

const ORDER: Priority[] = ['low', 'medium', 'high', 'critical']
const up = (p: Priority) => ORDER[Math.min(ORDER.length - 2, ORDER.indexOf(p) + 1)] // never to critical on commercial grounds

/** Share of the zone's crowd a kind of problem touches. */
const REACH: Record<string, [number, string]> = {
  'c-stage': [1, 'everyone watching this stage'],
  'c-power': [0.6, 'most of the zone, while the power is out'],
  'c-payments': [0.5, 'people buying food and drink in the affected areas'],
  'c-network': [0.3, 'people relying on the network here'],
  'c-crowd': [0.03, 'the crowd right around the spot'],
  'c-stock': [0.15, 'people queueing at these bars'],
  'c-access': [0.1, 'people waiting at the gate'],
  'c-sanitation': [0.1, 'people using these toilets'],
  'c-maintenance': [0.05, 'people near the problem'],
  'c-transport': [0, 'people waiting for transport'],
  'c-medical': [0, 'the person who needs help'],
}

export function impactOf(d: Snapshot, i: Incident, now = Date.now()): Impact {
  const zone = d.zones.find((z) => z.id === i.zoneId)
  const point = d.points.find((p) => p.id === i.pointId)
  const occ = zone?.occupancy ?? Math.round((zone?.capacity ?? 1000) * 0.5)
  const [share, why] = REACH[i.categoryId] ?? [0.1, 'people nearby']
  let people = Math.round(occ * share)
  let peopleWhy = why
  if (i.categoryId === 'c-payments') {
    // A payments problem follows the network: every food and commercial zone it reaches.
    const areas = d.zones.filter((z) => z.kind === 'food' || z.kind === 'commercial')
    people = Math.round(areas.reduce((n, z) => n + (z.occupancy ?? (z.capacity ?? 800) * 0.5), 0) * share)
    peopleWhy = `${why} (${areas.map((z) => z.name).join(', ')})`
  }
  if (i.categoryId === 'c-medical') people = 1
  if (i.categoryId === 'c-transport') people = 300
  const reports = i.reporterIds.length + (i.publicReports?.length ?? 0)
  if (reports > 1) people = Math.max(people, reports * 40)

  const safety = i.categoryId === 'c-medical' || i.categoryId === 'c-crowd' || (i.categoryId === 'c-power' && zone?.kind === 'stage')
  const groups = ['Fans']
  const atStage = point?.kind === 'stage' || i.categoryId === 'c-stage'
  if (atStage) groups.push('Artists')
  if (['c-payments', 'c-power', 'c-network', 'c-stock'].includes(i.categoryId) && (zone?.kind === 'food' || zone?.kind === 'commercial' || i.categoryId === 'c-payments')) groups.push('Partners')
  if (i.categoryId === 'c-crowd' || i.categoryId === 'c-medical' || i.categoryId === 'c-transport') groups.push('Parents')
  if (i.categoryId === 'c-access' && point?.id === 'p-gate-camp') groups.push('Suppliers')
  if ((i.publicReports ?? []).some((r) => r.role === 'parent') && !groups.includes('Parents')) groups.push('Parents')

  const openMin = Math.max(1, Math.round(((i.resolvedAt ?? now) - i.createdAt) / 60_000))
  const money = i.categoryId === 'c-payments' ? `about €${Math.round(people * 0.25).toLocaleString('en-GB')} in lost sales a minute, ${openMin} min so far` : i.categoryId === 'c-stock' ? `some lost sales at these bars` : undefined
  const delays = atStage && i.categoryId === 'c-stage' ? 'the next set on this stage may start late' : undefined

  // The priority impact suggests, and the reasons, safety first.
  const reasons: string[] = []
  let suggested: Priority
  if (safety) {
    suggested = i.categoryId === 'c-medical' ? 'critical' : 'high'
    reasons.push('Health and safety: always ahead of anything commercial.')
  } else {
    suggested = people >= 2000 ? 'high' : people >= 400 ? 'medium' : 'low'
    reasons.push(`About ${people.toLocaleString('en-GB')} people affected.`)
    if (groups.includes('Artists') || groups.includes('Partners')) {
      const bumped = up(suggested)
      if (bumped !== suggested) reasons.push(`${groups.filter((g) => g === 'Artists' || g === 'Partners').join(' and ')} affected: one step up (never to critical on that alone).`)
      suggested = bumped
    }
    if (delays) reasons.push(`Time-sensitive: ${delays}.`)
    if (money) reasons.push(`Money: ${money}.`)
  }
  return { people, peopleWhy, groups, safety, money, delays, suggested, reasons }
}
