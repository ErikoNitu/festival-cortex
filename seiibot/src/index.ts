import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { AREAS, classifyArea, isForBot, stripMention, transcribe, triage, type Area, type Line } from './ai.js';
import { Followups, dispatch, type Near } from './dispatch.js';
import { ALIASES, Presence, zoneFor } from './presence.js';
import { noteSent, openRouter, reply } from './assistant/agent.js';
import { Directory } from './assistant/identity.js';
import type { Who } from './assistant/tools.js';
import { TicketsApi } from './ticketsapi.js';
import { config } from './config.js';
import { isLid, isPn, normJid, parseJidInput } from './jid.js';
import { Sender } from './sender.js';
import { TICKET_USAGE, createTicket, parseTicketCommand } from './tickets.js';
import { HealthWatch, outageAlert, ticketAlert } from './alerts.js';
import { TicketFeed } from './ticketfeed.js';
import { Phones, TwinClient, envelope, parseAck, taskMessage, type Envelope } from './twin.js';

/** Cod de ieșire pentru `loggedOut`; unitatea systemd îl are în `RestartPreventExitStatus`. */
const EXIT_LOGGED_OUT = 78;

const log = pino({ level: config.logLevel });
const baileysLog = log.child({ mod: 'baileys' }, { level: process.env.BAILEYS_LOG_LEVEL ?? 'warn' });
const sender = new Sender(log);
let sock: WASocket | undefined;

/** Semnal de viață pentru watchdog: se scrie doar cât conexiunea WhatsApp e deschisă. */
const heartbeatFile = path.join(config.dataDir, 'heartbeat');
let heartbeat: NodeJS.Timeout | undefined;
const beat = (): void => {
  try {
    fs.writeFileSync(heartbeatFile, String(Date.now()));
  } catch (err) {
    log.warn({ err }, 'nu pot scrie heartbeat');
  }
};

/** Rulează un handler fără să lase o eroare să oprească procesul. */
function safe<A extends unknown[]>(name: string, fn: (...args: A) => unknown) {
  return async (...args: A): Promise<void> => {
    try {
      await fn(...args);
    } catch (err) {
      log.error({ err, handler: name }, 'eroare în handler');
    }
  };
}

function messageText(message: WAMessage['message']): string {
  const c = normalizeMessageContent(message);
  return (c?.conversation ?? c?.extendedTextMessage?.text ?? c?.imageMessage?.caption ?? c?.videoMessage?.caption ?? '').trim();
}

function contextInfo(message: WAMessage['message']) {
  const c = normalizeMessageContent(message);
  return c?.extendedTextMessage?.contextInfo ?? c?.imageMessage?.contextInfo ?? c?.videoMessage?.contextInfo ?? c?.audioMessage?.contextInfo;
}

const ownIds = (): string[] => [sock?.user?.id, sock?.user?.lid].map(normJid).filter(Boolean);

// Context pentru AI: ultimele mesaje text din fiecare chat (grup sau privat), doar în memorie.
const HISTORY = 20;
const histories = new Map<string, Line[]>();
const historyOf = (chat: string): Line[] => {
  let h = histories.get(chat);
  if (!h) histories.set(chat, (h = []));
  return h;
};
const remember = (chat: string, line: Line): void => {
  const h = historyOf(chat);
  h.push(line);
  if (h.length > HISTORY) h.shift();
};

// În privat răspundem doar membrilor grupului (altfel oricine cu numărul botului ar consuma bugetul AI).
let members = { at: 0, ids: new Set<string>() };
/** Poate scrie botului în privat: e pe lista de numere permise (echipa, responsabilii) sau e membru al grupului. */
async function isMember(ids: string[]): Promise<boolean> {
  const allowed = new Set([...config.allowedJids, ...Object.values(config.routes).map(routeJid), config.alertJid, ...phones.byJid.keys()].filter(Boolean));
  if (ids.some((id) => allowed.has(id))) return true;
  if (Date.now() - members.at > 5 * 60_000 && sock) {
    try {
      // Membrii tuturor grupurilor botului.
      const groups = Object.values(await sock.groupFetchAllParticipating());
      const participants = groups.flatMap((g) => g.participants);
      members = { at: Date.now(), ids: new Set(participants.flatMap((p) => [p.id, p.lid, p.phoneNumber]).map(normJid).filter(Boolean)) };
      log.info({ groups: groups.length, ids: members.ids.size }, 'membri grupuri actualizați');
    } catch (err) {
      // Botul nu (mai) e în grup: rămâne doar lista de numere permise.
      members = { at: Date.now(), ids: new Set() };
      log.warn({ err: (err as Error).message }, 'nu pot citi membrii grupului');
    }
  }
  if (ids.some((id) => members.ids.has(id))) return true;
  log.info({ from: ids.find(isPn) ?? ids[0] }, 'mesaj privat ignorat: număr nepermis (ALLOWED_NUMBERS)');
  return false;
}

