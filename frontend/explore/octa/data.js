// Real data for the prototypes: the twin through /twin/ (Vite proxy locally, nginx on the server).
export const twin = (path) => fetch('/twin' + path).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status} ${path}`))))

export const DAYS = [
  { date: '2027-07-07', label: 'Mie', long: 'Miercuri 7' },
  { date: '2027-07-08', label: 'Joi', long: 'Joi 8' },
  { date: '2027-07-09', label: 'Vin', long: 'Vineri 9' },
  { date: '2027-07-10', label: 'Sâm', long: 'Sâmbătă 10' },
  { date: '2027-07-11', label: 'Dum', long: 'Duminică 11' },
]
/** A festival "evening hour" in Romania's time (UTC+3 in July) as UTC. 12..28: 24+ is past midnight. */
export const utcAt = (date, hourRo) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, hourRo - 3)).toISOString().replace('.000Z', 'Z')
}
export const roClock = (iso) => new Date(iso).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' })
export const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 1 ? 'acum' : m < 60 ? `${m} min` : `${Math.round(m / 60)} h` }
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

export async function loadWorld() {
  const [map, registry] = await Promise.all([twin('/map'), twin('/registry')])
  const zones = map.features.filter((f) => f.properties.id?.startsWith('zone:'))
  const assets = map.features.filter((f) => f.properties.id?.startsWith('asset:'))
  // Local metres around the venue's middle (equirectangular is exact enough over 1.5 km).
  const pts = zones.flatMap((f) => f.geometry.coordinates[0])
  const lon0 = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const lat0 = pts.reduce((s, p) => s + p[1], 0) / pts.length
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540
  const P = ([lon, lat]) => [(lon - lon0) * kx, -(lat - lat0) * ky]
  const all = pts.map(P)
  const pad = 60
  const box = { x: Math.min(...all.map((p) => p[0])) - pad, y: Math.min(...all.map((p) => p[1])) - pad }
  box.w = Math.max(...all.map((p) => p[0])) + pad - box.x
  box.h = Math.max(...all.map((p) => p[1])) + pad - box.y
  const layers = registry.types.filter((t) => t.display && t.display.layer && t.display.layer !== 'none')
  return { map, zones, assets, P, box, layers, registry: registry.types }
}

/** An SVG of the venue: zones as paths (with data-id), context lines, labels; fills are set by the caller. */
export function mapSvg(world, { labels = true, assets = false, zoneClass = () => '' } = {}) {
  const { zones, P, box, map } = world
  const path = (ring) => 'M' + ring.map((p) => P(p).map((v) => v.toFixed(1)).join(',')).join('L') + 'Z'
  const line = (coords) => 'M' + coords.map((p) => P(p).map((v) => v.toFixed(1)).join(',')).join('L')
  const ctx = (map.context?.osm_polygons || []).map((o) => `<path class="ctx" d="${path(o.ring)}"/>`).join('')
  const coast = map.context?.coastline ? `<path class="coast" d="${line(map.context.coastline)}"/>` : ''
  const rail = map.context?.railway ? `<path class="ctx" d="${line(map.context.railway)}" stroke-dasharray="2 3"/>` : ''
  const zs = zones
    .filter((f) => f.properties.kind !== 'path')
    .sort((a, b) => (b.properties.area_m2 || 0) - (a.properties.area_m2 || 0))
    .map((f) => `<path class="zone ${zoneClass(f)}" data-id="${f.properties.id}" d="${path(f.geometry.coordinates[0])}"><title>${esc(f.properties.name)}</title></path>`)
    .join('')
  const paths = zones.filter((f) => f.properties.kind === 'path').map((f) => `<path d="${path(f.geometry.coordinates[0])}" fill="rgb(255 255 255 / 0.05)" stroke="none"/>`).join('')
  const as = assets ? world.assets.filter((a) => a.geometry.type === 'Point').map((a) => { const [x, y] = P(a.geometry.coordinates); return `<circle class="asset" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.2"/>` }).join('') : ''
  const lb = labels
    ? zones.filter((f) => f.properties.kind !== 'path' && (f.properties.area_m2 || 0) > 6000).map((f) => { const [x, y] = P(f.properties.centroid); return `<text class="zlabel" x="${x}" y="${y - 6}" text-anchor="middle">${esc(f.properties.name)}</text><text class="zval" data-val="${f.properties.id}" x="${x}" y="${y + 12}" text-anchor="middle"></text>` }).join('')
    : ''
  return `<svg class="map" viewBox="${box.x} ${box.y} ${box.w} ${box.h}" preserveAspectRatio="xMidYMid meet"><g>${ctx}${rail}${coast}${paths}${zs}${as}${lb}</g></svg>`
}

/** White ramp by load (DESIGN.md §0.3): 4–60 % opacity; over the limit = hatching (applied via class). */
export function paint(svg, values) {
  svg.querySelectorAll('.zone').forEach((el) => {
    const v = values[el.dataset.id]
    el.style.fill = v == null ? 'transparent' : v > 1 ? 'url(#hatch)' : `rgb(255 255 255 / ${(0.04 + Math.min(1, v) * 0.56).toFixed(2)})`
  })
  svg.querySelectorAll('[data-val]').forEach((el) => {
    const v = values[el.dataset.val]
    el.textContent = v == null ? '' : `${Math.round(v * 100)}%`
  })
  if (!svg.querySelector('#hatch')) svg.insertAdjacentHTML('afterbegin', '<defs><pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="9" height="9" fill="rgb(255 255 255 / 0.5)"/><rect width="4" height="9" fill="#050505"/></pattern></defs>')
}

/** zone id -> share of capacity, from a state/batch answer. */
export function loads(batch, type) {
  const out = {}
  for (const [id, layers] of Object.entries(batch.entities || {})) {
    const e = layers[type]
    if (e && e.payload.capacity) out[id] = e.payload.people / e.payload.capacity
  }
  return out
}

export async function incidents() {
  const b = await twin('/state/batch?kind=incident')
  return Object.entries(b.entities || {})
    .map(([id, l]) => ({ id, rep: l['incident.reported'], upd: l['incident.updated'] }))
    .filter((x) => x.rep)
    .sort((a, b) => b.rep.payload.severity - a.rep.payload.severity || new Date(b.rep.time) - new Date(a.rep.time))
}

export const CATEGORY = { medical: 'Medical', security: 'Securitate', crowd: 'Aglomerație', technical: 'Tehnic', logistics: 'Logistică', 'lost-found': 'Pierdute', artist: 'Artiști' }
