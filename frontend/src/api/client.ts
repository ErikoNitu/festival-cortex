import type {
  Config,
  CopilotAction,
  CopilotAnswer,
  IncidentPatch,
  NewIncident,
  NewTask,
  Person,
  ServerEvent,
  Snapshot,
  TaskPatch,
} from './types'

/**
 * The single boundary between the UI and the Festival Cortex backend.
 * Components never call fetch/WebSocket directly: they go through the store,
 * which calls this interface. Swap implementations with VITE_API_MODE.
 *
 * Every mutation is authorized server-side for the current session; the UI
 * also hides controls the user lacks permission for, but that is cosmetic.
 */
export interface CortexApi {
  readonly mode: 'mock' | 'http'

  /** Sign in as a user (demo: pick a seeded person). Returns their snapshot. */
  signIn(personId: string): Promise<Snapshot>

  /** Realtime stream. Returns an unsubscribe function. */
  subscribe(handler: (event: ServerEvent) => void): () => void

  incidents: {
    create(input: NewIncident): Promise<string>
    update(id: string, patch: IncidentPatch, reason?: string): Promise<void>
    assign(id: string, personId: string, reason?: string): Promise<void>
    escalate(id: string, reason: string): Promise<void>
    resolve(id: string, note: string): Promise<void>
    merge(targetId: string, sourceIds: string[]): Promise<void>
    addNote(id: string, text: string): Promise<void>
  }

  tasks: {
    create(input: NewTask): Promise<string>
    update(id: string, patch: TaskPatch): Promise<void>
  }

  org: {
    /** Create or update a person (org.edit; managers may change availability in their own department). */
    upsertPerson(person: Person): Promise<void>
  }

  messages: {
    send(personId: string, text: string, ref?: { incidentId?: string; taskId?: string }): Promise<void>
    markHandled(messageId: string): Promise<void>
  }

  insights: {
    decide(id: string, decision: 'accepted' | 'dismissed'): Promise<void>
  }

  config: {
    update(patch: Partial<Config>): Promise<void>
  }

  copilot: {
    ask(question: string): Promise<CopilotAnswer>
    execute(action: CopilotAction): Promise<string>
  }

  /** Demo-only controls. The http adapter implements them as no-ops. */
  simulation: {
    runScenario(name: 'payments-outage'): void
    setAmbient(on: boolean): void
    /** Pretend an employee sent a WhatsApp message (for demos and testing). */
    injectInbound(personId: string, text: string, kind?: 'text' | 'voice' | 'image'): void
    /** Throw away demo changes and start from the seed again. */
    reset(): void
    /** Run the demo on another site (e.g. 'beach-please', 'nibiru'). Restarts from that site's seed. */
    setVenue(key: string): void
  }
}
