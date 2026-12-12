import type { Triage } from './ai.js';
import { parseJidInput } from './jid.js';
import { personalData } from './assistant/privacy.js';
import { taskText, type Backend, type Member, type Ticket } from './assistant/tools.js';

/**
 * Task-uri din grupuri -> tichet -> omul potrivit, în privat:
 * 1. cine e numit în mesaj („Matei, adu apă”) primește taskul;
 * 2. altfel, un task mic și clar merge la un voluntar liber;
 * 3. ce e critic sau neclar (sau când nu e niciun voluntar liber) merge la coordonatori, după arie.
 */

/** Sub acest prag (dar peste cel de creare), taskul e „neclar” și merge la coordonatori. */
export const CERTAIN = 0.9;

export type Organizer = { name: string; jid: string; id?: string };
export type Route =
  | { kind: 'volunteer'; member: Member; named: boolean }
  | { kind: 'organizer'; organizer: Organizer }
  | { kind: 'coordinators'; reason: 'critical' | 'uncertain' | 'no-volunteer' | 'personal-data' };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const waJid = (m: Member) => (m.whatsapp_jid ? parseJidInput(m.whatsapp_jid) : null);

/** Cui ajunge taskul (fără efecte: doar decizia). `senderIds` = cine l-a scris, ca să nu i-l dăm tot lui. */
export function decide(t: Triage, organizers: Organizer[], members: Member[], senderIds: string[]): Route[] {
  const free = members.filter((m) => Boolean(m.active) && waJid(m) && !senderIds.includes(waJid(m)!));
  const routes: Route[] = [];
  if (t.named) {
    const org = organizers.find((o) => same(o.name, t.named!));
    const vol = free.find((m) => same(m.name, t.named!));
    if (org && !senderIds.includes(org.jid)) routes.push({ kind: 'organizer', organizer: org });
    else if (vol) routes.push({ kind: 'volunteer', member: vol, named: true });
  }
  if (t.critical) return [...routes, { kind: 'coordinators', reason: 'critical' }];
  if (routes.length) return routes;
  if (t.p < CERTAIN) return [{ kind: 'coordinators', reason: 'uncertain' }];
  // shortcut: fără locația voluntarilor alegem după încărcare (cele mai puține tichete deschise);
  // când twin-ul are pozițiile lor, sortăm după distanța până la `t.location`.
  const pick = [...free].sort((a, b) => (a.open_tickets ?? 0) - (b.open_tickets ?? 0))[0];
  return pick ? [{ kind: 'volunteer', member: pick, named: false }] : [{ kind: 'coordinators', reason: 'no-volunteer' }];
}

export type DispatchDeps = {
  backend: Backend;
  notify(jid: string, text: string, userId?: string): Promise<void>;
  /** Coordonatorii pentru o arie (responsabilul ei din ROUTES sau, fără el, toată echipa). */
  coordinators(area: Triage['area']): string[];
  organizers: Organizer[];
  /** Tichetul ajunge la cineva acum: alerta „tichet nou” nu-l mai anunță o dată. */
  delivered(ticketId: number): void;
};

export type Dispatched = { ticket: Ticket; sentTo: 'person' | 'coordinators' };

const PRIORITY_RO: Record<string, string> = { low: 'mică', medium: 'normală', high: 'mare', urgent: 'urgentă' };
const REASON: Record<string, string> = {
  critical: 'critic',
  uncertain: 'de verificat',
  'no-volunteer': 'niciun voluntar liber',
  'personal-data': 'descrierea are date personale, nu l-am trimis voluntarului',
};

export async function dispatch(
  deps: DispatchDeps,
  t: Triage,
  from: { name: string; jid: string; ids: string[] },
): Promise<Dispatched> {
  const members = await deps.backend.members();
  let routes = decide(t, deps.organizers, members, from.ids);

  // Un voluntar primește doar sarcina: fără telefoane și fără numele altor voluntari.
  const vol = routes.find((r) => r.kind === 'volunteer');
  if (vol) {
    const others = members.filter((m) => m.id !== vol.member.id).map((m) => m.name);
    if (personalData(`${t.title}\n${t.description}`, others)) {
      routes = [...routes.filter((r) => r.kind !== 'volunteer'), { kind: 'coordinators', reason: 'personal-data' }];
    }
  }
  const assignee = routes.find((r) => r.kind === 'volunteer')?.member;

  const queues = await deps.backend.queues();
  const queue = queues.find((q) => q.kind === 'intake') ?? queues[0];
  if (!queue) throw new Error('nicio coadă în aplicația de tichete');
  const ticket = await deps.backend.create({
    title: t.title,
    description: `${t.description}${t.location ? `\n\nLocație: ${t.location}` : ''}`.trim(),
    priority: t.priority,
    queue_id: queue.id,
    assignee_id: assignee?.id ?? null,
    reporter_name: from.name,
    reporter_jid: from.jid,
    source: 'whatsapp',
  });

  deps.delivered(ticket.id);
  let sentTo: Dispatched['sentTo'] = 'coordinators';
  for (const r of routes) {
    if (r.kind === 'volunteer') {
      await deps.notify(waJid(r.member)!, taskText(ticket), `vol-${r.member.id}`);
      sentTo = 'person';
    } else if (r.kind === 'organizer') {
      await deps.notify(r.organizer.jid, taskText(ticket), r.organizer.id);
      sentTo = 'person';
    } else {
      // Coordonatorii au voie să vadă cine a scris; le spunem și de ce a ajuns la ei.
      const loud = t.critical || t.priority === 'urgent' || t.priority === 'high';
      const text = [
        `${loud ? '🚨' : '🆕'} *#${ticket.key} ${ticket.title}* (${REASON[r.reason]})`,
        `Din grup, de la ${from.name}${t.location ? ` · ${t.location}` : ''} · prioritate ${PRIORITY_RO[t.priority]}`,
        ...(t.description ? [t.description] : []),
        '',
        `Ca să-l dai cuiva, scrie-mi aici: „asignează #${ticket.key}”.`,
      ].join('\n');
      for (const jid of new Set(deps.coordinators(t.area))) await deps.notify(jid, text).catch(() => undefined);
    }
  }
  return { ticket, sentTo };
}
