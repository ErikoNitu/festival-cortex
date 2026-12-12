import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import { useData, useStore } from '../../state/store'
import { refLabel } from '../../components/ui'
import { IncidentSheet } from './IncidentSheet'
import { DepartmentSheet, InsightSheet, PersonSheet, PlaceSheet, ProjectSheet, TaskSheet, TeamSheet } from './OtherSheets'

/** The details sheet: one paper sheet for every kind of entity, with a back stack. */
export function Sheet() {
  const d = useData()
  const { inspector, back, closeInspector } = useStore()
  const top = inspector[inspector.length - 1]
  const prev = inspector[inspector.length - 2]
  const body = useRef<HTMLDivElement>(null)

  useEffect(() => {
    body.current?.scrollTo({ top: 0 })
    body.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }, [top?.type, top?.id])

  if (!top) return null
  const prevLabel = prev ? refLabel(d, prev) : null
  return (
    <aside className="sheet" aria-label="Details">
      <div className="sheet-head">
        {prevLabel && (
          <button className="btn sm" style={{ borderColor: 'transparent', maxWidth: 260 }} onClick={back}>
            <ArrowLeft size={16} strokeWidth={1.75} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{prevLabel.code ?? prevLabel.label}</span>
          </button>
        )}
        <span style={{ flex: 1 }} />
        <button className="btn icon sm" onClick={closeInspector} aria-label="Close details">
          <X size={18} strokeWidth={1.75} />
        </button>
      </div>
      <div className="sheet-body" ref={body}>
        {top.type === 'incident' && <IncidentSheet id={top.id} />}
        {top.type === 'task' && <TaskSheet id={top.id} />}
        {top.type === 'project' && <ProjectSheet id={top.id} />}
        {top.type === 'person' && <PersonSheet id={top.id} />}
        {top.type === 'department' && <DepartmentSheet id={top.id} />}
        {top.type === 'team' && <TeamSheet id={top.id} />}
        {(top.type === 'zone' || top.type === 'point') && <PlaceSheet r={top} />}
        {top.type === 'insight' && <InsightSheet id={top.id} />}
      </div>
    </aside>
  )
}

/** "More" menu for secondary actions, so each sheet has one visible primary action. */
export function MoreMenu({ items }: { items: { label: string; onSelect: () => void }[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  if (!items.length) return null
  return (
    <div className="menu-anchor" ref={ref}>
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu">More</button>
      {open && (
        <div className="menu" role="menu" style={{ left: 0, right: 'auto' }}>
          {items.map((it) => (
            <button key={it.label} role="menuitem" onClick={() => { setOpen(false); it.onSelect() }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Block({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h2 className="h2" style={{ marginBottom: 10 }}>{title}</h2>}
      {children}
    </section>
  )
}
