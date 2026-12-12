// The festival app's concierge: a deterministic stand-in for the AI concierge (RAG over the
// festival's published documents, tool calls into live data, actions, hand-over to a person).
// It decides what to answer and which actions to offer; mockApi carries the actions out.
//
// Order of precedence: safety first (always in the neutral official voice), then a problem to
// report, a place, a set time, the published information, a request for a person, and finally an
// honest "not yet" that offers a person.
import type { AppAnswer, AppHome, KnowledgeDoc, PublicPlace, Snapshot, Sticker } from '../types'
import { classify, locate, normalize } from './brain'
import { tonight, walk } from './guests'
import type { VenueKey } from './venues'

export type ConciergeAction =
  | { kind: 'report'; text: string; placeId: string }
  | { kind: 'alert'; team: 'medical' | 'security'; text: string; placeId: string }
  | { kind: 'handover'; text: string }

export interface ConciergeReply {
  answer: AppAnswer
  /** Actions offered on the answer, by id (the server keeps them until the person chooses). */
  pending: [string, ConciergeAction][]
}

type Voice = 'persona' | 'official'

const SAFETY: [team: 'medical' | 'security', words: string[]][] = [
  ['security', ['copil pierdut', 'copilul meu', 'am pierdut copilul', 'lost child', 'missing child', 'lost my child', 'lost my kid', 'find my child', 'reach my child', 'find my kid', 'nu-mi gasesc copilul', 'nu gasesc copilul']],
  ['security', ['bataie', 'se bat', 'fight', 'cutit', 'knife', 'agresi', 'assault', 'incendiu', 'foc', 'fire', 'fum', 'smoke']],
  ['medical', ['lesin', 'a lesinat', 'ranit', 'sange', 'nu respira', 'ambulant', 'infarct', 'convuls', 'inec', 'se ineaca', 'injured', 'bleeding', 'unconscious', 'fainted', 'not breathing', 'drown', 'overdose', 'supradoz']],
]
const HANDOVER = ['om ', 'un om', 'o persoana', 'operator', 'cineva real', 'human', 'a person', 'real person', 'someone real', 'talk to someone', 'vorbesc cu cineva']
const WHERE = ['unde', 'where', 'cum ajung', 'how do i get', 'nearest', 'cel mai apropiat', 'cea mai apropiata']
const WHEN = ['cand', 'what time', 'when', 'la ce ora', 'ce ora', 'program', 'schedule']

// A small bilingual thesaurus, so Romanian questions find the English documents.
const SYNONYMS: [string[], string[]][] = [
  [['autobuz', 'autobuze', 'bus', 'buses', 'microbuz', 'naveta', 'transport'], ['bus', 'buses', 'stops', 'railway']],
  [['aeroport', 'otopeni', 'airport', 'shuttle', 'avion'], ['otopeni', 'airport', 'shuttle']],
  [['bilet', 'bilete', 'ticket', 'tickets', 'transfer', 'nume', 'name'], ['tickets', 'nominal', 'name']],
  [['bratara', 'bratari', 'wristband', 'wristbands'], ['wristband', 'wristbands']],
  [['varsta', 'ani', 'minor', 'minori', 'copil', 'fiu', 'fiica', 'acord', 'parental', 'buletin', 'pasaport', 'id', 'age', 'year', 'years', 'old', 'teen', 'kid', 'son', 'daughter', 'child'], ['age', 'ages', 'parental', 'consent', 'id', 'under', 'alone']],
  [['camping', 'cort', 'corturi', 'tent', 'dus', 'shower'], ['camping', 'tents', 'showers', 'plot']],
  [['bani', 'plata', 'platesc', 'card', 'cashless', 'alimentez', 'incarc', 'top', 'refund', 'rambursare', 'sold'], ['cashless', 'top', 'refunded', 'balance']],
  [['line', 'lineup', 'artisti', 'cine canta', 'who plays'], ['line-up', 'lineup']],
]
const STOP = new Set(['si', 'sau', 'de', 'la', 'in', 'pe', 'cu', 'ce', 'e', 'este', 'sunt', 'un', 'o', 'the', 'a', 'an', 'is', 'are', 'to', 'of', 'and', 'or', 'for', 'i', 'my', 'me', 'do', 'can', 'pot', 'imi', 'mi', 'eu'])

const tokens = (s: string) => normalize(s).split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t))
const has = (t: string, words: string[]) => words.some((w) => t.includes(w))
/** A question asks; a report states. Reports are only offered for statements. */
const QUESTION = /^(cum|ce|cu ce|cand|unde|care|cine|exista|e voie|se poate|am voie|pot|how|what|which|when|where|who|is there|are there|can|do|does|may)\b/
export const isQuestion = (q: string) => q.trim().endsWith('?') || QUESTION.test(normalize(q.trim()))
export const isRomanian = (q: string) => /[ăâîșțşţ]/i.test(q) || /\b(unde|cand|cum|ce|este|sunt|vreau|am|nu|imi|pot|gasesc|la|si)\b/.test(normalize(q))

