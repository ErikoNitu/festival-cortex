// Octa (frontend/DESIGN.md §0): the board says what, the map says where. Înainte = what if; Live = now.
import { Bot, Layers, Pause, Play, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { twin, type Envelope } from './api'
import { maxOf, read, type Layer } from './layers'
import { isOpen, LiveBoard } from './live'
import { OctaMap, type Mark } from './OctaMap'
import { DAYS, hourLabel, PlanBoard, scenarioName, usePlanZones, utcAt } from './plan'
import { setRoute, useRoute } from './route'
import { simPlay, simStop, start, useOcta } from './store'
import './octa.css'

export function OctaApp() {
  const route = useRoute()
  const world = useOcta((s) => s.world)
  const layers = useOcta((s) => s.layers)
  const loadError = useOcta((s) => s.loadError)
  const [hovered, setHovered] = useState<string | null>(null)
  const [assistant, setAssistant] = useState(false)
  useEffect(() => void start(), [])
  useEffect(() => {
    document.title = route.mode === 'live' ? 'Cortex · Live' : 'Cortex · Înainte'
  }, [route.mode])

  const live = route.mode === 'live'
  const heatmaps = layers.filter((l) => l.kind === 'heatmap' && (live ? l.live : !l.live))
  const layer = heatmaps.find((l) => l.type === route.layer) ?? heatmaps.find((l) => l.type === (live ? 'zone.occupancy' : 'zone.forecast.occupancy')) ?? heatmaps[0]
  const plan = usePlanZones(live ? undefined : layer, route.scenario, route.day, route.hour)
  const zonesLive = useOcta((s) => s.zonesLive)
  const envs = live ? zonesLive : plan.envs

  // Keyboard: Esc closes what is open; ? shows the shortcuts in the assistant panel's footer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return
      if (e.key === 'Escape') route.sel ? setRoute({ sel: '' }) : setAssistant(false)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [route.sel])

  if (loadError)
    return (
      <div className="octa">
        <main className="ofail">
          <h1>Cortex</h1>
          <p>Twin-ul nu răspunde ({loadError}). Harta, ocuparea și incidentele vin de la el; reîncerc când îl pornești.</p>
          <button className="btn primary" onClick={() => location.reload()}>
            Încearcă din nou
          </button>
        </main>
      </div>
    )
  if (!world || !layer)
    return (
      <div className="octa">
        <main className="ofail" role="status">
          <p>Se deschide harta festivalului…</p>
        </main>
      </div>
    )

  return (
    <div className="octa">
      <Header route={route} onAssistant={() => setAssistant((a) => !a)} />
      <div className="obody">
        <aside className="oboard" aria-label={live ? 'Ce se întâmplă acum' : 'Prognoze și scenarii'}>
          {assistant ? (
            <Assistant onClose={() => setAssistant(false)} />
          ) : live ? (
            <LiveBoard world={world} route={route} hovered={hovered ?? undefined} onHover={setHovered} layer={layer} />
          ) : (
            <PlanBoard world={world} route={route} hovered={hovered ?? undefined} onHover={setHovered} layer={layer} envs={envs} />
          )}
        </aside>
        <MapPane world={world} route={route} layer={layer} heatmaps={heatmaps} envs={envs} hovered={hovered} onHover={setHovered} loading={!live && plan.loading} />
      </div>
      <Toasts />
    </div>
  )
}

