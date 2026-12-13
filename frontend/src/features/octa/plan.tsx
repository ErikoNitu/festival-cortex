// Înainte: "what if". Run a scenario, then read what it changes: money, crowds per zone and hour,
// what to buy and by when, power. Everything comes from models (via the twin's layers).
import { useEffect, useMemo, useState } from 'react'
import { models, twin, type Campaign, type Envelope, type Learning, type ScenarioSummary } from './api'
import type { Layer } from './layers'
import { setRoute, type OctaRoute } from './route'
import { loadScenarios, toast, useOcta } from './store'
import { Inventory } from './inventory'
import { Row, Section, Tabs, ZoneRows } from './ui'
import { unmangle, type World } from './world'

export const DAYS = [
  { date: '2027-07-07', short: 'Mie', long: 'Miercuri 7 iulie' },
  { date: '2027-07-08', short: 'Joi', long: 'Joi 8 iulie' },
  { date: '2027-07-09', short: 'Vin', long: 'Vineri 9 iulie' },
  { date: '2027-07-10', short: 'Sâm', long: 'Sâmbătă 10 iulie' },
  { date: '2027-07-11', short: 'Dum', long: 'Duminică 11 iulie' },
]
/** A festival evening hour in Romania's time (UTC+3 in July) as UTC; 24+ is past midnight. */
export function utcAt(day: number, hourRo: number) {
  const [y, m, d] = DAYS[day].date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, hourRo - 3)).toISOString().replace('.000Z', 'Z')
}
export const hourLabel = (h: number) => `${String(h % 24).padStart(2, '0')}:00`
const eur = (n?: number | null) => (n == null ? '–' : `${Math.round(n).toLocaleString('ro-RO')} €`)
const signed = (n: number, unit = '') => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(Math.round(n)).toLocaleString('ro-RO')}${unit}`

/** The zones' readings for the chosen layer, moment and scenario. */
export function usePlanZones(layer: Layer | undefined, scenario: string, day: number, hour: number) {
  const [envs, setEnvs] = useState<Record<string, Envelope>>({})
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!layer || layer.kind !== 'heatmap') return
    let live = true
    setLoading(true)
    twin
      .batch({
        kind: 'zone',
        types: layer.type,
        scenario,
        at: utcAt(day, hour),
      })
      .then(
        (b) =>
          live &&
          setEnvs(
            Object.fromEntries(
              Object.entries(b.entities)
                .map(([id, l]) => [id, l[layer.type]])
                .filter(([, e]) => e),
            ),
          ),
      )
      .catch(() => live && setEnvs({}))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [layer, scenario, day, hour])
  return { envs, loading }
}

export function PlanBoard({
  world,
  route,
  hovered,
  onHover,
  layer,
  envs,
}: {
  world: World
  route: OctaRoute
  hovered?: string
  onHover: (id: string | null) => void
  layer: Layer
  envs: Record<string, Envelope>
}) {
  const tab = route.tab || 'zone'
  return (
    <>
      <Tabs
        value={tab}
        onChange={(t) => setRoute({ tab: t === 'zone' ? '' : t, sel: '' })}
        items={[
          ['zone', 'Zone'],
          ['scenarii', 'Scenarii'],
          ['vanzari', 'Vânzări'],
          ['achizitii', 'Achiziții'],
          ['buget', 'Buget'],
          ['inventar', 'Inventar'],
          ['energie', 'Energie'],
        ]}
      />
      {tab === 'zone' && (
        <ZoneRows
          world={world}
          envs={envs}
          layer={layer}
          sel={route.sel}
          hovered={hovered}
          onHover={onHover}
          scenario={route.scenario}
          curveFrom={utcAt(route.day, 12)}
          curveTo={utcAt(route.day, 28)}
          curveMark={(route.hour - 12) / 16}
        />
      )}
      {tab === 'scenarii' && <Scenarios route={route} />}
      {tab === 'vanzari' && <Sales route={route} />}
      {tab === 'achizitii' && <Procurement route={route} hovered={hovered} onHover={onHover} />}
      {tab === 'buget' && <Budget route={route} />}
      {/* Long lists: pointing at a row while scrolling must not light zones on the map (a click still selects). */}
      {tab === 'inventar' && <Inventory route={route} onHover={noop} world={world} />}
      {tab === 'energie' && <Energy world={world} route={route} hovered={undefined} onHover={noop} />}
    </>
  )
}

// ---------- Scenarii: build multi-event scenarios (campaigns + artist announcements), simulate, pick ----------
type Announcement = { date: string; popularity: number; artist?: string; headliner?: boolean }
type Req = { campaigns?: Campaign[]; announcements?: Announcement[] }
export const campaignOf = (s?: ScenarioSummary | null) => (s?.request as Req | undefined)?.campaigns?.[0]

function describeCampaign(c: Campaign): string {
  const kind = KINDS.find(([k]) => k === c.kind)?.[1] ?? c.kind
  const what = c.kind === 'discount' || c.kind === 'flash' ? `${kind} ${c.discount_pct ?? ''}%` : c.kind === 'fixed_price' ? `${kind} ${c.price_eur ?? ''} €` : kind
  const types = c.ticket_types.map((t) => TICKETS.find(([k]) => k === t)?.[1] ?? t).join(', ')
  const when = c.end && c.end !== c.start ? `${shortDate(c.start)}–${shortDate(c.end)}` : shortDate(c.start)
  return `${what} · ${types} · ${when}`
}

function describeAnnouncement(a: Announcement): string {
  const who = a.artist?.trim() || (a.headliner ? 'Headliner' : 'Artist')
  return `🎤 ${who} (${Math.round(a.popularity * 100)}%) · ${shortDate(a.date)}`
}

/** Human-readable summary of all events (campaigns + artist announcements) in a scenario. */
export function scenarioName(s: ScenarioSummary) {
  if (s.scenario_id === 'baseline') return 'De bază (fără campanie)'
  const req = s.request as Req | undefined
  const parts = [
    ...(req?.announcements ?? []).map(describeAnnouncement),
    ...(req?.campaigns ?? []).map(describeCampaign),
  ]
  if (!parts.length) return s.scenario_id
  return parts.length <= 2 ? parts.join(' + ') : `${parts[0]} + ${parts.length - 1} alte ev.`
}
const TICKETS: [string, string][] = [
  ['pass', 'Abonament'],
  ['vip', 'VIP'],
  ['day-wed', 'Mie'],
  ['day-thu', 'Joi'],
  ['day-fri', 'Vin'],
  ['day-sat', 'Sâm'],
  ['day-sun', 'Dum'],
]
const KINDS: [Campaign['kind'], string][] = [
  ['discount', 'Reducere'],
  ['1+1', '1+1'],
  ['fixed_price', 'Preț fix'],
  ['flash', 'Flash'],
]

const PRESETS: { label: string; campaigns: Campaign[]; announcements: Announcement[] }[] = [
  {
    label: '🎤 Anunț Travis Scott (Headliner)',
    campaigns: [],
    announcements: [{ artist: 'Travis Scott', date: '2027-03-15', popularity: 0.98, headliner: true }],
  },
  {
    label: '🎤 Headliner + 1+1 Joi',
    campaigns: [{ kind: '1+1', start: '2027-03-20', end: '2027-03-22', ticket_types: ['day-thu'] }],
    announcements: [{ artist: 'Playboi Carti', date: '2027-03-12', popularity: 0.95, headliner: true }],
  },
  {
    label: '📅 Plan primăvară (3 evenimente)',
    campaigns: [{ kind: 'flash', start: '2027-03-25', end: '2027-03-26', discount_pct: 25, ticket_types: ['vip', 'day-thu'] }],
    announcements: [
      { artist: 'Future', date: '2027-03-10', popularity: 0.92, headliner: true },
      { artist: 'Don Toliver', date: '2027-04-12', popularity: 0.85, headliner: false },
    ],
  },
]

function Scenarios({ route }: { route: OctaRoute }) {
  const list = useOcta((s) => s.scenarios)
  const up = useOcta((s) => s.modelsUp)
  const [evTab, setEvTab] = useState<'artist' | 'campaign'>('artist')
  // Campaign draft
  const [kind, setKind] = useState<Campaign['kind']>('1+1')
  const [types, setTypes] = useState<string[]>(['day-thu'])
  const [start, setStart] = useState('2027-03-01')
  const [end, setEnd] = useState('2027-03-03')
  const [pct, setPct] = useState(20)
  const [price, setPrice] = useState(49)
  // Artist announcement draft
  const [artist, setArtist] = useState('Travis Scott')
  const [annDate, setAnnDate] = useState('2027-03-15')
  const [pop, setPop] = useState(95)
  const [headliner, setHeadliner] = useState(true)
  // Queued events for multi-event scenario
  const [queuedCampaigns, setQueuedCampaigns] = useState<Campaign[]>([])
  const [queuedAnns, setQueuedAnns] = useState<Announcement[]>([])
  const [running, setRunning] = useState<string | null>(null)
  const [step, setStep] = useState('')
  if (up === false) return <ModelsDown />

  const draftCampaign = (): Campaign => ({
    kind,
    start,
    end,
    ticket_types: types,
    ...(kind === 'discount' || kind === 'flash' ? { discount_pct: pct } : {}),
    ...(kind === 'fixed_price' ? { price_eur: price } : {}),
  })
  const draftAnnouncement = (): Announcement => ({
    artist: artist.trim() || 'Headliner surpriză',
    date: annDate,
    popularity: Math.max(0.1, Math.min(1, pop / 100)),
    headliner,
  })

  const addDraft = () => {
    if (evTab === 'artist') {
      if (!annDate) return
      setQueuedAnns((q) => [...q, draftAnnouncement()])
    } else {
      if (!types.length || !start) return
      setQueuedCampaigns((q) => [...q, draftCampaign()])
    }
  }

  const runScenario = async (campaigns: Campaign[], announcements: Announcement[]) => {
    if (!campaigns.length && !announcements.length) return
    try {
      setStep('Trimit scenariul la modele…')
      const { scenario_id } = await models.create(campaigns, announcements)
      setRunning(scenario_id)
      // Progress the person can follow (goal-gradient): sales → people → zones → risks and purchases.
      const steps = ['Vânzări și prezență pe zile…', 'Ocupare pe zone și ore…', 'Risc, energie și achiziții…']
      for (let i = 0; i < 120; i++) {
        setStep(steps[Math.min(steps.length - 1, Math.floor(i / 3))])
        const s = await models.get(scenario_id)
        if (s.status === 'completed' || s.status === 'failed' || s.error) {
          await loadScenarios()
          setRunning(null)
          setStep('')
          if (s.status === 'failed' || s.error) toast(`Scenariul n-a mers: ${s.error ?? s.status}`, 'error')
          else {
            setRoute({ scenario: scenario_id, tab: 'vanzari' })
            toast('Scenariu gata: harta, vânzările și achizițiile arată acum scenariul')
          }
          return
        }
        await new Promise((r) => setTimeout(r, 1500))
      }
      setRunning(null)
      setStep('')
      toast('Scenariul durează neobișnuit de mult; apare în listă când e gata.', 'error')
    } catch (e) {
      setRunning(null)
      setStep('')
      toast(`Nu am putut porni scenariul: ${e instanceof Error ? e.message : e}`, 'error')
    }
  }

  const runCurrent = () => {
    // If user queued multiple events, run them all; otherwise run the currently filled draft directly.
    if (queuedCampaigns.length || queuedAnns.length) {
      void runScenario(queuedCampaigns, queuedAnns)
    } else if (evTab === 'artist') {
      void runScenario([], [draftAnnouncement()])
    } else {
      void runScenario([draftCampaign()], [])
    }
  }

  const totalQueued = queuedCampaigns.length + queuedAnns.length
  const canRun = !running && (totalQueued > 0 || (evTab === 'artist' ? !!annDate : types.length > 0 && !!start))

  return (
    <div className="oscroll">
      <Section title="Scenarii rapide (demo)">
        <div className="chips">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="chip"
              disabled={!!running}
              onClick={() => {
                setQueuedCampaigns(p.campaigns)
                setQueuedAnns(p.announcements)
                void runScenario(p.campaigns, p.announcements)
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </Section>
      <Section title="Construiește scenariu (unul sau mai multe evenimente)">
        <div className="oform">
          <div className="seg" role="radiogroup" aria-label="Tip eveniment">
            <button type="button" role="radio" aria-checked={evTab === 'artist'} onClick={() => setEvTab('artist')}>
              🎤 Anunț artist
            </button>
            <button type="button" role="radio" aria-checked={evTab === 'campaign'} onClick={() => setEvTab('campaign')}>
              🏷️ Campanie bilete
            </button>
          </div>

          {evTab === 'artist' ? (
            <>
              <div className="form-2">
                <label className="field">
                  <span className="label">Artist / Headliner</span>
                  <input className="input" type="text" value={artist} placeholder="ex. Travis Scott" onChange={(e) => setArtist(e.target.value)} />
                </label>
                <label className="field">
                  <span className="label">Data anunțului</span>
                  <input className="input date-input" type="date" value={annDate} onChange={(e) => setAnnDate(e.target.value)} />
                </label>
              </div>
              <label className="field">
                <span className="label">
                  Impact / Popularitate: <b className="num">{pop}%</b>
                </span>
                <input type="range" min={30} max={100} step={5} value={pop} onChange={(e) => setPop(Number(e.target.value))} />
              </label>
              <div className="field">
                <span className="label" id="hl-l">
                  Poziția pe afiș
                </span>
                <div className="seg" role="radiogroup" aria-labelledby="hl-l">
                  <button type="button" role="radio" aria-checked={headliner} onClick={() => setHeadliner(true)}>
                    Headliner (Main Stage)
                  </button>
                  <button type="button" role="radio" aria-checked={!headliner} onClick={() => setHeadliner(false)}>
                    Restul afișului
                  </button>
                </div>
                <p className="hint">Un headliner aduce public nou de 1,5 ori mai mult decât un artist de aceeași popularitate din restul afișului.</p>
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <span className="label" id="k-l">
                  Tip
                </span>
                <div className="seg" role="radiogroup" aria-labelledby="k-l">
                  {KINDS.map(([k, l]) => (
                    <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span className="label" id="t-l">
                  Pe ce bilete
                </span>
                <div className="chips" role="group" aria-labelledby="t-l">
                  {TICKETS.map(([k, l]) => (
                    <button
                      key={k}
                      type="button"
                      className={`chip${types.includes(k) ? ' on' : ''}`}
                      aria-pressed={types.includes(k)}
                      onClick={() => setTypes((t) => (t.includes(k) ? t.filter((x) => x !== k) : [...t, k]))}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div className="form-2">
                <label className="field">
                  <span className="label">De la</span>
                  <input className="input date-input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
                </label>
                <label className="field">
                  <span className="label">Până la</span>
                  <input className="input date-input" type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
                </label>
              </div>
              {(kind === 'discount' || kind === 'flash') && (
                <label className="field">
                  <span className="label">
                    Reducere: <b className="num">{pct}%</b>
                  </span>
                  <input type="range" min={5} max={60} step={5} value={pct} onChange={(e) => setPct(Number(e.target.value))} />
                </label>
              )}
              {kind === 'fixed_price' && (
                <label className="field">
                  <span className="label">Preț (€)</span>
                  <input className="input" type="number" min={1} value={price} onChange={(e) => setPrice(Number(e.target.value))} />
                </label>
              )}
            </>
          )}

          {totalQueued > 0 && (
            <div className="field">
              <span className="label">Evenimente programate ({totalQueued})</span>
              <div className="chips">
                {queuedAnns.map((a, idx) => (
                  <button
                    key={`a-${idx}`}
                    type="button"
                    className="chip on"
                    title="Scoate din scenariu"
                    onClick={() => setQueuedAnns((q) => q.filter((_, i) => i !== idx))}
                  >
                    {describeAnnouncement(a)} ×
                  </button>
                ))}
                {queuedCampaigns.map((c, idx) => (
                  <button
                    key={`c-${idx}`}
                    type="button"
                    className="chip on"
                    title="Scoate din scenariu"
                    onClick={() => setQueuedCampaigns((q) => q.filter((_, i) => i !== idx))}
                  >
                    {describeCampaign(c)} ×
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="form-act">
            <button type="button" className="btn" disabled={!!running} onClick={addDraft}>
              + Adaugă în listă
            </button>
            <button className="btn primary" disabled={!canRun} aria-busy={!!running} onClick={runCurrent}>
              {totalQueued > 1 ? `Simulează (${totalQueued} ev.)` : 'Simulează'}
            </button>
            {step && <span className="muted">{step}</span>}
          </div>
        </div>
      </Section>
      <Section title="Scenarii rulate">
        <ul className="olist">
          {[...list].reverse().map((s) => (
            <Row
              key={s.scenario_id}
              id={s.scenario_id}
              sel={route.scenario === s.scenario_id}
              hov={false}
              onHover={() => {}}
              onOpen={() => setRoute({ scenario: s.scenario_id })}
              title={scenarioName(s)}
              meta={<span>{s.status === 'completed' ? `${(s.tickets ?? 0).toLocaleString('ro-RO')} bilete` : s.status}</span>}
              side={<b className="num">{eur(s.revenue_eur)}</b>}
            />
          ))}
        </ul>
      </Section>
    </div>
  )
}

function ModelsDown() {
  return (
    <div className="oempty">
      <b>Modelele nu răspund</b>
      <p>
        Scenariile, vânzările, achizițiile și energia vin de la serviciul de prognoză (models). Pornește-l (`make -C models serve`) sau cere echipei să-l pună pe server lângă twin.
      </p>
    </div>
  )
}

// ---------- Vânzări: the curve, baseline vs scenario, with its band ----------
function Sales({ route }: { route: OctaRoute }) {
  const up = useOcta((s) => s.modelsUp)
  const [base, setBase] = useState<Envelope | null>(null)
  const [sc, setSc] = useState<Envelope | null>(null)
  const [summary, setSummary] = useState<ScenarioSummary | null>(null)
  useEffect(() => {
    const last = (r: { points: Envelope[] }) => r.points.at(-1) ?? null
    twin
      .series('festival:bp2027', 'sales.forecast', 'baseline')
      .then((r) => setBase(last(r)))
      .catch(() => setBase(null))
    if (route.scenario !== 'baseline')
      twin
        .series('festival:bp2027', 'sales.forecast', route.scenario)
        .then((r) => setSc(last(r)))
        .catch(() => setSc(null))
    else setSc(null)
    models
      .get(route.scenario)
      .then(setSummary)
      .catch(() => setSummary(null))
  }, [route.scenario])
  if (up === false && !base) return <ModelsDown />
  const b = (base?.payload as { curve?: Curve; revenue_eur?: number }) ?? {}
  const s = (sc?.payload as { curve?: Curve }) ?? {}
  const d = summary?.delta_vs_baseline
  return (
    <div className="oscroll">
      <div className="obig">
        <span className="label">Încasări estimate{route.scenario !== 'baseline' ? ' cu campania' : ''}</span>
        <b className="num">{eur(summary?.revenue_eur ?? b.revenue_eur)}</b>
        {summary?.revenue_p10_eur != null && (
          <small className="muted num">
            între {eur(summary.revenue_p10_eur)} și {eur(summary.revenue_p90_eur)}
          </small>
        )}
        {d && route.scenario !== 'baseline' && (
          <span className={`delta${d.revenue_eur >= 0 ? ' up' : ''}`}>
            {signed(d.revenue_eur, ' €')} față de bază · {signed(d.tickets)} bilete
          </span>
        )}
      </div>
      {b.curve && <SalesChart base={b.curve} scenario={s.curve} campaign={campaignOf(summary)} />}
      {summary?.by_type && (
        <Section title="Pe tipuri de bilet">
          <ul className="olist">
            {TICKETS.map(([k, l]) => (
              <li key={k} className="orow static">
                <div className="orow-main">
                  <span className="orow-title">{l}</span>
                  <span className="orow-side num">{(summary.by_type?.[k] ?? 0).toLocaleString('ro-RO')}</span>
                  <span className="orow-end num">{d && route.scenario !== 'baseline' ? signed(d.by_type[k] ?? 0) : ''}</span>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {summary?.attendance_days && (
        <Section title="Oameni pe zi">
          <ul className="olist">
            {summary.attendance_days.map((a, i) => (
              <li key={a.date} className="orow static">
                <div className="orow-main">
                  <span className="orow-title">{DAYS.find((x) => x.date === a.date)?.long ?? a.date}</span>
                  <span className="orow-side num">{Math.round(a.people).toLocaleString('ro-RO')}</span>
                  <span className="orow-end num">{d && route.scenario !== 'baseline' ? signed(d.attendance[i]?.people ?? 0) : ''}</span>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}

type Curve = { date: string; sold: number; p10: number; p90: number; observed?: boolean }[]
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** Tickets sold so far (the curve is already cumulative): baseline dashed, the scenario solid, the campaign's days shaded. */
function SalesChart({ base, scenario, campaign }: { base: Curve; scenario?: Curve; campaign?: { start: string; end?: string } }) {
  const w = 560
  const h = 200
  const all = [...base, ...(scenario ?? [])]
  const t0 = Date.parse(base[0].date)
  const t1 = Math.max(...all.map((p) => Date.parse(p.date)))
  const X = (iso: string) => ((Date.parse(iso) - t0) / (t1 - t0 || 1)) * w
  const top = Math.max(1, ...all.map((p) => p.p90 ?? p.sold))
  const Y = (v: number) => h - 6 - (v / top) * (h - 20)
  const line = (c: Curve) => c.map((p) => `${X(p.date).toFixed(1)},${Y(p.sold).toFixed(1)}`).join(' ')
  const band = (c: Curve) => {
    const f = c.filter((p) => !p.observed)
    return `${f.map((p) => `${X(p.date).toFixed(1)},${Y(p.p90 ?? p.sold).toFixed(1)}`).join(' ')} ${[...f]
      .reverse()
      .map((p) => `${X(p.date).toFixed(1)},${Y(p.p10 ?? p.sold).toFixed(1)}`)
      .join(' ')}`
  }
  const today = base.findLast((p) => p.observed)
  const end = (scenario ?? base).at(-1)!
  return (
    <figure className="ochart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Bilete vândute până la festival: ${end.sold.toLocaleString('ro-RO')}`}>
        {campaign && <rect x={X(campaign.start)} width={Math.max(3, X(campaign.end ?? campaign.start) - X(campaign.start))} y={0} height={h} className="window" />}
        <polygon points={band(scenario ?? base)} className="band" />
        <polyline points={line(base)} className="base" />
        {scenario && <polyline points={line(scenario)} className="sc" />}
        {today && <line x1={X(today.date)} x2={X(today.date)} y1={0} y2={h} className="now" />}
      </svg>
      <div className="oaxis num" aria-hidden="true">
        <span>{shortDate(base[0].date)}</span>
        {today && (
          <span className="now" style={{ left: `${(X(today.date) / w) * 100}%` }}>
            azi
          </span>
        )}
        {campaign && (
          <span className="win" style={{ left: `${(X(campaign.start) / w) * 100}%` }}>
            campania
          </span>
        )}
        <span>{shortDate(end.date)}</span>
      </div>
      <figcaption>
        <span className="key base">De bază</span>
        {scenario && <span className="key sc">Cu campania</span>}
        <span className="key band">interval probabil (p10–p90)</span>
      </figcaption>
    </figure>
  )
}

