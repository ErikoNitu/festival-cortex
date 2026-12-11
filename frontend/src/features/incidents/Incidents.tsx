import { useEffect, useMemo } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { useState } from 'react'
import type { Incident } from '../../api'
import { lookup, useCan, useData, useScopeDepartments, useStore } from '../../state/store'
import { Empty, Sev, Tabs } from '../../components/ui'
import { ago, agoPhrase, byPriority, isOpen, useNow } from '../../lib/derive'
import { IncidentFormDialog } from '../dialogs'
import { statusPhrase } from '../sheet/IncidentSheet'

type SortKey = 'urgency' | 'newest' | 'oldest'

export function Incidents() {
  const d = useData()
  const can = useCan()
  const scope = useScopeDepartments()
  const { open, inspector, fresh } = useStore()
  const params = useParams()
  const now = useNow(10_000)
  const [sp, setSp] = useSearchParams()
  const [creating, setCreating] = useState(false)

  // Filters live in the URL: shareable, survive refresh, work with back/forward.
  const q = sp.get('q') ?? ''
  const state = (sp.get('show') as 'open' | 'closed' | 'all') ?? 'open'
  const kind = sp.get('kind') ?? ''
  const team = sp.get('team') ?? ''
  const sort = (sp.get('sort') as SortKey) ?? 'urgency'
  const setParam = (k: string, v: string, def = '') => {
    const next = new URLSearchParams(sp)
    if (!v || v === def) next.delete(k)
    else next.set(k, v)
    setSp(next, { replace: true })
  }

  useEffect(() => {
    if (!params.id) return
    const i = d.incidents.find((x) => x.id === params.id || x.code === params.id)
    if (i) open({ type: 'incident', id: i.id }, 'replace')
    // only when the URL changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id])

  const scoped = d.incidents.filter((i) => !scope || scope.includes(i.departmentId))
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const rows = scoped.filter((i) => {
      if (state === 'open' && !isOpen(i)) return false
      if (state === 'closed' && isOpen(i)) return false
      if (kind && i.categoryId !== kind) return false
      if (team && i.departmentId !== team) return false
      if (needle) {
        const hay = [i.code, i.title, i.description, lookup.zone(d, i.zoneId)?.name, lookup.point(d, i.pointId)?.name, lookup.person(d, i.assigneeId)?.name, lookup.category(d, i.categoryId)?.name, ...i.reporterIds.map((r) => lookup.person(d, r)?.name), ...(i.publicReports ?? []).map((g) => g.name)].join(' ').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
    const cmp: Record<SortKey, (a: Incident, b: Incident) => number> = {
      urgency: (a, b) => Number(!!a.assigneeId) - Number(!!b.assigneeId) || byPriority(a, b),
      newest: (a, b) => b.createdAt - a.createdAt,
      oldest: (a, b) => a.createdAt - b.createdAt,
    }
    return rows.sort(cmp[sort])
  }, [d, scoped, state, kind, team, q, sort])

  const openCount = scoped.filter(isOpen).length
  const unowned = scoped.filter((i) => isOpen(i) && !i.assigneeId).length
  const selected = inspector[inspector.length - 1]
  const filtered = q || kind || team || state !== 'open'

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">Incidents</h1>
          <p className="muted">
            {openCount} open{unowned ? <>, <span className="on-paper-needs">{unowned} with nobody on {unowned === 1 ? 'it' : 'them'}</span></> : ', all with someone on them'}.
          </p>
        </div>
        {can('incident.create') && <button className="btn primary" onClick={() => setCreating(true)}>Report a problem</button>}
      </div>

      <div style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <input className="input" style={{ width: 280 }} type="search" value={q} onChange={(e) => setParam('q', e.target.value)} placeholder="Search place, person, code" aria-label="Search incidents" />
        <Tabs label="Show" value={state} onChange={(v) => setParam('show', v, 'open')} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }]} />
        <details style={{ marginLeft: 'auto' }}>
          <summary className="small">Filter and sort</summary>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <select className="select" value={kind} onChange={(e) => setParam('kind', e.target.value)} aria-label="Kind">
              <option value="">Any kind</option>
              {d.config.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {!scope && (
              <select className="select" value={team} onChange={(e) => setParam('team', e.target.value)} aria-label="Team">
                <option value="">Any team</option>
                {d.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
            <select className="select" value={sort} onChange={(e) => setParam('sort', e.target.value, 'urgency')} aria-label="Sort">
              <option value="urgency">Most urgent first</option>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>
        </details>
      </div>

      {list.length === 0 ? (
        <Empty title={filtered ? 'Nothing matches' : 'No open incidents'}>
          {filtered ? <button className="textbtn" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Clear search and filters</button> : 'New WhatsApp reports appear here within seconds.'}
        </Empty>
      ) : (
        <div className="rows" role="list">
          {list.map((i) => {
            const o = isOpen(i)
            const place = lookup.point(d, i.pointId)?.name ?? lookup.zone(d, i.zoneId)?.name
            return (
              <button
                key={i.id}
                role="listitem"
                className={`row${o ? '' : ' quiet'}${selected?.type === 'incident' && selected.id === i.id ? ' selected' : ''}${now - (fresh[i.id] ?? 0) < 2000 ? ' fresh' : ''}`}
                onClick={() => open({ type: 'incident', id: i.id }, 'replace')}
              >
                <Sev p={i.priority} done={!o} />
                <span style={{ minWidth: 0 }}>
                  <span className="t">{i.title}</span>
                  <span className="c">
                    {place} · {!i.assigneeId && o ? <span className="on-paper-needs">nobody on it</span> : statusPhrase(d, i)}
                    {i.reporterIds.length + (i.publicReports?.length ?? 0) > 1 ? ` · ${i.reporterIds.length + (i.publicReports?.length ?? 0)} reports` : ''}
                  </span>
                </span>
                <span className="age" aria-label={`opened ${agoPhrase(i.createdAt, now)}`}>{ago(i.createdAt, now)}</span>
              </button>
            )
          })}
        </div>
      )}
      {creating && <IncidentFormDialog onClose={() => setCreating(false)} />}
    </div>
  )
}
