// Messages: the private WhatsApp conversations with the team, read from the twin and answered from here
// (app/main.py /api/messages). Group chatter is not here: in the groups, reports become tickets.
import { ArrowLeft, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type ChatMessage, type Inbox } from '../api'
import { ago, clock } from '../lib'
import { swapPanel } from '../route'
import { toast } from '../store'
import { Avatar, useNow } from './bits'
import { Panel } from './Panel'

const POLL = 5000

export function MessagesPanel({ withEntity }: { withEntity: string }) {
  const [inbox, setInbox] = useState<Inbox | null>(null)
  const [error, setError] = useState('')

  const load = async () => {
    try {
      setInbox(await api.inbox())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => {
    void load()
    const t = window.setInterval(() => document.visibilityState === 'visible' && void load(), POLL)
    return () => clearInterval(t)
  }, [])

  const open = (entity: string) => swapPanel(entity ? `mesaje/${encodeURIComponent(entity)}` : 'mesaje')
  const thread = withEntity ? inbox?.conversations.find((c) => c.entity === withEntity) : undefined
  const name = thread?.name ?? inbox?.people.find((p) => p.entity === withEntity)?.name ?? withEntity

  return (
    <Panel
      label="Mesaje"
      actions={
        withEntity ? (
          <button className="btn ghost msg-back" onClick={() => open('')}>
            <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" /> Toate
          </button>
        ) : undefined
      }
    >
      {withEntity ? (
        <Thread entity={withEntity} name={name} messages={thread?.messages ?? []} onSent={load} />
      ) : (
        <div className="sheet team">
          <h2 className="panel-title">Mesaje</h2>
          <p className="lead">Conversațiile private de pe WhatsApp cu echipa. Ce se scrie în grupuri devine tichet.</p>
          {error && <p className="msg-error" role="alert">{error}</p>}
          {!inbox && !error && <p className="panel-note">Se încarcă…</p>}
          {inbox && <List inbox={inbox} onOpen={open} />}
        </div>
      )}
    </Panel>
  )
}

function List({ inbox, onOpen }: { inbox: Inbox; onOpen: (entity: string) => void }) {
  const now = useNow(15_000)
  return (
    <>
      {!inbox.conversations.length && <p className="panel-note msg-note">Niciun mesaj privat în ultimele {inbox.days} zile.</p>}
      <ul className="people">
        {inbox.conversations.map((c) => {
          const last = c.messages[c.messages.length - 1]
          const waiting = last.direction === 'in'
          return (
            <li key={c.entity}>
              <button className={`msg-row${waiting ? ' waiting' : ''}`} onClick={() => onOpen(c.entity)}>
                <Avatar name={c.name} size={32} />
                <span className="msg-who">
                  <b>{c.name}</b>
                  <span className="msg-last">
                    {last.direction === 'out' ? `${last.author ? last.author.split(' ')[0] : 'Echipa'}: ` : ''}
                    {last.text}
                  </span>
                </span>
                <span className="msg-when num">{ago(c.last_at, now)}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {inbox.people.length > 0 && (
        <>
          <h3 className="msg-sub">Scrie cuiva din echipă</h3>
          <div className="msg-start">
            {inbox.people.map((p) => (
              <button key={p.entity} className="btn ghost" onClick={() => onOpen(p.entity)}>
                {p.name}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}

function Thread({ entity, name, messages, onSent }: { entity: string; name: string; messages: ChatMessage[]; onSent: () => Promise<void> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  // In braces: newer browsers return a Promise from scrollIntoView, and React would take it for a cleanup.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    try {
      await api.sendMessage(entity, body)
      setText('')
      await onSent()
    } catch (err) {
      toast(`Mesajul nu a plecat: ${err instanceof Error ? err.message : err}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="msg-thread">
      <div className="msg-head">
        <Avatar name={name} size={36} />
        <div>
          <h2 className="msg-name">{name}</h2>
          <span className="msg-sub-line">WhatsApp, prin SeiiBot</span>
        </div>
      </div>
      <div className="bubbles" aria-live="polite">
        {!messages.length && <p className="panel-note msg-note">Niciun mesaj încă. Ce scrii aici ajunge pe WhatsApp.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.direction}`}>
            {m.direction === 'out' && m.author && <div className="bubble-by">{m.author}</div>}
            <div className="bubble-text">{m.kind === 'voice' ? <>Mesaj vocal: „{m.text}”</> : m.text}</div>
            <div className="bubble-at num">{clock(m.time)}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={send}>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Scrie-i lui ${name.split(' ')[0]}, pe WhatsApp`} aria-label="Mesaj" maxLength={2000} autoFocus />
        <button className="btn primary icon-send" disabled={!text.trim() || busy} aria-busy={busy} aria-label="Trimite">
          <Send size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </form>
    </div>
  )
}
