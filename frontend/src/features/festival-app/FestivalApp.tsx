import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useApp } from '../../state/app'
import { CortexMark } from '../../components/ui'
import type { AppHome, PublicPlace, Sticker } from '../../api'
import './festival-app.css'

// The festival app, Direction G "Signs and stickers" (DESIGN.md 2.1): the risograph sign points,
// the stickers are yours. The arrow points at the place of the sticker on top of the stack.

export const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const walk = (a: PublicPlace, b: PublicPlace) => Math.max(1, Math.round(Math.hypot(a.x - b.x, a.y - b.y) / 70))
/** Compass bearing on the plan (north up), degrees clockwise. */
const bearing = (a: PublicPlace, b: PublicPlace) => (Math.atan2(b.x - a.x, -(b.y - a.y)) * 180) / Math.PI

function useHeading() {
  const [heading, setHeading] = useState(0)
  useEffect(() => {
    const on = (e: DeviceOrientationEvent) => e.alpha != null && setHeading(360 - e.alpha)
    window.addEventListener('deviceorientationabsolute', on as EventListener, true)
    return () => window.removeEventListener('deviceorientationabsolute', on as EventListener, true)
  }, [])
  return heading
}

/** The sign: the home of the festival app. */
export function SignHome() {
  const { home, answer, asking, ask, act, dismissAnswer, voice, setVoice } = useApp()
  const [top, setTop] = useState(0)

  const stickers = useMemo(() => {
    const list = home?.stickers ?? []
    const ans = answer?.sticker ?? (answer?.fallback ? { id: 'ans-fallback', label: `You asked „${answer.question}”`, title: 'Not yet', body: answer.fallback, placeId: '', ink: 'white' as const, source: answer.source } : null)
    return ans ? [ans, ...list] : list
  }, [home, answer])

  // A new answer goes on top.
  useEffect(() => setTop(0), [answer])

  if (!home) return null
  const order = stickers.map((_, i) => stickers[(top + i) % stickers.length])
  const place = (id: string) => home.places.find((p) => p.id === id)
  const here = place(home.where.placeId)
  // The sign points at the top sticker's place (an answer without a place keeps the last one).
  const dest = order.map((s) => place(s.placeId)).find(Boolean)

  return (
    <>
        <section className="fa-where" aria-label="Where you are">
          <small>{home.where.remote ? `${home.where.remote.who} is near · shared ${Math.max(1, Math.round((Date.now() - home.where.remote.sharedAt) / 60000))} min ago` : 'You are at'}</small>
          <h1 className="fa-place">
            <span>{home.where.name}</span>
          </h1>
        </section>

        {home.alert && (
          <div className="fa-alert" role="status">
            <AlertGlyph />
            <div>
              <b>Official</b>
              {home.alert.text} <span className="fa-alert-src">{home.alert.source}, {hhmm(home.alert.at)}.</span>
            </div>
          </div>
        )}

        <Sign here={here} dest={dest} remote={!!home.where.remote} />

        <Deck stickers={order} total={stickers.length} top={top} setTop={setTop} isAnswer={(s) => s.id.startsWith('ans-')} onDismissAnswer={dismissAnswer} onAct={act} busy={asking} hint={home.where.remote ? 'Flick for the next sticker' : 'Flick a sticker; the arrow follows'} />

        <AskBar persona={home.guest.persona} voice={voice} onVoice={setVoice} asking={asking} onAsk={ask} />
    </>
  )
}

function Sign({ here, dest, remote }: { here?: PublicPlace; dest?: PublicPlace; remote: boolean }) {
  const heading = useHeading()
  if (!here || !dest) return <div className="fa-sign" />
  const same = dest.id === here.id
  const turn = bearing(here, dest) - heading
  return (
    <section className="fa-sign" aria-live="polite" aria-label={same ? `You are at ${dest.name}` : `${dest.name}, ${walk(here, dest)} minutes' walk`}>
      {!same && <div className="fa-to">{dest.name}</div>}
      {!remote && (
        <div className="fa-dist">
          {same ? (
            <b className="fa-here">Here</b>
          ) : (
            <>
              <b>{walk(here, dest)}</b>
              <span>min walk</span>
            </>
          )}
        </div>
      )}
      {same || remote ? (
        <svg className="fa-target" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="y" cx="53" cy="52" r="34" />
          <circle className="b" cx="50" cy="50" r="34" />
          <circle cx="50" cy="50" r="10" fill="var(--wall)" />
        </svg>
      ) : (
        <div className="fa-arrow" style={{ '--turn': `${turn}deg` } as CSSProperties} aria-hidden="true">
          <svg viewBox="0 0 100 100">
            <path className="y" d="M50 4 L88 46 H64 V96 H36 V46 H12 Z" />
            <path className="b" d="M50 4 L88 46 H64 V96 H36 V46 H12 Z" />
          </svg>
        </div>
      )}
    </section>
  )
}

