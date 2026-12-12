// What "Rulează simularea" shows besides the particles: the header button, the HUD (clock, people on the
// ground, the three hottest zones, progress), the callouts on zones that cross 100 %, and the summary.
import { animate, motion, MotionConfig } from 'motion/react'
import { Play, Square, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { reducedMotion } from './crowd'
import { getRoute, type OctaRoute } from './route'
import { startSim, stopSim, useSim } from './sim'
import { useOcta } from './store'
import type { World } from './world'

export function SimButton({ route }: { route: OctaRoute }) {
  const phase = useSim((s) => s.phase)
  const world = useOcta((s) => s.world)
  const on = phase === 'loading' || phase === 'running'
  return (
    <button className="btn primary bigrun" disabled={!world} aria-busy={phase === 'loading'} aria-label={on ? 'Oprește simularea' : 'Rulează simularea'} onClick={() => (on ? stopSim() : world && startSim(world, route))}>
      {on ? <Square size={16} fill="currentColor" aria-hidden="true" /> : <Play size={18} fill="currentColor" aria-hidden="true" />}
      <span className="wide-only">{on ? 'Oprește' : 'Rulează simularea'}</span>
    </button>
  )
}

/** A number that rolls to its new value. */
function Count({ to, suffix = '' }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  useEffect(() => {
    const a = animate(from.current, to, {
      duration: reducedMotion() ? 0 : 0.4,
      ease: 'easeOut',
      onUpdate: (v) => {
        from.current = v
        if (ref.current) ref.current.textContent = Math.round(v).toLocaleString('ro-RO') + suffix
      },
    })
    return () => a.stop()
  }, [to, suffix])
  return <span ref={ref} className="num" />
}

export function SimHud() {
  const { phase, clock, progress, people, hot } = useSim()
  if (phase === 'idle') return null
  return (
    <MotionConfig reducedMotion="user">
      <motion.div className="simhud" initial={{ opacity: 0, y: -14 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }}>
        {phase === 'loading' ? (
          <p className="simload">Încarc prognoza orelor…</p>
        ) : (
          <>
            <div className="simclock num">{clock || '–'}</div>
            <p className="simpeople">
              <b>
                <Count to={people} />
              </b>{' '}
              oameni pe teren
            </p>
            <ol className="simhot">
              {hot.map((h) => (
                <motion.li layout key={h.id}>
                  <span>{h.name}</span>
                  <b className={h.pct > 100 ? 'over' : undefined}>
                    <Count to={h.pct} suffix=" %" />
                  </b>
                </motion.li>
              ))}
            </ol>
            {progress != null && (
              <div className="simbar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="Cât din noapte a trecut">
                <i style={{ width: `${progress * 100}%` }} />
                <span>12:00</span>
                <span>05:00</span>
              </div>
            )}
          </>
        )}
      </motion.div>
    </MotionConfig>
  )
}

/** In the map's SVG: "Main Stage 112 %" near a zone that just went over, for a few seconds. */
export function SimCallouts({ world, k }: { world: World; k: number }) {
  const callouts = useSim((s) => s.callouts)
  return (
    <>
      {callouts.map((c) => {
        const z = world.zoneById[c.zone]
        const w = c.text.length * 9 + 28
        return (
          <g key={c.zone} transform={`translate(${z.center[0]} ${z.center[1] - 48}) scale(${k})`}>
            <g className="ocall">
              <rect x={-w / 2} y={-16} width={w} height={30} rx={15} />
              <text y={5} textAnchor="middle">
                {c.text}
              </text>
            </g>
          </g>
        )
      })}
    </>
  )
}

export function SimSummary() {
  const { phase, summary } = useSim()
  useEffect(() => {
    if (phase !== 'done') return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && stopSim()
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [phase])
  if (phase !== 'done' || !summary) return null
  const again = () => {
    const world = useOcta.getState().world
    if (world) startSim(world, getRoute())
  }
  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        className="simsum"
        role="dialog"
        aria-label="Rezumatul simulării"
        initial={{ opacity: 0, scale: 0.9, y: 28 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 240, damping: 22 }}
      >
        <button className="icon-btn simsum-x" onClick={() => stopSim()} aria-label="Închide rezumatul">
          <X size={18} strokeWidth={1.75} />
        </button>
        <span className="label">Rezumat</span>
        <p className="simsum-big">
          <b className="num">{summary.peakPeople.toLocaleString('ro-RO')}</b> oameni la vârf, la {summary.peakHour}
        </p>
        {summary.over.length ? (
          <>
            <span className="label">Peste capacitate</span>
            <ul>
              {summary.over.map((o) => (
                <li key={o.id}>
                  <span>{o.name}</span>
                  <b className="num">{o.pct} %</b>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">Nicio zonă nu a depășit capacitatea.</p>
        )}
        <button className="btn" onClick={again}>
          <Play size={16} fill="currentColor" aria-hidden="true" /> Rulează din nou
        </button>
      </motion.div>
    </MotionConfig>
  )
}