const COOLDOWN_MS = 10_000;
const lastAsk = new Map<string, number>();
/** true dacă persoana poate folosi acum AI-ul sau /tichet (și pornește cooldown-ul ei). */
function takeTurn(who: string): boolean {
  const now = Date.now();
  if (now - (lastAsk.get(who) ?? 0) < COOLDOWN_MS) return false;
  lastAsk.set(who, now);
  return true;
}
// shortcut: plafonul zilnic e ținut în memorie și se resetează la restart; limita de $15 a cheii rămâne plasa finală.
let spent = { day: '', usd: 0 };
/** true cât mai e buget AI azi (răspunsuri + clasificări). */
function budgetLeft(): boolean {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' });
  if (spent.day !== today) spent = { day: today, usd: 0 };
  return spent.usd < config.aiDailyUsd;
}

// Asistentul de tichete (prompt/assistant.md, Code Mode). Rolul vine din număr: echipa = organizer, voluntarii din aplicație = volunteer.
const directory = new Directory(
  config.ticketsBotEmail && config.ticketsBotPassword ? new TicketsApi(config.ticketsUrl, config.ticketsBotEmail, config.ticketsBotPassword) : undefined,
  () => phones,
);
const NOT_REGISTERED = 'Nu te găsesc printre organizatori sau voluntari. Vorbește cu coordonatorul tău ca să te adauge.';
const DM_ONLY = 'Pentru tichete scrie-mi în privat.';
// Mesajele aceluiași om se tratează pe rând (un „da” vine după întrebarea „Confirmi?”, nu în paralel cu ea).
const queues = new Map<string, Promise<void>>();
const RATE = { windowMs: 10 * 60_000, max: 30 };
const rate = new Map<string, number[]>();
const unregistered = new Map<string, number>();

function inOrder(key: string, job: () => Promise<void>): void {
  const next = (queues.get(key) ?? Promise.resolve()).then(job, job);
  queues.set(key, next);
  void next.finally(() => queues.get(key) === next && queues.delete(key));
}

function allowed(key: string): boolean {
  const now = Date.now();
  const recent = (rate.get(key) ?? []).filter((t) => now - t < RATE.windowMs);
  if (recent.length >= RATE.max) return false;
  recent.push(now);
  rate.set(key, recent);
  return true;
}

/** Tichete pe care botul le-a trimis deja cuiva; TicketFeed le sare. Într-un fișier, ca să treacă de un restart. */
const deliveredFile = path.join(config.dataDir, 'delivered-tickets.json');
const delivered = new Set<number>(readDelivered());
function readDelivered(): number[] {
  try {
    const ids = JSON.parse(fs.readFileSync(deliveredFile, 'utf8')) as unknown;
    return Array.isArray(ids) ? ids.filter((x): x is number => Number.isInteger(x)) : [];
  } catch {
    return []; // prima pornire sau fișier stricat: în cel mai rău caz o alertă în plus
  }
}
function markDelivered(id: number, on: boolean): void {
  if (on) delivered.add(id);
  else delivered.delete(id);
  try {
    fs.writeFileSync(deliveredFile, JSON.stringify([...delivered]));
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'nu pot salva tichetele livrate');
  }
}

/** Echipa din harta de telefoane (organizatorii), cu numele din comentarii. */
function team(): { name: string; jid: string; id: string }[] {
  return [...phones.byStaff].flatMap(([staff, jid]) => (phones.names.has(staff) ? [{ name: phones.names.get(staff)!, jid, id: staff }] : []));
}

/** `ROUTES`: număr sau `staff:<id>` -> JID ('' dacă nu se găsește). */
function routeJid(to: string | undefined): string {
  if (!to) return '';
  return to.startsWith('staff:') ? (phones.byStaff.get(to) ?? '') : (parseJidInput(to) ?? '');
}

/** Responsabilul ariei (ROUTES) sau, fără el, toată echipa. */
function coordinators(area: Area): string[] {
  const one = routeJid(config.routes[area]);
  return one ? [one] : [...new Set(phones.byStaff.values())];
}

/** Cu grup de alerte, tichetele noi le anunță deja TicketFeed; fără el, scriem fiecărui om din echipă. */
async function notifyOrganizers(text: string): Promise<void> {
  if (config.alertJid) {
    if (!text.startsWith('🆕')) await sender.send(config.alertJid, { text });
    return;
  }
  for (const jid of new Set(phones.byStaff.values())) await sender.send(jid, { text }).catch(() => undefined);
}

