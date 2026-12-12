import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { ArrowUp, X } from 'lucide-react'
import { api, type CopilotAction, type CopilotAnswer } from '../../api'
import { useCan, useStore } from '../../state/store'
import { CortexMark, RichText } from '../../components/ui'

const SUGGESTIONS = [
  'What should we prioritize in the next 30 minutes?',
  'What are the most critical problems right now?',
  'Why is the headliner preparation delayed?',
  'Which departments are overloaded?',
  'Which projects are behind schedule?',
  'What incidents could affect the attendee experience?',
]

type Turn =
  | { id: string; kind: 'q'; text: string }
  | { id: string; kind: 'a'; answer: CopilotAnswer; done: Record<string, string> }
  | { id: string; kind: 'error'; text: string }

// Conversation survives closing and reopening the panel.
const useConversation = create<{ turns: Turn[]; busy: boolean; set: (f: (s: { turns: Turn[]; busy: boolean }) => Partial<{ turns: Turn[]; busy: boolean }>) => void }>((set) => ({
  turns: [],
  busy: false,
  set: (f) => set((s) => f(s)),
}))

let seq = 0

export function Copilot() {
  const { turns, busy, set } = useConversation()
  const setCopilot = useStore((s) => s.setCopilot)
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)

  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    // scroll methods may return a Promise in newer browsers; never hand it to React
    void log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' })
  }, [turns.length, busy])

  const ask = async (q: string) => {
    if (!q.trim() || busy) return
    setText('')
    set((s) => ({ turns: [...s.turns, { id: `t${++seq}`, kind: 'q', text: q }], busy: true }))
    try {
      const answer = await api.copilot.ask(q)
      set((s) => ({ turns: [...s.turns, { id: `t${++seq}`, kind: 'a', answer, done: {} }], busy: false }))
    } catch (e) {
      set((s) => ({ turns: [...s.turns, { id: `t${++seq}`, kind: 'error', text: e instanceof Error ? e.message : 'Cortex could not answer' }], busy: false }))
    }
  }

  const asked = new Set(turns.filter((t) => t.kind === 'q').map((t) => (t as { text: string }).text))

  return (
    <aside className="copilot" aria-label="Ask Cortex">
      <div className="sheet-head" style={{ padding: '12px 12px 0 24px' }}>
        <span className="ai-mark" style={{ fontSize: 15 }}><CortexMark size={15} /> Ask Cortex</span>
        <span style={{ flex: 1 }} />
        <button className="btn icon sm" style={{ color: 'var(--on-ink)' }} onClick={() => setCopilot(false)} aria-label="Close Ask Cortex">
          <X size={18} strokeWidth={1.75} />
        </button>
      </div>
      <div className="copilot-log" ref={log} aria-live="polite">
        {turns.length === 0 && (
          <p style={{ margin: '4px 0 0', color: 'var(--on-ink-2)' }}>Answers come from what is happening right now. Cortex can also hand out work, but only after you confirm.</p>
        )}
        {turns.map((t) =>
          t.kind === 'q' ? <div key={t.id} className="q">{t.text}</div> : t.kind === 'error' ? <p key={t.id} role="alert" style={{ color: 'var(--ink)', fontWeight: 650, margin: 0 }}>{t.text}</p> : <Answer key={t.id} turn={t} />,
        )}
        {busy && <p className="thinking" style={{ margin: 0 }}>Looking through incidents, tasks and people…</p>}
        {!busy && (
          <div className="suggest">
            {SUGGESTIONS.filter((s) => !asked.has(s)).slice(0, turns.length ? 3 : 6).map((s) => <button key={s} onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void ask(text) }}>
        <input ref={input} className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask, or say “reassign INC-2039 to Răzvan”" aria-label="Ask Cortex" />
        <button className="btn primary icon" disabled={!text.trim() || busy} aria-label="Ask">
          <ArrowUp size={18} strokeWidth={2} />
        </button>
      </form>
    </aside>
  )
}

function Answer({ turn }: { turn: Extract<Turn, { kind: 'a' }> }) {
  const set = useConversation((s) => s.set)
  const run = useStore((s) => s.run)
  const can = useCan()
  const [pending, setPending] = useState<string | null>(null)
  const mark = (id: string, v: string) => set((s) => ({ turns: s.turns.map((x) => (x.id === turn.id && x.kind === 'a' ? { ...x, done: { ...x.done, [id]: v } } : x)) }))
  const confirm = async (a: CopilotAction) => {
    setPending(a.id)
    const msg = await run(() => api.copilot.execute(a))
    setPending(null)
    if (msg) mark(a.id, msg)
  }
  return (
    <div>
      <RichText text={turn.answer.text} />
      <div className="basis">From {turn.answer.basis}.</div>
      {turn.answer.actions.map((a) => {
        const done = turn.done[a.id]
        return (
          <div key={a.id} className="proposal on-ink">
            <div style={{ fontWeight: 600 }}>{a.summary}?</div>
            {done ? (
              <p style={{ margin: '6px 0 0', color: 'var(--on-ink-2)' }}>{done === 'cancelled' ? 'Not done.' : done}</p>
            ) : can(a.permission) ? (
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button className="btn primary sm" disabled={pending === a.id} aria-busy={pending === a.id || undefined} onClick={() => confirm(a)}>Yes, do it</button>
                <button className="btn sm" onClick={() => mark(a.id, 'cancelled')}>No</button>
              </div>
            ) : (
              <p style={{ margin: '6px 0 0', color: 'var(--on-ink-2)' }}>Your role can't do this. Ask an organizer.</p>
            )}
          </div>
        )
      })}
    </div>
  )
}
