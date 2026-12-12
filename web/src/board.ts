// What the board shows for the current filters, in the order it shows it. Shared by the list, the
// keyboard and the sheet's previous/next, so all three agree.
import { useMemo } from 'react'
import type { Status, Ticket } from './api'
import { byRecent, byUrgency, daysLeft, isActiveWork, isClosed, matches } from './lib'
import type { Filters } from './route'
import { useStore } from './store'

export interface Section {
  status: Status
  tickets: Ticket[]
}

/** The statuses each view shows (Linear's Active / Backlog / All). Done and canceled fold. */
const VIEW_STATUSES: Record<Filters['v'], Status[]> = {
  '': ['todo', 'in_progress', 'done'],
  backlog: ['backlog'],
  toate: ['backlog', 'todo', 'in_progress', 'done', 'canceled'],
}
export const FOLDED: Status[] = ['done', 'canceled']

function dueMatches(t: Ticket, due: Filters['termen']): boolean {
  if (!due) return true
  if (due === 'fara') return !t.due_date
  if (!t.due_date || isClosed(t)) return false
  const n = daysLeft(t.due_date)
  return due === 'intarziate' ? n < 0 : n <= 7
}

export function useBoard(filters: Filters, showDone: boolean) {
  const tickets = useStore((s) => s.tickets)
  const intake = useStore((s) => s.queues.find((q) => q.kind === 'intake')?.id)
  return useMemo(() => {
    const keep = tickets.filter((t) => {
      if (filters.coada && String(t.queue_id) !== filters.coada) return false
      if (filters.f === 'triage' && t.queue_id !== intake) return false
      if (filters.f === 'nobody' && t.assignee_id != null) return false
      if (filters.f === 'urgent' && t.priority !== 'urgent') return false
      if (filters.cine === 'nimeni' ? t.assignee_id != null : filters.cine && String(t.assignee_id) !== filters.cine) return false
      if (filters.cat && t.category.toLowerCase() !== filters.cat.toLowerCase()) return false
      if (filters.pri && t.priority !== filters.pri) return false
      if (filters.zona && t.zone !== filters.zona) return false
      if (filters.proiect === 'fara' ? t.project_id != null : filters.proiect && String(t.project_id) !== filters.proiect) return false
      if (filters.eticheta && !t.labels.some((l) => String(l.id) === filters.eticheta)) return false
      if (!dueMatches(t, filters.termen)) return false
      return matches(t, filters.q)
    })
    const sections: Section[] = (VIEW_STATUSES[filters.v] ?? VIEW_STATUSES['']).map((status) => ({
      status,
      tickets: keep.filter((t) => t.status === status).sort(FOLDED.includes(status) ? byRecent : byUrgency),
    }))
    const order = sections.flatMap((s) => (FOLDED.includes(s.status) && !showDone ? [] : s.tickets.map((t) => t.id)))
    return { sections, order, total: sections.reduce((n, s) => n + s.tickets.length, 0) }
  }, [tickets, intake, filters, showDone])
}

/** The lit numbers at the top: always counted over the active work (not backlog), whatever the filters. */
export function useTally() {
  const tickets = useStore((s) => s.tickets)
  const intake = useStore((s) => s.queues.find((q) => q.kind === 'intake')?.id)
  return useMemo(() => {
    const open = tickets.filter(isActiveWork)
    return {
      open: open.length,
      triage: open.filter((t) => t.queue_id === intake).length,
      nobody: open.filter((t) => t.assignee_id == null).length,
      urgent: open.filter((t) => t.priority === 'urgent').length,
      backlog: tickets.filter((t) => t.status === 'backlog').length,
      all: tickets.length,
    }
  }, [tickets, intake])
}

/** Filters beyond the queue and the view (the queue is where you are, not a filter to clear). */
export const hasFilters = (f: Filters) => Boolean(f.q || f.cine || f.cat || f.pri || f.f || f.proiect || f.eticheta || f.termen || f.zona)
export const NO_FILTERS = { q: '', cine: '', cat: '', pri: '', f: '', proiect: '', eticheta: '', termen: '', zona: '' } as const