/** O sarcină trimisă cuiva: pe WhatsApp și în conversația lui cu asistentul. */
async function send(jid: string, text: string, userId?: string): Promise<void> {
  await sender.send(jid, { text });
  if (userId) noteSent(userId, text);
}

async function assist(msg: WAMessage, chat: string, text: string, who: Who | null): Promise<void> {
  if (!who) {
    // O dată pe oră per chat, nu la fiecare mesaj.
    if (Date.now() - (unregistered.get(chat) ?? 0) > 3_600_000) {
      unregistered.set(chat, Date.now());
      await sender.send(chat, { text: NOT_REGISTERED });
    }
    return;
  }
  if (!allowed(who.user_id)) return; // peste 30 de mesaje în 10 minute: ignorat în tăcere
  if (!budgetLeft()) return void (await sender.send(chat, { text: 'Am atins limita zilnică de AI. Pentru urgențe sună la 112 și anunță coordonatorul prin stație.' }));
  await sock?.sendPresenceUpdate('composing', chat).catch(() => undefined);
  try {
    const r = await reply({
      key: who.user_id, // aceeași conversație în care au intrat și sarcinile primite (noteSent)
      text,
      tools: {
        who,
        backend: directory.backend(),
        hooks: {
          notify: async (jid, t, userId) => void (await send(jid, t, userId)),
          notifyOrganizers,
          delivered: (id) => markDelivered(id, true),
          // Taskul dat de un coordonator e urmărit la fel: dacă voluntarul nu confirmă, trece la altcineva.
          watch: (tk, m) => followups.watch(tk, m, { location: LOCATION_RE.exec(tk.description)?.[1] ?? '', area: 'altele' }, [who.jid]),
          accepted: (id) => followups.done(id),
          declined: (id) => followups.declined(id),
          status: setStatus,
          near,
        },
        organizerJids: directory.organizerJids(),
        team: directory.team(),
        modelsUrl: config.modelsUrl,
      },
      complete: openRouter(config.openrouterKey, config.aiModels),
      others: await directory.hiddenFrom(who),
    });
    spent.usd += r.cost;
    // Fără textul mesajelor în log: doar rolul, pașii, costul și dacă filtrul a oprit ceva.
    log.info({ role: who.role, steps: r.steps, cost: r.cost, blocked: r.blocked, spentToday: spent.usd }, 'răspuns asistent');
    if (r.blocked) log.warn({ role: who.role, reason: r.blocked }, 'răspuns oprit de filtrul de confidențialitate');
    remember(chat, { name: 'SeiiBot', text: r.text, bot: true });
    await sender.send(chat, { text: r.text });
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'asistent eșuat');
    await sender.send(chat, { text: 'Nu pot răspunde acum, încearcă din nou peste puțin.' });
  } finally {
    await sock?.sendPresenceUpdate('paused', chat).catch(() => undefined);
  }
}

function quotedText(message: WAMessage['message']): string | undefined {
  const q = contextInfo(message)?.quotedMessage;
  return q?.conversation ?? q?.extendedTextMessage?.text ?? undefined;
}

/** `context` = istoricul chatului fără mesajul curent, luat înainte de orice await. */
async function fileTicket(msg: WAMessage, chat: string, text: string, ids: string[], context: Line[], auto = false): Promise<void> {
  try {
    const { reply, ticket } = await createTicket(config.ticketsUrl, config.ticketsToken, {
      text,
      senderName: msg.pushName || 'cineva',
      senderJid: ids.find(isPn) ?? ids[0] ?? '',
      context,
    });
    log.info({ id: ticket.id, priority: ticket.priority, auto }, 'tichet creat');
    const note = auto ? '\n_(Detectat automat din mesaj. Dacă nu era nevoie, un coordonator îl închide.)_' : '';
    await sender.send(chat, { text: reply + note }, { quoted: msg });
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'tichet eșuat'); // fără textul mesajului
    await sender.send(chat, { text: 'Nu am putut crea tichetul acum, încearcă din nou.' }, { quoted: msg });
  }
}

/** Trimite o alertă în privat la ALERT_NUMBER (dacă e setat), prin aceeași coadă. */
function alert(text: string): void {
  if (!config.alertJid) return;
  sender.send(config.alertJid, { text }).catch((err) => log.warn({ err: (err as Error).message }, 'alertă netrimisă'));
}

function notifyOutage(): void {
  let last: number | undefined;
  try {
    last = Number(fs.readFileSync(heartbeatFile, 'utf8')) || undefined;
  } catch {
    return; // prima pornire: nu există heartbeat
  }
  const text = outageAlert(last, Date.now());
  if (text) alert(text);
}

