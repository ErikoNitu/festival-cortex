import { useState, type KeyboardEvent } from 'react'
import { useLocation } from 'react-router'
import type { Project, Task } from '../../api'
import { lookup, useCan, useData, useScopeDepartments, useStore } from '../../state/store'
import { Empty, PageTabs, Ref } from '../../components/ui'
import { inScope, projectState, taskBlocked, until, useNow } from '../../lib/derive'
import { TaskFormDialog } from '../dialogs'
import { taskPhrase } from '../sheet/OtherSheets'

export function Plan() {
  const d = useData()
  const can = useCan()
  const scope = useScopeDepartments()
  const now = useNow()
  const location = useLocation()
  const [creating, setCreating] = useState(false)
  const view: 'projects' | 'live' = location.pathname.endsWith('/tasks') ? 'live' : 'projects'

  const projects = inScope(d.projects, scope)
    .map((p) => ({ p, s: projectState(p, d.tasks, now) }))
    .sort((a, b) => ['delayed', 'at_risk', 'on_track'].indexOf(a.s.status) - ['delayed', 'at_risk', 'on_track'].indexOf(b.s.status))
  const live = inScope(d.tasks, scope).filter((t) => !t.projectId).sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity))
  const behind = projects.filter((x) => x.s.status === 'delayed')
  const holdUp = behind[0]?.s.overdue[0]

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">Plan</h1>
          <p className="muted">
            {behind.length ? <><span className="on-paper-needs">{behind.length} project{behind.length === 1 ? ' is' : 's are'} behind.</span>{holdUp ? <> The hold-up is <Ref r={{ type: 'task', id: holdUp.id }} />.</> : null}</> : 'Every project is on schedule.'}
          </p>
        </div>
        {can('task.create') && <button className="btn primary" onClick={() => setCreating(true)}>Give someone a task</button>}
      </div>

      <PageTabs label="Plan" items={[{ to: '/plan', label: 'Projects' }, { to: '/plan/tasks', label: `Live tasks · ${live.filter((t) => t.status !== 'done').length}` }]} />

      <div style={{ marginTop: 16 }}>
        {view === 'projects' ? (
          projects.length === 0 ? <Empty title="No projects here" /> : projects.map(({ p }) => <Track key={p.id} p={p} />)
        ) : live.length === 0 ? (
          <Empty title="No live tasks">Tasks you give from an incident or from here show up in this list.</Empty>
        ) : (
          <div className="rows" role="list">
            {live.map((t) => <TaskRow key={t.id} t={t} now={now} />)}
          </div>
        )}
      </div>
      {creating && <TaskFormDialog onClose={() => setCreating(false)} />}
    </div>
  )
}

function TaskRow({ t, now }: { t: Task; now: number }) {
  const d = useData()
  const open = useStore((s) => s.open)
  const late = t.status !== 'done' && t.dueAt && t.dueAt < now
  return (
    <button role="listitem" className={`row${t.status === 'done' ? ' quiet' : ''}`} onClick={() => open({ type: 'task', id: t.id })}>
      <NodeGlyph t={t} tasks={d.tasks} now={now} />
      <span style={{ minWidth: 0 }}>
        <span className="t">{t.title}</span>
        <span className="c">{taskPhrase(d, t)}{t.incidentId ? ` · for ${lookup.incident(d, t.incidentId)?.code}` : ''}</span>
      </span>
      <span className={`age${late ? ' on-paper-needs' : ''}`} style={{ fontSize: 18 }}>{t.status === 'done' ? 'done' : t.dueAt ? until(t.dueAt, now) : ''}</span>
    </button>
  )
}

function NodeGlyph({ t, tasks, now }: { t: Task; tasks: Task[]; now: number }) {
  const late = t.status !== 'done' && ((t.dueAt && t.dueAt < now) || taskBlocked(t, tasks))
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {t.status === 'done' ? <circle cx="9" cy="9" r="7" fill="var(--ink)" /> : <circle cx="9" cy="9" r="7" fill="none" stroke={late ? 'var(--signal)' : 'var(--ink)'} strokeWidth={t.status === 'pending' ? 1.5 : 3} />}
    </svg>
  )
}

