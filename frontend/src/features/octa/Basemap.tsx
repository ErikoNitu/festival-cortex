// The official map drawn under the twin's zones (Nibiru, night palette): sea and sand, streets, railway,
// surfaces, building footprints with their shadows, stage roofs, ferris wheel, courts, trees, planets,
// parked cars, tents, buses. The geometry comes from basemap.ts; this only turns it into SVG strings, once
// (memo on the data), so panning and zooming never rebuild it. Colours live in octa.css (.obase).
import { memo, useMemo } from 'react'
import { CAR_COLORS, TENT_COLORS, type BaseMap } from './basemap-data'
import type { XY } from './world'

const f1 = (v: number) => Math.round(v * 10) / 10
const D = (pts: XY[], close = false) => 'M' + pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L') + (close ? 'Z' : '')
const circ = (x: number, y: number, r: number) => `M${f1(x - r)} ${f1(y)}a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0`
const rect = (x: number, y: number, w: number, h: number) => `M${f1(x)} ${f1(y)}h${f1(w)}v${f1(h)}h${f1(-w)}z`
const shade = (hex: string, k: number) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')
const NIGHT = 0.62 // the prototype dims cars, tents and planets at night

const SURF: Record<string, string> = { iarbă: 'o-grass', beton: 'o-conc', terasă: 'o-terr', piațetă: 'o-plaza', alee: 'o-alley', nisip: 'o-sand' }
const FLAT = ['fence', 'track', 'park', 'bus', 'camp', 'court_p', 'court_b', 'skate']
const MED = 'M-2.3-7h4.6v4.7h4.7v4.6h-4.7v4.7h-4.6v-4.7h-4.7v-4.6h4.7z'