// Orice tichet nou (WhatsApp, placă, API) -> alertă în privat. Marcăm ca văzut doar după ce alerta a plecat,
// așa că dacă WhatsApp e deconectat, se retrimite la următoarea verificare.
if (config.alertJid && config.ticketsBotEmail && config.ticketsBotPassword) {
  const feed = new TicketFeed(config.ticketsUrl, config.ticketsBotEmail, config.ticketsBotPassword, path.join(config.dataDir, 'last-ticket-alert'));
  let busy = false;
  setInterval(() => {
    if (busy || !sock?.user) return;
    busy = true;
    (async () => {
      for (const t of await feed.fresh()) {
        // Dat deja cuiva de bot (asistent sau grup): nu-l mai anunțăm și la ALERT_NUMBER.
        if (delivered.has(t.id)) {
          feed.markSeen(t.id);
          markDelivered(t.id, false);
          continue;
        }
        // Încadrare pe arie -> responsabilul ei; la eroare sau „altele”, destinatarul implicit.
        let area: Area = 'altele';
        try {
          const r = await classifyArea(config.openrouterKey, config.aiModels[0], t.title, t.description ?? '');
          area = r.area;
          spent.usd += r.cost;
        } catch (err) {
          log.warn({ err: (err as Error).message, id: t.id }, 'rutare eșuată, trimit la destinatarul implicit');
        }
        const to = routeJid(config.routes[area]) || config.alertJid;
        await sender.send(to, { text: ticketAlert(t, config.ticketsPublicUrl, area === 'altele' ? undefined : AREAS[area]) });
        feed.markSeen(t.id);
        log.info({ id: t.id, area, routed: to !== config.alertJid }, 'alertă tichet trimisă');
      }
    })()
      .catch((err) => log.warn({ err: (err as Error).message }, 'alertă tichete: reîncerc la următoarea verificare'))
      .finally(() => (busy = false));
  }, 30_000);
}

// Aplicația de tichete: verificare la fiecare minut, alertă la cădere (2 eșecuri la rând) și la revenire.
const ticketsHealth = new HealthWatch('Aplicația de tichete');
if (config.alertJid && config.ticketsToken) {
  setInterval(() => {
    // Pagina de login nu cere autentificare; orice răspuns sub 500 înseamnă că aplicația e vie.
    fetch(new URL('/login', config.ticketsUrl), { redirect: 'manual', signal: AbortSignal.timeout(5_000) })
      .then((r) => r.status < 500)
      .catch(() => false)
      .then((ok) => {
        const text = ticketsHealth.record(ok, Date.now());
        if (text) {
          log.warn({ ok }, 'tichete: stare schimbată');
          alert(text);
        }
      });
  }, 60_000);
}

// ── Twin ─────────────────────────────────────────────────────────────────────────────
const twin = config.twinUrl ? new TwinClient(config.twinUrl) : undefined;
let phones = Phones.load(config.phonesFile);

// Unde sunt și dacă sunt liberi oamenii: din ce îi spun botului și din staff.status din twin.
const presence = new Presence(path.join(config.dataDir, 'presence.json'));

/** Zona din hartă pentru un loc spus liber („lângă scena mare”); fără twin, nu știm zonele. */
async function zoneOf(location: string): Promise<string | undefined> {
  if (location.startsWith('zone:')) return location;
  return twin ? zoneFor(location, await twin.zones().catch(() => [])) : undefined;
}

/** Cât are fiecare voluntar de mers până la `location` (zona lui proaspătă + /walk din twin) și cine e în pauză. */
async function near(location: string): Promise<Near> {
  const zone = await zoneOf(location);
  const eta = zone && twin ? await twin.walk(zone).catch(() => ({}) as Record<string, number>) : {};
  const jidOf = (m: { whatsapp_jid: string | null }) => (m.whatsapp_jid ? parseJidInput(m.whatsapp_jid) : null);
  return {
    eta: (m) => {
      // unde a spus că e (proaspăt); altfel zona lui de bază din profil
      const z = (jidOf(m) && presence.zone(jidOf(m)!)) || m.profile?.home_zone;
      return z ? eta[z] : undefined;
    },
    away: (m) => Boolean(jidOf(m) && presence.away(jidOf(m)!)),
  };
}

/** Omul spune unde e / dacă e liber: ținem minte și, dacă e în harta de telefoane, publicăm staff.status în twin. */
async function setStatus(jid: string, patch: { available?: boolean; location?: string }): Promise<{ zone?: string }> {
  const zone = patch.location ? await zoneOf(patch.location) : undefined;
  const s = presence.set(jid, { available: patch.available, zone });
  const staff = phones.byJid.get(jid);
  if (twin && staff) {
    await twin.publish(envelope('staff.status', staff, { available: s.available, ...(s.zone ? { zone: s.zone } : {}) })).catch((err) =>
      log.warn({ err: (err as Error).message }, 'staff.status nepublicat'));
  }
  return { zone: zone && (await twin?.zoneName(zone).catch(() => zone)) };
}

