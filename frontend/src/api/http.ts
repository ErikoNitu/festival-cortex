// Adapter for the real Festival Cortex backend. Endpoint shapes mirror the
// CortexApi interface one-to-one so the backend team has a clear contract.
import type { CortexApi } from './client'
import { ApiError, type ServerEvent } from './types'

export function createHttpApi(baseUrl: string, wsUrl: string): CortexApi {
  let token: string | null = null

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) {
      const msg = await res.json().then((j) => j.message as string).catch(() => res.statusText)
      throw new ApiError(res.status, msg)
    }
    return res.status === 204 ? (undefined as T) : res.json()
  }

  return {
    mode: 'http',
    async signIn(personId) {
      const { token: t, snapshot } = await call<{ token: string; snapshot: any }>('POST', '/auth/session', { personId })
      token = t
      return snapshot
    },
    subscribe(handler) {
      let ws: WebSocket | null = null
      let closed = false
      let retry = 500
      const connect = () => {
        handler({ type: 'connection', state: 'connecting' })
        ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token ?? '')}`)
        ws.onopen = () => { retry = 500; handler({ type: 'connection', state: 'live' }) }
        ws.onmessage = (e) => handler(JSON.parse(e.data) as ServerEvent)
        ws.onclose = () => {
          if (closed) return
          handler({ type: 'connection', state: 'offline' })
          setTimeout(connect, (retry = Math.min(retry * 2, 10_000)))
        }
      }
      connect()
      return () => { closed = true; ws?.close() }
    },
    incidents: {
      create: (input) => call<{ id: string }>('POST', '/incidents', input).then((r) => r.id),
      update: (id, patch, reason) => call('PATCH', `/incidents/${id}`, { patch, reason }),
      assign: (id, personId, reason) => call('POST', `/incidents/${id}/assign`, { personId, reason }),
      escalate: (id, reason) => call('POST', `/incidents/${id}/escalate`, { reason }),
      resolve: (id, note) => call('POST', `/incidents/${id}/resolve`, { note }),
      merge: (targetId, sourceIds) => call('POST', `/incidents/${targetId}/merge`, { sourceIds }),
      addNote: (id, text) => call('POST', `/incidents/${id}/notes`, { text }),
    },
    tasks: {
      create: (input) => call<{ id: string }>('POST', '/tasks', input).then((r) => r.id),
      update: (id, patch) => call('PATCH', `/tasks/${id}`, patch),
    },
    org: {
      upsertPerson: (person) => call('PUT', `/people/${person.id}`, person),
    },
    messages: {
      send: (personId, text, ref) => call('POST', '/messages', { personId, text, ...ref }),
      markHandled: (messageId) => call('POST', `/messages/${messageId}/handled`),
    },
    insights: {
      decide: (id, decision) => call('POST', `/insights/${id}/decision`, { decision }),
    },
    config: {
      update: (patch) => call('PATCH', '/config', patch),
    },
    copilot: {
      ask: (question) => call('POST', '/copilot/ask', { question }),
      execute: (action) => call<{ message: string }>('POST', '/copilot/execute', action).then((r) => r.message),
    },
    app: {
      signIn: (guestId) => call('POST', '/app/session', { guestId }),
      home: (guestId) => call('GET', `/app/home?guest=${encodeURIComponent(guestId)}`),
      ask: (guestId, question, voice) => call('POST', '/app/ask', { guestId, question, voice }),
      act: (guestId, actionId) => call('POST', '/app/act', { guestId, actionId }),
      guide: (guestId) => call('GET', `/app/guide?guest=${encodeURIComponent(guestId)}`),
      follow: (guestId, artist, on) => call('POST', '/app/follow', { guestId, artist, on }),
      subscribe: (guestId, kind, on) => call('POST', '/app/subscriptions', { guestId, kind, on }),
      reportLost: (guestId, what, where) => call('POST', '/app/lost', { guestId, what, where }),
      claim: (guestId, itemId) => call('POST', '/app/found/claim', { guestId, itemId }),
      requestAssistance: (guestId, need) => call('POST', '/app/assistance', { guestId, need }),
      report: (guestId, text, placeId) => call('POST', '/app/reports', { guestId, text, placeId }),
      request: (guestId, kindId, detail) => call('POST', '/app/requests', { guestId, kindId, detail }),
      addPerson: (guestId, name, role) => call('POST', '/app/people', { guestId, name, role }),
      message: (guestId, text) => call('POST', '/app/messages', { guestId, text }),
    },
    simulation: { runScenario() {}, setAmbient() {}, injectInbound() {}, addPeople() {}, reset() {}, setVenue() {} },
  }
}
