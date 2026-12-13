import { parseJidInput } from '../jid.js';
import { parseNeeds, SKILLS } from '../ai.js';
import { DEFAULT_PROFILE, fits, rank, type Near } from '../dispatch.js';
import type { Fns } from './sandbox.js';
import { personalData } from './privacy.js';

/**
 * Uneltele asistentului. Rulează pe host (nu în sandbox) și impun aici, în cod, regulile din prompt:
 * modelul poate cere orice, dar primește doar ce are voie rolul omului din blocul de context.
 */

export type Role = 'organizer' | 'volunteer';
/** Cine scrie. `jid` e numărul (PN); `memberId` există doar la voluntari (id-ul din aplicația de tichete). */
export type Who = { user_id: string; name: string; role: Role; jid: string; memberId?: number };

export type Ticket = {
  id: number;
  key: string;
  title: string;
  description: string;
  priority: string;
  status: string;
  assignee_id: number | null;
  reporter_jid: string;
  reporter_name: string;
  due_date: string | null;
};
/** Ce poate face un voluntar (aplicația de tichete, `members.profile`); lipsă = necunoscut, tratat ca DEFAULT_PROFILE. */
export type Profile = { max_carry_kg: number; skills: string[]; languages: string[]; limits: string[]; home_zone?: string | null; note?: string };
export type Member = { id: number; name: string; whatsapp_jid: string | null; active: number | boolean; open_tickets?: number; profile?: Profile | null };
type Queue = { id: number; kind: string };

/** Ce poate face asistentul în aplicația de tichete (în producție: TicketsApi; în teste: un fals). */
export interface Backend {
  tickets(): Promise<Ticket[]>;
  members(): Promise<Member[]>;
  queues(): Promise<Queue[]>;
  create(body: Record<string, unknown>): Promise<Ticket>;
  update(id: number, patch: Record<string, unknown>): Promise<Ticket>;
}

export type Hooks = {
  /** Trimite pe WhatsApp un mesaj scris de bot (nu de model); cu `userId`, intră și în conversația omului. */
  notify(jid: string, text: string, userId?: string): Promise<void>;
  /** Anunț pentru coordonatori (grupul de alerte sau, fără el, fiecare om din echipă). */
  notifyOrganizers(text: string): Promise<void>;
  /** Tichetul a fost dat cuiva de bot: alerta „tichet nou” (TicketFeed) nu-l mai anunță o dată. */
  delivered(ticketId: number): void;
  /** Voluntarul a primit taskul: urmărim dacă confirmă (altfel trece la altcineva). */
  watch?(ticket: Ticket, member: Member): void;
  /** Voluntarul a confirmat / a refuzat taskul (refuzul îl trece imediat la altcineva). */
  accepted?(ticketId: number): void;
  declined?(ticketId: number): Promise<boolean>;
  /** Omul spune unde e / dacă e liber; întoarce numele zonei recunoscute (undefined = n-am recunoscut locul). */
  status?(jid: string, patch: { available?: boolean; location?: string }): Promise<{ zone?: string }>;
  /** Unde sunt voluntarii față de un loc (pentru find_available_volunteers). */
  near?(location: string): Promise<Near | undefined>;
};

export type ToolContext = {
  who: Who;
  backend: Backend;
  hooks: Hooks;
  /** Cheile tichetelor (WA-12) la care omul a răspuns „da” după „Confirmi? da/nu”. */
  confirmed: Set<string>;
  /** JID-urile coordonatorilor (pentru anunțuri). */
  organizerJids: Set<string>;
  /** Echipa (coordonatorii din harta de telefoane): și lor li se pot da task-uri. */
  team: { id: string; name: string; jid: string }[];
  /** URL-ul serviciului `models` (ex. http://10.10.0.13:8001) pentru simulări de flux. */
  modelsUrl?: string;
  /** Doar pentru teste (înlocuiește `fetch`). */
  fetchFn?: typeof fetch;
};

const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const PRIORITY_RO: Record<string, string> = { low: 'mică', medium: 'normală', high: 'mare', urgent: 'urgentă' };
const STATUS: Record<string, string> = { backlog: 'open', todo: 'open', in_progress: 'in_progress', done: 'done', canceled: 'canceled' };
const LOCATION = /\n\nLocație: (.+)$/;