export const Basemap = memo(function Basemap({ base }: { base: BaseMap }) {
  const g = useMemo(() => {
    const { coast, rail } = base
    // buildings: shadows, bodies, then tops (stage outlines, medical crosses, ferris wheel, court lines)
    let sh = ''
    let body = ''
    let top = ''
    for (const b of base.bld) {
      const dx = Math.min(b.h, 12) * 0.28
      const dy = Math.min(b.h, 12) * 0.4
      const flat = FLAT.includes(b.kind)
      if (!flat) sh += `<path class="shadow" d="${D(b.ring.map((p) => [p[0] + dx, p[1] + dy] as XY), true)}"/>`
      body += `<path class="k-${b.kind}${flat ? '' : ' bstroke'}" d="${D(b.ring, true)}"/>`
      if (b.kind === 'stage') {
        const vert = /^[EW]$/.test(b.face ?? '')
        body += `<path d="${D(b.ring, true)}" fill="url(#ob-stp${vert ? 'v' : 'h'})"/>`
        top += `<path d="${D(b.ring, true)}" fill="none" stroke="#fff" stroke-width=".8" opacity=".7"/>`
      }
      if (b.kind === 'med') top += `<g transform="translate(${f1(b.c[0])} ${f1(b.c[1])}) scale(${Math.max(0.6, Math.min(1.6, Math.sqrt(b.area) / 22))})"><path d="${MED}" fill="#fff"/></g>`
      if (b.kind === 'wheel') {
        const r = Math.max(b.bb.x1 - b.bb.x0, b.bb.y1 - b.bb.y0) / 2 + 3
        const [x, y] = b.c
        top += `<circle cx="${x + 2}" cy="${y + 3}" r="${r}" fill="rgb(0 0 0 / .16)"/><g transform="translate(${f1(x)} ${f1(y)}) scale(${r / 13})"><circle r="13" fill="none" stroke="#E0157A" stroke-width="1.6"/><circle r="8" fill="none" stroke="#F48CC4" stroke-width=".8"/>${Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * 6.283
          return `<path d="M0 0L${f1(Math.cos(a) * 13)} ${f1(Math.sin(a) * 13)}" stroke="#7B2D6B" stroke-width=".7"/><circle cx="${f1(Math.cos(a) * 13)}" cy="${f1(Math.sin(a) * 13)}" r="1.6" fill="${i % 2 ? '#fff' : '#F48CC4'}"/>`
        }).join('')}<circle r="2.6" fill="#7B2D6B"/></g>`
      }
      if (b.kind === 'court_p' || b.kind === 'court_b') top += `<path d="M${f1(b.bb.x0)} ${f1(b.c[1])}H${f1(b.bb.x1)}" stroke="#fff" stroke-width=".5" opacity=".8"/>`
    }
    // planets and domes
    let defs = ''
    let pl = ''
    base.prop.forEach((q, i) => {
      if (q.type !== 'sphere' && q.type !== 'dome') return
      const [x, y] = q.xy
      const r = q.type === 'dome' ? q.h : q.h * 1.25
      const c1 = shade(q.color || '#cc88cc', NIGHT)
      const c2 = shade(c1, 0.55)
      const ring = q.type === 'sphere' && (q.color ?? '').toLowerCase() === '#d9b87c'
      defs += `<radialGradient id="ob-pg${i}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".25" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient><clipPath id="ob-cpg${i}"><circle cx="${f1(x)}" cy="${f1(y)}" r="${r}"/></clipPath>`
      pl += `<circle cx="${f1(x + 1.6)}" cy="${f1(y + 2.2)}" r="${r}" fill="rgb(0 0 0 / .2)"/>`
      if (ring) pl += `<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${r * 1.9}" ry="${r * 0.5}" fill="none" stroke="#F4DDF8" stroke-width="1.4" transform="rotate(-18 ${f1(x)} ${f1(y)})" opacity=".6"/>`
      pl += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${r}" fill="url(#ob-pg${i})"/>`
      if (q.type === 'sphere' && i % 2) pl += `<g clip-path="url(#ob-cpg${i})" opacity=".3">${[-0.5, 0, 0.5].map((o) => `<rect x="${f1(x - r)}" y="${f1(y + o * r - 0.6)}" width="${2 * r}" height="${f1(r * 0.35)}" fill="${c2}" transform="rotate(-20 ${f1(x)} ${f1(y)})"/>`).join('')}</g>`
    })
    // parked cars and tents, one path per colour
    const carD = CAR_COLORS.map(() => '')
    for (const c of base.cars) carD[c.c] += rect(c.x, c.y, 3, 6.4)
    const tentD = TENT_COLORS.map(() => '')
    let ridge = ''
    for (const t of base.tents) {
      tentD[t.c] += rect(t.x, t.y, 5.2, 6.8)
      ridge += `M${f1(t.x + 2.6)} ${f1(t.y)}v6.8`
    }
    let buses = ''
    if (base.buses) {
      const bb = base.buses
      for (let i = 0; i < 5; i++) {
        const x = bb.x0 + 16 + i * 14
        const y = bb.y0 + 18 + (i % 2) * 18
        buses += `<g transform="translate(${f1(x)} ${f1(y)}) rotate(${-28 + (i % 2) * 6})"><rect x="-3.4" y="-1" width="7.2" height="26" rx="2" fill="rgb(0 0 0 / .15)"/><rect x="-3.6" y="-2" width="7.2" height="26" rx="2" fill="#F8B6D8" stroke="#E0157A" stroke-width=".8"/><path d="M-2.4 3h4.8M-2.4 8h4.8M-2.4 13h4.8M-2.4 18h4.8" stroke="#7B2D6B" stroke-width="2.2"/></g>`
      }
    }
    const trees = (a: [number, number, number][], dx = 0, dy = 0) => a.map(([x, y, r]) => circ(x + dx, y + dy, r)).join('')
    return {
      sea: coast ? `<path class="sea" d="${D([...coast.shore, [coast.shore.at(-1)![0] + 1200, coast.shore.at(-1)![1]], [coast.shore[0][0] + 1200, coast.shore[0][1]]], true)}"/><path class="sand" d="${D(coast.sand, true)}"/><path class="foam" d="${D(coast.shore)}"/>${coast.waves.map((w, i) => `<path class="wave" d="${D(w)}" stroke-dashoffset="${i * 7}"/>`).join('')}` : '',
      roads: coast ? `<path class="road" stroke-width="22" d="${D(coast.dn39)}"/><path class="roadline" d="${D(coast.dn39)}"/><path class="road" stroke-width="15" d="${D(coast.costin)}"/><path class="roadline" d="${D(coast.costin)}"/>` : '',
      rail: rail ? `<path class="o-rail" d="${D(rail.ring, true)}"/><path class="sleepers" d="${D(rail.line)}"/><path class="rail" d="${D(offsetLine(rail.line, 1.4))}"/><path class="rail" d="${D(offsetLine(rail.line, -1.4))}"/>` : '',
      surf: Object.entries(SURF).map(([t, c]) => `<g class="${c}">` + base.surf.filter((q) => q.type === t).map((q) => `<path d="${D(q.ring, true)}"/>`).join('') + '</g>').join(''),
      defs,
      sh,
      body,
      top,
      pl,
      cars: CAR_COLORS.map((c, i) => `<path d="${carD[i]}" fill="${shade(c, NIGHT)}" stroke="${shade(c, NIGHT)}" stroke-width=".6" stroke-linejoin="round"/>`).join(''),
      tents: TENT_COLORS.map((c, i) => `<path d="${tentD[i]}" fill="${shade(c, NIGHT)}" stroke="${shade(c, NIGHT)}" stroke-width=".8" stroke-linejoin="round"/>`).join('') + `<path d="${ridge}" stroke="rgb(0 0 0 / .22)" stroke-width=".6" fill="none"/>`,
      buses,
      treeSh: trees(base.trees, 1.6, 2.2),
      tree1: trees(base.trees),
      tree2: trees(base.treesHi),
    }
  }, [base])
  const [hx, hy] = base.heli
  const lc = base.levelCrossing
  const html = (s: string) => ({ dangerouslySetInnerHTML: { __html: s } })
  return (
    <g className="obase" pointerEvents="none">
      <defs>
        <pattern id="ob-stph" width="5" height="5" patternUnits="userSpaceOnUse">
          <rect width="2.4" height="5" fill="#7B2D6B" opacity=".7" />
        </pattern>
        <pattern id="ob-stpv" width="5" height="5" patternUnits="userSpaceOnUse">
          <rect width="5" height="2.4" fill="#7B2D6B" opacity=".7" />
        </pattern>
        <g {...html(g.defs)} />
      </defs>
      <rect className="ground" x={-3000} y={-3000} width={6000} height={6000} />
      <g {...html(g.sea)} />
      <g {...html(g.roads)} />
      <g {...html(g.rail)} />
      <g {...html(g.surf)} />
      <g {...html(g.sh)} />
      <g {...html(g.body)} />
      <g {...html(g.top)} />
      {lc && (
        <g transform={`translate(${lc[0]} ${lc[1]})`}>
          <path d="M-6 -7h12M-6 7h12" stroke="#E0157A" strokeWidth={2} strokeDasharray="1.6 1.6" />
        </g>
      )}
      <g {...html(g.cars)} />
      <g {...html(g.buses)} />
      <g transform={`translate(${hx} ${hy})`}>
        <circle r={21} className="heli" />
        <circle r={16} fill="none" stroke="#fff" strokeWidth={1.4} opacity={0.5} />
        <text y={7} className="heli-h">
          H
        </text>
      </g>
      <g {...html(g.tents)} />
      <g {...html(g.pl)} />
      <path className="t-sh" d={g.treeSh} />
      <path className="t-1" d={g.tree1} />
      <path className="t-2" d={g.tree2} />
    </g>
  )
})

function offsetLine(pts: XY[], d: number): XY[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [p[0] + ((b[1] - a[1]) / L) * d, p[1] - ((b[0] - a[0]) / L) * d]
  })
}

