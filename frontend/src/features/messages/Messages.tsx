import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Send } from 'lucide-react'
import { api, type Message } from '../../api'
import { lookup, useCan, useData, useStore } from '../../state/store'
import { CortexMark, Empty, Ref, Tabs } from '../../components/ui'
import { ago, clock, useNow } from '../../lib/derive'

export function Messages() {
  const d = useData()
  const { personId } = useParams()
  const navigate = useNavigate()
  const now = useNow()
  const [filter, setFilter] = useState<'all' | 'needs'>('all')

  const threads = useMemo(() => {
    const by = new Map<string, Message[]>()
    for (const m of d.messages) by.set(m.personId, [...(by.get(m.personId) ?? []), m])
    return [...by.entries()]
      .map(([pid, msgs]) => {
        const sorted = msgs.slice().sort((a, b) => a.at - b.at)
        return { p: lookup.person(d, pid)!, last: sorted[sorted.length - 1], needs: sorted.some((m) => m.needsHuman) }
      })
      .filter((t) => t.p && (filter === 'all' || t.needs))
      .sort((a, b) => Number(b.needs) - Number(a.needs) || b.last.at - a.last.at)
  }, [d, filter])
  const needCount = new Set(d.messages.filter((m) => m.needsHuman).map((m) => m.personId)).size
  const active = personId ? lookup.person(d, personId) : undefined

  // On wide screens, open the most urgent conversation instead of an empty pane.
  const first = threads[0]?.p.id
  useEffect(() => {
    if (!personId && first && window.innerWidth > 860) navigate(`/messages/${first}`, { replace: true })
  }, [personId, first, navigate])

  return (
    <div className={`chat${active ? ' has-thread' : ''}`}>
      <div className="chat-list">
        <h1 className="h1">Messages</h1>
        <p className="muted" style={{ margin: '6px 0 14px' }}>
          Every WhatsApp exchange, so you never have to open the groups.{' '}
          {(d.groups?.length ?? 0) > 0 && <Link to="/messages/groups">What the groups said ({d.groups!.length})</Link>}
        </p>
        <Tabs label="Show" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Everyone' }, { value: 'needs', label: <>Need a reply{needCount ? <span className="count" style={{ marginLeft: 6 }}>{needCount}</span> : null}</> }]} />
        <div className="rows" role="list" style={{ marginTop: 10 }}>
          {threads.length === 0 && <Empty title="Nobody is waiting for a reply" />}
          {threads.map((t) => (
            <button key={t.p.id} role="listitem" className={`row${active?.id === t.p.id ? ' selected' : ''}`} onClick={() => navigate(`/messages/${t.p.id}`)} aria-current={active?.id === t.p.id || undefined}>
              <span style={{ minWidth: 0 }}>
                <span style={{ fontWeight: 600, display: 'block' }}>{t.p.name}{t.needs && <> · <span className="on-paper-needs">needs a reply</span></>}</span>
                <span className="c" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {t.last.direction === 'out' ? (t.last.authorId === 'cortex' ? 'Cortex: ' : 'You: ') : ''}{t.last.transcript ?? t.last.text}
                </span>
              </span>
              <span className="small muted num">{ago(t.last.at, now)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="chat-thread">
        {active ? <Thread personId={active.id} /> : <Empty title="Pick a conversation">People who asked something Cortex couldn't answer are at the top.</Empty>}
      </div>
    </div>
  )
}

function Thread({ personId }: { personId: string }) {
  const d = useData()
  const can = useCan()
  const { run, open } = useStore()
  const p = lookup.person(d, personId)!
  const msgs = d.messages.filter((m) => m.personId === personId).sort((a, b) => a.at - b.at)
  const [text, setText] = useState('')
  const [asThem, setAsThem] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' })
  }, [msgs.length])
  const lastRef = [...msgs].reverse().find((m) => m.incidentId || m.taskId)
  const pending = msgs.filter((m) => m.needsHuman)

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Link to="/messages" className="btn icon sm only-sm" aria-label="All conversations"><ArrowLeft size={18} strokeWidth={1.75} /></Link>
        <div style={{ flex: 1, minWidth: 0 }}>
          <button className="link h2" onClick={() => open({ type: 'person', id: p.id })}>{p.name}</button>
          <div className="small muted">{p.title}, {lookup.zone(d, p.zoneId)?.name ?? 'no zone'} · {p.whatsapp}</div>
        </div>
      </div>
      <div className="bubbles" aria-live="polite">
        {msgs.map((m) => {
          const cortex = m.direction === 'out' && m.authorId === 'cortex'
          return (
            <div key={m.id} className={`bubble ${m.direction}${cortex ? ' cortex' : ''}`}>
              {m.direction === 'out' && <div className="small" style={{ opacity: 0.8, marginBottom: 2, display: 'flex', gap: 6, alignItems: 'center' }}>{cortex ? <><CortexMark size={12} /> Cortex, automatically</> : lookup.person(d, m.authorId)?.name}</div>}
              <div style={{ overflowWrap: 'anywhere' }}>{m.kind === 'voice' ? <>Voice note: “{m.transcript}”</> : m.kind === 'image' ? <>Photo. {m.text}</> : m.text}</div>
              {(m.incidentId || m.taskId) && (
                <div className="small" style={{ marginTop: 6 }}>
                  {m.incidentId && <Ref r={{ type: 'incident', id: m.incidentId }} code />}
                  {m.direction === 'in' && m.ai?.note ? <span style={{ opacity: 0.8 }}> · {m.ai.state === 'processing' ? 'reading…' : m.ai.note}</span> : null}
                </div>
              )}
              <div className="meta num">{clock(m.at)}{m.direction === 'out' && m.delivery ? ` · ${m.delivery}` : ''}</div>
            </div>
          )
        })}
        <div ref={end} />
      </div>
      {pending.length > 0 && can('message.send') && (
        <p className="small" style={{ margin: '0 0 8px' }}>
          <span className="on-paper-needs">Cortex couldn't answer this.</span>{' '}
          <button className="textbtn small" onClick={() => Promise.all(pending.map((m) => api.messages.markHandled(m.id))).then(() => useStore.getState().toast('Marked as handled'))}>Mark handled</button>
        </p>
      )}
      {can('message.send') ? (
        <form className="composer" onSubmit={async (e) => {
          e.preventDefault()
          if (!text.trim()) return
          const body = text
          setText('')
          if (asThem) api.simulation.injectInbound(personId, body)
          else await run(() => api.messages.send(personId, body, { incidentId: lastRef?.incidentId, taskId: lastRef?.taskId }))
        }}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={asThem ? `Type as ${p.name.split(' ')[0]} would on WhatsApp` : `Write to ${p.name.split(' ')[0]}, sent on WhatsApp`} aria-label="Message" />
          {api.mode === 'mock' && (
            <label className="small muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }} title="Demo: pretend this person wrote on WhatsApp">
              <input type="checkbox" checked={asThem} onChange={(e) => setAsThem(e.target.checked)} /> as {p.name.split(' ')[0]}
            </label>
          )}
          <button className="btn primary icon" disabled={!text.trim()} aria-label="Send"><Send size={18} strokeWidth={1.75} /></button>
        </form>
      ) : (
        <p className="muted small">Your role can read these but not reply.</p>
      )}
    </>
  )
}
