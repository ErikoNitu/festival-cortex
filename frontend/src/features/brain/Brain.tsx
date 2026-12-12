import { useEffect, useRef, useState } from 'react'
import { CortexMark } from '../../components/CortexMark'
import type { BrainApi } from './brain3d'

/**
 * The Cortex brain: the product's symbol, interactive. Point at a region to make it speak to the others,
 * choose one to send a report to the place where a person decides. The canvas loads lazily; until then
 * (or without WebGL) the mark shows.
 */
export function Brain({ className = '' }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const api = useRef<BrainApi | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [decide, setDecide] = useState<{ x: number; y: number; key: number } | null>(null)

  useEffect(() => {
    let alive = true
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
          setState('ready')
        } catch {
          setState('failed')
        }
      })
      .catch(() => alive && setState('failed'))
    return () => {
      alive = false
      clearTimeout(timer)
      api.current?.dispose()
      api.current = null
    }
  }, [])

  return (
    <div
      ref={host}
      className={`brain ${state} ${className}`}
      role="group"
      aria-label="Cortex, one brain connecting everyone at the festival. Drag or use the arrow keys to turn it."
      tabIndex={state === 'ready' ? 0 : -1}
    >
      {state !== 'ready' && (
        <div className="brain-mark" aria-hidden="true">
          <CortexMark size={120} />
        </div>
      )}
      {decide && (
        <div key={decide.key} className="brain-decide" style={{ left: decide.x, top: decide.y }} role="status">
          A person decides
        </div>
      )}
    </div>
  )
}