/** A project drawn as its dependency chain: nodes left to right in the order work can happen. */
function Track({ p }: { p: Project }) {
  const d = useData()
  const now = useNow()
  const open = useStore((s) => s.open)
  const s = projectState(p, d.tasks, now)
  const tasks = s.tasks
  const level = new Map<string, number>()
  const lv = (t: Task, seen = new Set<string>()): number => {
    if (level.has(t.id)) return level.get(t.id)!
    if (seen.has(t.id)) return 0
    seen.add(t.id)
    const deps = t.dependsOn.map((x) => tasks.find((y) => y.id === x)).filter((x): x is Task => !!x)
    const v = deps.length ? 1 + Math.max(...deps.map((x) => lv(x, seen))) : 0
    level.set(t.id, v)
    return v
  }
  tasks.forEach((t) => lv(t))
  const cols: Task[][] = []
  for (const t of tasks) (cols[level.get(t.id)!] ??= []).push(t)
  const COL = 230
  const ROW = 84
  const pos = new Map<string, { x: number; y: number }>()
  cols.forEach((c, ci) => c.forEach((t, ri) => pos.set(t.id, { x: 14 + ci * COL, y: 14 + ri * ROW })))
  const W = Math.max(1, cols.length) * COL
  const H = Math.max(...cols.map((c) => c.length), 1) * ROW
  const key = (id: string) => (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open({ type: 'task', id }))
  const short = (s: string) => (s.length > 28 ? s.slice(0, 26) + '…' : s)

  return (
    <section className="track" aria-label={p.name}>
      <div className="track-head">
        <button className="link" onClick={() => open({ type: 'project', id: p.id })}><span className="sign">{p.name}</span></button>
        <span className="muted num">
          {s.done}/{s.total} done · {lookup.person(d, p.ownerId)?.name} · deadline {until(p.deadline, now)}
          {s.status === 'delayed' && <> · <span className="on-paper-needs">behind</span></>}
          {s.status === 'at_risk' && <> · <span className="on-paper-needs">at risk</span></>}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ maxWidth: W }} role="group" aria-label={`Tasks in ${p.name}, in the order they can happen`}>
        {tasks.flatMap((t) =>
          t.dependsOn.map((dep) => {
            const a = pos.get(dep)
            const b = pos.get(t.id)
            if (!a || !b) return null
            const waiting = d.tasks.find((x) => x.id === dep)?.status !== 'done'
            return <path key={dep + t.id} className={`edge${waiting ? ' waiting' : ''}`} d={`M${a.x + 9} ${a.y} C ${a.x + COL / 2} ${a.y}, ${b.x - COL / 2 + 18} ${b.y}, ${b.x - 9} ${b.y}`} />
          }),
        )}
        {tasks.map((t) => {
          const { x, y } = pos.get(t.id)!
          const late = t.status !== 'done' && ((t.dueAt && t.dueAt < now) || taskBlocked(t, d.tasks))
          return (
            <g key={t.id} className="node" onClick={() => open({ type: 'task', id: t.id })} onKeyDown={key(t.id)} tabIndex={0} role="button" aria-label={`${t.title}, ${taskPhrase(d, t)}`}>
              <title>{t.title}</title>
              <rect x={x - 12} y={y - 12} width={COL - 24} height={62} fill="transparent" />
              {t.status === 'done' ? (
                <circle cx={x} cy={y} r="8" fill="var(--ink)" />
              ) : (
                <>
                  <circle cx={x} cy={y} r="8" fill="var(--paper)" stroke="var(--ink)" strokeWidth={t.status === 'pending' ? 1.5 : 3.5} />
                  {late && <circle cx={x} cy={y} r="12.5" fill="none" stroke="var(--ink)" strokeWidth="1.2" strokeDasharray="2.5 2" />}
                </>
              )}
              <text x={x - 8} y={y + 30} style={t.status === 'done' ? { fill: 'var(--ink-2)' } : undefined}>{short(t.title)}</text>
              <text x={x - 8} y={y + 48} className={late ? 'lbl-late' : ''} style={late ? undefined : { fill: 'var(--ink-2)' }}>
                {t.status === 'done' ? 'done' : t.dueAt && t.dueAt < now ? until(t.dueAt, now) : taskBlocked(t, d.tasks) ? 'waiting' : lookup.person(d, t.assigneeId)?.name.split(' ')[0] ?? 'nobody'}
              </text>
            </g>
          )
        })}
      </svg>
    </section>
  )
}
