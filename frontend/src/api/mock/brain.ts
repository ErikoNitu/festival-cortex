// A deterministic stand-in for the AI orchestration backend: classifies
// WhatsApp messages, finds locations, correlates reports and picks assignees.
import type { Category, Incident, Person, Point, Priority, Snapshot } from '../types'
import { OPEN_STATUSES, PRIORITIES } from '../types'

const CATEGORY_KEYWORDS: [string, string[]][] = [
  ['c-medical', ['lesin', 'leșin', 'ranit', 'rănit', 'medic', 'ambulan', 'sange', 'sânge', 'injur', 'faint', 'collaps', 'bleeding', 'unconscious']],
  ['c-payments', ['card', 'pos', 'terminal', 'plat', 'plăt', 'payment', 'contactless', 'cashless', 'top-up']],
  ['c-power', ['curent', 'power', 'generator', 'electric', 'siguran', 'blackout']],
  ['c-network', ['wifi', 'wi-fi', 'internet', 'retea', 'rețea', 'network', 'semnal']],
  ['c-crowd', ['barier', 'barrier', 'imbulz', 'îmbulz', 'crowd', 'bataie', 'bătaie', 'fight', 'aglomer']],
  ['c-access', ['poarta', 'poartă', 'gate', 'coada', 'coadă', 'queue', 'scanner', 'bilet', 'ticket', 'bratar', 'brățar']],
  ['c-stage', ['monitor', 'sunet', 'sound', 'scena', 'scenă', 'microfon', 'wedge', 'lumini', 'lights', 'stage', 'rigging']],
  ['c-stock', ['gheata', 'gheață', 'ice', 'bere', 'beer', 'stoc', 'stock', 'pahare', 'cups']],
  ['c-sanitation', ['toalet', 'toilet', 'hartie', 'hârtie', 'sapun', 'săpun', 'wc', 'gunoi', 'trash', 'waste']],
]

const POINT_ALIASES: Record<string, string[]> = {
  'p-fcb-pos': ['food court b', 'foodcourt b', 'fcb', 'zona b'],
  'p-fca-pos': ['food court a', 'foodcourt a', 'fca', 'zona a'],
  'p-merch': ['merch'],
  'p-main-stage': ['scena mare', 'scena principal', 'main stage'],
  'p-forest-stage': ['forest'],
  'p-hangar-stage': ['hangar'],
  'p-gate-main': ['poarta a', 'gate a'],
  'p-gate-camp': ['poarta b', 'gate b'],
  'p-gate-east': ['poarta c', 'gate c'],
  'p-toilets-camp': ['toaletele de la camping', 'toilets camping'],
  'p-toilets-c': ['toalete central', 'toilets central'],
  'p-bar-main': ['main bar', 'barul mare'],
  'p-bar-forest': ['forest bar'],
  'p-info': ['info point', 'info'],
  'p-netcore': ['hub', 'network hub'],
}

const URGENT = ['urgent', 'repede', 'asap', 'nimic nu merge', 'nothing works', 'toate', 'all of them', 'panic']