const followups = new Followups({
  backend: directory.backend(),
  notify: async (jid, body, userId) => void (await send(jid, body, userId)),
  coordinators,
  organizers: team(),
  delivered: (id) => markDelivered(id, true),
  near,
  log: (m, err) => log.warn({ err: (err as Error)?.message }, m),
}, path.join(config.dataDir, 'followups.json'));
const LOCATION_RE = /\n\nLocație: (.+)$/;
if (phones.error) log.error({ err: phones.error }, 'harta de telefoane nu se poate citi: nimeni nu primește task-uri');
// Task-urile trimise: mesajul WhatsApp -> task, și ultimul task al fiecărui om (pentru răspunsuri fără reply).
const taskByMsg = new Map<string, string>();
const lastTask = new Map<string, { task: string; at: number }>();
const TASK_REPLY_MS = 2 * 60 * 60_000;

/** Task-ul la care răspunde mesajul: reply direct la mesajul cu task-ul, sau ultimul task primit în ultimele 2 ore. */
function repliedTask(msg: WAMessage, entity: string): string | undefined {
  const quoted = contextInfo(msg.message)?.stanzaId;
  if (quoted && taskByMsg.has(quoted)) return taskByMsg.get(quoted);
  const last = lastTask.get(entity);
  return last && Date.now() - last.at < TASK_REPLY_MS ? last.task : undefined;
}

async function publishMessage(
  msg: WAMessage, chat: string, isGroup: boolean, who: { entity: string; known: boolean },
  text: string, transcript: string, isVoice: boolean, replyTo: string | undefined,
): Promise<void> {
  if (!twin || (!text && !isVoice)) return;
  const staff = who.known ? await twin.staff(who.entity).catch(() => undefined) : undefined;
  const at = typeof msg.messageTimestamp === 'number' ? new Date(msg.messageTimestamp * 1000) : new Date();
  await twin.publish(
    envelope('message.received', who.entity, {
      message_id: msg.key.id ?? '',
      // Numărul nu iese din bot: în privat, chat_id = entitatea; în grup, id-ul grupului.
      chat_id: isGroup ? chat : who.entity,
      kind: isVoice ? 'audio' : 'text',
      text: isVoice ? '' : text,
      ...(transcript ? { transcript } : {}),
      media: isVoice ? [{ kind: 'audio', mime: 'audio/ogg' }] : [],
      role: staff?.role ?? (who.known ? 'staff' : 'unknown'),
      ...(staff?.authority ? { authority: staff.authority } : {}),
      lang: 'ro',
      reply_to: replyTo ?? null,
      sender_name: msg.pushName || '',
    }, at),
  );
}

async function acknowledge(msg: WAMessage, chat: string, task: string, by: string, ack: { accepted: boolean; eta_min?: number }): Promise<void> {
  await twin!.publish(envelope('task.acknowledged', task, { by, accepted: ack.accepted, ...(ack.eta_min !== undefined ? { eta_min: ack.eta_min } : {}) }));
  lastTask.delete(by); // un singur răspuns pe task; altfel orice „ok” de mai târziu ar fi luat drept confirmare
  log.info({ task, accepted: ack.accepted, eta: ack.eta_min }, 'task confirmat');
  await sender.send(chat, { text: ack.accepted ? `👍 Am transmis coordonatorului${ack.eta_min !== undefined ? `: ajungi în ${ack.eta_min} min` : ''}.` : '👌 Am transmis că nu poți. Coordonatorul trimite pe altcineva.' }, { quoted: msg });
}

/** Evenimente din twin: task-uri și mesaje de trimis pe WhatsApp, doar oamenilor din harta de telefoane. */
async function onTwinEvent(e: Envelope): Promise<void> {
  if (e.scenario !== 'live') return;
  if (e.type === 'task.assigned') {
    const assignee = typeof e.payload.assignee === 'string' ? e.payload.assignee : '';
    const jid = phones.byStaff.get(assignee);
    if (!jid) return void log.info({ task: e.entity, assignee }, 'task pentru cineva fără telefon în hartă');
    const incident = typeof e.payload.incident === 'string' ? e.payload.incident : '';
    const where = incident ? await twin!.incident(incident).catch(() => ({})) : {};
    const sent = await sender.send(jid, { text: taskMessage(e.payload, where) });
    if (!sent?.key.id) return void log.error({ task: e.entity }, 'task netrimis pe WhatsApp');
    taskByMsg.set(sent.key.id, e.entity);
    lastTask.set(assignee, { task: e.entity, at: Date.now() });
    log.info({ task: e.entity, assignee }, 'task trimis pe WhatsApp');
  } else if (e.type === 'staff.status') {
    // Disponibilitate publicată de altcineva (frontend, dispecerat); a noastră vine cu source „gateway”.
    const jid = phones.byStaff.get(e.entity);
    if (!jid || e.source === 'gateway') return;
    presence.set(jid, {
      available: typeof e.payload.available === 'boolean' ? e.payload.available : undefined,
      zone: typeof e.payload.zone === 'string' ? e.payload.zone : undefined,
    });
  } else if (e.type === 'outbound.message') {
    const jid = phones.byStaff.get(e.entity) ?? phones.contacts.get(e.entity);
    const text = typeof e.payload.text === 'string' ? e.payload.text.trim() : '';
    if (!jid || !text) return void log.info({ entity: e.entity }, 'outbound.message fără telefon în hartă sau fără text');
    await sender.send(jid, { text });
    log.info({ entity: e.entity }, 'mesaj din twin trimis pe WhatsApp');
  }
}