function Header({ route, onAssistant }: { route: ReturnType<typeof useRoute>; onAssistant: () => void }) {
  const conn = useOcta((s) => s.conn)
  const sim = useOcta((s) => s.sim)
  const scenarios = useOcta((s) => s.scenarios)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [])
  const live = route.mode === 'live'
  return (
    <header className="otop">
      <a className="obrand" href="/" aria-label="Cortex, pagina de start">
        Cortex
      </a>
      <nav className="seg" aria-label="Mod">
        <a href="/octa" aria-current={!live ? 'page' : undefined} onClick={(e) => (e.preventDefault(), setRoute({ mode: 'plan', sel: '' }, true))}>
          Înainte
        </a>
        <a href="/octa/live" aria-current={live ? 'page' : undefined} onClick={(e) => (e.preventDefault(), setRoute({ mode: 'live', sel: '' }, true))}>
          Live
        </a>
      </nav>
      {!live ? (
        <div className="otime">
          <label className="oscen">
            <span className="sr-only">Scenariu</span>
            <select className="input select-input" value={route.scenario} onChange={(e) => setRoute({ scenario: e.target.value })}>
              <option value="baseline">De bază</option>
              {scenarios
                .filter((s) => s.scenario_id !== 'baseline' && s.status === 'completed')
                .map((s) => (
                  <option key={s.scenario_id} value={s.scenario_id}>
                    {scenarioName(s)}
                  </option>
                ))}
            </select>
          </label>
          <div className="seg" role="group" aria-label="Ziua">
            {DAYS.map((d, i) => (
              <button key={d.date} aria-pressed={route.day === i} onClick={() => setRoute({ day: i })} title={d.long}>
                {d.short}
              </button>
            ))}
          </div>
          <label className="ohour">
            <span className="sign num">{hourLabel(route.hour)}</span>
            <input
              type="range"
              min={12}
              max={28}
              value={route.hour}
              onChange={(e) => setRoute({ hour: Number(e.target.value) })}
              aria-label="Ora"
              aria-valuetext={hourLabel(route.hour)}
            />
          </label>
        </div>
      ) : (
        <div className="otime">
          <span className={`oconn ${conn}`} role="status">
            <i aria-hidden="true" /> {conn === 'live' ? 'live' : conn === 'connecting' ? 'mă conectez…' : 'fără legătură · reîncerc'}
          </span>
          {sim.allowed && (
            <button className="btn ghost" onClick={() => void (sim.running ? simStop() : simPlay())} title="Doar pentru demo: reia seara de sâmbătă">
              {sim.running ? <Pause size={15} strokeWidth={1.75} aria-hidden="true" /> : <Play size={15} strokeWidth={1.75} aria-hidden="true" />}
              {sim.running
                ? `Scenariu · ${sim.simTime ? new Date(sim.simTime).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }) : ''}`
                : 'Pornește scenariul'}
            </button>
          )}
          <span className="oclock num">
            {new Date(now).toLocaleTimeString('ro-RO', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Europe/Bucharest',
            })}
          </span>
        </div>
      )}
      <div className="otop-end">
        <a className="btn ghost wide-only" href="https://hack.alexmicu.site/" target="_blank" rel="noreferrer">
          Tichete ↗
        </a>
        <button className="btn ghost" onClick={onAssistant} aria-label="Asistent">
          <Bot size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="wide-only">Asistent</span>
        </button>
      </div>
    </header>
  )
}