// ---------- Achiziții: what to order, by when, and what waiting costs ----------
/** Self-learning: shortage tickets from the last edition corrected this edition's sizing. */
function Learned({ names }: { names: Record<string, string> }) {
  const [l, setL] = useState<Learning | null>(null)
  useEffect(() => void models.learning().then(setL).catch(() => setL(null)), [])
  if (!l) return null
  const last = l.history.at(-1)
  const rows = Object.entries(l.factors).filter(([, f]) => Math.abs(f - 1) >= 0.01)
  const name = (k: string) => names[k] ?? k.replace('item:', '').replace(/-/g, ' ')
  return (
    <Section title="Învățat din teren">
      {rows.length ? (
        <ul className="olist">
          {rows.map(([k, f]) => {
            const ev = last?.evidence[k]
            return (
              <li key={k} className="orow">
                <b>{name(k)}</b>{' '}
                <span className="num">{f > 1 ? '+' : '−'}{Math.round(Math.abs(f - 1) * 100)}%</span>
                {ev && <small className="muted"> · {ev.shortage_tickets} tichete de lipsă, {ev.overstock_tickets} de surplus (ediția {last?.edition})</small>}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="hint">Încă nicio corecție. După festival, tichetele „s-au terminat prelungitoarele” sau „au rămas toalete nefolosite” ajustează necesarul ediției următoare.</p>
      )}
      <img className="olearn" src="/models/learning.png" alt="Simulare pe mai multe ediții: cheltuielile de urgență scad pe măsură ce modelul învață din tichetele de lipsă" />
      <p className="hint">Simulare pe 4 ediții: regulile de bază subestimează nevoia; din tichetele de lipsă modelul își corectează necesarul, iar cumpărăturile de urgență scad la zero.</p>
    </Section>
  )
}

function Procurement({ route, hovered, onHover }: { route: OctaRoute; hovered?: string; onHover: (id: string | null) => void }) {
  const up = useOcta((s) => s.modelsUp)
  const [items, setItems] = useState<Envelope[] | null>(null)
  useEffect(() => {
    twin
      .batch({
        kind: 'item',
        types: 'procurement.recommendation',
        scenario: route.scenario,
      })
      .then((b) =>
        setItems(
          Object.values(b.entities)
            .map((l) => l['procurement.recommendation'])
            .filter(Boolean),
        ),
      )
      .catch(() => setItems([]))
  }, [route.scenario])
  if (items && !items.length)
    return up === false ? (
      <ModelsDown />
    ) : (
      <div className="oempty">
        <b>Nicio recomandare încă</b>
        <p>Rulează un scenariu: modelele calculează din el ce trebuie cumpărat și până când.</p>
      </div>
    )
  const sorted = [...(items ?? [])].sort((a, b) => String((a.payload as { order_by?: string }).order_by).localeCompare(String((b.payload as { order_by?: string }).order_by)))
  const NAME: Record<string, string> = {
    'item:fences': 'Garduri',
    'item:toilets': 'Toalete',
    'item:generators': 'Generatoare',
    'item:security-crews': 'Echipe de pază',
    'item:ambulances': 'Ambulanțe',
    'item:water': 'Apă',
    'item:barriers': 'Bariere',
  }
  const n = (v?: number) => Math.round(v ?? 0).toLocaleString('ro-RO')
  return (
    <div className="oscroll">
      <div className="ocols two" aria-hidden="true">
        <span>Ce și cât</span>
        <span>Comandă până pe</span>
      </div>
      <ul className="olist">
        {sorted.map((e) => {
          const p = e.payload as { quantity: number; unit?: string; quantity_p90?: number; order_by?: string; cost_now_eur?: number; cost_late_eur?: number; savings_eur?: number; rationale?: string; label?: string }
          const days = p.order_by ? Math.ceil((Date.parse(p.order_by) - Date.now()) / 86400000) : null
          const label = p.label ? unmangle(p.label) : ''
          const name = NAME[e.entity] ?? (label ? label[0].toUpperCase() + label.slice(1) : e.entity.replace('item:', '').replace(/-/g, ' '))
          return (
            <Row
              key={e.entity}
              id={e.entity}
              sel={route.sel === e.entity}
              hov={hovered === e.entity}
              onHover={onHover}
              onOpen={() => setRoute({ sel: route.sel === e.entity ? '' : e.entity })}
              urgent={days != null && days <= 14 && p.quantity > 0}
              title={
                <>
                  {name} · <span className="num">{n(p.quantity)}</span> {p.unit}
                </>
              }
              meta={
                p.quantity > 0 ? (
                  <span className="num">
                    {eur(p.cost_now_eur)} acum · {eur(p.cost_late_eur)} dacă întârzii
                  </span>
                ) : (
                  <span>nu e nevoie, după prognoza asta</span>
                )
              }
              side={
                <span className="odue num">
                  <b>{p.order_by ? new Date(p.order_by).toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '–'}</b>
                  {days != null && <small>{days > 0 ? `în ${days} zile` : 'a trecut'}</small>}
                </span>
              }
            >
              <p className="orow-detail">
                {unmangle(p.rationale ?? '')} În cazul rău: {n(p.quantity_p90 ?? p.quantity)} {p.unit}.
              </p>
            </Row>
          )
        })}
      </ul>
      <Learned names={NAME} />
    </div>
  )
}

// ---------- Buget: the pre-event budget the general director approves ----------
type BudgetLine = {
  item: string
  label?: string
  department: string
  quantity: number
  unit?: string
  cost_eur: number
  contingency_eur: number
  approve_by: string
  cost_if_late_eur: number
  savings_eur: number
  loss_breakdown?: Record<string, number>
}
type BudgetPayload = {
  lines: BudgetLine[]
  by_department: Record<string, { cost_eur: number; contingency_eur: number; savings_eur: number; lines: number }>
  total_eur: number
  contingency_eur: number
  total_if_late_eur: number
  savings_eur: number
}
// shortcut: share of purchases made at the last minute today vs with Cortex, a pitch assumption; replace with the organizers' real figure.
const LATE_NOW = 0.02
const LATE_CORTEX = 0.002
const pct = (x: number) => `${(x * 100).toLocaleString('ro-RO', { maximumFractionDigits: 1 })}%`
const LOSS: Record<string, string> = {
  base_price_eur: 'preț normal',
  rush_price_eur: 'suprapreț de urgență',
  rush_logistics_eur: 'transport urgent',
  stockout_risk_eur: 'risc de stoc epuizat',
  flat_staffing_eur: 'personal fix la vârf',
}
const noop = () => {}
const ITEM_NAME: Record<string, string> = { 'item:security-crews': 'echipe de pază', 'staff:shifts': 'personal pe ture' }
function Budget({ route }: { route: OctaRoute }) {
  const up = useOcta((s) => s.modelsUp)
  const [b, setB] = useState<BudgetPayload | null | undefined>(undefined)
  useEffect(() => {
    twin
      .state('festival:bp2027', route.scenario)
      .then((s) => setB((s.layers['budget.proposal']?.payload as BudgetPayload | undefined) ?? null))
      .catch(() => setB(null))
  }, [route.scenario])
  if (b === null)
    return up === false ? (
      <ModelsDown />
    ) : (
      <div className="oempty">
        <b>Nicio propunere de buget încă</b>
        <p>Modelele o calculează odată cu achizițiile, pentru fiecare scenariu.</p>
      </div>
    )
  if (!b) return null
  const n = (v?: number) => Math.round(v ?? 0).toLocaleString('ro-RO')
  const depts = Object.entries(b.by_department).sort((x, y) => y[1].cost_eur - x[1].cost_eur)
  return (
    <div className="oscroll">
      <Section title="Propunere de buget pre-event">
        <p className="orow-detail">
          <b className="num">{eur(b.total_eur)}</b> dacă se aprobă la timp (plus rezervă <span className="num">{eur(b.contingency_eur)}</span>).
        </p>
        <p className="orow-detail">
          Dacă azi ~{pct(LATE_NOW)} din achiziții ajung cumpărate în ultimul moment și Cortex coboară asta la ~{pct(LATE_CORTEX)}, supraprețul evitat e{' '}
          <b className="num">{eur((LATE_NOW - LATE_CORTEX) * b.savings_eur)}</b> pe ediție.
        </p>
        <p className="hint">
          Calcul: ({pct(LATE_NOW)} − {pct(LATE_CORTEX)}) × {eur(b.savings_eur)}, adică diferența de cost dintre a cumpăra totul în ultima săptămână ({eur(b.total_if_late_eur)}: preț de urgență, transport urgent, risc de stoc epuizat) și la data recomandată. Se economisește doar supraprețul, nu tot costul achiziției. Procentele sunt o ipoteză; de confirmat cu organizatorii.
        </p>
      </Section>
      <Section title="Pe departamente">
        <ul className="olist">
          {depts.map(([d, v]) => (
            <Row key={d} id={`dept:${d}`} sel={false} hov={false} onHover={noop} onOpen={noop} title={<>{d[0].toUpperCase() + d.slice(1)}</>} meta={<span className="num">{eur(v.cost_eur)} · +{eur(v.savings_eur)} dacă totul se decide în ultimul moment</span>} side={<span className="num">{v.lines === 1 ? '1 linie' : `${v.lines} linii`}</span>} />
          ))}
        </ul>
      </Section>
      <Section title="Linii de aprobat, după termen">
        <ul className="olist">
          {b.lines.map((l) => {
            const name = ITEM_NAME[l.item] ?? (l.label ? unmangle(l.label) : l.item)
            const sel = route.sel === `budget:${l.item}`
            return (
              <Row
                key={l.item}
                id={`budget:${l.item}`}
                sel={sel}
                hov={false}
                onHover={noop}
                onOpen={() => setRoute({ sel: sel ? '' : `budget:${l.item}` })}
                title={
                  <>
                    {name[0].toUpperCase() + name.slice(1)} · <span className="num">{n(l.quantity)}</span> {l.unit}
                  </>
                }
                meta={
                  <span className="num">
                    {eur(l.cost_eur)} la timp · {eur(l.cost_if_late_eur)} târziu
                  </span>
                }
                side={
                  <span className="odue num">
                    <b>{new Date(l.approve_by).toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', timeZone: 'UTC' })}</b>
                    <small>aprobă până pe</small>
                  </span>
                }
              >
                <p className="orow-detail">
                  {l.department}: dacă se aprobă târziu,{' '}
                  {Object.entries(l.loss_breakdown ?? {})
                    .filter(([, v]) => v > 0)
                    .map(([k, v]) => `${LOSS[k] ?? k} ${eur(v)}`)
                    .join(' + ')}
                  . Rezervă până la p90: {eur(l.contingency_eur)}.
                </p>
              </Row>
            )
          })}
        </ul>
      </Section>
    </div>
  )
}

// ---------- Energie: kW by hour for the chosen day, the peak, and who draws it ----------
function Energy({ world, route, hovered, onHover }: { world: World; route: OctaRoute; hovered?: string; onHover: (id: string | null) => void }) {
  const up = useOcta((s) => s.modelsUp)
  const [rows, setRows] = useState<{ entity: string; time: string; kw: number }[] | null>(null)
  useEffect(() => {
    models
      .layers(route.scenario)
      .then((s) =>
        setRows(
          ((s.layers?.power ?? []) as {
            entity: string
            time: string
            kw: number
          }[]) || [],
        ),
      )
      .catch(() => setRows([]))
  }, [route.scenario])
  const day = DAYS[route.day].date
  const { hours, peak, byZone } = useMemo(() => {
    const from = Date.parse(utcAt(route.day, 12))
    const to = Date.parse(utcAt(route.day, 28))
    const inDay = (rows ?? []).filter((r) => Date.parse(r.time) >= from && Date.parse(r.time) <= to)
    const hours = new Map<string, number>()
    const byZone = new Map<string, number>()
    for (const r of inDay) {
      hours.set(r.time, (hours.get(r.time) ?? 0) + r.kw)
      byZone.set(r.entity, Math.max(byZone.get(r.entity) ?? 0, r.kw))
    }
    const list = [...hours.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    const peak = list.reduce((m, x) => (x[1] > m[1] ? x : m), ['', 0] as [string, number])
    return {
      hours: list,
      peak,
      byZone: [...byZone.entries()].sort((a, b) => b[1] - a[1]),
    }
  }, [rows, route.day])
  if (rows && !rows.length)
    return up === false ? (
      <ModelsDown />
    ) : (
      <div className="oempty">
        <b>Nu există încă prognoza de energie</b>
      </div>
    )
  const w = 560
  const h = 160
  const max = Math.max(1, ...hours.map((x) => x[1]))
  return (
    <div className="oscroll">
      <div className="obig">
        <span className="label">Vârful zilei · {DAYS[route.day].long}</span>
        <b className="num">{Math.round(peak[1]).toLocaleString('ro-RO')} kW</b>
        {peak[0] && (
          <small className="muted">
            la ora{' '}
            {new Date(peak[0]).toLocaleTimeString('ro-RO', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Europe/Bucharest',
            })}
          </small>
        )}
      </div>
      {hours.length > 1 && (
        <figure className="ochart">
          <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Consum pe ore, ${day}`}>
            {hours.map(([t, kw], i) => {
              const bw = w / hours.length
              const bh = (kw / max) * (h - 20)
              return <rect key={t} x={i * bw + 2} y={h - 4 - bh} width={bw - 4} height={bh} className={t === peak[0] ? 'peak' : ''} />
            })}
          </svg>
          <figcaption>
            <span>12:00</span>
            <span>20:00</span>
            <span>04:00</span>
          </figcaption>
        </figure>
      )}
      <Section title="Cine consumă cel mai mult (vârf)">
        <ul className="olist">
          {byZone.slice(0, 12).map(([id, kw]) => (
            <Row
              key={id}
              id={id}
              sel={route.sel === id}
              hov={hovered === id}
              onHover={onHover}
              onOpen={() => setRoute({ sel: route.sel === id ? '' : id })}
              title={world.zoneById[id]?.name ?? id}
              side={<b className="num">{Math.round(kw).toLocaleString('ro-RO')} kW</b>}
            />
          ))}
        </ul>
      </Section>
    </div>
  )
}
