// Inventar: every asset on the map and every thing the models say to buy, as a searchable table of rows.
import { Search } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { useOcta } from './store'
import { twin, type InventoryResponse, type InventoryRow } from './api'
import './inventory.css'
import type { OctaRoute } from './route'
import { Row } from './ui'
import type { World } from './world'

// [code, label]
const KIND: Record<string, [string, string]> = {
  food_stall: ['FOOD', 'Stand mâncare'], cctv: ['CAM', 'Cameră CCTV'], toilet_block: ['WC', 'Toalete'], bar: ['BAR', 'Bar'],
  water_point: ['APĂ', 'Punct de apă'], fire_point: ['PSI', 'Punct PSI'], generator: ['GEN', 'Generator'], medical_point: ['MED', 'Punct medical'],
  security_post: ['SEC', 'Post securitate'], emergency_exit: ['EXIT', 'Ieșire de urgență'], power_board: ['TAB', 'Tablou electric'], fence: ['GRD', 'Gard'],
  topup_point: ['TOP', 'Încărcare brățări'], screen: ['LED', 'Ecran'], info_point: ['INFO', 'Punct info'], charging: ['CHG', 'Încărcare telefoane'],
  gate: ['POR', 'Poartă'], atm: ['ATM', 'Bancomat'], stage_structure: ['SCN', 'Structură scenă'], ambulance_access: ['AMB', 'Acces ambulanță'],
  lockers: ['LCK', 'Lockere'], bus_bay: ['BUS', 'Stație autobuz'], video_dispatch: ['VID', 'Dispecerat video'], helipad: ['HEL', 'Heliport'],
  level_crossing: ['CF', 'Trecere CF'],
}
const DEPT: Record<string, string> = { 'd-sec': 'Securitate', 'd-med': 'Medical', 'd-fnb': 'Food & băuturi', 'd-fac': 'Facilități', 'd-tech': 'Tehnic', 'd-ops': 'Operațiuni' }
const GROUP: [string, string][] = [['', 'Toate'], ['asset', 'Echipamente'], ['item', 'Achiziții']]
const COLS: [string, string][] = [['name', 'Nume'], ['kind', 'Tip'], ['zone', 'Zonă'], ['quantity', 'Cantitate'], ['order_by', 'Comandă până la'], ['cost_now_eur', 'Cost acum']]
const PAGE = 200
const kindOf = (k: string) => KIND[k] ?? [k.slice(0, 4).toUpperCase(), k]
const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('ro-RO') : v == null || v === '' ? '—' : String(v))
const eur = (v?: number | null) => (v == null ? '—' : `${Math.round(v).toLocaleString('ro-RO')} €`)
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '—')

/** The most telling number of an asset: throughput, kW, capacity, lanes, else its count. */
function metric(r: InventoryRow) {
  if (r.group === 'item') return `${n(r.quantity)} ${r.unit ?? ''}`.trim() + (r.order_by ? ` · până pe ${day(r.order_by)}` : '')
  const a = r.attrs ?? {}
  if (a.throughput_per_h != null) return `${n(a.throughput_per_h)} /h`
  if (a.kw != null) return `${n(a.kw)} kW`
  if (a.capacity != null) return `${n(a.capacity)} loc.`
  if (a.lanes != null) return `${n(a.lanes)} culoare`
  return r.quantity != null && r.quantity !== 1 ? `${n(r.quantity)} buc.` : ''
}