/** Captions, building names (only up close) and the letters on the stages; screen-sized through --ps on the svg. */
export const BaseLabels = memo(function BaseLabels({ base }: { base: BaseMap }) {
  return (
    <g className="obase" pointerEvents="none">
      {base.labels.map((l) => (
        <g key={l.text} transform={`translate(${f1(l.xy[0])} ${f1(l.xy[1])}) rotate(${l.rot})`}>
          <g className="ps">
            {l.text.split('\n').map((t, i) => (
              <text key={i} className={`lab${l.small ? ' s' : ''}`} y={i * 22}>
                {t}
              </text>
            ))}
          </g>
        </g>
      ))}
      {base.bld
        .filter((b) => b.name && b.kind !== 'park' && b.kind !== 'bus' && b.area > 18)
        .map((b, i) => (
          <g key={i} className="l2" transform={`translate(${f1(b.c[0])} ${f1(b.c[1] + 3)})`}>
            <g className="ps">
              <text className="lab t">{b.name}</text>
            </g>
          </g>
        ))}
      {base.badges.map((b) => (
        <g key={b.id} transform={`translate(${f1(b.xy[0])} ${f1(b.xy[1])})`}>
          <g className="ps">
            <circle className="badge" r={11} />
            <text className="badgetx" y={4.3}>
              {b.letter}
            </text>
          </g>
        </g>
      ))}
    </g>
  )
})