if (twin) {
  log.info({ url: config.twinUrl, people: phones.byStaff.size }, 'twin activ');
  // Harta de telefoane se poate schimba fără restart.
  fs.watchFile(config.phonesFile, { interval: 10_000 }, () => {
    phones = Phones.load(config.phonesFile);
    if (phones.error) log.error({ err: phones.error }, 'harta de telefoane nu se poate citi');
    else log.info({ people: phones.byStaff.size }, 'harta de telefoane reîncărcată');
  });
  twin.subscribe(['task.assigned', 'outbound.message', 'staff.status'], (e) => void safe('twin event', onTwinEvent)(e), (up, err) =>
    up ? log.info('twin: abonat la task-uri') : log.warn({ err }, 'twin: conexiune pierdută, reîncerc'));
}

const AUTO_TICKET_P = 0.8;

/** Mesaj text obișnuit: dacă pare o cerere/problemă face tichet; altfel, dacă botul e întrebat, răspunde cu AI. */
/** Grup, mesaj care nu e pentru bot: dacă cere ceva concret, devine tichet. */
async function autoTicket(msg: WAMessage, chat: string, text: string, ids: string[], history: Line[]) {
  const clean = stripMention(text, ownIds());
  if (!config.autoTickets || clean.length < 12 || !budgetLeft()) return;
  const dispatching = Boolean(config.ticketsBotEmail && config.ticketsBotPassword);
  if (!dispatching && !config.ticketsToken) return;
  try {
    const organizers = team();
    const volunteers = dispatching ? await directory.members() : [];
    const zones = twin ? await twin.zones().catch(() => []) : [];
    const t = await triage(
      config.openrouterKey,
      config.aiModels[0],
      clean,
      history.slice(-5),
      [...organizers.map((o) => o.name), ...volunteers.map((m) => m.name)],
      zones.map((z) => ({ ...z, aliases: ALIASES[z.id] })),
    );
    // dacă modelul n-a ales o zonă, o căutăm după numele locului spus
    t.zone ??= (t.location && zoneFor(t.location, zones)) || null;
    spent.usd += t.cost;
    if (t.p < AUTO_TICKET_P) return;
    log.info({ p: t.p, area: t.area, critical: t.critical, named: Boolean(t.named), zone: t.zone }, 'tichet detectat automat');
    if (!takeTurn(ids[0] || 'owner')) return; // aceeași persoană a mai cerut ceva acum câteva secunde
    if (!dispatching) return void (await fileTicket(msg, chat, clean, ids, history, true));
    const { ticket, sentTo } = await dispatch(
      {
        backend: directory.backend(),
        notify: async (jid, body, userId) => void (await send(jid, body, userId)),
        coordinators,
        organizers,
        delivered: (id) => markDelivered(id, true),
        near,
        watch: (tk, m, tr, from) => followups.watch(tk, m, tr, from),
      },
      t,
      { name: msg.pushName || 'cineva', jid: ids.find(isPn) ?? ids[0] ?? '', ids },
    );
    log.info({ id: ticket.id, priority: ticket.priority, sentTo }, 'tichet creat și trimis');
    // În grup fără nume: acolo pot fi și voluntari, care nu află cine a primit taskul.
    await sender.send(
      chat,
      {
        text:
          sentTo === 'duplicate'
            ? `📋 Există deja *#${ticket.key} ${ticket.title}*, deschis: nu fac altul.`
            : `📋 *#${ticket.key} ${ticket.title}*: trimis ${sentTo === 'person' ? 'cui se ocupă' : 'coordonatorilor'}.\n_(Detectat automat. Dacă nu era nevoie, un coordonator îl închide.)_`,
      },
      { quoted: msg },
    );
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'tichet automat eșuat'); // fără textul mesajului
  }
}

