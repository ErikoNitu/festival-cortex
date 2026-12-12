// What the board shows for the current filters, in the order it shows it. Shared by the list, the
// keyboard and the sheet's previous/next, so all three agree.
import { useMemo } from 'react'
import type { Status, Ticket } from './api'
import { byRecent, byUrgency, matches } from './lib'
import type { Filters } from './route'
import { useStore } from './store'

export interface Section {
  status: Status
  tickets: Ticket[]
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
      return matches(t, filters.q)
    })
    const sections: Section[] = [
      { status: 'todo', tickets: keep.filter((t) => t.status === 'todo').sort(byUrgency) },
      { status: 'in_progress', tickets: keep.filter((t) => t.status === 'in_progress').sort(byUrgency) },
      { status: 'done', tickets: keep.filter((t) => t.status === 'done').sort(byRecent) },
    ]
    const order = sections.flatMap((s) => (s.status === 'done' && !showDone ? [] : s.tickets.map((t) => t.id)))
    return { sections, order, total: keep.length }
  }, [tickets, intake, filters, showDone])
}

/** The lit numbers at the top: always counted over every open ticket, whatever the filters. */
export function useTally() {
  const tickets = useStore((s) => s.tickets)
  const intake = useStore((s) => s.queues.find((q) => q.kind === 'intake')?.id)
  return useMemo(() => {
    const open = tickets.filter((t) => t.status !== 'done')
    return {
      open: open.length,
      triage: open.filter((t) => t.queue_id === intake).length,
      nobody: open.filter((t) => t.assignee_id == null).length,
      urgent: open.filter((t) => t.priority === 'urgent').length,
    }
  }, [tickets, intake])
}

/** Filters beyond the queue (the queue is where you are, not a filter to clear). */
export const hasFilters = (f: Filters) => Boolean(f.q || f.cine || f.cat || f.pri || f.f)
