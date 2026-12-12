// The crowd as particles (the show of "Rulează simularea"): people stream from the entry gates along the
// twin's walk graph to the zones that fill up, rest there as dim dots, and leave when a zone empties.
// One particle stands for ~50 people. White only (DESIGN §0.3: data uses no hues).
import { scatter, type World, type XY, type Zone } from './world'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const MAX = 2500
const REST_POINTS = 48
/** Where arrivals come from: share per side, split over that side's entry gates. */
const SIDES: [string, number][] = [
  ['north', 0.55],
  ['beach', 0.35],
  ['camping', 0.1],
]

interface Gate {
  w: number
  node: number
  prev: Int32Array
  dist: Float64Array
}

/** Dijkstra from one node (O(n²): the graph is a few hundred nodes, run once per gate). */
function dijkstra(adj: World['walk']['adj'], src: number) {
  const n = adj.length
  const dist = new Float64Array(n).fill(Infinity)
  const prev = new Int32Array(n).fill(-1)
  const done = new Uint8Array(n)
  dist[src] = 0
  for (;;) {
    let u = -1
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i
    if (u < 0) break
    done[u] = 1
    for (const [v, m] of adj[u]) if (dist[u] + m < dist[v]) ((dist[v] = dist[u] + m), (prev[v] = u))
  }
  return { dist, prev }
}

class Router {
  gates: Gate[] = []
  private nearest = new Map<string, number>()
  private cache = new Map<string, Float32Array>()
  constructor(private world: World) {
    const { anchors, adj } = world.walk
    for (const [side, share] of SIDES) {
      const ids = Object.keys(anchors).filter((k) => k.startsWith(`asset:gate-${side}-`))
      for (const k of ids) this.gates.push({ w: share / ids.length, node: anchors[k], ...dijkstra(adj, anchors[k]) })
    }
  }
  private nodeFor(z: Zone) {
    let best = this.nearest.get(z.id)
    if (best === undefined) {
      best = 0
      let d = Infinity
      this.world.walk.nodes.forEach((p, i) => {
        const m = (p[0] - z.center[0]) ** 2 + (p[1] - z.center[1]) ** 2
        if (m < d) ((d = m), (best = i))
      })
      this.nearest.set(z.id, best)
    }
    return best
  }
  /** Flat x,y list from the gate to the zone's nearest node (or just the gate if unreachable). */
  route(g: number, z: Zone, back = false): Float32Array {
    const key = `${g}|${z.id}|${back}`
    let r = this.cache.get(key)
    if (r) return r
    const { nodes } = this.world.walk
    const gate = this.gates[g]
    const pts: XY[] = []
    for (let u = this.nodeFor(z); u >= 0 && Number.isFinite(gate.dist[u]); u = gate.prev[u]) pts.push(nodes[u])
    if (!pts.length) pts.push(nodes[gate.node])
    if (!back) pts.reverse()
    r = Float32Array.from(pts.flat())
    this.cache.set(key, r)
    return r
  }
  pick(): number {
    let r = Math.random() * this.gates.reduce((s, g) => s + g.w, 0)
    for (let i = 0; i < this.gates.length; i++) if ((r -= this.gates[i].w) <= 0) return i
    return 0
  }
}

type ToScreen = (x: number, y: number) => [number, number]

export class Crowd {
  private router: Router
  private zones: Zone[]
  private rest: Float32Array[]
  private shown: Float64Array
  private count: Int32Array
  private state = new Uint8Array(MAX) // 0 free, 1 arriving, 2 resting, 3 leaving
  private x = new Float32Array(MAX)
  private y = new Float32Array(MAX)
  private ux = new Float32Array(MAX)
  private uy = new Float32Array(MAX)
  private fx = new Float32Array(MAX)
  private fy = new Float32Array(MAX)
  private ph = new Float32Array(MAX)
  private speed = new Float32Array(MAX)
  private seg = new Uint16Array(MAX)
  private zi = new Int16Array(MAX)
  private gate = new Uint8Array(MAX)
  private path: (Float32Array | null)[] = new Array(MAX).fill(null)
  private time = 0
  live = 0

  constructor(world: World) {
    this.router = new Router(world)
    this.zones = world.zones.filter((z) => z.kind !== 'path')
    this.rest = this.zones.map((z) => Float32Array.from(Array.from({ length: REST_POINTS }, (_, i) => scatter(z, 'rest', i)).flat()))
    this.shown = new Float64Array(this.zones.length)
    this.count = new Int32Array(this.zones.length)
  }

  reset() {
    this.state.fill(0)
    this.shown.fill(0)
    this.count.fill(0)
    this.live = 0
  }

