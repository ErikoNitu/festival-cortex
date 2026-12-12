// The 3D map (OctaMap, "3D"): loads the three.js scene lazily, feeds it the same readings, selection
// and hover as the 2D map, and the people: the simulation's while it plays, else the occupancy layer's.
import { Maximize2, Rocket } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from './crowd'
import type { Reading } from './layers'
import type { Mark } from './OctaMap'
import { CountBubble, Pin } from './pins'
import { crowdTarget, useSim } from './sim'
import type { VenueApi } from './venue3d-scene'
import type { World } from './world'

interface Props {
  world: World
  readings: Record<string, Reading | null>
  /** tickets and incidents: the 2D map's pins, stood on the ground (people and gates are in the scene already) */
  marks?: Mark[]
  people?: Record<string, number>
  selected?: string
  hovered?: string
  onHover: (id: string | null) => void
  onSelect: (id: string) => void
}

export function Venue3D({ world, readings, marks, people, selected, hovered, onHover, onSelect }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const api = useRef<VenueApi | null>(null)
  const cbs = useRef({ onHover, onSelect })
  useEffect(() => void (cbs.current = { onHover, onSelect }))
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [flying, setFlying] = useState(false)
  const simOn = useSim((s) => s.phase !== 'idle')

  useEffect(() => {
    let alive = true
    import('./venue3d-scene')
      .then((m) => {
        if (!alive || !host.current) return
        try {
          api.current = m.createVenue(host.current, world, {
            onSelect: (id) => cbs.current.onSelect(id),
            onHover: (id) => cbs.current.onHover(id),
            onShipEnd: () => setFlying(false),
          })
          setFlying(false) // a new scene starts on the ground: keep the button in step with it
          setState('ready')
        } catch {
          setState('failed')
        }
      })
      .catch(() => alive && setState('failed'))
    return () => {
      alive = false
      api.current?.dispose()
      api.current = null
    }
  }, [world])

  useEffect(() => {
    // crowdTarget is mutated in place by the simulation every tick; the scene reads it each frame
    api.current?.update({ readings, selected, hovered, people: people ?? null, sim: simOn ? crowdTarget : null, reduced: reducedMotion() })
  }, [readings, selected, hovered, people, simOn, state])

  return (
    <div className="o3d" ref={host}>
      {state === 'loading' && <p className="o3d-note">Se încarcă festivalul în 3D…</p>}
      {state === 'failed' && <p className="o3d-note">Vederea 3D nu merge pe acest dispozitiv (WebGL). Harta 2D rămâne.</p>}
      <div className="o3d-marks">
        {marks
          ?.filter((m) => m.look === 'pin' || m.look === 'count' || m.look === 'dot' || m.look === 'hollow')
          .map((m) => (
            // placed each frame by the scene from data-at (plan metres); the pin's tip is at (0,0)
            <svg
              key={m.id}
              data-at={`${m.at[0]},${m.at[1]}`}
              className={`o3d-mark omark ${m.look}${selected === m.id ? ' sel' : ''}${hovered === m.id ? ' hov' : ''}`}
              width={120}
              height={120}
              viewBox="-60 -80 120 120"
              onPointerEnter={() => onHover(m.id)}
              onPointerLeave={() => onHover(null)}
              onClick={() => onSelect(m.id)}
            >
              {m.look === 'pin' ? (
                <Pin m={m} />
              ) : m.look === 'count' ? (
                <CountBubble m={m} />
              ) : (
                // a person (volunteer, staff): filled when free, a ring when not
                <circle className={`hit o3d-person ${m.look}`} r={3.5} />
              )}
              {m.label && <title>{m.label}</title>}
            </svg>
          ))}
      </div>
      {flying && (
        <p className="o3d-ship-help" role="status">
          <b>W</b>/<b>S</b> înainte/înapoi · <b>A</b>/<b>D</b> viraj · <b>Space</b>/<b>C</b> sus/jos · <b>Shift</b> turbo · <b>Esc</b> aterizează
        </p>
      )}
      <div className="omap-tools">
        {state === 'ready' && (
          <button
            className={`icon-btn${flying ? ' on' : ''}`}
            aria-pressed={flying}
            onClick={(e) => {
              e.currentTarget.blur() // Space flies up; it must not press this button again
              api.current?.ship(!flying)
              setFlying(!flying)
            }}
            aria-label={flying ? 'Aterizează nava' : 'Zboară cu nava (W A S D)'}
            title={flying ? 'Aterizează' : 'Zboară cu nava (W A S D)'}
          >
            <Rocket size={16} strokeWidth={1.75} />
          </button>
        )}
        <button
          className="icon-btn"
          onClick={() => {
            api.current?.home()
            setFlying(false)
          }}
          aria-label="Încadrează tot festivalul"
          title="Încadrează"
        >
          <Maximize2 size={16} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}
