import fs from 'node:fs';
import type { Needs, Triage } from './ai.js';
import { parseJidInput } from './jid.js';
import { personalData } from './assistant/privacy.js';
import { findDuplicate, taskText, type Backend, type Member, type Profile, type Ticket } from './assistant/tools.js';

/**
 * Task-uri din grupuri -> tichet -> omul potrivit, în privat:
 * 1. cine e numit în mesaj („Matei, adu apă”) primește taskul;
 * 2. altfel, un task mic și clar merge la voluntarul cel mai potrivit: care poate (greutate, abilități, limbi),
 *    disponibil, aproape, puțin ocupat;
 * 3. ce e critic sau neclar (sau când nu e niciun voluntar liber) merge la coordonatori, după arie.
 * Dacă voluntarul nu confirmă la timp („preiau”) sau spune „nu pot”, taskul trece la următorul (Followups).
 */

/** Unde sunt oamenii față de locul taskului. `eta`: minute de mers (undefined = nu știm); `away`: în pauză. */
export type Near = { eta(m: Member): number | undefined; away(m: Member): boolean };
/** Cât „costă” un voluntar: minute de mers + LOAD_MIN pe fiecare tichet deschis; fără locație, UNKNOWN_ETA. */
const UNKNOWN_ETA = 8;
const LOAD_MIN = 5;

/** Sub acest prag (dar peste cel de creare), taskul e „neclar” și merge la coordonatori. */
export const CERTAIN = 0.9;

export type Organizer = { name: string; jid: string; id?: string };
export type Route =
  | { kind: 'volunteer'; member: Member; named: boolean }
  | { kind: 'organizer'; organizer: Organizer }
  | { kind: 'coordinators'; reason: 'critical' | 'uncertain' | 'no-volunteer' | 'no-match' | 'personal-data' };

/** Profil necunoscut: ce putem presupune despre oricine (o cutie mică, fără abilități, română). */
export const DEFAULT_PROFILE: Profile = { max_carry_kg: 10, skills: [], languages: ['ro'], limits: [] };

/** Poate face omul taskul? Greutatea, toate abilitățile și toate limbile cerute. */
export function fits(m: Member, needs?: Needs): boolean {
  if (!needs) return true;
  const p = m.profile ?? DEFAULT_PROFILE;
  return (
    needs.carry_kg <= p.max_carry_kg &&
    needs.skills.every((s) => p.skills.includes(s)) &&
    needs.languages.every((l) => p.languages.includes(l))
  );
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const waJid = (m: Member) => (m.whatsapp_jid ? parseJidInput(m.whatsapp_jid) : null);

/** Cui ajunge taskul (fără efecte: doar decizia). `senderIds` = cine l-a scris, ca să nu i-l dăm tot lui. */
export function decide(t: Triage, organizers: Organizer[], members: Member[], senderIds: string[], near?: Near): Route[] {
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
  const pick = rank(free, near, t.needs)[0];
  if (pick) return [{ kind: 'volunteer', member: pick, named: false }];
  return [{ kind: 'coordinators', reason: rank(free, near).length ? 'no-match' : 'no-volunteer' }];
}

/** Voluntarii care pot face taskul, de la cel mai potrivit: aproape și puțin ocupat (cei în pauză nu intră). */
export function rank(members: Member[], near?: Near, needs?: Needs): Member[] {
  const cost = (m: Member) => (near?.eta(m) ?? UNKNOWN_ETA) + LOAD_MIN * (m.open_tickets ?? 0);
  return members.filter((m) => !near?.away(m) && fits(m, needs)).sort((a, b) => cost(a) - cost(b));
}

/** Ce cere taskul, în cuvinte (pentru coordonatori). */
export function needsText(n?: Needs): string {
  if (!n) return '';
  return [n.carry_kg > 10 ? `cară ~${n.carry_kg} kg` : '', ...n.skills, ...n.languages.map((l) => `vorbește ${l}`)].filter(Boolean).join(', ');
}

export type DispatchDeps = {
  backend: Backend;
  notify(jid: string, text: string, userId?: string): Promise<void>;
  /** Coordonatorii pentru o arie (responsabilul ei din ROUTES sau, fără el, toată echipa). */
  coordinators(area: Triage['area']): string[];
  organizers: Organizer[];
  /** Tichetul ajunge la cineva acum: alerta „tichet nou” nu-l mai anunță o dată. */
  delivered(ticketId: number): void;
  /** Unde sunt oamenii față de locul taskului (twin + ce au spus ei); fără, alegem doar după încărcare. */
  near?(location: string): Promise<Near | undefined>;
  /** Urmărește dacă voluntarul confirmă; altfel taskul merge mai departe. */
  watch?(ticket: Ticket, member: Member, t: Triage, from: string[]): void;
};

export type Dispatched = { ticket: Ticket; sentTo: 'person' | 'coordinators' | 'duplicate' };

const PRIORITY_RO: Record<string, string> = { low: 'mică', medium: 'normală', high: 'mare', urgent: 'urgentă' };
const REASON: Record<string, string> = {
  critical: 'critic',
  uncertain: 'de verificat',
  'no-volunteer': 'niciun voluntar liber',
  'no-match': 'niciun voluntar liber care să poată',
  'personal-data': 'descrierea are date personale, nu l-am trimis voluntarului',
};

export async function dispatch(
  deps: DispatchDeps,
  t: Triage,
  from: { name: string; jid: string; ids: string[] },
): Promise<Dispatched> {
  // Aceeași cerere deja deschisă (mesaj repetat, sau întâi în privat și apoi în grup): nu facem alt tichet.
  const dup = findDuplicate(await deps.backend.tickets(), t.title);
  if (dup) return { ticket: dup, sentTo: 'duplicate' };
  const members = await deps.backend.members();
  const where = t.zone ?? t.location;
  const near = where && deps.near ? await deps.near(where).catch(() => undefined) : undefined;
  let routes = decide(t, deps.organizers, members, from.ids, near);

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
    // unde apare pe hartă (fără: aplicația o ghicește din text)
    ...(t.zone ? { zone: t.zone } : {}),
    reporter_name: from.name,
    reporter_jid: from.jid,
    source: 'whatsapp',
  });

  deps.delivered(ticket.id);
  let sentTo: Dispatched['sentTo'] = 'coordinators';
  for (const r of routes) {
    if (r.kind === 'volunteer') {
      await deps.notify(waJid(r.member)!, taskText(ticket), `vol-${r.member.id}`);
      deps.watch?.(ticket, r.member, t, from.ids);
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
        ...(needsText(t.needs) ? [`Cere: ${needsText(t.needs)}`] : []),
        ...(t.description ? [t.description] : []),
        '',
        `Ca să-l dai cuiva, scrie-mi aici: „asignează #${ticket.key}”.`,
      ].join('\n');
      for (const jid of new Set(deps.coordinators(t.area))) await deps.notify(jid, text).catch(() => undefined);
    }
  }
  return { ticket, sentTo };
}

