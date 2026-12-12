// The particle layer: a canvas exactly over the SVG (same viewBox fit as OctaMap's toWorld), drawing the
// Crowd engine while a simulation is on. Pointer-transparent; paused with the tab (rAF).
import { useEffect, useRef } from 'react'
import { Crowd, reducedMotion } from './crowd'
import { crowdTarget, useSim } from './sim'
import type { World } from './world'

export function CrowdCanvas({ world, view }: { world: World; view: { x: number; y: number; w: number; h: number } }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef(view)
  useEffect(() => void (viewRef.current = view))
  const active = useSim((s) => s.phase !== 'idle')
  useEffect(() => {
    const cv = ref.current
    const ctx = cv?.getContext('2d')
    if (!active || !cv || !ctx) return
    const crowd = new Crowd(world)
    const reduced = reducedMotion()
    let cw = 1
    let ch = 1
    let dpr = 1
    const fit = () => {
      const r = cv.getBoundingClientRect()
      dpr = devicePixelRatio || 1
      cw = r.width
      ch = r.height
      cv.width = Math.round(cw * dpr)
      cv.height = Math.round(ch * dpr)
    }
    const ro = new ResizeObserver(fit)
    ro.observe(cv)
    fit()
    let last = performance.now()
    let raf = 0
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const v = viewRef.current
      const s = Math.min(cw / v.w, ch / v.h)
      const ox = (cw - v.w * s) / 2
      const oy = (ch - v.h * s) / 2
      crowd.step(dt, crowdTarget, reduced)
      crowd.draw(ctx, (x, y) => [((x - v.x) * s + ox) * dpr, ((y - v.y) * s + oy) * dpr], dpr, !reduced)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      ctx.clearRect(0, 0, cv.width, cv.height)
    }
  }, [active, world])
  return <canvas ref={ref} className="ocrowd" aria-hidden="true" />
}