function MapPane({
  world,
  route,
  layer,
  heatmaps,
  envs,
  hovered,
  onHover,
  loading,
}: {
  world: NonNullable<ReturnType<typeof useOcta.getState>['world']>
  route: ReturnType<typeof useRoute>
  layer: Layer
  heatmaps: Layer[]
  envs: Record<string, Envelope>
  hovered: string | null
  onHover: (id: string | null) => void
  loading: boolean
}) {
  const incidents = useOcta((s) => s.incidents)
  const staff = useOcta((s) => s.staffStatus)
  const layers = useOcta((s) => s.layers)
  const live = route.mode === 'live'
  const points = layers.filter((l) => l.kind === 'points' && (live ? l.live : !l.live))
  const [on, setOn] = useState<Record<string, boolean>>({
    'incident.reported': true,
  })
  // Forecast point layers (gate queues, sponsor traffic…): whatever the registry lists as points.
  const [pointEnvs, setPointEnvs] = useState<Record<string, Envelope[]>>({})
  const [picker, setPicker] = useState(false)
  const pickerRef = useRef<HTMLDivElement>(null)
  // The layer menu closes on Escape or a click elsewhere, and gives focus back to its button.
  useEffect(() => {
    if (!picker) return
    const away = (e: PointerEvent) => !pickerRef.current?.contains(e.target as Node) && setPicker(false)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setPicker(false)
      pickerRef.current?.querySelector('button')?.focus()
    }
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc, true)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('keydown', esc, true)
    }
  }, [picker])

  const shown = points.filter((l) => on[l.type]).map((l) => l.type)
  const shownKey = shown.join(',')
  useEffect(() => {
    if (live || !shownKey) return
    let alive = true
    twin
      .batch({ types: shownKey, scenario: route.scenario, at: utcAt(route.day, route.hour) })
      .then((b) => {
        if (!alive) return
        const by: Record<string, Envelope[]> = {}
        for (const layers of Object.values(b.entities)) for (const e of Object.values(layers)) (by[e.type] ??= []).push(e)
        setPointEnvs(by)
      })
      .catch(() => alive && setPointEnvs({}))
    return () => {
      alive = false
    }
  }, [live, shownKey, route.scenario, route.day, route.hour])

  const zones = world.zones
  const max = useMemo(
    () =>
      maxOf(
        layer,
        zones.map((z) => envs[z.id]),
      ),
    [layer, envs, zones],
  )
  const readings = useMemo(() => Object.fromEntries(zones.map((z) => [z.id, read(layer, envs[z.id], max)])), [zones, envs, layer, max])

  const marks: Mark[] = []
  if (live && on['incident.reported']) {
    const perZone: Record<string, number> = {}
    for (const i of Object.values(incidents).filter(isOpen)) {
      const p = i.reported.payload as {
        zone?: string
        severity?: number
        category?: string
      }
      const z = world.zoneById[p.zone ?? '']
      if (!z) continue
      const n = (perZone[z.id] = (perZone[z.id] ?? 0) + 1)
      marks.push({
        id: i.id,
        at: [z.center[0] + (n - 1) * 34, z.center[1] + 40],
        look: (p.severity ?? 3) >= 5 ? 'urgent' : (p.severity ?? 3) >= 4 ? 'strong' : (p.severity ?? 3) >= 3 ? 'ring' : 'dot',
        label: 'URGENT',
        size: 9,
      })
    }
  }
  if (live && on['staff.status']) {
    let k = 0
    for (const [id, e] of Object.entries(staff)) {
      const p = e.payload as { available?: boolean; zone?: string }
      const z = world.zoneById[p.zone ?? '']
      if (!z || k++ > 1500) continue
      // spread people inside their zone, deterministically by id
      let hsh = 0
      for (const c of id) hsh = (hsh * 31 + c.charCodeAt(0)) | 0
      const r = Math.sqrt(z.usable || 400) * 0.35
      marks.push({
        id,
        at: [z.center[0] + ((hsh & 255) / 255 - 0.5) * r, z.center[1] + (((hsh >> 8) & 255) / 255 - 0.5) * r],
        look: p.available ? 'dot' : 'hollow',
        size: 2.4,
      })
    }
  }
  if (!live) {
    const assetAt = (id: string) => world.assets.find((x) => x.id === id)?.at
    for (const l of points.filter((x) => on[x.type])) {
      const list = pointEnvs[l.type] ?? []
      const top = maxOf(l, list) || 1
      for (const e of list) {
        const at = world.zoneById[e.entity]?.center ?? assetAt(e.entity)
        const r = read(l, e, top)
        if (!at || !r) continue
        marks.push({ id: e.entity, at, look: 'square', size: 4 + Math.min(1, r.level) * 10, label: `${l.name}: ${r.text}` })
      }
    }
  }

  const select = (id: string) => {
    if (id.startsWith('zone:'))
      setRoute({
        sel: route.sel === id ? '' : id,
        tab: '' + (live ? 'zone' : ''),
      })
    else if (id.startsWith('incident:')) setRoute({ sel: id }, true)
    else if (id.startsWith('staff:')) setRoute({ sel: id, tab: 'oameni' })
    else setRoute({ sel: id })
  }

  return (
    <section className="omap-pane" aria-label="Harta">
      <OctaMap
        world={world}
        readings={readings}
        marks={marks}
        selected={route.sel || undefined}
        hovered={hovered ?? undefined}
        onHover={onHover}
        onSelect={select}
        overlay={
          <div className="olayers" ref={pickerRef}>
            <button className="chip" aria-expanded={picker} onClick={() => setPicker((p) => !p)}>
              <Layers size={15} strokeWidth={1.75} aria-hidden="true" /> {layer.name}
              {!live && (
                <span className="muted">
                  {' '}
                  · {DAYS[route.day].short} {hourLabel(route.hour)}
                </span>
              )}
            </button>
            {picker && (
              <div className="olayers-pop" role="dialog" aria-label="Straturi">
                <span className="label">Pe zone (din registrul twin-ului)</span>
                {heatmaps.map((l) => (
                  <label key={l.type} className="oradio">
                    <input type="radio" name="olayer" checked={l.type === layer.type} onChange={() => setRoute({ layer: l.type })} /> {l.name}
                    {l.unit && <small className="muted"> {l.unit === 'people' ? 'oameni' : l.unit}</small>}
                  </label>
                ))}
                {points.length > 0 && <span className="label">Puncte</span>}
                {points.map((l) => (
                  <label key={l.type} className="oradio">
                    <input type="checkbox" checked={!!on[l.type]} onChange={(e) => setOn((o) => ({ ...o, [l.type]: e.target.checked }))} /> {l.name}
                  </label>
                ))}
              </div>
            )}
          </div>
        }
        caption={
          <>
            <Legend layer={layer} />
            {loading && <span className="muted">se încarcă…</span>}
          </>
        }
      />
    </section>
  )
}