  step(dt: number, target: Record<string, number>, reduced: boolean) {
    if (!this.router.gates.length) return
    this.time += dt
    const ease = 1 - Math.exp(-dt * 2.5)
    let total = 0
    this.zones.forEach((z, i) => {
      this.shown[i] += ((target[z.id] ?? 0) - this.shown[i]) * ease
      total += this.shown[i]
    })
    const cap = reduced ? 600 : MAX
    const per = Math.max(reduced ? 150 : 50, total / (cap * 0.9))
    const leave = new Int32Array(this.zones.length)
    let spawns = 14 // per frame: a stream, not a burst
    let leaves = 14
    this.zones.forEach((_, i) => {
      const diff = Math.round(this.shown[i] / per) - this.count[i]
      if (diff < 0) leave[i] = -diff
      for (let n = diff; n > 0 && spawns > 0 && this.live < cap; n--, spawns--) this.spawn(i)
    })
    for (let p = 0; p < MAX; p++) {
      const s = this.state[p]
      if (!s) continue
      if (s === 2) {
        if (leave[this.zi[p]] > 0 && leaves > 0) {
          leave[this.zi[p]]--
          leaves--
          this.count[this.zi[p]]--
          this.state[p] = 3
          this.path[p] = this.router.route(this.gate[p], this.zones[this.zi[p]], true)
          this.seg[p] = 0
        }
        continue
      }
      this.move(p, dt)
    }
  }

  private spawn(i: number) {
    const p = this.state.indexOf(0)
    if (p < 0) return
    const g = this.router.pick()
    const r = this.router.route(g, this.zones[i])
    const k = Math.floor(Math.random() * REST_POINTS) * 2
    this.state[p] = 1
    this.gate[p] = g
    this.zi[p] = i
    this.path[p] = r
    this.seg[p] = 1
    this.x[p] = r[0]
    this.y[p] = r[1]
    this.fx[p] = this.rest[i][k]
    this.fy[p] = this.rest[i][k + 1]
    this.ph[p] = Math.random() * 6.28
    this.speed[p] = 90 + Math.random() * 60
    this.count[i]++
    this.live++
  }

  private move(p: number, dt: number) {
    const r = this.path[p]!
    let left = this.speed[p] * dt
    while (left > 0) {
      const arriving = this.state[p] === 1
      const last = this.seg[p] * 2 >= r.length
      if (last && !arriving) return this.free(p)
      const tx = last ? this.fx[p] : r[this.seg[p] * 2]
      const ty = last ? this.fy[p] : r[this.seg[p] * 2 + 1]
      const d = Math.hypot(tx - this.x[p], ty - this.y[p])
      if (d > 0.01) ((this.ux[p] = (tx - this.x[p]) / d), (this.uy[p] = (ty - this.y[p]) / d))
      if (d <= left) {
        this.x[p] = tx
        this.y[p] = ty
        left -= d
        if (last) return void (this.state[p] = 2)
        this.seg[p]++
      } else {
        this.x[p] += this.ux[p] * left
        this.y[p] += this.uy[p] * left
        left = 0
      }
    }
  }

  /** Each person on screen, for other renderers (the 3D view): position, heading, walking or resting, a
   *  stable phase for animation and the kind of the zone they are heading to or resting in. */
  each(cb: (x: number, y: number, ux: number, uy: number, walking: boolean, phase: number, zoneKind: string) => void) {
    for (let p = 0; p < MAX; p++) {
      const s = this.state[p]
      if (s) cb(this.x[p], this.y[p], this.ux[p], this.uy[p], s !== 2, this.ph[p], this.zones[this.zi[p]].kind)
    }
  }

  private free(p: number) {
    this.state[p] = 0
    this.path[p] = null
    this.live--
  }

  draw(ctx: CanvasRenderingContext2D, to: ToScreen, dpr: number, trails: boolean) {
    const { width, height } = ctx.canvas
    ctx.clearRect(0, 0, width, height)
    ctx.globalCompositeOperation = 'lighter'
    const dot = 2 * dpr
    ctx.fillStyle = 'rgb(255 255 255 / 0.4)'
    ctx.beginPath()
    for (let p = 0; p < MAX; p++)
      if (this.state[p] === 2) {
        const [sx, sy] = to(this.x[p] + Math.sin(this.time * 1.3 + this.ph[p]) * 1.2, this.y[p] + Math.cos(this.time * 1.1 + this.ph[p] * 1.7) * 1.2)
        ctx.rect(sx, sy, dot, dot)
      }
    ctx.fill()
    ctx.fillStyle = 'rgb(255 255 255 / 0.85)'
    ctx.strokeStyle = 'rgb(255 255 255 / 0.35)'
    ctx.lineWidth = 1.5 * dpr
    ctx.beginPath()
    const heads: number[] = []
    for (let p = 0; p < MAX; p++)
      if (this.state[p] === 1 || this.state[p] === 3) {
        const [sx, sy] = to(this.x[p], this.y[p])
        heads.push(sx, sy)
        if (trails) {
          const [tx, ty] = to(this.x[p] - this.ux[p] * 16, this.y[p] - this.uy[p] * 16)
          ctx.moveTo(tx, ty)
          ctx.lineTo(sx, sy)
        }
      }
    ctx.stroke()
    ctx.beginPath()
    for (let i = 0; i < heads.length; i += 2) ctx.rect(heads[i] - dpr, heads[i + 1] - dpr, 2.5 * dpr, 2.5 * dpr)
    ctx.fill()
  }
}
