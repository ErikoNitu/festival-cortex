import { useEffect, useState } from 'react'
import type { Department, Incident, Priority, Project, Snapshot, Task } from '../api'
import { OPEN_STATUSES, PRIORITIES } from '../api'

const MIN = 60_000

/** Re-render every `ms` so relative times stay honest. */
export function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

export function ago(at: number, now = Date.now()) {
  const d = Math.max(0, now - at)
  if (d < 45_000) return 'now'
  if (d < 60 * MIN) return `${Math.round(d / MIN)}m`
  if (d < 24 * 60 * MIN) return `${Math.floor(d / (60 * MIN))}h ${Math.round((d % (60 * MIN)) / MIN)}m`
  return `${Math.round(d / (24 * 60 * MIN))}d`
}

/** "5m ago", or "just now" (never "now ago") for use inside a sentence. */
/** Every report on an incident: staff on WhatsApp and people in the festival app. */
export const reportCount = (i: { reporterIds: string[]; publicReports?: unknown[] }) => i.reporterIds.length + (i.publicReports?.length ?? 0)

export function agoPhrase(at: number, now = Date.now()) {
  const a = ago(at, now)
  return a === 'now' ? 'just now' : `${a} ago`
}

export function until(at: number, now = Date.now()) {
  const d = at - now
  const abs = Math.abs(d)
  const s = abs < 60 * MIN ? `${Math.max(1, Math.round(abs / MIN))}m` : abs < 48 * 60 * MIN ? `${Math.round(abs / (60 * MIN))}h` : `${Math.round(abs / (24 * 60 * MIN))}d`
  return d < 0 ? `${s} overdue` : `in ${s}`
}

export function clock(at: number) {
  return new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function fullTime(at: number) {
  return new Date(at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function duration(ms: number) {
  if (!isFinite(ms) || ms <= 0) return '–'
  const m = Math.round(ms / MIN)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

export const isOpen = (i: Incident) => OPEN_STATUSES.includes(i.status)
export const byPriority = (a: { priority: Priority; createdAt: number }, b: { priority: Priority; createdAt: number }) =>
  PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || b.createdAt - a.createdAt

export function inScope<T extends { departmentId: string }>(items: T[], scope: string[] | null) {
  return scope ? items.filter((x) => scope.includes(x.departmentId)) : items
}

export function incidentStats(incidents: Incident[], now = Date.now()) {
  const open = incidents.filter(isOpen)
  const today = incidents.filter((i) => now - i.createdAt < 24 * 60 * MIN)
  const acked = today.filter((i) => i.acknowledgedAt)
  const resolved = today.filter((i) => i.resolvedAt)
  return {
    open: open.length,
    critical: open.filter((i) => i.priority === 'critical').length,
    unassigned: open.filter((i) => !i.assigneeId).length,
    resolved: resolved.length,
    avgResponse: acked.length ? acked.reduce((s, i) => s + (i.acknowledgedAt! - i.createdAt), 0) / acked.length : NaN,
    avgResolution: resolved.length ? resolved.reduce((s, i) => s + (i.resolvedAt! - i.createdAt), 0) / resolved.length : NaN,
  }
}

export function taskBlocked(t: Task, tasks: Task[]) {
  if (t.status === 'done') return false
  return t.status === 'blocked' || t.dependsOn.some((d) => tasks.find((x) => x.id === d)?.status !== 'done')
}

export function taskStats(tasks: Task[], now = Date.now()) {
  return {
    pending: tasks.filter((t) => t.status === 'pending').length,
    assigned: tasks.filter((t) => ['assigned', 'acknowledged', 'in_progress'].includes(t.status)).length,
    blocked: tasks.filter((t) => taskBlocked(t, tasks)).length,
    overdue: tasks.filter((t) => t.status !== 'done' && t.dueAt && t.dueAt < now).length,
    done: tasks.filter((t) => t.status === 'done').length,
  }
}

export function personLoad(d: Snapshot, personId: string) {
  return d.incidents.filter((i) => i.assigneeId === personId && isOpen(i)).length + d.tasks.filter((t) => t.assigneeId === personId && t.status !== 'done').length
}

export interface DeptLoad {
  dept: Department
  incidents: number
  critical: number
  tasks: number
  onShift: number
  staff: number
  ratio: number
}

export function deptLoads(d: Snapshot, now = Date.now()): DeptLoad[] {
  return d.departments.map((dept) => {
    const open = d.incidents.filter((i) => i.departmentId === dept.id && isOpen(i))
    const tasks = d.tasks.filter((t) => t.departmentId === dept.id && t.status !== 'done' && (t.kind === 'ops' || (t.dueAt ?? Infinity) < now + 2 * 60 * MIN)).length
    const staff = d.people.filter((p) => p.departmentId === dept.id)
    return {
      dept,
      incidents: open.length,
      critical: open.filter((i) => i.priority === 'critical').length,
      tasks,
      onShift: staff.filter((p) => p.availability === 'on_shift').length,
      staff: staff.length,
      ratio: (open.length + tasks) / dept.capacity,
    }
  })
}

export function projectState(p: Project, tasks: Task[], now = Date.now()) {
  const own = tasks.filter((t) => t.projectId === p.id)
  const done = own.filter((t) => t.status === 'done').length
  const overdue = own.filter((t) => t.status !== 'done' && t.dueAt && t.dueAt < now)
  const lateMilestones = p.milestones.filter((m) => !m.done && m.dueAt < now)
  const blocked = own.filter((t) => taskBlocked(t, tasks))
  const status: 'on_track' | 'at_risk' | 'delayed' = overdue.length || lateMilestones.length ? 'delayed' : blocked.length ? 'at_risk' : 'on_track'
  return { tasks: own, done, total: own.length, progress: own.length ? done / own.length : 0, overdue, lateMilestones, blocked, status }
}

export function initials(name: string) {
  return name
    .split(' ')
    .map((x) => x[0])
    .slice(0, 2)
    .join('')
}

export function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')
}