function bestDoc(docs: KnowledgeDoc[], q: string) {
  const qt = new Set(tokens(q))
  for (const [from, to] of SYNONYMS) if (from.some((w) => [...qt].some((t) => t.startsWith(w)))) to.forEach((w) => qt.add(w))
  let best: { doc: KnowledgeDoc; score: number } | null = null
  for (const doc of docs) {
    const dt = new Set(tokens(`${doc.title} ${doc.summary}`))
    let score = 0
    for (const t of qt) if (dt.has(t)) score += tokens(doc.title).includes(t) ? 2 : 1
    if (!best || score > best.score) best = { doc, score }
  }
  return best && best.score >= 2 ? best : null
}

/** The published text without its citation and without notes meant for the organisers. */
function publicExcerpt(doc: KnowledgeDoc, q: string) {
  const cite = doc.summary.match(/\(((?:[a-z0-9-]+\.)+[a-z]{2,}[^)]*)\)\s*$/i)
  const body = doc.summary.replace(/\s*\((?:[a-z0-9-]+\.)+[a-z]{2,}[^)]*\)\s*$/i, '')
  const sentences = body.split(/(?<=[.!?])\s+/).filter((s) => !/^(not published|confirm with|internal)/i.test(s))
  const qt = new Set(tokens(q))
  const ranked = sentences.map((s, i) => ({ s, i, n: tokens(s).filter((t) => qt.has(t)).length })).sort((a, b) => b.n - a.n || a.i - b.i)
  const pick = ranked.slice(0, 2).sort((a, b) => a.i - b.i).map((x) => x.s)
  return { text: pick.join(' '), cite: cite?.[1] }
}

