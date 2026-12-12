import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import type { EntityRef, GuestRole } from '../../api'
import { lookup, useData, useScopeDepartments, useStore } from '../../state/store'
import { Empty, Sev, Tabs } from '../../components/ui'
import { ago, agoPhrase, isOpen, useNow } from '../../lib/derive'

// Requests (DESIGN.md 1.1): everything that came in through the festival app, from people outside
// the organisation. Reports from fans and parents are incidents; what artists, partners and suppliers
// ask for are tasks. One line per group says how that group is being served right now.

const GROUPS: { role: GuestRole; label: string }[] = [
  { role: 'fan', label: 'Fans' },
  { role: 'parent', label: 'Parents' },
  { role: 'artist', label: 'Artists' },
  { role: 'partner', label: 'Partners' },
  { role: 'supplier', label: 'Suppliers' },
  { role: 'staff', label: 'Volunteers' },
]

interface Item {
  ref: EntityRef
  role: GuestRole
  who: string
  title: string
  place?: string
  team: string
  open: boolean
  at: number
  /** When someone first took it on (acknowledged or assigned). */
  firstAnswer?: number
  priority: 'critical' | 'high' | 'medium' | 'low'
  status: string
}

export function Requests() {
  const d = useData()
  const scope = useScopeDepartments()
  const { open } = useStore()
  const now = useNow(10_000)
  const [sp, setSp] = useSearchParams()
  const show = (sp.get('show') as 'open' | 'all') ?? 'open'

  const items = useMemo(() => {
    const list: Item[] = []
    for (const i of d.incidents) {
      for (const r of i.publicReports ?? []) {
        if (scope && !scope.includes(i.departmentId)) continue
        list.push({
          ref: { type: 'incident', id: i.id },
          role: r.role,
          who: r.name,
          title: i.title,
          place: lookup.point(d, i.pointId)?.name ?? lookup.zone(d, i.zoneId)?.name,
          team: lookup.dept(d, i.departmentId)?.name ?? '',
          open: isOpen(i),
          at: r.at,
          firstAnswer: i.acknowledgedAt ?? i.history.find((h) => h.type === 'assigned')?.at,
          priority: i.priority,
          status: !isOpen(i) ? 'Fixed' : i.assigneeId ? `${lookup.person(d, i.assigneeId)?.name.split(' ')[0]} is on it` : 'Nobody on it yet',
        })
      }
    }
    for (const t of d.tasks) {
      if (!t.requestedBy || (scope && !scope.includes(t.departmentId))) continue
      list.push({
        ref: { type: 'task', id: t.id },
        role: t.requestedBy.role,
        who: t.requestedBy.name,
        title: t.title,
        team: lookup.dept(d, t.departmentId)?.name ?? '',
        open: t.status !== 'done',
        at: t.createdAt,
        firstAnswer: t.status === 'pending' ? undefined : t.createdAt,
        priority: t.priority,
        status: t.status === 'done' ? 'Done' : t.assigneeId ? `${lookup.person(d, t.assigneeId)?.name.split(' ')[0]} ${t.status === 'assigned' ? 'has it, not confirmed' : 'is on it'}` : 'Nobody on it yet',
      })
    }
    return list.sort((a, b) => b.at - a.at)
  }, [d, scope])

  const shown = items.filter((x) => show === 'all' || x.open)

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">Requests</h1>
          <p className="muted">From the festival app: reports from fans and parents, what artists, partners and suppliers ask for. Each person follows theirs in the app.</p>
        </div>
      </div>

      {/* How each group is being served, in one sentence each (no tiles). */}
      <ul className="req-groups" aria-label="How each group is served">
        {GROUPS.map((g) => {
          const mine = items.filter((x) => x.role === g.role)
          const openN = mine.filter((x) => x.open).length
          const waits = mine.filter((x) => x.firstAnswer).map((x) => Math.max(0, x.firstAnswer! - x.at))
          const median = waits.length ? waits.sort((a, b) => a - b)[Math.floor(waits.length / 2)] : undefined
          const unowned = mine.filter((x) => x.open && x.status === 'Nobody on it yet').length
          return (
            <li key={g.role}>
              <b>{g.label}</b>{' '}
              {mine.length === 0 ? (
                <span className="muted">nothing from them today.</span>
              ) : (
                <span>
                  {openN ? `${openN} open` : 'all handled'}
                  {median !== undefined ? `, picked up within ${Math.max(1, Math.round(median / 60_000))} min` : ''}
                  {unowned ? (
                    <>
                      , <span className="on-paper-needs">{unowned} with nobody on it</span>
                    </>
                  ) : (
                    ''
                  )}
                  .
                </span>
              )}
            </li>
          )
        })}
      </ul>

      <Tabs
        label="Show"
        value={show}
        onChange={(v) => {
          const n = new URLSearchParams(sp)
          if (v === 'open') n.delete('show')
          else n.set('show', v)
          setSp(n, { replace: true })
        }}
        options={[
          { value: 'open', label: `Open · ${items.filter((x) => x.open).length}` },
          { value: 'all', label: 'All today' },
        ]}
      />

      {shown.length === 0 ? (
        <Empty title={show === 'open' ? 'Nothing open from the festival app' : 'Nothing from the festival app yet'}>Reports and requests from the app appear here within seconds.</Empty>
      ) : (
        <div className="rows" role="list">
          {shown.map((x) => (
            <button key={`${x.ref.id}-${x.who}-${x.at}`} role="listitem" className={`row${x.open ? '' : ' quiet'}`} onClick={() => open(x.ref, 'replace')}>
              <Sev p={x.priority} done={!x.open} />
              <span style={{ minWidth: 0 }}>
                <span className="t">{x.title}</span>
                <span className="c">
                  {x.who} ({GROUPS.find((g) => g.role === x.role)?.label.toLowerCase().replace(/s$/, '')}) · {x.team}
                  {x.place ? ` · ${x.place}` : ''} · {x.status === 'Nobody on it yet' ? <span className="on-paper-needs">{x.status}</span> : x.status}
                </span>
              </span>
              <span className="age" aria-label={`sent ${agoPhrase(x.at, now)}`}>
                {ago(x.at, now)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
