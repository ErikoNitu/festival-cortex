import type {
  AlertKind,
  AppAnswer,
  AppGuide,
  AppHome,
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

  /** The festival app (public roles). Separate from the console session; never returns internal data. */
  app: {
    /** Sign in as a guest (demo: fan, parent, artist, partner, supplier, staff). Returns their home. */
    signIn(guestId: string): Promise<AppHome>
    /** Refresh the home (statuses of reports and requests move on). */
    home(guestId: string): Promise<AppHome>
    /** Ask the concierge. `voice: 'official'` drops the persona (safety answers always do). */
    ask(guestId: string, question: string, voice?: 'persona' | 'official'): Promise<AppAnswer>
    /** The public guide behind the app's modules: map, schedule, alerts, lost and found, documents. */
    guide(guestId: string): Promise<AppGuide>
    follow(guestId: string, artist: string, on: boolean): Promise<void>
    subscribe(guestId: string, kind: AlertKind | 'following', on: boolean): Promise<void>
    /** Lost and found: report something lost (the info point is told), or claim a found item. */
    reportLost(guestId: string, what: string, where: string): Promise<AppAnswer>
    claim(guestId: string, itemId: string): Promise<AppAnswer>
    /** Accessibility help: a person from the access team comes to where the guest is. */
    requestAssistance(guestId: string, need: string): Promise<AppAnswer>
    /** Report a problem on a place chosen on the map (2D or 3D). Becomes an incident, or one more report on the same one. */
    report(guestId: string, text: string, placeId: string): Promise<AppAnswer>
    /** Artist, partner, supplier: ask a team for something. It becomes a task in the console and is followed here. */
    request(guestId: string, kindId: string, detail: string): Promise<AppAnswer>
    /** Artist, partner: ask for a badge for one more person. */
    addPerson(guestId: string, name: string, role: string): Promise<void>
    /** Supplier: write to the responsible department (they get it on WhatsApp). */
    message(guestId: string, text: string): Promise<void>
    /** Carry out an action offered on an answer (send a report, alert the medical team, hand over to a person). */
    act(guestId: string, actionId: string): Promise<AppAnswer>
  }

  /** Demo-only controls. The http adapter implements them as no-ops. */
  simulation: {
    runScenario(name: 'payments-outage'): void
    setAmbient(on: boolean): void
    /** Pretend an employee sent a WhatsApp message (for demos and testing). */
    injectInbound(personId: string, text: string, kind?: 'text' | 'voice' | 'image', intent?: 'ack' | 'question'): void
    /** Add people who are not in the seed (staff reached on WhatsApp through the twin). Existing ids are left as they
     *  are, unless `refresh`: then their name and title are updated (a saved demo keeps the old ones otherwise). */
    addPeople(people: Person[], refresh?: boolean): void
    /** Throw away demo changes and start from the seed again. */
    reset(): void
    /** Run the demo on another site (e.g. 'beach-please', 'nibiru'). Restarts from that site's seed. */
    setVenue(key: string): void
  }
}