export function Inventory({ route, onHover, world }: { route: OctaRoute; onHover: (id: string | null) => void; world: World }) {
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [group, setGroup] = useState('')
  const [dept, setDept] = useState<string[]>([])
  const [kind, setKind] = useState('')
  const [zone, setZone] = useState('')
  const [sort, setSort] = useState('name')
  const [asc, setAsc] = useState(true)
  const [limit, setLimit] = useState(PAGE)
  const [open, setOpen] = useState('')
  const [data, setData] = useState<InventoryResponse | null>(null)
  const [err, setErr] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 200)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(t.tagName)) {
        e.preventDefault()
        input.current?.focus()
      }
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])
  // Any filter change starts again from the first page.
  const key = [dq, group, dept.join(), kind, zone, sort, asc, route.scenario].join('|')
  useEffect(() => setLimit(PAGE), [key])
  useEffect(() => {
    let live = true
    twin
      .inventory({ q: dq, group, department: dept.join(','), kind, zone, scenario: route.scenario || 'baseline', sort, order: asc ? 'asc' : 'desc', limit: String(limit), offset: '0' })
      .then((d) => live && (setData(d), setErr(false)))
      .catch(() => live && setErr(true))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, limit])

  // the facilities in the list appear on the map (map points only; procurement items have none)
  useEffect(() => useOcta.setState({ shownAssets: (data?.rows ?? []).filter((r) => r.group === 'asset').map((r) => r.id) }), [data])
  useEffect(() => () => useOcta.setState({ shownAssets: [] }), [])

  const f = data?.facets
  const active = !!(q || group || dept.length || kind || zone)
  const reset = () => (setQ(''), setGroup(''), setDept([]), setKind(''), setZone(''))
  const zoneName = (id: string) => world.zoneById[id]?.name ?? id.replace('zone:', '')
  const sortBy = (c: string) => (c === sort ? setAsc(!asc) : (setSort(c), setAsc(true)))

  return (
    <div className="oscroll">
      <div className="osearch-row">
        <label className="search">
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Caută: porți, toalete, generatoare, garduri…" aria-label="Caută în inventar" />
        </label>
        <div className="seg" role="group" aria-label="Grup">
          {GROUP.map(([k, label]) => (
            <button key={k} aria-pressed={group === k} onClick={() => setGroup(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="inv-filters">
        {Object.entries(DEPT).map(([k, label]) => (
          <button key={k} className={`chip${dept.includes(k) ? ' on' : ''}`} aria-pressed={dept.includes(k)} onClick={() => setDept(dept.includes(k) ? dept.filter((d) => d !== k) : [...dept, k])}>
            <i className={`inv-dot ${k}`} aria-hidden="true" />
            {label} <span className="num">{f?.department?.[k] ?? 0}</span>
          </button>
        ))}
      </div>
      <div className="inv-filters inv-selects">
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tip">
          <option value="">Toate tipurile</option>
          {Object.entries(f?.kind ?? {}).map(([k, c]) => (
            <option key={k} value={k}>{kindOf(k)[1]} ({c})</option>
          ))}
        </select>
        <select value={zone} onChange={(e) => setZone(e.target.value)} aria-label="Zonă">
          <option value="">Toate zonele</option>
          {Object.entries(f?.zone ?? {}).map(([k, c]) => (
            <option key={k} value={k}>{zoneName(k)} ({c})</option>
          ))}
        </select>
      </div>
      <div className="inv-head">
        <span className="num">{data ? `${data.total.toLocaleString('ro-RO')} rezultate` : 'Se încarcă…'}</span>
        {active && <button className="inv-link" onClick={reset}>Resetează filtrele</button>}
      </div>
      <div className="inv-cols" role="group" aria-label="Ordonează după">
        <span className="inv-sortlabel">Ordonează după</span>
        {COLS.map(([c, label]) => (
          <button key={c} aria-pressed={sort === c} onClick={() => sortBy(c)}>
            {label}{sort === c ? (asc ? ' ▲' : ' ▼') : ''}
          </button>
        ))}
      </div>
      {err && !data && (
        <div className="oempty"><b>Twin-ul nu răspunde acum</b><p>Inventarul se încarcă de la twin. Reîncearcă în câteva secunde.</p></div>
      )}
      {data && data.rows.length === 0 && (
        <div className="oempty"><b>Nimic găsit</b><p>Schimbă căutarea sau resetează filtrele.</p></div>
      )}
      <ul className="olist">
        {data?.rows.map((r) => {
          const [code, label] = kindOf(r.kind)
          return (
            <Row
              key={r.id}
              id={r.zone ?? r.id}
              sel={open === r.id}
              hov={false} /* the row's own :hover lights it; a zone-wide hov would scroll every row of the zone into view */
              onHover={onHover}
              onOpen={() => setOpen(open === r.id ? '' : r.id)}
              lead={<span className={`inv-code ${r.department ?? ''}`}>{code}</span>}
              title={r.name}
              meta={<>{r.group === 'item' && <span className="inv-tag">achiziție</span>}<span>{label}</span><span>{r.zone_name ?? (r.zone ? zoneName(r.zone) : '—')}</span></>}
              side={<span className="num">{metric(r)}</span>}
              end={r.group === 'item' ? <span className="num">{eur(r.cost_now_eur)}</span> : null}
            >
              <dl className="inv-grid">
                <dt>Id</dt><dd>{r.id}</dd>
                <dt>Departament</dt><dd>{(r.department && DEPT[r.department]) ?? r.department ?? '—'}</dd>
                <dt>Cantitate</dt><dd>{n(r.quantity)} {r.unit ?? ''}</dd>
                {r.group === 'item' && (
                  <>
                    <dt>Cost târziu</dt><dd>{eur(r.cost_late_eur)}</dd>
                    <dt>Economie</dt><dd>{eur(r.savings_eur)}</dd>
                    <dt>Termen livrare</dt><dd>{n(r.lead_time_days)} zile</dd>
                    <dt>Motiv</dt><dd>{r.rationale || '—'}</dd>
                  </>
                )}
                {Object.entries(r.attrs ?? {}).map(([k, v]) => (
                  <Fragment key={k}><dt>{k}</dt><dd>{typeof v === 'boolean' ? (v ? 'da' : 'nu') : n(v)}</dd></Fragment>
                ))}
                {r.source && <><dt>Sursă</dt><dd>{r.source}</dd></>}
              </dl>
            </Row>
          )
        })}
      </ul>
      {data && data.rows.length < data.total && (
        <button className="btn inv-more" onClick={() => setLimit(limit + PAGE)}>Arată încă {PAGE}</button>
      )}
    </div>
  )
}
