import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { closePanel } from '../route'

/** Everything beyond the list slides over the board from the right and never replaces it (DESIGN.md 2).
 *  modal=false (a ticket): no dimmed scrim and the board stays usable, so the list and the map
 *  keep their full brightness and another row opens straight in the same sheet. */
export function Panel({ label, wide, children, actions, modal = true }: { label: string; wide?: boolean; children: React.ReactNode; actions?: React.ReactNode; modal?: boolean }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    box.current?.focus()
    // Back to where you were; after a keyboard open that is the selected row.
    return () => {
      const target = back && back !== document.body && back.isConnected ? back : document.querySelector<HTMLElement>('.row.selected .row-link')
      requestAnimationFrame(() => target?.focus({ preventScroll: true }))
    }
  }, [])
  return (
    <>
      {modal && <div className="scrim" onClick={closePanel} aria-hidden="true" />}
      <aside
        ref={box}
        className={`panel${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal={modal}
        aria-label={label}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !(e.target as HTMLElement).closest('.picker')) {
            e.stopPropagation()
            closePanel()
          }
        }}
      >
        <div className="panel-bar">
          {actions}
          <button className="icon-btn close" onClick={closePanel} aria-label="Închide (Esc)" title="Închide (Esc)">
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        {children}
      </aside>
    </>
  )
}