export function reply(db: Snapshot, venue: VenueKey, home: AppHome, question: string, voice: Voice, now: number): ConciergeReply {
  const ro = isRomanian(question)
  const t = normalize(question)
  const persona = voice === 'persona' ? home.guest.persona : null
  const who = persona ? `${persona.name}, ${persona.note}` : 'Cortex'
  const asked = ro ? `ai întrebat „${question}”` : `you asked „${question}”`
  const here = home.places.find((p) => p.id === home.where.placeId)
  const away = !!home.where.remote
  const minutes = (p: PublicPlace) => (here && !away ? walk(here, p) : null)
  const id = (k: string) => `act-${k}-${now.toString(36)}`
  const sticker = (s: Omit<Sticker, 'id' | 'label'> & { label?: string }): Sticker => ({ id: `ans-${now.toString(36)}`, label: `${who} · ${asked}`, ...s })
  const out = (s: Omit<Sticker, 'id' | 'label'> & { label?: string }, pending: [string, ConciergeAction][] = []): ConciergeReply => {
    const st = sticker(s)
    return { answer: { question, sticker: st, source: st.source ?? 'Cortex' }, pending }
  }
  const nearest = (kind: 'medical' | 'security', from?: PublicPlace) => {
    const list = db.points.filter((p) => p.kind === kind)
    if (!from || !list.length) return list[0]
    return list.slice().sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0]
  }

  // A place the person mentions counts over where they are.
  const loc = locate(question, undefined, db.points)
  const place = loc.point && loc.confidence > 0.6 ? home.places.find((p) => p.id === loc.point!.id) : undefined
  const asking = isQuestion(question)

  // 1. Safety: the official voice, the nearest help, 112, and the team alerted in one tap.
  for (const [team, words] of SAFETY) {
    if (!has(t, words)) continue
    const scene = place ?? here
    const help = nearest(team, scene)
    const helpPlace = home.places.find((p) => p.id === help?.id)
    const m = helpPlace ? minutes(helpPlace) : null
    const alert = id('alert')
    const teamName = team === 'medical' ? (ro ? 'echipa medicală' : 'the medical team') : ro ? 'Securitatea' : 'Security'
    return out(
      {
        label: ro ? 'Oficial · Cortex' : 'Official · Cortex',
        title: helpPlace?.name ?? (team === 'medical' ? 'Medical' : 'Security'),
        body: ro
          ? `Dacă cineva e în pericol, sună acum la 112. ${helpPlace ? `${helpPlace.name} e ${m ? `la ${m} minute de tine` : 'cel mai aproape'}.` : ''} Pot alerta ${teamName}${scene ? ` la ${scene.name}` : ''}.`
          : `If someone is in danger, call 112 now. ${helpPlace ? `${helpPlace.name} is ${m ? `${m} minutes from you` : 'the nearest'}.` : ''} I can alert ${teamName}${scene ? ` to ${scene.name}` : ''}.`,
        placeId: helpPlace?.id ?? home.where.placeId,
        ink: 'signal',
        source: ro ? 'Procedura de urgență a festivalului' : "The festival's emergency procedure",
        actions: [
          { id: alert, label: ro ? `Alertează ${teamName}` : `Alert ${teamName}`, primary: true },
          { id: 'call-112', label: ro ? 'Sună la 112' : 'Call 112', href: 'tel:112' },
        ],
      },
      [[alert, { kind: 'alert', team, text: question, placeId: scene?.id ?? home.where.placeId }]],
    )
  }

  // 2. A place ("where is…", or just a place's name).
  const cls = classify(question, db.config.categories)
  if (place && (has(t, WHERE) || (tokens(question).length <= 3 && !cls.matched.length))) {
    const m = minutes(place)
    return out({
      title: place.name,
      body: persona ? (ro ? `Gata: ${m ? `la ${m} minute de tine` : 'pe harta festivalului'}. Urmează săgeata.` : `Easy: ${m ? `${m} minutes from you` : 'on the festival map'}. Follow the arrow.`) : ro ? (m ? `La ${m} minute de tine.` : 'Pe harta festivalului.') : m ? `${m} minutes from you.` : 'On the festival map.',
      placeId: place.id,
      ink: 'yellow',
      source: `${ro ? 'Harta festivalului · live' : 'Festival map · live'}, ${new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`,
    })
  }

  // 3. Something to report (a statement, not a question): offered, never sent without the person's yes.
  if (cls.matched.length && !asking) {
    const dept = db.departments.find((d) => d.id === cls.category.departmentId)
    const at = place ?? here
    const send = id('report')
    return out(
      {
        title: ro ? `${cls.category.name}${at ? ` · ${at.name}` : ''}` : `${cls.category.name}${at ? ` · ${at.name}` : ''}`,
        body: ro
          ? `${persona ? 'Nasol. ' : ''}Trimit asta echipei ${dept?.name ?? ''}? Vezi aici fiecare pas, până se rezolvă.`
          : `${persona ? 'Not great. ' : ''}Shall I send this to ${dept?.name ?? 'the team'}? You'll see every step here until it's fixed.`,
        placeId: at?.id ?? home.where.placeId,
        ink: 'white',
        source: ro ? 'Cortex · încă nu e trimis' : 'Cortex · not sent yet',
        actions: [
          { id: send, label: ro ? 'Trimite' : 'Send it', primary: true },
          { id: 'dismiss', label: ro ? 'Nu' : 'No' },
        ],
      },
      [[send, { kind: 'report', text: question, placeId: at?.id ?? home.where.placeId }]],
    )
  }

  // 4. When someone plays.
  const acts = tonight(venue, db, now)
  const act = acts.find((a) => t.includes(normalize(a.name).replace(/ \(fictional\)/, '')))
  if (act && (has(t, WHEN) || asking || tokens(question).length <= 2)) {
    const stage = home.places.find((p) => p.id === act.placeId)
    return out({
      title: act.name.replace(/ \(fictional\)/, ''),
      time: act.time,
      body: ro ? `${stage?.name ?? ''}. ${persona ? 'Nu-l rata!' : ''}` : `${stage?.name ?? ''}. ${persona ? "Don't miss it!" : ''}`,
      placeId: act.placeId,
      ink: 'blue',
      source: ro ? 'Programul festivalului · live' : 'Festival schedule · live',
    })
  }

  // 5. Published information (only what the festival has made public).
  const best = bestDoc(db.config.knowledge.filter((k) => k.public), question)
  if (best) {
    const ask = id('handover')
    const { text, cite } = publicExcerpt(best.doc, question)
    const days = Math.max(0, Math.round((now - best.doc.updatedAt) / 86_400_000))
    return out({
      title: best.doc.title,
      body: (ro ? 'Din informațiile oficiale (în engleză): ' : '') + text,
      placeId: home.where.placeId,
      ink: 'white',
      source: `${cite ?? (ro ? 'Informații oficiale' : 'Official information')} · ${ro ? `actualizat acum ${days} zile` : `updated ${days} days ago`}`,
      actions: [{ id: ask, label: ro ? 'Întreabă un om' : 'Ask a person' }],
    }, [[ask, { kind: 'handover', text: question }]])
  }

  // 6. A person, asked for directly; 7. or offered when Cortex does not know.
  const asksPerson = has(` ${t} `, HANDOVER)
  const hand = id('handover')
  return out(
    {
      title: asksPerson ? (ro ? 'Un om de la Info' : 'A person from Info') : ro ? 'Nu știu încă' : 'Not sure yet',
      body: asksPerson
        ? ro ? 'Le trimit întrebarea ta. Un om îți răspunde aici, de obicei în câteva minute.' : "I'll pass your question on. A person answers here, usually within a few minutes."
        : ro ? 'Nu am găsit asta în informațiile oficiale și nu vreau să ghicesc. Întreb un om de la Info?' : "I couldn't find this in the official information and I won't guess. Shall I ask a person from Info?",
      placeId: home.where.placeId,
      ink: 'white',
      source: 'Cortex',
      actions: [{ id: hand, label: ro ? 'Întreabă un om' : 'Ask a person', primary: true }],
    },
    [[hand, { kind: 'handover', text: question }]],
  )
}