/** Cât așteptăm „preiau” înainte să dăm taskul altcuiva, după prioritate. */
export const ACK_MIN: Record<string, number> = { urgent: 3, high: 5, medium: 10, low: 20 };
/** După atâția voluntari care n-au confirmat, coordonatorii sunt anunțați (taskul merge mai departe). */
export const MAX_TRIES = 2;

type Where = Pick<Triage, 'location' | 'area'> & { needs?: Needs; zone?: string | null };
type Watch = { ticket: Ticket; t: Where; from: string[]; tried: number[]; warned?: boolean; due?: number; timer?: ReturnType<typeof setTimeout> };
export type FollowupDeps = Omit<DispatchDeps, 'watch'> & { ackMs?(priority: string): number; log?(msg: string, err?: unknown): void };

/**
 * Taskurile trimise unui voluntar, până confirmă. Dacă nu confirmă la timp sau spune „nu pot”, taskul trece la
 * următorul cel mai potrivit, în cerc, până preia cineva; după MAX_TRIES coordonatorii sunt anunțați o dată.
 * La coordonatori ajunge (neasignat) doar dacă nu mai e nimeni liber care să poată.
 * Cu `file`, cele deschise se păstrează pe disc: după un restart (deploy) cronometrele pornesc de unde au rămas.
 */
export class Followups {
  private open = new Map<number, Watch>();

  constructor(
    private readonly deps: FollowupDeps,
    private readonly file?: string,
  ) {
    if (!file || !fs.existsSync(file)) return;
    try {
      for (const w of JSON.parse(fs.readFileSync(file, 'utf8')) as Watch[]) this.arm(w, Math.max(5_000, (w.due ?? 0) - Date.now()));
    } catch (err) {
      deps.log?.('followups: fișierul nu se poate citi, pornesc gol', err);
    }
  }