export function normalize(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

export function classify(text: string, categories: Category[]): { category: Category; confidence: number; matched: string[] } {
  const t = normalize(text)
  for (const [id, words] of CATEGORY_KEYWORDS) {
    const matched = words.filter((w) => t.includes(normalize(w)))
    const category = categories.find((c) => c.id === id)
    if (matched.length && category) return { category, confidence: Math.min(0.97, 0.7 + matched.length * 0.08), matched }
  }
  return { category: categories.find((c) => c.id === 'c-maintenance') ?? categories[0], confidence: 0.45, matched: [] }
}

export function locate(text: string, reporter: Person | undefined, points: Point[]): { point?: Point; zoneId: string; confidence: number; via: string } {
  const t = normalize(text)
  for (const [pid, aliases] of Object.entries(POINT_ALIASES)) {
    const hit = aliases.find((a) => t.includes(normalize(a)))
    const point = points.find((p) => p.id === pid)
    if (hit && point) return { point, zoneId: point.zoneId, confidence: 0.9, via: `mentioned “${hit}”` }
  }
  const fallback = points.find((p) => p.zoneId === reporter?.zoneId)
  return { point: fallback, zoneId: reporter?.zoneId ?? points[0].zoneId, confidence: 0.55, via: `reporter's last known zone` }
}

export function prioritize(text: string, category: Category): Priority {
  const t = normalize(text)
  const base = PRIORITIES.indexOf(category.defaultPriority)
  return URGENT.some((u) => t.includes(u)) ? PRIORITIES[Math.max(0, base - 1)] : category.defaultPriority
}

export function raise(p: Priority): Priority {
  return PRIORITIES[Math.max(0, PRIORITIES.indexOf(p) - 1)]
}

export function openLoad(db: Snapshot, personId: string) {
  return (
    db.incidents.filter((i) => i.assigneeId === personId && OPEN_STATUSES.includes(i.status)).length +
    db.tasks.filter((t) => t.assigneeId === personId && t.status !== 'done').length
  )
}

/** Pick an assignee: on-shift people of the category's department, preferring
 * the team covering the zone, then the lowest workload. */
export function pickAssignee(db: Snapshot, departmentId: string, zoneId: string): { person?: Person; why: string } {
  const candidates = db.people.filter((p) => p.departmentId === departmentId && p.availability === 'on_shift' && (p.role === 'lead' || p.role === 'employee'))
  if (!candidates.length) {
    const head = db.people.find((p) => p.id === db.departments.find((d) => d.id === departmentId)?.leadId)
    return { person: head, why: 'No team member on shift, routed to department head' }
  }
  const zoneTeams = db.teams.filter((t) => t.departmentId === departmentId && t.zoneIds.includes(zoneId)).map((t) => t.id)
  const scored = candidates
    .map((p) => ({ p, load: openLoad(db, p.id), team: p.teamId && zoneTeams.includes(p.teamId) ? 0 : 1, here: p.zoneId === zoneId ? 0 : 1 }))
    .sort((a, b) => a.team - b.team || a.here - b.here || a.load - b.load)
  const best = scored[0]
  const team = db.teams.find((t) => t.id === best.p.teamId)
  const parts = [team && zoneTeams.includes(team.id) ? `${team.name} covers this zone` : 'nearest available team', `${best.load} open items`]
  if (best.here === 0) parts.push('already in the zone')
  return { person: best.p, why: parts.join(', ') }
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

const FAMILY: Record<string, string> = { 'c-payments': 'net', 'c-network': 'net', 'c-access': 'access' }

/** Open incidents that probably describe the same underlying problem. */
export function findCorrelated(db: Snapshot, categoryId: string, at: { x: number; y: number }, now: number, radius = 260): Incident[] {
  const fam = FAMILY[categoryId] ?? categoryId
  return db.incidents.filter(
    (i) =>
      OPEN_STATUSES.includes(i.status) &&
      (FAMILY[i.categoryId] ?? i.categoryId) === fam &&
      now - i.createdAt < 45 * 60_000 &&
      distance(i, at) < radius,
  )
}

export type Intent = 'report' | 'ack' | 'update' | 'resolve' | 'question' | 'other'

export function detectIntent(text: string, hasOpenAssignment: boolean): Intent {
  const t = normalize(text)
  if (/\b(rezolvat|fixed|resolved|merge din nou|merg din nou|merge acum|functioneaza|works again|back online|gata|done|am terminat)\b/.test(t)) return 'resolve'
  if (hasOpenAssignment && /^(ok|okay|da|am primit|on it|got it|confirm|merg|ma duc|on my way)/.test(t.trim())) return 'ack'
  if (hasOpenAssignment && /(am primit|on it|got it|on my way|ma duc|merg la)/.test(t)) return 'ack'
  if (t.includes('?')) return 'question'
  if (hasOpenAssignment && /(inca|still|mai dureaza|update|in lucru|working on)/.test(t)) return 'update'
  return 'report'
}

export function titleFor(categoryId: string, placeName: string, text: string) {
  const titles: Record<string, string> = {
    'c-payments': `Card payments failing at ${placeName}`,
    'c-network': `Network outage at ${placeName}`,
    'c-power': `Power problem at ${placeName}`,
    'c-medical': `Medical assistance needed at ${placeName}`,
    'c-crowd': `Crowd safety issue at ${placeName}`,
    'c-access': `Entry problem at ${placeName}`,
    'c-stage': `Stage equipment fault at ${placeName}`,
    'c-stock': `Stock running low at ${placeName}`,
    'c-sanitation': `Sanitation issue at ${placeName}`,
  }
  return titles[categoryId] ?? (text.length > 60 ? text.slice(0, 57) + '…' : text)
}
