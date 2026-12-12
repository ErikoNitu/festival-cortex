// Live data for the prototypes: the local ticket API through Vite's proxy.
export async function load() {
  const [tickets, members] = await Promise.all([
    fetch('/api/tickets').then((r) => r.json()),
    fetch('/api/members').then((r) => r.json()),
  ])
  return { tickets, members }
}

export const STATUS = { todo: 'De făcut', in_progress: 'În lucru', done: 'Gata' }
export const PRIORITY = { urgent: 'urgentă', high: 'mare', medium: 'medie', low: 'scăzută' }
export const ORDER = { urgent: 0, high: 1, medium: 2, low: 3 }

export function ago(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'acum'
  if (min < 60) return `acum ${min} min`
  const h = Math.round(min / 60)
  return h < 24 ? `acum ${h} h` : `acum ${Math.round(h / 24)} z`
}

export const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
export const first = (name) => (name || '').split(' ')[0]
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
export const pri = (p) => (p === 'urgent' ? '<span class="pri urgent">Urgent</span>' : `<span class="pri ${p}" role="img" aria-label="prioritate ${PRIORITY[p]}"></span>`)
export const WA = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>'