// shortcut: comenzi inline; mutăm în src/commands/ când apar mai multe.
async function onMessage(msg: WAMessage): Promise<void> {
  const chat = msg.key.remoteJid;
  if (!chat || chat === 'status@broadcast' || !msg.message) return;
  if (msg.key.fromMe && sender.hasSent(msg.key.id)) return; // anti-buclă
  // Orice grup în care e botul (oricine de acolo) sau privat de la cineva cunoscut; restul se ignoră.
  const isGroup = chat.endsWith('@g.us');
  const ids = (isGroup ? [msg.key.participant, msg.key.participantAlt] : [msg.key.remoteJid, msg.key.remoteJidAlt])
    .map(normJid)
    .filter(Boolean);
  if (!isGroup) {
    // fromMe în privat = cineva scrie de pe telefonul botului altcuiva: nu ne băgăm în conversația aia.
    if (msg.key.fromMe || !(isPn(chat) || isLid(chat))) return;
  }
  // Organizator (harta de telefoane) sau voluntar (aplicația de tichete); în privat, ceilalți doar dacă sunt în grup.
  const person = isGroup ? null : await directory.identify(ids).catch((err) => (log.warn({ err: (err as Error).message }, 'identificare eșuată'), null));
  if (!isGroup && !person && !(await isMember(ids))) return;

  // Mesaj vocal: îl transcriem și îl tratăm mai departe ca text (tichete, AI, twin).
  const voice = normalizeMessageContent(msg.message)?.audioMessage;
  let transcript = '';
  if (voice && config.openrouterKey && budgetLeft()) {
    try {
      const audio = await downloadMediaMessage(msg, 'buffer', {});
      const r = await transcribe(config.openrouterKey, config.transcribeModels, audio, 'ogg');
      spent.usd += r.cost;
      transcript = r.text;
      log.info({ model: r.model, seconds: voice.seconds, cost: r.cost }, 'mesaj vocal transcris');
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'transcriere eșuată');
    }
  }
  const text = messageText(msg.message) || transcript;
  if (text) remember(chat, { name: msg.pushName || 'cineva', text });

  // Twin: fiecare mesaj devine message.received; răspunsul la un task devine și task.acknowledged.
  const who = phones.entityFor(ids);
  const taskId = repliedTask(msg, who.entity);
  const ack = taskId ? parseAck(text) : null;
  // reply_to doar pe un răspuns la task; restul mesajelor sunt rapoarte sau întrebări noi.
  if (twin) void safe('twin publish', publishMessage)(msg, chat, isGroup, who, text, transcript, Boolean(voice), ack ? taskId : undefined);
  if (twin && taskId && ack) {
    void safe('task ack', acknowledge)(msg, chat, taskId, who.entity, ack);
    return; // „ajung în 3 minute” nu e cerere de tichet sau întrebare pentru AI
  }

  const command = text.split(/\s+/)[0]?.toLowerCase();
  const ticket = parseTicketCommand(text, quotedText(msg.message));
  if (ticket) {
    // Merge și în privat (doar numere permise sau membri ai grupului); contextul e conversația din chatul respectiv.
    if ('usage' in ticket) await sender.send(chat, { text: TICKET_USAGE }, { quoted: msg });
    else if (!config.ticketsUrl || !config.ticketsToken) await sender.send(chat, { text: 'Tichetele nu sunt configurate.' }, { quoted: msg });
    else if (takeTurn(ids[0] || 'owner')) void safe('tichet', fileTicket)(msg, chat, ticket.text, ids, historyOf(chat).slice(0, -1));
  } else if (command === '/ping') {
    await sender.send(chat, { text: 'pong 🏓' }, { quoted: msg });
  } else if (command === '/whoami') {
    await sender.send(chat, { text: `JID: ${ids.find(isPn) ?? 'necunoscut'}\nLID: ${ids.find(isLid) ?? 'necunoscut'}` }, { quoted: msg });
  } else if (text && config.openrouterKey) {
    if (!isGroup) {
      // Un răspuns dat pe un mesaj („.asta” pe sarcina primită): asistentul vede și mesajul citat.
      const quoted = quotedText(msg.message)?.slice(0, 800);
      const asked = quoted ? `[Răspunde la mesajul: „${quoted}”]\n${text}` : text;
      inOrder(chat, () => safe('asistent', assist)(msg, chat, asked, person));
    } else if (isForBot(contextInfo(msg.message), ownIds())) {
      // Tichetele și datele oamenilor nu se discută în grup, unde le vede toată lumea.
      if (takeTurn(ids[0] || 'owner')) await sender.send(chat, { text: DM_ONLY }, { quoted: msg });
    } else {
      void safe('tichet automat', autoTicket)(msg, chat, text, ids, historyOf(chat).slice(0, -1)); // nu blocăm restul
    }
  }
}

let attempt = 0;
let stopping = false;

