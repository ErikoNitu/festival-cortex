// The assistant panel: questions about forecasts, scenarios, the crowd world model and the live state.
// The answer comes from models (POST /models/assistant/chat), which runs the tools; the page only talks.
import { ArrowUp, RotateCcw, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { models, type ChatTurn } from './api'
import { DAYS } from './plan'
import type { OctaRoute } from './route'

interface Turn extends ChatTurn {
  sources?: string[]
  error?: boolean
}

// Kept between openings of the panel (not between page loads).
let kept: Turn[] = []

const SUGGESTIONS = {
  plan: [
    'Care sunt cele mai mari riscuri sâmbătă seara și ce recomanzi?',
    'Ce se întâmplă dacă închidem poarta de nord între 19:00 și 21:00?',
    'Ce trebuie comandat luna asta ca să nu plătim prețuri de urgență?',
    'Cât de precise sunt prognozele?',
  ],
  live: [
    'Ce probleme avem acum și ce recomanzi?',
    'Unde se aglomerează în următoarele 2 ore?',
    'Ce incidente sunt încă deschise?',
  ],
}

export function Assistant({ route, onClose }: { route: OctaRoute; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>(kept)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    kept = turns
    void end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [turns, busy])
  useEffect(() => input.current?.focus(), [])

  async function ask(q: string) {
    const question = q.trim()
    if (!question || busy) return
    const next: Turn[] = [...turns.filter((t) => !t.error), { role: 'user', content: question }]
    setTurns(next)
    setText('')
    setBusy(true)
    try {
      const r = await models.chat(
        next.map(({ role, content }) => ({ role, content })),
        view(route),
      )
      setTurns([...next, { role: 'assistant', content: r.answer, sources: r.sources }])
    } catch (e) {
      setTurns([...next, { role: 'assistant', content: (e as Error).message || 'Asistentul nu răspunde acum.', error: true }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="osheet oassist">
      <div className="osheet-head">
        <h2>Asistent</h2>
        {turns.length > 0 && (
          <button className="icon-btn" onClick={() => setTurns([])} aria-label="Conversație nouă" title="Conversație nouă">
            <RotateCcw size={16} strokeWidth={1.75} />
          </button>
        )}
        <button className="icon-btn" onClick={onClose} aria-label="Închide asistentul">
          <X size={18} strokeWidth={1.75} />
        </button>
      </div>

      <div className="achat" aria-live="polite">
        {turns.length === 0 && (
          <div className="aintro">
            <p>Întreabă despre prognoze, scenarii, simularea de flux sau ce se întâmplă acum. Răspund din datele twin-ului și pot rula simulări noi.</p>
            <div className="asugg">
              {SUGGESTIONS[route.mode].map((s) => (
                <button key={s} className="btn ghost" onClick={() => void ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={`amsg ${t.role}${t.error ? ' error' : ''}`}>
            {t.role === 'assistant' ? <Rich text={t.content} /> : t.content}
            {t.sources && t.sources.length > 0 && <div className="asrc">Surse: {t.sources.join(' · ')}</div>}
          </div>
        ))}
        {busy && (
          <div className="amsg assistant thinking" role="status">
            Mă uit în date și rulez ce trebuie…
          </div>
        )}
        <div ref={end} />
      </div>

      <form
        className="acompose"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(text)
        }}
      >
        <textarea
          ref={input}
          className="input"
          rows={2}
          value={text}
          placeholder="Ex.: ce se întâmplă dacă mutăm headlinerul cu o oră mai târziu?"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void ask(text)
            }
          }}
          maxLength={2000}
        />
        <button className="icon-btn send" type="submit" disabled={busy || !text.trim()} aria-label="Trimite">
          <ArrowUp size={18} strokeWidth={2} />
        </button>
      </form>
    </div>
  )
}

/** What the person is looking at, so "aici" and "acum" mean something to the assistant. */
function view(route: OctaRoute): Record<string, string> {
  const day = DAYS[route.day]
  const hour = route.hour % 24
  return {
    tab: route.mode === 'live' ? 'Live' : 'Înainte (prognoze)',
    ...(route.sel ? { selected: route.sel } : {}),
    ...(route.mode === 'plan' ? { scenario: route.scenario, time: `${day?.long ?? ''}, ora ${String(hour).padStart(2, '0')}:00 (ora României)` } : {}),
  }
}

/** A small, safe subset of markdown: paragraphs, - / 1. lists, **bold**, # headings. */
function Rich({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  const flush = () => {
    if (!list) return
    const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>)
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>)
    list = null
  }
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const bullet = /^[-*•]\s+(.*)$/.exec(line)
    const num = /^\d+[.)]\s+(.*)$/.exec(line)
    if (bullet || num) {
      const ordered = !!num
      if (!list || list.ordered !== ordered) {
        flush()
        list = { ordered, items: [] }
      }
      list.items.push((bullet ?? num)![1])
      continue
    }
    flush()
    if (!line) continue
    const h = /^#{1,6}\s+(.*)$/.exec(line)
    blocks.push(h ? <p key={blocks.length} className="ah">{inline(h[1])}</p> : <p key={blocks.length}>{inline(line)}</p>)
  }
  flush()
  return <>{blocks}</>
}

function inline(s: string): ReactNode {
  return s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>,
  )
}
