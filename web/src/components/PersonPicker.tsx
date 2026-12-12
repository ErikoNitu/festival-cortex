// Choosing a person among hundreds (DESIGN.md 7b): type to find, see how much each one carries,
// least loaded first. A combobox, never a long dropdown or a drag target.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Member } from '../api'
import { byLoad, isActive, matchesPerson, plural } from '../lib'
import { useStore } from '../store'
import { Avatar } from './bits'

export type Pick = { kind: 'member'; id: number } | { kind: 'nobody' }

interface Props {
  label: string
  onPick: (p: Pick) => void
  onCancel?: () => void
  /** Offer "Nimeni" at the top (leave it unassigned / filter on unassigned). */
  allowNobody?: string
  /** Mark this member as the current one. */
  current?: number | null
  /** Show inactive people too (they cannot get tickets automatically). */
  includeInactive?: boolean
  autoFocus?: boolean
}

const LIMIT = 40

export function PersonPicker({ label, onPick, onCancel, allowNobody, current, includeInactive = true, autoFocus = true }: Props) {
  const members = useStore((s) => s.members)
  const me = useStore((s) => s.me)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const options = useMemo(() => {
    const people = members.filter((m) => (includeInactive || isActive(m)) && matchesPerson(m, q)).sort(byLoad)
    const mine = me ? people.find((m) => m.id === me) : undefined
    const ordered = mine && !q ? [mine, ...people.filter((m) => m !== mine)] : people
    const opts: ({ kind: 'nobody' } | { kind: 'member'; m: Member })[] = []
    if (allowNobody && (!q || 'nimeni'.includes(q.toLowerCase()))) opts.push({ kind: 'nobody' })
    for (const m of ordered.slice(0, LIMIT)) opts.push({ kind: 'member', m })
    return { opts, total: people.length }
  }, [members, q, me, allowNobody, includeInactive])

  useEffect(() => setHi(0), [q])
  useEffect(() => {
    list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [hi])

  const choose = (i: number) => {
    const o = options.opts[i]
    if (!o) return
    onPick(o.kind === 'nobody' ? { kind: 'nobody' } : { kind: 'member', id: o.m.id })
  }

  return (
    <div className="picker" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onCancel?.())}>
      <input
        ref={input}
        className="input"
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={`${id}-${hi}`}
        aria-label={label}
        placeholder={`Caută printre ${plural(members.length, 'om', 'oameni')}`}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setHi((h) => Math.min(options.opts.length - 1, h + 1)))
          else if (e.key === 'ArrowUp') (e.preventDefault(), setHi((h) => Math.max(0, h - 1)))
          else if (e.key === 'Enter') (e.preventDefault(), choose(hi))
        }}
      />
      <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="picker-list">
        {options.opts.map((o, i) => (
          <li
            key={o.kind === 'nobody' ? 'nobody' : o.m.id}
            id={`${id}-${i}`}
            data-i={i}
            role="option"
            aria-selected={i === hi}
            className={i === hi ? 'hi' : undefined}
            onMouseEnter={() => setHi(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(i)}
          >
            {o.kind === 'nobody' ? (
              <>
                <span className="av ghost" aria-hidden="true">–</span>
                <span className="pn">{allowNobody}</span>
              </>
            ) : (
              <>
                <Avatar name={o.m.name} />
                <span className="pn">
                  {o.m.name}
                  {o.m.id === me && <small> · tu</small>}
                  {o.m.id === current && <small> · acum</small>}
                  {!isActive(o.m) && <small> · inactiv</small>}
                </span>
                <span className="load num" title="tichete deschise">
                  {o.m.open_tickets}
                </span>
              </>
            )}
          </li>
        ))}
        {!options.opts.length && <li className="empty">Nimeni cu numele ăsta. Îl poți adăuga din Echipa.</li>}
      </ul>
      {options.total > LIMIT && <p className="picker-more">Arăt {LIMIT} din {options.total}. Scrie mai mult din nume.</p>}
    </div>
  )
}
