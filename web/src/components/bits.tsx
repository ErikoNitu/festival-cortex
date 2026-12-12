import { useEffect, useRef, useState } from 'react'
import type { Priority, Status } from '../api'
import { initials, PRIORITY_LABEL, STATUS_LABEL } from '../lib'

const WIDTH = 8 // letters on a status flap: "DE FĂCUT"
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The signature (DESIGN.md 7): the status word on split-flap letters. When the status changes, by
 * you or by someone else, the letters turn over one after another.
 */
export function Flap({ status, onClick, label }: { status: Status; onClick?: () => void; label?: string }) {
  const word = STATUS_LABEL[status].toUpperCase().padEnd(WIDTH, ' ')
  const [shown, setShown] = useState(word)
  const [turning, setTurning] = useState<boolean[]>(() => Array(WIDTH).fill(false))
  const prev = useRef(word)
  useEffect(() => {
    if (prev.current === word) return
    prev.current = word
    if (reduced()) {
      setShown(word)
      return
    }
    const timers: number[] = []
    ;[...word].forEach((ch, i) => {
      timers.push(window.setTimeout(() => setTurning((t) => t.map((v, k) => (k === i ? true : v))), i * 45))
      timers.push(window.setTimeout(() => setShown((s) => s.slice(0, i) + ch + s.slice(i + 1)), i * 45 + 110))
      timers.push(window.setTimeout(() => setTurning((t) => t.map((v, k) => (k === i ? false : v))), i * 45 + 220))
    })
    return () => timers.forEach(clearTimeout)
  }, [word])
  const letters = (
    <span className={`flap ${status}`} aria-hidden="true">
      {[...shown].map((c, i) => (
        <i key={i} className={turning[i] ? 'turn' : undefined}>
          {c === ' ' ? ' ' : c}
        </i>
      ))}
    </span>
  )
  if (!onClick) return <span role="img" aria-label={STATUS_LABEL[status]}>{letters}</span>
  return (
    <button type="button" className="flap-btn" onClick={onClick} aria-label={label ?? `${STATUS_LABEL[status]}. Mută mai departe`} title="Mută mai departe (S)">
      {letters}
    </button>
  )
}

/** Priority, shape first (DESIGN.md 3): urgent inverted and pulsing, high a disc, medium a ring, low a dot. */
export function Pri({ p, withLabel = false }: { p: Priority; withLabel?: boolean }) {
  if (p === 'urgent') return <span className="pri urgent">Urgent</span>
  return (
    <span className="pri-wrap">
      <span className={`pri ${p}`} role={withLabel ? undefined : 'img'} aria-label={withLabel ? undefined : `prioritate ${PRIORITY_LABEL[p].toLowerCase()}`} />
      {withLabel && <span>{PRIORITY_LABEL[p]}</span>}
    </span>
  )
}

export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <span className="av" style={{ width: size, height: size, fontSize: size * 0.39 }} aria-hidden="true">
      {initials(name)}
    </span>
  )
}

export const Nobody = ({ label = 'Nimeni' }: { label?: string }) => <span className="nobody">{label}</span>

export const WhatsApp = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
    <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
  </svg>
)

export function Kbd({ children }: { children: string }) {
  return <kbd>{children}</kbd>
}

/** Ticks every 30s so "5 min" stays true without re-rendering on every frame. */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(t)
  }, [every])
  return now
}

/** The ticket's code, Linear-style: the queue's key small, the number big (GEN-12). */
export function Code({ t, className = 'nr' }: { t: { key: string | null; number: number | null; id?: number }; className?: string }) {
  // Tolerant reader: a ticket without a code (an old row, a queue without a key) still shows, as #id.
  if (!t.key || t.number == null) return <span className={`${className} num`}>#{t.id ?? t.number ?? '?'}</span>
  const prefix = t.key.slice(0, t.key.length - String(t.number).length)
  return (
    <span className={`${className} num`} aria-label={t.key}>
      <small aria-hidden="true">{prefix}</small>
      <span aria-hidden="true">{t.number}</span>
    </span>
  )
}

/** Labels as small outlined tags. No colours (DESIGN.md 3): the word is the label. */
export function Labels({ labels }: { labels: { id: number; name: string }[] }) {
  if (!labels.length) return null
  return (
    <>
      {labels.map((l) => (
        <span key={l.id} className="tag">
          {l.name}
        </span>
      ))}
    </>
  )
}

/** The due date; past it, the word is loud (white, bold, underlined), never a colour. */
export function Due({ date, closed, overdue, label }: { date: string; closed: boolean; overdue: boolean; label: string }) {
  return (
    <span className={`due${overdue ? ' over' : ''}${closed ? ' closed' : ''}`} title={`Termen: ${date}`}>
      <CalendarIcon /> {overdue ? `întârziat ${label}` : label}
    </span>
  )
}

const CalendarIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="16" rx="3" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
)