  private save(): void {
    if (!this.file) return;
    const list = [...this.open.values()].map(({ timer: _t, ...w }) => w);
    try {
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(list));
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      this.deps.log?.('followups: nu pot salva', err);
    }
  }

  watch(ticket: Ticket, member: Member, t: Where, from: string[]): void {
    const w = this.open.get(ticket.id) ?? { ticket, t, from, tried: [] };
    w.tried.push(member.id);
    this.arm(w);
  }

  /** Voluntarul a confirmat (sau un coordonator s-a ocupat): nu mai urmărim. */
  done(ticketId: number): void {
    clearTimeout(this.open.get(ticketId)?.timer);
    this.open.delete(ticketId);
    this.save();
  }

  /** Voluntarul a spus „nu pot”: trecem acum la următorul. */
  async declined(ticketId: number): Promise<boolean> {
    const w = this.open.get(ticketId);
    if (!w) return false;
    clearTimeout(w.timer);
    await this.next(w, 'declined');
    return true;
  }

  pending(): number[] {
    return [...this.open.keys()];
  }

  private arm(w: Watch, ms = this.deps.ackMs?.(w.ticket.priority) ?? (ACK_MIN[w.ticket.priority] ?? 10) * 60_000) {
    clearTimeout(w.timer);
    this.open.set(w.ticket.id, w);
    w.due = Date.now() + ms;
    this.save();
    w.timer = setTimeout(() => void this.expire(w).catch((err) => this.deps.log?.('followup eșuat', err)), ms);
    w.timer.unref?.();
  }

  private async expire(w: Watch) {
    const now = (await this.deps.backend.tickets()).find((x) => x.id === w.ticket.id);
    const last = w.tried[w.tried.length - 1];
    // Confirmat, închis sau dat de un coordonator altcuiva: nu ne mai amestecăm.
    if (!now || (now.status !== 'todo' && now.status !== 'backlog' && now.status !== 'open') || now.assignee_id !== last) {
      this.open.delete(w.ticket.id);
      this.save();
      return;
    }
    await this.next(w, 'timeout');
  }

  private async next(w: Watch, why: 'timeout' | 'declined') {
    const { deps } = this;
    const members = await deps.backend.members();
    const prev = members.find((m) => m.id === w.tried[w.tried.length - 1]);
    if (prev && waJid(prev)) {
      const msg = why === 'timeout' ? `⏱️ #${w.ticket.key}: n-am primit confirmare, l-am dat altcuiva. Nu mai e nevoie să te ocupi.` : `👍 Am înțeles, #${w.ticket.key} merge la altcineva.`;
      await deps.notify(waJid(prev)!, msg, `vol-${prev.id}`).catch(() => undefined);
    }
    const where = w.t.zone ?? w.t.location;
    const near = where && deps.near ? await deps.near(where).catch(() => undefined) : undefined;
    const free = members.filter((m) => Boolean(m.active) && waJid(m) && !w.from.includes(waJid(m)!));
    let left = free.filter((m) => !w.tried.includes(m.id));
    // Toți au fost încercați: o luăm de la capăt (fără cel care tocmai n-a răspuns), până preia cineva.
    if (!rank(left, near, w.t.needs).length) {
      w.tried = w.tried.slice(-1);
      left = free.filter((m) => !w.tried.includes(m.id));
    }
    const pick = rank(left, near, w.t.needs)[0];
    // După MAX_TRIES fără răspuns, coordonatorii află (o dată), dar taskul merge mai departe.
    if (pick && w.tried.length >= MAX_TRIES && !w.warned) {
      w.warned = true;
      const names = w.tried.map((id) => members.find((m) => m.id === id)?.name ?? `#${id}`).join(', ');
      const text = `⏳ *#${w.ticket.key} ${w.ticket.title}*: n-au confirmat încă (${names}). Îl dau mai departe până preia cineva; ca să-l dai tu cuiva: „asignează #${w.ticket.key}”.`;
      for (const jid of new Set(deps.coordinators(w.t.area))) await deps.notify(jid, text).catch(() => undefined);
    }
    if (pick) {
      const updated = await deps.backend.update(w.ticket.id, { assignee_id: pick.id });
      w.ticket = updated;
      await deps.notify(waJid(pick)!, taskText(updated), `vol-${pick.id}`);
      this.watch(updated, pick, w.t, w.from);
      return;
    }
    this.open.delete(w.ticket.id);
    this.save();
    await deps.backend.update(w.ticket.id, { assignee_id: null }).catch(() => undefined);
    const names = w.tried.map((id) => members.find((m) => m.id === id)?.name ?? `#${id}`).join(', ');
    const text = [
      `🚨 *#${w.ticket.key} ${w.ticket.title}*: niciun voluntar liber nu poate prelua taskul (încercat: ${names}).`,
      `Ca să-l dai cuiva, scrie-mi aici: „asignează #${w.ticket.key}”.`,
    ].join('\n');
    for (const jid of new Set(deps.coordinators(w.t.area))) await deps.notify(jid, text).catch(() => undefined);
  }
}