export const TOOL_TYPES = `type Priority = "low" | "medium" | "high" | "urgent";
type Ticket = {
  ref: string;          // e.g. "#WA-12": always show it together with the title
  title: string;
  status: "open" | "in_progress" | "done" | "canceled";
  priority: Priority;
  location: string;
  deadline: string | null;   // YYYY-MM-DD
  assigned: boolean;
  created_by_you: boolean;
  assigned_to_you: boolean;
};
type Volunteer = { id: string; name: string; kind: "volunteer" | "organizer"; open_tickets?: number; walk_min?: number; on_break?: boolean;
  can?: string };          // what the volunteer can do, e.g. "cară 8 kg · translation · ro/en/fr · no-heavy"
type CrowdPeak = { zone: string; peak_people: number; peak_density: number; peak_pct_capacity: number; peak_time: string; peak_delta?: number };
type CrowdSim = { day: string; total: number; top_crowded: CrowdPeak[]; mass_err_max: number; elapsed_ms: number };

declare const festival: {
  /** Without assignee_id the best free volunteer who fits (carry_kg/skills/languages, walking time, load) gets it automatically. Volunteers: never pass assignee_id. */
  create_ticket(args: { title: string; description: string; location: string; priority: Priority; assignee_id?: string; deadline?: string; carry_kg?: number; skills?: string[]; languages?: string[] }): Promise<Ticket & { sent_to?: string | null }>;
  /** Organizers only. assignee_id: an id from find_available_volunteers, or simply the person's name ("Matei"). */
  assign_ticket(args: { ticket_id: string; assignee_id: string }): Promise<Ticket>;
  /** The assignee's own "e gata" needs no confirmation; anyone else needs the user's "da" to "#<ref> <title>. Confirmi? da/nu" in this turn. */
  mark_done(args: { ticket_id: string; note?: string }): Promise<Ticket>;
  /** Only tickets the user created. Needs the user's "da" to "#<ref> <title>. Confirmi? da/nu" in this turn. */
  cancel_ticket(args: { ticket_id: string }): Promise<Ticket>;
  list_my_tickets(): Promise<Ticket[]>;
  /** Volunteers: a task assigned to you, when the user says "preiau" / "ok, mă ocup" / "merg acum". */
  accept_ticket(args: { ticket_id: string }): Promise<Ticket>;
  /** Volunteers: when the user says they can't do an assigned task ("nu pot"); it goes to someone else. */
  decline_ticket(args: { ticket_id: string; reason?: string }): Promise<{ ok: true }>;
  /** Anyone: where the user is now ("sunt la Food Court 2") and/or whether they are free ("iau pauză" -> available false, "m-am întors" -> true). */
  set_status(args: { available?: boolean; location?: string }): Promise<{ available?: boolean; zone?: string; recognized: boolean }>;
  /** Organizers only, to choose an assignee: volunteers (best first: on duty, close to location, least busy; walk_min = minutes
   *  of walking to location) and the other organizers (kind "organizer"). Give what the task needs so only volunteers who can
   *  do it are listed: carry_kg = heaviest thing one person carries (crate of water 9, beer keg 30-50), skills from
   *  ${SKILLS.join(', ')}, languages besides Romanian. Never give heavy lifting to someone whose "can" says a low kg. */
  find_available_volunteers(args?: { location?: string; role?: string; carry_kg?: number; skills?: string[]; languages?: string[] }): Promise<Volunteer[]>;
  /** Organizers only. Runs the calibrated crowd world model for a festival day ("2027-07-07".."2027-07-11", default Saturday "2027-07-10", total default 140000).
   *  Optional what-if interventions: closed_gates ([{zone:"zone:gate-north", start_min:120, end_min:240}]), closed_edges ([{a, b, start_min, end_min}]), or shift ({"zone:main-stage": 60}). Minutes are from 12:00Z (15:00 local). */
  simulate_crowd(args?: {
    day?: string;
    total?: number;
    closed_gates?: { zone: string; start_min: number; end_min: number }[];
    closed_edges?: { a: string; b: string; start_min: number; end_min: number }[];
    shift?: Record<string, number>;
  }): Promise<CrowdSim>;
};`;