function Deck({ stickers, total, top, setTop, isAnswer, onDismissAnswer, onAct, busy, hint }: { stickers: Sticker[]; total: number; top: number; setTop: (i: number) => void; isAnswer: (s: Sticker) => boolean; onDismissAnswer: () => void; onAct: (id: string) => Promise<void>; busy: boolean; hint: string }) {
  const drag = useRef<{ x: number; dx: number; el: HTMLElement } | null>(null)
  const next = () => setTop((top + 1) % total)
  const prev = () => setTop((top - 1 + total) % total)
  return (
    <section className="fa-deck-wrap" aria-label="For you" aria-roledescription="stack of stickers">
      <div
        className="fa-deck"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') next()
          else if (e.key === 'ArrowLeft') prev()
          else return
          e.preventDefault()
        }}
      >
        {stickers.slice(0, 4).map((s, i) => (
          <article
            key={s.id}
            className={`fa-st ${s.ink}${isAnswer(s) ? ' answer' : ''}${isAnswer(s) && i === 0 ? ' slap' : ''}`}
            data-pos={i}
            aria-hidden={i > 0}
            role={isAnswer(s) ? 'status' : undefined}
            onPointerDown={(e) => {
              if (i !== 0 || (e.target as HTMLElement).closest('button')) return
              const el = e.currentTarget
              drag.current = { x: e.clientX, dx: 0, el }
              el.setPointerCapture(e.pointerId)
              el.style.transition = 'none'
            }}
            onPointerMove={(e) => {
              const d = drag.current
              if (!d) return
              d.dx = e.clientX - d.x
              d.el.style.transform = `translateX(${d.dx}px) rotate(${-1.5 + d.dx / 14}deg)`
            }}
            onPointerUp={() => {
              const d = drag.current
              drag.current = null
              if (!d) return
              d.el.style.transition = ''
              d.el.style.transform = ''
              if (Math.abs(d.dx) > 70) next()
            }}
          >
            <h2>{s.label}</h2>
            <div className="fa-st-main">
              {s.time && <span className="fa-st-time">{hhmm(s.time)}</span>}
              <span className="fa-st-title">{s.title}</span>
            </div>
            <p>{s.body}</p>
            {s.source && <small className="fa-st-src">{s.source}</small>}
            {s.status && <span className={`fa-st-status${s.status.done ? ' done' : ''}`}>{s.status.text}</span>}
            {isAnswer(s) && i === 0 && (
              <div className="fa-st-acts">
                {(s.actions ?? []).map((a) =>
                  a.href ? (
                    <a key={a.id} className={a.primary ? 'fa-pill' : 'fa-ghost'} href={a.href}>
                      {a.label}
                    </a>
                  ) : (
                    <button key={a.id} className={a.primary ? 'fa-pill' : 'fa-ghost'} disabled={busy} aria-busy={busy && a.primary} onClick={() => (a.id === 'dismiss' ? onDismissAnswer() : void onAct(a.id))}>
                      {a.label}
                    </button>
                  ),
                )}
                {!(s.actions ?? []).some((a) => a.id === 'dismiss') && (
                  <button className="fa-ghost" onClick={onDismissAnswer}>
                    Done
                  </button>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
      {total > 1 && (
        <div className="fa-dots">
          {Array.from({ length: total }, (_, i) => (
            <button key={i} aria-label={`Sticker ${i + 1} of ${total}`} aria-current={i === top} className={i === top ? 'on' : ''} onClick={() => setTop(i)} />
          ))}
          <span>{hint}</span>
        </div>
      )}
    </section>
  )
}

function AskBar({ persona: own, voice, onVoice, asking, onAsk }: { persona: AppHome['guest']['persona']; voice: 'persona' | 'official'; onVoice: (v: 'persona' | 'official') => void; asking: boolean; onAsk: (q: string) => Promise<void> }) {
  const [q, setQ] = useState('')
  const persona = voice === 'persona' ? own : null
  return (
    <form
      className="fa-ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (!q.trim() || asking) return
        void onAsk(q).then(() => setQ(''))
      }}
    >
      <button className="fa-ask-face" type="submit" aria-label={persona ? `Ask ${persona.name}` : 'Ask Cortex'} aria-busy={asking}>
        {persona ? <SunnyFace /> : <CortexMark size={30} />}
      </button>
      <label>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={persona ? `Ask ${persona.name}: where, when, what?` : 'Ask Cortex: where, when, what?'} aria-label="Ask the festival" />
        <small>
          {asking ? 'Looking it up…' : persona ? `${persona.name}, ${persona.note}` : 'Cortex, the festival’s official voice'}
          {own && !asking && (
            <>
              {' · '}
              <button type="button" className="fa-voice" onClick={() => onVoice(voice === 'persona' ? 'official' : 'persona')}>
                {voice === 'persona' ? 'use the official voice' : `talk to ${own.name}`}
              </button>
            </>
          )}
        </small>
      </label>
    </form>
  )
}

export function AlertGlyph() {
  return (
    <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M20 5 L36 33 H4 Z" strokeLinejoin="round" />
      <path d="M20 15v8M20 28v.5" />
    </svg>
  )
}

function SunnyFace() {
  return (
    <svg width="44" height="44" viewBox="0 0 30 30" fill="none" stroke="#0078bf" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="15" cy="15" r="7" fill="#fffdf6" />
      <path d="M15 2v3M15 25v3M2 15h3M25 15h3M6 6l2 2M22 22l2 2M24 6l-2 2M8 22l-2 2" />
      <circle cx="12.6" cy="14" r=".7" fill="#0078bf" />
      <circle cx="17.4" cy="14" r=".7" fill="#0078bf" />
      <path d="M12.5 17c1.4 1.3 3.6 1.3 5 0" />
    </svg>
  )
}
