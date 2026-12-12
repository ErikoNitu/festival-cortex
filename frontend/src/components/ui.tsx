import { NavLink } from 'react-router'
import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { EntityRef, Priority, Snapshot } from '../api'
import { lookup, useData, useStore } from '../state/store'

/** Cortex's mark: two concentric circles. Used wherever the AI speaks. */
export function CortexMark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" style={{ flex: 'none' }}>
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="8" cy="8" r="2.3" fill="currentColor" />
    </svg>
  )
}

/** Severity as shape first (DESIGN.md §3): critical disc+ring, high disc, medium ring, low dot. */
export function Sev({ p, done, size = 18 }: { p: Priority; done?: boolean; size?: number }) {
  const label = done ? 'Resolved' : `${p.charAt(0).toUpperCase()}${p.slice(1)} priority`
  const c = size / 2
  return (
    <svg className="sev" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      {done ? (
        <path d={`M${size * 0.2} ${c} l${size * 0.2} ${size * 0.22} l${size * 0.4} -${size * 0.45}`} fill="none" stroke="var(--done)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      ) : p === 'critical' ? (
        <>
          <circle cx={c} cy={c} r={c - 1} fill="none" stroke="var(--signal)" strokeWidth="1.5" strokeDasharray="2.5 2" />
          <circle cx={c} cy={c} r={c - 4.5} fill="var(--signal)" />
        </>
      ) : p === 'high' ? (
        <circle cx={c} cy={c} r={c - 3} fill="var(--ink)" />
      ) : p === 'medium' ? (
        <circle cx={c} cy={c} r={c - 3.5} fill="none" stroke="var(--ink)" strokeWidth="2" />
      ) : (
        <circle cx={c} cy={c} r={2.5} fill="var(--ink-2)" />
      )}
    </svg>
  )
}

export function AIMark({ sure, label = 'Cortex' }: { sure?: number; label?: string }) {
  return (
    <span className="ai-mark">
      <CortexMark size={13} />
      {label}
      {sure !== undefined && <span className="sure">{Math.round(sure * 100)}% sure</span>}
    </span>
  )
}

export function refLabel(d: Snapshot, ref: EntityRef): { code?: string; label: string } {
  switch (ref.type) {
    case 'incident': {
      const i = lookup.incident(d, ref.id)
      return { code: i?.code, label: i?.title ?? 'Unknown incident' }
    }
    case 'task': {
      const t = lookup.task(d, ref.id)
      return { code: t?.code, label: t?.title ?? 'Unknown task' }
    }
    case 'person':
      return { label: lookup.person(d, ref.id)?.name ?? 'Unknown person' }
    case 'department':
      return { label: lookup.dept(d, ref.id)?.name ?? 'Unknown department' }
    case 'team':
      return { label: lookup.team(d, ref.id)?.name ?? 'Unknown team' }
    case 'zone':
      return { label: lookup.zone(d, ref.id)?.name ?? 'Unknown zone' }
    case 'point':
      return { label: lookup.point(d, ref.id)?.name ?? 'Unknown place' }
    case 'project':
      return { label: lookup.project(d, ref.id)?.name ?? 'Unknown project' }
    case 'insight':
      return { label: lookup.insight(d, ref.id)?.title ?? 'Suggestion' }
    default:
      return { label: ref.id }
  }
}

/** Inline link to any entity; opens it in the details sheet. Reads as text, not a chip. */
export function Ref({ r, code }: { r: EntityRef; code?: boolean }) {
  const d = useData()
  const open = useStore((s) => s.open)
  const l = refLabel(d, r)
  const text = code && l.code ? l.code : l.label
  return (
    <button type="button" className="ref" onClick={(e) => { e.stopPropagation(); open(r) }} title={l.code ? `${l.code} · ${l.label}` : undefined}>
      {text}
    </button>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div style={{ padding: '40px 0', maxWidth: 520 }}>
      <div className="h2">{title}</div>
      {children && <p className="muted" style={{ margin: '6px 0 0' }}>{children}</p>}
    </div>
  )
}

export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not([data-close])')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, textarea')]
        if (!f.length) return
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus() }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      prev?.focus()
    }
  }, [onClose])
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        onClickCapture={(e) => {
          // one request at a time: block repeat clicks on the primary button while it works
          const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.dialog-foot .btn.primary')
          if (!btn) return
          if (btn.dataset.busy) { e.stopPropagation(); e.preventDefault(); return }
          btn.dataset.busy = '1'
          btn.setAttribute('aria-busy', 'true')
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 20 }}>
          <h2 className="h1" style={{ flex: 1, fontSize: 30 }}>{title}</h2>
          <button className="btn icon sm" type="button" onClick={onClose} aria-label="Close" data-close>
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        {children}
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** Markdown-lite for Cortex answers: **bold**, lists, > quotes, [[type:id]] refs. */
export function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  const flush = () => {
    if (!list) return
    const Tag = list.ordered ? 'ol' : 'ul'
    blocks.push(<Tag key={blocks.length}>{list.items.map((x, i) => <li key={i}>{inline(x)}</li>)}</Tag>)
    list = null
  }
  for (const line of text.split('\n')) {
    const ul = line.match(/^- (.*)/)
    const ol = line.match(/^\d+\. (.*)/)
    if (ul || ol) {
      if (!list || list.ordered !== !!ol) {
        flush()
        list = { ordered: !!ol, items: [] }
      }
      list.items.push((ul ?? ol)![1])
      continue
    }
    flush()
    if (!line.trim()) continue
    blocks.push(line.startsWith('> ') ? <blockquote key={blocks.length}>{inline(line.slice(2))}</blockquote> : <p key={blocks.length}>{inline(line)}</p>)
  }
  flush()
  return <div className="a">{blocks}</div>
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\[\[(\w+):([\w-]+)\]\]|\*\*(.+?)\*\*/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    if (m[1]) out.push(<Ref key={m.index} r={{ type: m[1] as EntityRef['type'], id: m[2] }} code={m[1] === 'incident' || m[1] === 'task'} />)
    else out.push(<strong key={m.index}>{m[3]}</strong>)
    last = m.index + m[0].length
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}

/** Tabs that are pages: each one has its own address (back/forward and links work), styled like Tabs. */
export function PageTabs({ label, items }: { label: string; items: { to: string; label: ReactNode }[] }) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((i) => (
        <NavLink key={i.to} to={i.to} end>
          {i.label}
        </NavLink>
      ))}
    </nav>
  )
}
