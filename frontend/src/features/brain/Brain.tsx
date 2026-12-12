import { useEffect, useRef, useState } from 'react'
import { CortexMark } from '../../components/ui'
import type { BrainApi } from './brain3d'

const GROUPS = ['Fans', 'Parents', 'Artists', 'Partners', 'Suppliers', 'Staff'] as const

/**
 * The Cortex brain: the product's symbol, interactive. Six regions are the six groups of people
 * Cortex connects; point at one to make it speak to the others, choose one to send a report to the
 * place where a person decides. The canvas loads lazily; until then (or without WebGL) the mark shows.
 */
export function Brain({ className = '' }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef<(HTMLButtonElement | null)[]>([])
  const api = useRef<BrainApi | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [hover, setHover] = useState(-1)
  const [decide, setDecide] = useState<{ x: number; y: number; key: number } | null>(null)

  useEffect(() => {
    let alive = true
    let off: (() => void) | undefined
    let timer = 0
    import('./brain3d')
      .then((m) => {
        if (!alive || !host.current) return
        try {
          const b = m.createBrain(host.current, {
            onDecide: (s) => {
              if (!s) return
              setDecide({ x: s.x, y: s.y, key: performance.now() })
              clearTimeout(timer)
              timer = window.setTimeout(() => setDecide(null), 1800)
            },
          })
          api.current = b
          off = b.onHover(setHover)
          setState('ready')
        } catch {
          setState('failed')
        }
      })
      .catch(() => alive && setState('failed'))
    return () => {
      alive = false
      clearTimeout(timer)
      off?.()
      api.current?.dispose()
      api.current = null
    }
  }, [])

  // The labels exist once the brain is ready; hand them over so they ride on their regions.
  useEffect(() => {
    if (state === 'ready') api.current?.attachLabels(labels.current.filter((x): x is HTMLButtonElement => !!x))
  }, [state])

  return (
    <div
      ref={host}
      className={`brain ${state} ${className}`}
      role="group"
      aria-label="Cortex, one brain connecting everyone at the festival. Drag or use the arrow keys to turn it; choose a group to send a report through it."
      tabIndex={state === 'ready' ? 0 : -1}
    >
      {state !== 'ready' && (
        <div className="brain-mark" aria-hidden="true">
          <CortexMark size={120} />
        </div>
      )}
      {state === 'ready' &&
        GROUPS.map((g, i) => (
          <button
            key={g}
            ref={(el) => {
              labels.current[i] = el
            }}
            className={`brain-label${hover === i ? ' on' : ''}`}
            onPointerEnter={() => api.current?.hover(i)}
            onPointerLeave={() => api.current?.hover(-1)}
            onFocus={() => api.current?.hover(i)}
            onBlur={() => api.current?.hover(-1)}
            onClick={() => api.current?.report(i)}
            aria-label={`${g}: send a report through Cortex`}
          >
            {g}
          </button>
        ))}
      {decide && (
        <div key={decide.key} className="brain-decide" style={{ left: decide.x, top: decide.y }} role="status">
          A person decides
        </div>
      )}
    </div>
  )
}