/** Profilul pe scurt, pentru coordonatori: „cară 8 kg · translation · ro/en/fr · no-heavy · notă”. */
export function canText(p?: Profile | null): string {
  if (!p) return `cară ~${DEFAULT_PROFILE.max_carry_kg} kg (profil necompletat)`;
  return [`cară ${p.max_carry_kg} kg`, p.skills.join(', '), p.languages.join('/'), p.limits.join(', '), p.note ?? ''].filter(Boolean).join(' · ');
}

/** Mesajul pentru voluntar: doar ce îi trebuie ca să facă sarcina; cine a cerut-o e „coordonatorul”. */
export function taskText(t: Ticket): string {
  const loc = LOCATION.exec(t.description)?.[1];
  const desc = t.description.replace(LOCATION, '').trim();
  return [
    `📋 *Sarcină nouă de la coordonator*: #${t.key} ${t.title}`,
    ...(desc ? [desc] : []),
    ...(loc ? [`Unde: ${loc}`] : []),
    `Prioritate: ${PRIORITY_RO[t.priority] ?? t.priority}`,
    ...(t.due_date ? [`Termen: ${t.due_date}`] : []),
    '',
    'Răspunde „preiau” ca să confirmi, sau „nu pot” dacă nu poți. Scrie-mi și când e gata.',
  ].join('\n');
}

/** Erori cu mesaj pentru model: spune ce să-i răspundă omului, fără să dezvăluie altceva. */
class Refused extends Error {}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const STOP = new Set(['pentru', 'care', 'unde', 'este', 'sunt', 'trebuie', 'urgent', 'repede', 'acum', 'la', 'de', 'si', 'cu', 'pe', 'in', 'din', 'un', 'o', 'cineva']);
const words = (s: string) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w)).map((w) => w.slice(0, 6)));
/**
 * Un tichet deschis despre același lucru (același mesaj trimis de două ori, aceeași cerere în grup și în privat):
 * cuvintele comune sunt cel puțin jumătate din toate (prefixe de 6 litere, ca „microfoane”/„microfon”); doar locul comun nu ajunge.
 */