async function connect(): Promise<void> {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.authDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(config.authDir, 0o700);
  const { state, saveCreds } = await useMultiFileAuthState(config.authDir);

  // Versiunea curentă de pe web.whatsapp.com (cea din Baileys rămâne în urmă și WhatsApp răspunde cu 405).
  let version: [number, number, number] | undefined;
  try {
    ({ version } = await fetchLatestWaWebVersion({}));
  } catch (err) {
    log.warn({ err }, 'nu pot afla versiunea de pe web.whatsapp.com, încerc repo-ul Baileys');
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch (err2) {
      log.warn({ err: err2 }, 'folosesc versiunea implicită');
    }
  }
  log.info({ version }, 'versiune WhatsApp Web');

  const s = makeWASocket({
    version,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLog) },
    logger: baileysLog,
    browser: Browsers.macOS('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: false,
    getMessage: async (key) => (key.id ? sender.getSent(key.id) : undefined), // pentru retry-uri
  });
  sock = s;
  // Fără previzualizare de link: Baileys ar cere pachetul opțional link-preview-js și ar descărca URL-ul din mesaj.
  sender.attach((jid, content, options) => s.sendMessage(jid, 'text' in content ? { linkPreview: null, ...content } : content, options));

  let pairingRequested = false;
  let qrFallback = config.pairingMode === 'qr' || !config.botNumber;

  s.ev.on('creds.update', safe('creds.update', saveCreds));

  s.ev.on(
    'connection.update',
    safe('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr && !s.authState.creds.registered) {
        if (qrFallback) {
          console.log('\nScanează QR-ul din WhatsApp → Dispozitive conectate:\n');
          qrcode.generate(qr, { small: true });
          fs.writeFileSync(path.join(config.dataDir, 'qr.txt'), qr); // pentru afișare ca imagine de pe alt PC
        } else if (!pairingRequested) {
          pairingRequested = true;
          try {
            const raw = await s.requestPairingCode(config.botNumber);
            const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
            log.info({ pairingCode: code }, `COD DE PAIRING: ${code}`);
            console.log(
              `\n=====================================\n  COD DE PAIRING: ${code}\n=====================================\n` +
                'WhatsApp → Dispozitive conectate → Conectează cu numărul de telefon\n',
            );
          } catch (err) {
            log.warn({ err }, 'pairing code eșuat, trec pe QR');
            qrFallback = true;
            qrcode.generate(qr, { small: true });
          }
        }
      }

      if (connection === 'open') {
        attempt = 0;
        log.info({ user: s.user }, 'conectat');
        notifyOutage(); // înainte de beat(): compară cu heartbeat-ul vechi
        beat();
        clearInterval(heartbeat);
        heartbeat = setInterval(beat, 30_000);
        // Lista grupurilor în log, ca să găsim GROUP_JID.
        const groups = Object.values(await s.groupFetchAllParticipating()).map((g) => ({ jid: g.id, name: g.subject }));
        log.info({ groups }, 'grupuri');
      }

      if (connection === 'close') {
        clearInterval(heartbeat);
        const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        if (code === DisconnectReason.loggedOut && !s.authState.creds.registered) {
          // Pairing eșuat lasă creds neînregistrate: le ștergem și cerem cod nou.
          log.warn('pairing neterminat, șterg auth/ și reîncep');
          fs.rmSync(config.authDir, { recursive: true, force: true });
          setTimeout(() => void safe('connect', connect)(), 2000);
          return;
        }
        if (code === DisconnectReason.loggedOut) {
          log.fatal('Sesiunea a fost delogată din telefon (loggedOut). Șterge auth/ și pornește din nou pentru pairing nou.');
          process.exit(EXIT_LOGGED_OUT);
        }
        if (stopping) return;
        // restartRequired apare normal imediat după pairing: reconectare fără așteptare.
        const wait = code === DisconnectReason.restartRequired ? 0 : Math.min(1000 * 2 ** attempt++, 60_000) + Math.random() * 1000;
        log.warn({ code, err: lastDisconnect?.error?.message, retryInMs: Math.round(wait) }, 'conexiune închisă, reconectez');
        setTimeout(() => void safe('connect', connect)(), wait);
      }
    }),
  );

  s.ev.on(
    'messages.upsert',
    safe('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return; // doar mesaje live, nu cele recuperate după reconectare
      for (const msg of messages) await safe('message', onMessage)(msg);
    }),
  );
}

function shutdown(signal: string): void {
  stopping = true;
  log.info({ signal }, 'opresc');
  sock?.end(undefined);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => log.error({ err }, 'unhandledRejection'));
process.on('uncaughtException', (err) => {
  log.fatal({ err }, 'uncaughtException');
  process.exit(1);
});

connect().catch((err) => {
  log.fatal({ err }, 'pornire eșuată');
  process.exit(1);
});