function Legend({ layer }: { layer: Layer }) {
  return (
    <span className="olegend">
      <i className="ramp" aria-hidden="true" />
      {layer.relativeTo ? '0% → plin' : layer.unit === '0-1' ? 'risc mic → mare' : 'puțin → mult'}
      <i className="hatch" aria-hidden="true" /> {layer.relativeTo ? 'peste capacitate' : layer.unit === '0-1' ? 'risc ≥ 0,8' : ''}
    </span>
  )
}

function Assistant({ onClose }: { onClose: () => void }) {
  return (
    <div className="osheet">
      <div className="osheet-head">
        <h2>Asistent</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Închide asistentul">
          <X size={18} strokeWidth={1.75} />
        </button>
      </div>
      <p>
        Asistentul (brain-ul din <code>CLAUDE.md</code>, <code>POST /chat</code>) nu e încă construit, așa că nu pot răspunde la întrebări aici. Până atunci, tot ce ar ști el e pe
        ecran:
      </p>
      <ul className="olist plain">
        <li>
          <b>„Ce probleme avem la main stage?”</b> → Live, clic pe Main Stage: ocuparea și incidentele ei.
        </li>
        <li>
          <b>„Ce se întâmplă dacă dăm 1+1 joi?”</b> → Înainte · Scenarii · Simulează.
        </li>
        <li>
          <b>„Ce trebuie comandat?”</b> → Înainte · Achiziții.
        </li>
      </ul>
      <p className="muted">Scurtături: Esc închide ce e deschis.</p>
    </div>
  )
}

function Toasts() {
  const toasts = useOcta((s) => s.toasts)
  return (
    <div className="otoasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`otoast${t.tone === 'error' ? ' error' : ''}`}>
          {t.text}
        </div>
      ))}
    </div>
  )
}