export function findDuplicate(tickets: Ticket[], title: string): Ticket | undefined {
  const a = words(title);
  if (a.size < 2) return undefined;
  let best: { t: Ticket; s: number } | undefined;
  for (const t of tickets) {
    if (t.status === 'done' || t.status === 'canceled') continue;
    const b = words(t.title);
    const common = [...a].filter((w) => b.has(w)).length;
    const s = common / (a.size + b.size - common);
    if (common >= 2 && s >= 0.5 && s > (best?.s ?? 0)) best = { t, s };
  }
  return best?.t;
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function ticketNumber(ref: unknown, all: Ticket[]): Ticket | undefined {
  const s = String(ref ?? '').trim().replace(/^#/, '').toUpperCase();
  return all.find((t) => t.key?.toUpperCase() === s) ?? (/^\d+$/.test(s) ? all.find((t) => t.id === Number(s)) : undefined);
}

export function makeTools(ctx: ToolContext): Fns {
  const { who, backend, hooks } = ctx;
  const isOrg = who.role === 'organizer';
  const mine = (t: Ticket) => t.reporter_jid === who.jid;
  const assignedToMe = (t: Ticket) => who.memberId !== undefined && t.assignee_id === who.memberId;
  const canSee = (t: Ticket) => isOrg || mine(t) || assignedToMe(t);

  const view = (t: Ticket) => ({
    ref: `#${t.key}`,
    title: t.title,
    status: STATUS[t.status] ?? 'open',
    priority: t.priority,
    location: LOCATION.exec(t.description)?.[1] ?? '',
    deadline: t.due_date,
    assigned: t.assignee_id !== null,
    created_by_you: mine(t),
    assigned_to_you: assignedToMe(t),
  });

  /** Un tichet pe care omul îl poate vedea; altfel „nu există” (nu spunem că există dar e al altcuiva). */
  async function visible(ref: unknown): Promise<Ticket> {
    const t = ticketNumber(ref, await backend.tickets());
    if (!t || !canSee(t)) throw new Refused(`Nu găsesc tichetul ${String(ref ?? '')} printre tichetele tale.`);
    return t;
  }

  /** Cui i se dă: un coordonator din echipă (`staff:…`, doar mesaj) sau un voluntar (asignat în aplicație). */
  async function target(id: unknown): Promise<{ org: ToolContext['team'][number] } | { member: Member }> {
    const raw = String(id ?? '').trim();
    if (raw && !/^(staff:|vol-|\d+$)/.test(raw)) {
      // Un nume („Matei”, „Paul Burca”): prenumele ajunge dacă e un singur om cu el.
      const q = fold(raw);
      const people = [
        ...ctx.team.filter((o) => o.jid !== who.jid).map((o) => ({ id: o.id, name: o.name })),
        ...(await backend.members()).filter((m) => Boolean(m.active)).map((m) => ({ id: `vol-${m.id}`, name: m.name })),
      ];
      const exact = people.filter((p) => fold(p.name) === q);
      const found = exact.length ? exact : people.filter((p) => fold(p.name).split(/\s+/).includes(q) || fold(p.name).startsWith(`${q} `));
      if (found.length !== 1) {
        throw new Refused(found.length ? `Sunt mai mulți: ${found.map((p) => p.name).join(', ')}. Întreabă care.` : `Nu găsesc pe nimeni cu numele „${raw}”.`);
      }
      return target(found[0].id);
    }
    if (raw.startsWith('staff:')) {
      const org = ctx.team.find((o) => o.id === String(id));
      if (!org) throw new Refused('Nu există coordonatorul ales. Alege unul din lista oamenilor disponibili.');
      return { org };
    }
    return { member: await volunteer(id) };
  }

  async function volunteer(id: unknown): Promise<Member> {
    const n = Number(String(id ?? '').replace(/^vol-/, ''));
    const m = (await backend.members()).find((x) => x.id === n && Boolean(x.active));
    if (!m) throw new Refused('Nu există voluntarul ales. Alege unul din lista voluntarilor disponibili.');
    if (!m.whatsapp_jid || !parseJidInput(m.whatsapp_jid)) throw new Refused(`${m.name} nu are WhatsApp în aplicație; alege pe altcineva.`);
    return m;
  }

  /** Conținutul unui tichet care pleacă la un voluntar: fără telefoane și fără numele altor voluntari. */
  async function checkForVolunteer(t: { title: string; description: string }, to: Member): Promise<void> {
    const others = (await backend.members()).filter((m) => m.id !== to.id).map((m) => m.name);
    const found = personalData(`${t.title}\n${t.description}`, others);
    if (found) {
      throw new Refused(
        `Descrierea conține date personale (${found === 'phone' ? 'un număr de telefon' : 'numele altui voluntar'}). ` +
          'Cere-i coordonatorului să reformuleze sarcina fără ele; nu trimite nimic până atunci.',
      );
    }
  }

  /** Cel mai potrivit voluntar liber, cu WhatsApp, care nu e chiar cel care scrie; undefined = nimeni. */
  async function autoPick(location: string, needs: ReturnType<typeof parseNeeds>, t: { title: string; description: string }): Promise<Member | undefined> {
    const near = hooks.near ? await hooks.near(location).catch(() => undefined) : undefined;
    const all = (await backend.members()).filter(
      (m) => Boolean(m.active) && m.whatsapp_jid && parseJidInput(m.whatsapp_jid) && parseJidInput(m.whatsapp_jid) !== who.jid && fits(m, needs),
    );
    for (const m of rank(all, near)) {
      try {
        await checkForVolunteer(t, m);
        return m;
      } catch {
        return undefined; // descrierea are date personale: nu o trimitem nimănui automat
      }
    }
    return undefined;
  }

  async function sendTask(t: Ticket, to: Member): Promise<void> {
    hooks.delivered(t.id);
    await hooks.notify(parseJidInput(to.whatsapp_jid!)!, taskText(t), `vol-${to.id}`);
  }

  function needConfirmation(t: Ticket): void {
    if (!ctx.confirmed.has(t.key.toUpperCase())) throw new Refused(`Cere întâi confirmarea: arată „#${t.key} ${t.title}” și întreabă „Confirmi? da/nu”.`);
  }

  const tools: Record<string, (a: Record<string, unknown>) => Promise<unknown>> = {
    async create_ticket(a) {
      const title = str(a.title, 200);
      const location = str(a.location, 120);
      if (!title) throw new Refused('Lipsește titlul.');
      if (!location) throw new Refused('Lipsește locul. Întreabă unde e problema.');
      const priority = PRIORITIES.includes(a.priority as never) ? (a.priority as string) : 'medium';
      const deadline = /^\d{4}-\d{2}-\d{2}$/.test(str(a.deadline, 10)) ? str(a.deadline, 10) : null;
      const description = `${str(a.description, 2000)}\n\nLocație: ${location}`.trim();
      const dup = findDuplicate(await backend.tickets(), title);
      if (dup && canSee(dup)) return { ...view(dup), duplicate: true, note: 'Există deja un tichet deschis pentru asta; nu am creat altul.' };
      if (dup) return { duplicate: true, note: 'Problema e deja raportată și cineva se ocupă; nu am creat alt tichet.' };
      let to: Member | undefined;
      let org: ToolContext['team'][number] | undefined;
      if (a.assignee_id !== undefined && a.assignee_id !== null && a.assignee_id !== '') {
        if (!isOrg) throw new Refused('Voluntarii nu pot asigna tichete; tichetul merge la coordonatori.');
        const x = await target(a.assignee_id);
        if ('org' in x) org = x.org;
        else {
          to = x.member;
          await checkForVolunteer({ title, description }, to);
        }
      } else {
        // Nimeni numit: îl dăm singuri celui mai potrivit voluntar liber, ca în grup (profil, mers, încărcare).
        to = await autoPick(location, parseNeeds({ carry_kg: a.carry_kg, skills: a.skills, languages: a.languages }), { title, description });
      }
      const queues = await backend.queues();
      const queue = queues.find((q) => q.kind === 'intake') ?? queues[0];
      if (!queue) throw new Error('nicio coadă');
      const t = await backend.create({
        title,
        description,
        priority,
        queue_id: queue.id,
        assignee_id: to?.id ?? null,
        due_date: deadline,
        reporter_name: who.name,
        reporter_jid: who.jid,
        source: 'whatsapp',
      });
      if (to) {
        await sendTask(t, to);
        hooks.watch?.(t, to);
      } else if (org) {
        hooks.delivered(t.id);
        await hooks.notify(org.jid, taskText(t), org.id);
      }
      if (!isOrg) {
        const loc = LOCATION.exec(t.description)?.[1] ?? '';
        await hooks.notifyOrganizers(
          `🆕 #${t.key} ${t.title}\nDe la voluntar: ${who.name} · ${loc} · prioritate ${PRIORITY_RO[t.priority] ?? t.priority}` +
            (to ? `\nDat automat lui ${to.name}.` : '\nNimeni liber care să poată: trebuie dat cuiva.'),
        );
      }
      // Coordonatorul află cui a plecat; voluntarul care a raportat nu (nu aflăm nimic despre alți voluntari).
      return isOrg ? { ...view(t), sent_to: to?.name ?? org?.name ?? null } : view(t);
    },

    async assign_ticket(a) {
      if (!isOrg) throw new Refused('Doar coordonatorii pot asigna tichete.');
      const t = await visible(a.ticket_id);
      if (t.status === 'done' || t.status === 'canceled') throw new Refused(`#${t.key} e deja închis.`);
      const x = await target(a.assignee_id);
      // Coordonatorii nu sunt membri în aplicația de tichete: primesc taskul pe WhatsApp, fără asignare acolo.
      if ('org' in x) {
        hooks.delivered(t.id);
        await hooks.notify(x.org.jid, taskText(t), x.org.id);
        return view(t);
      }
      const to = x.member;
      await checkForVolunteer(t, to);
      const updated = await backend.update(t.id, { assignee_id: to.id });
      await sendTask(updated, to);
      hooks.watch?.(updated, to);
      return view(updated);
    },

    async mark_done(a) {
      const t = await visible(a.ticket_id);
      if (!isOrg && !assignedToMe(t)) throw new Refused('Poți marca gata doar tichetele asignate ție.');
      if (t.status === 'done') return view(t);
      // „e gata” de la cel care are taskul e chiar confirmarea; un coordonator care închide taskul altcuiva confirmă întâi.
      if (!assignedToMe(t)) needConfirmation(t);
      const note = str(a.note, 500);
      const updated = await backend.update(t.id, {
        status: 'done',
        ...(note ? { description: `${t.description}\n\n✅ Notă la închidere: ${note}` } : {}),
      });
      // Coordonatorul care l-a cerut pe WhatsApp află; altfel, toți coordonatorii (când închide un voluntar).
      const done = `✅ #${t.key} ${t.title}: marcat gata${isOrg ? ' de un coordonator' : ` de ${who.name}`}.`;
      if (ctx.organizerJids.has(t.reporter_jid)) {
        if (t.reporter_jid !== who.jid) await hooks.notify(t.reporter_jid, done);
      } else if (!isOrg) await hooks.notifyOrganizers(done);
      return view(updated);
    },

    async cancel_ticket(a) {
      const t = await visible(a.ticket_id);
      if (!mine(t)) throw new Refused('Poți anula doar tichetele create de tine.');
      if (t.status === 'canceled') return view(t);
      needConfirmation(t);
      return view(await backend.update(t.id, { status: 'canceled' }));
    },

    async list_my_tickets() {
      const all = await backend.tickets();
      // Ce a creat omul sau ce i s-a dat (și coordonatorilor care sunt și voluntari).
      return all.filter((t) => mine(t) || assignedToMe(t)).slice(0, 20).map(view);
    },

    async accept_ticket(a) {
      // „iau eu #WA-7”: se poate prelua și un task dat altcuiva, cât timp nu l-a preluat deja acela.
      const t = ticketNumber(a.ticket_id, await backend.tickets());
      if (!t) throw new Refused(`Nu găsesc tichetul ${String(a.ticket_id ?? '')}.`);
      if (t.status === 'done' || t.status === 'canceled') throw new Refused(`#${t.key} e deja închis.`);
      if (!assignedToMe(t)) {
        if (who.memberId === undefined) throw new Refused('Nu ești în lista de voluntari din aplicație, deci nu-ți pot asigna taskul. Spune cui să-l dau.');
        if (t.status === 'in_progress' && t.assignee_id !== null) throw new Refused(`#${t.key} e deja preluat de altcineva.`);
        const prev = t.assignee_id === null ? undefined : (await backend.members()).find((m) => m.id === t.assignee_id);
        hooks.accepted?.(t.id); // nu-l mai dăm mai departe
        hooks.delivered(t.id);
        const mineNow = await backend.update(t.id, { assignee_id: who.memberId, status: 'in_progress' });
        const jid = prev?.whatsapp_jid ? parseJidInput(prev.whatsapp_jid) : null;
        if (jid && jid !== who.jid) await hooks.notify(jid, `👍 #${t.key} a fost preluat de altcineva. Nu mai e nevoie să te ocupi.`, `vol-${prev!.id}`).catch(() => undefined);
        return view(mineNow);
      }
      hooks.accepted?.(t.id);
      return view(t.status === 'in_progress' ? t : await backend.update(t.id, { status: 'in_progress' }));
    },

    async decline_ticket(a) {
      const t = await visible(a.ticket_id);
      if (!assignedToMe(t)) throw new Refused('Poți refuza doar tichetele asignate ție.');
      if (t.status === 'done' || t.status === 'canceled') throw new Refused(`#${t.key} e deja închis.`);
      const moved = (await hooks.declined?.(t.id)) ?? false;
      if (!moved) {
        // Nu era urmărit (dat de un coordonator mai demult): îl scoatem de la voluntar și anunțăm coordonatorii.
        await backend.update(t.id, { assignee_id: null, status: 'todo' });
        const why = str(a.reason, 200);
        await hooks.notifyOrganizers(`↩️ #${t.key} ${t.title}: ${who.name} nu poate prelua taskul${why ? ` (${why})` : ''}. Trebuie dat altcuiva.`);
      }
      return { ok: true };
    },

    async set_status(a) {
      const location = str(a.location, 120);
      const available = typeof a.available === 'boolean' ? a.available : undefined;
      if (!location && available === undefined) throw new Refused('Spune unde ești sau dacă ești liber / în pauză.');
      const r = (await hooks.status?.(who.jid, { available, location: location || undefined })) ?? {};
      return { available, zone: r.zone, recognized: !location || Boolean(r.zone) };
    },

    async find_available_volunteers(a) {
      if (!isOrg) throw new Refused('Nu pot oferi informații despre alți voluntari.');
      const near = a?.location && hooks.near ? await hooks.near(str(a.location, 120)).catch(() => undefined) : undefined;
      const needs = parseNeeds({ carry_kg: a?.carry_kg, skills: a?.skills, languages: a?.languages });
      const all = (await backend.members()).filter((m) => Boolean(m.active) && m.whatsapp_jid && parseJidInput(m.whatsapp_jid) && fits(m, needs));
      const onDuty = rank(all, near);
      const volunteers = [...onDuty, ...all.filter((m) => !onDuty.includes(m))]
        .slice(0, 10)
        .map((m) => ({
          id: `vol-${m.id}`,
          name: m.name,
          kind: 'volunteer',
          open_tickets: m.open_tickets ?? 0,
          ...(near?.eta(m) !== undefined ? { walk_min: near.eta(m) } : {}),
          ...(near?.away(m) ? { on_break: true } : {}),
          can: canText(m.profile),
        }));
      const team = ctx.team.filter((o) => o.jid !== who.jid).map((o) => ({ id: o.id, name: o.name, kind: 'organizer' }));
      return [...volunteers, ...team];
    },

    async simulate_crowd(a) {
      if (!isOrg) throw new Refused('Doar coordonatorii pot rula simulări de flux.');
      const base = (ctx.modelsUrl ?? '').replace(/\/+$/, '');
      if (!base) throw new Refused('Simulatorul de flux nu este configurat pe server.');
      const body = {
        day: typeof a.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.day) ? a.day : '2027-07-10',
        total: typeof a.total === 'number' && Number.isFinite(a.total) ? Math.min(400_000, Math.max(1000, Math.round(a.total))) : 140_000,
        closed_gates: Array.isArray(a.closed_gates) ? a.closed_gates : [],
        closed_edges: Array.isArray(a.closed_edges) ? a.closed_edges : [],
        shift: a.shift && typeof a.shift === 'object' && !Array.isArray(a.shift) ? a.shift : {},
        stride_min: 60,
        compare_baseline: true,
      };
      const f = ctx.fetchFn ?? fetch;
      const res = await f(`${base}/world/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Refused('Simulatorul de flux a respins scenariul. Verifică ziua sau numele zonelor.');
      const d = (await res.json()) as { day: string; total: number; top_crowded?: unknown[]; mass_err_max?: number; elapsed_ms?: number };
      return {
        day: d.day,
        total: d.total,
        top_crowded: (d.top_crowded ?? []).slice(0, 6),
        mass_err_max: d.mass_err_max ?? 0,
        elapsed_ms: d.elapsed_ms ?? 0,
      };
    },
  };

  // Erorile de backend nu ajung la model în detaliu (pot conține date); doar ale noastre, scrise pentru el.
  return Object.fromEntries(
    Object.entries(tools).map(([name, fn]) => [
      name,
      async (args: unknown) => {
        try {
          return await fn(args && typeof args === 'object' ? (args as Record<string, unknown>) : {});
        } catch (err) {
          if (err instanceof Refused) throw err;
          throw new Error('Aplicația de tichete nu răspunde acum. Spune-i omului să încerce din nou peste puțin.');
        }
      },
    ]),
  );
}
