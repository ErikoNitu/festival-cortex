import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Triage } from '../src/ai.js';
import type { Backend, Member, Ticket } from '../src/assistant/tools.js';
import { Followups, decide, dispatch, fits, rank, type Near } from '../src/dispatch.js';
import { parseNeeds, parseTriage } from '../src/ai.js';

const ORGS = [
  { name: 'Matei Mihut', jid: '40700000010@s.whatsapp.net' },
  { name: 'Octavian Stanescu', jid: '40700000011@s.whatsapp.net' },
];
const MEMBERS: Member[] = [
  { id: 1, name: 'Ana Pop', whatsapp_jid: '0700000001', active: 1, open_tickets: 3 },
  { id: 2, name: 'Bogdan Ionescu', whatsapp_jid: '0700000002', active: 1, open_tickets: 0 },
  { id: 3, name: 'Cristi Inactiv', whatsapp_jid: '0700000003', active: 0, open_tickets: 0 },
  { id: 4, name: 'Dan Fără WhatsApp', whatsapp_jid: null, active: 1, open_tickets: 0 },
];
const task = (x: Partial<Triage>): Triage => ({
  zone: null,
  needs: { carry_kg: 0, skills: [], languages: [] },
  p: 0.95, title: 'Apă la Poarta 2', description: 'adu 2 baxuri', location: 'Poarta 2', priority: 'medium', area: 'altele', critical: false, named: null, ...x,
});
const SENDER = ['40700000099@s.whatsapp.net'];
const kinds = (r: ReturnType<typeof decide>) => r.map((x) => (x.kind === 'volunteer' ? `vol:${x.member.id}` : x.kind === 'organizer' ? `org:${x.organizer.name}` : `coord:${x.reason}`));

test('decide: numit > mic și clar la voluntarul liber > critic/neclar la coordonatori', () => {
  assert.deepEqual(kinds(decide(task({ named: 'Matei Mihut' }), ORGS, MEMBERS, SENDER)), ['org:Matei Mihut']);
  assert.deepEqual(kinds(decide(task({ named: 'Ana Pop' }), ORGS, MEMBERS, SENDER)), ['vol:1']);
  // Mic și clar: cel mai liber dintre voluntarii activi cu WhatsApp (nu inactivul, nu cel fără număr).
  assert.deepEqual(kinds(decide(task({}), ORGS, MEMBERS, SENDER)), ['vol:2']);
  assert.deepEqual(kinds(decide(task({ critical: true }), ORGS, MEMBERS, SENDER)), ['coord:critical']);
  assert.deepEqual(kinds(decide(task({ p: 0.85 }), ORGS, MEMBERS, SENDER)), ['coord:uncertain']);
  assert.deepEqual(kinds(decide(task({}), ORGS, [], SENDER)), ['coord:no-volunteer']);
  // Numit și critic: omul numit, plus coordonatorii.
  assert.deepEqual(kinds(decide(task({ named: 'Ana Pop', critical: true }), ORGS, MEMBERS, SENDER)), ['vol:1', 'coord:critical']);
  // Cine a scris nu-și primește propriul task.
  assert.deepEqual(kinds(decide(task({}), ORGS, MEMBERS, ['40700000002@s.whatsapp.net'])), ['vol:1']);
});

function fake() {
  const created: Record<string, unknown>[] = [];
  const sent: { jid: string; text: string }[] = [];
  const delivered: number[] = [];
  const backend: Backend = {
    tickets: async () => [],
    members: async () => MEMBERS,
    queues: async () => [{ id: 7, kind: 'intake' }],
    create: async (body) => {
      created.push(body);
      return { id: 12, key: 'WA-12', status: 'todo', due_date: null, ...body } as unknown as Ticket;
    },
    update: async () => { throw new Error('nu'); },
  };
  const deps = {
    backend,
    notify: async (jid: string, text: string) => void sent.push({ jid, text }),
    coordinators: (area: string) => (area === 'urgenta' ? [ORGS[1].jid] : ORGS.map((o) => o.jid)),
    organizers: ORGS,
    delivered: (id: number) => void delivered.push(id),
  };
  return { created, sent, delivered, deps };
}
const FROM = { name: 'Alex', jid: SENDER[0], ids: SENDER };

test('dispatch: task mic -> asignat voluntarului, care primește doar sarcina', async () => {
  const f = fake();
  const r = await dispatch(f.deps, task({}), FROM);
  assert.equal(r.sentTo, 'person');
  assert.equal(f.created[0].assignee_id, 2);
  assert.equal(f.created[0].queue_id, 7);
  assert.equal(f.created[0].reporter_jid, SENDER[0]);
  assert.match(String(f.created[0].description), /Locație: Poarta 2$/);
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.delivered, [12]);
  assert.equal(f.sent[0].jid, '40700000002@s.whatsapp.net');
  assert.match(f.sent[0].text, /Sarcină nouă de la coordonator/);
  assert.doesNotMatch(f.sent[0].text, /Alex/);
});

test('dispatch: urgență medicală -> doar responsabilul ariei, cu motivul', async () => {
  const f = fake();
  const r = await dispatch(f.deps, task({ title: 'Om leșinat', area: 'urgenta', critical: true, priority: 'urgent' }), FROM);
  assert.equal(r.sentTo, 'coordinators');
  assert.equal(f.created[0].assignee_id, null);
  assert.deepEqual(f.sent.map((s) => s.jid), [ORGS[1].jid]);
  assert.match(f.sent[0].text, /^🚨 \*#WA-12 Om leșinat\* \(critic\)\nDin grup, de la Alex/);
});

test('dispatch: datele altui voluntar în descriere -> nu ajunge la voluntar, ci la coordonatori', async () => {
  const f = fake();
  await dispatch(f.deps, task({ description: 'du-te cu Ana Pop' }), FROM);
  assert.equal(f.created[0].assignee_id, null);
  assert.deepEqual(f.sent.map((s) => s.jid), ORGS.map((o) => o.jid));
  assert.match(f.sent[0].text, /date personale/);
});

/** Ana e la 2 minute de loc, Bogdan la 20; Ana are 3 tichete deschise (15 min de „încărcare”). */
const near = (eta: Record<number, number>, away: number[] = []): Near => ({ eta: (m) => eta[m.id], away: (m) => away.includes(m.id) });

test('rank: cel mai aproape și mai liber câștigă; cei în pauză nu primesc nimic; fără locație, după încărcare', () => {
  const free = MEMBERS.filter((m) => m.active && m.whatsapp_jid);
  assert.deepEqual(rank(free).map((m) => m.id), [2, 1]); // fără locații: Bogdan are 0 tichete
  assert.deepEqual(rank(free, near({ 1: 2, 2: 20 })).map((m) => m.id), [1, 2]); // 2+15 < 20+0
  assert.deepEqual(rank(free, near({ 1: 2, 2: 30 })).map((m) => m.id), [1, 2]);
  assert.deepEqual(rank(free, near({ 1: 2, 2: 10 })).map((m) => m.id), [2, 1]); // 10 < 17
  assert.deepEqual(rank(free, near({ 1: 2 }, [1])).map((m) => m.id), [2]); // Ana în pauză
  assert.deepEqual(kinds(decide(task({}), ORGS, MEMBERS, SENDER, near({ 1: 1, 2: 40 }))), ['vol:1']);
  assert.deepEqual(kinds(decide(task({}), ORGS, MEMBERS, SENDER, near({}, [1, 2]))), ['coord:no-volunteer']);
});

function followWorld(file?: string) {
  const members: Member[] = [
    { id: 1, name: 'Ana Pop', whatsapp_jid: '0700000001', active: 1, open_tickets: 0 },
    { id: 2, name: 'Bogdan Ionescu', whatsapp_jid: '0700000002', active: 1, open_tickets: 0 },
    { id: 5, name: 'Elena Marin', whatsapp_jid: '0700000005', active: 1, open_tickets: 2 },
  ];
  const ticket: Ticket = {
    id: 12, key: 'WA-12', title: 'Apă la Poarta 2', description: 'adu 2 baxuri', priority: 'urgent', status: 'todo',
    assignee_id: 1, reporter_jid: SENDER[0], reporter_name: 'Alex', due_date: null,
  };
  const sent: { jid: string; text: string }[] = [];
  const backend: Backend = {
    tickets: async () => [{ ...ticket }],
    members: async () => members,
    queues: async () => [],
    create: async () => { throw new Error('nu'); },
    update: async (_id, patch) => (Object.assign(ticket, patch), { ...ticket }),
  };
  const f = new Followups({
    backend,
    notify: async (jid, text) => void sent.push({ jid, text }),
    coordinators: () => ORGS.map((o) => o.jid),
    organizers: ORGS,
    delivered: () => undefined,
    ackMs: () => 20,
  }, file);
  return { ticket, sent, f, members };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('followups: fără răspuns -> următorul, apoi în cerc până preia cineva; coordonatorii află o dată', async () => {
  const w = followWorld();
  w.f.watch(w.ticket, w.members[0], { location: '', area: 'altele' }, SENDER);
  await wait(60); // primul fără „preiau” la timp
  assert.notEqual(w.ticket.assignee_id, 1);
  assert.match(w.sent[0].text, /n-am primit confirmare/);
  assert.equal(w.sent[0].jid, '40700000001@s.whatsapp.net');
  // de aici fără cronometre (pe un server lent ar sări mai multe deodată): fiecare „nu pot” trece mai departe
  const seen = [1, w.ticket.assignee_id];
  for (let i = 0; i < 3; i++) {
    assert.equal(await w.f.declined(12), true);
    assert.notEqual(w.ticket.assignee_id, null); // niciodată înapoi la coordonatori, neasignat
    assert.notEqual(w.ticket.assignee_id, seen[seen.length - 1]); // nu tot celui care tocmai n-a preluat
    seen.push(w.ticket.assignee_id);
  }
  assert.deepEqual(new Set(seen), new Set([1, 2, 5])); // a dat ocol tuturor
  const coord = w.sent.filter((s) => ORGS.some((o) => o.jid === s.jid));
  assert.equal(coord.length, 2); // anunțați o dată (2 coordonatori)
  assert.match(coord[0].text, /n-au confirmat încă/);
  w.f.done(12);
  assert.deepEqual(w.f.pending(), []);
});

test('followups: „preiau” oprește urmărirea; „nu pot” trece imediat la altcineva', async () => {
  const w = followWorld();
  w.f.watch(w.ticket, w.members[0], { location: '', area: 'altele' }, SENDER);
  w.f.done(12);
  await wait(40);
  assert.equal(w.ticket.assignee_id, 1);
  assert.equal(w.sent.length, 0);

  w.f.watch(w.ticket, w.members[0], { location: '', area: 'altele' }, SENDER);
  assert.equal(await w.f.declined(12), true);
  assert.equal(w.ticket.assignee_id, 2);
  assert.match(w.sent[0].text, /merge la altcineva/);
  w.f.done(12);
  assert.equal(await w.f.declined(99), false);
});

test('followups: dacă un coordonator l-a dat între timp altcuiva sau e preluat, nu se amestecă', async () => {
  const w = followWorld();
  w.f.watch(w.ticket, w.members[0], { location: '', area: 'altele' }, SENDER);
  w.ticket.status = 'in_progress';
  await wait(40);
  assert.equal(w.ticket.assignee_id, 1);
  assert.equal(w.sent.length, 0);
});

test('profil: baxurile merg la cine le poate căra, nu la cel mai apropiat; limbi și abilități', () => {
  const prof = (max_carry_kg: number, skills: string[] = [], languages = ['ro']) => ({ max_carry_kg, skills, languages, limits: [] });
  const ioana: Member = { id: 10, name: 'Ioana', whatsapp_jid: '0700000010', active: 1, open_tickets: 0, profile: prof(8, ['translation'], ['ro', 'en', 'de']) };
  const bogdan: Member = { id: 11, name: 'Bogdan', whatsapp_jid: '0700000011', active: 1, open_tickets: 0, profile: prof(40, ['forklift']) };
  const radu: Member = { id: 12, name: 'Radu', whatsapp_jid: '0700000012', active: 1, open_tickets: 0, profile: prof(25, ['first-aid'], ['ro', 'en']) };
  const fara: Member = { id: 13, name: 'Fără profil', whatsapp_jid: '0700000013', active: 1, open_tickets: 0 };
  const all = [ioana, bogdan, radu, fara];
  const close = near({ 10: 1, 11: 9, 12: 4, 13: 2 }); // Ioana e cea mai aproape
  const pick = (needs: Partial<Triage['needs']>) => kinds(decide(task({ needs: { carry_kg: 0, skills: [], languages: [], ...needs } }), ORGS, all, SENDER, close));
  assert.deepEqual(pick({}), ['vol:10']); // nimic de cărat: cel mai aproape
  assert.deepEqual(pick({ carry_kg: 9 }), ['vol:13']); // un bax: nu Ioana (8 kg); cel fără profil (presupus 10 kg) e mai aproape decât Radu
  assert.deepEqual(pick({ carry_kg: 12 }), ['vol:12']); // peste 10 kg: nu cel fără profil
  assert.deepEqual(pick({ carry_kg: 30 }), ['vol:11']); // butoi: doar Bogdan
  assert.deepEqual(pick({ languages: ['de'] }), ['vol:10']);
  assert.deepEqual(pick({ skills: ['first-aid'] }), ['vol:12']);
  assert.deepEqual(pick({ carry_kg: 60 }), ['coord:no-match']); // nimeni nu poate: coordonatorii, cu motivul
  assert.equal(fits(fara, { carry_kg: 10, skills: [], languages: [] }), true);
  assert.equal(fits(fara, { carry_kg: 11, skills: [], languages: [] }), false);
  assert.deepEqual(rank(all, close, { carry_kg: 20, skills: [], languages: [] }).map((m) => m.id), [12, 11]);
});

test('parseNeeds: doar abilități cunoscute, limbi de 2 litere fără română, kg întreg 0-200', () => {
  assert.deepEqual(parseNeeds({ carry_kg: 29.6, skills: ['Forklift', 'zbor', 'forklift'], languages: ['ro', 'DE', 'german'] }), { carry_kg: 30, skills: ['forklift'], languages: ['de'] });
  assert.deepEqual(parseNeeds('nimic'), { carry_kg: 0, skills: [], languages: [] });
  assert.deepEqual(parseNeeds({ carry_kg: -5 }).carry_kg, 0);
  const t = parseTriage('{"p":0.95,"title":"Butoaie la bar","description":"mută 2 butoaie","location":"Bar","priority":"medium","area":"altele","critical":false,"named":null,"needs":{"carry_kg":50,"skills":[],"languages":[]}}', []);
  assert.equal(t.needs.carry_kg, 50);
  assert.deepEqual(parseTriage('{"p":0.95,"title":"x"}', []).needs, { carry_kg: 0, skills: [], languages: [] });
});

test('dispatch: zona aleasă la triaj ajunge în tichet (pinul pe hartă) și în calculul de mers', async () => {
  const f = fake();
  const asked: string[] = [];
  const deps = { ...f.deps, near: async (where: string) => (asked.push(where), near({ 2: 3 })) };
  await dispatch(deps, task({ zone: 'zone:bar-main', location: 'la bar' }), { name: 'Ion', jid: SENDER[0], ids: SENDER });
  assert.equal(f.created[0].zone, 'zone:bar-main');
  assert.deepEqual(asked, ['zone:bar-main']);
  await dispatch(f.deps, task({}), { name: 'Ion', jid: SENDER[0], ids: SENDER });
  assert.equal('zone' in f.created[1], false); // fără zonă: aplicația o ghicește din text
});

test('parseTriage: zona doar dintre id-urile date', () => {
  const body = (z: string) => `{"p":0.95,"title":"Butoaie","zone":"${z}"}`;
  assert.equal(parseTriage(body('zone:bar-main'), [], ['zone:bar-main', 'zone:arena']).zone, 'zone:bar-main');
  assert.equal(parseTriage(body('zone:inventata'), [], ['zone:bar-main']).zone, null);
  assert.equal(parseTriage(body('zone:bar-main'), []).zone, null); // fără hartă, nicio zonă
});

test('followups: un restart (deploy) nu pierde taskurile neconfirmate', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fu-')), 'followups.json');
  const a = followWorld(file);
  a.f.watch(a.ticket, a.members[0], { location: '', area: 'altele' }, SENDER);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 1);
  a.f.done(12); // „preiau” se salvează și el
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 0);
  a.f.watch(a.ticket, a.members[0], { location: '', area: 'altele' }, SENDER);
  // botul „repornește”: un Followups nou, din același fișier, trece taskul mai departe la timp
  const b = followWorld(file);
  Object.assign(b.ticket, { assignee_id: 1 });
  assert.deepEqual(b.f.pending(), [12]);
  await wait(5_050);
  // după restart, la expirare: trecut la următorul voluntar (Bogdan), care primește sarcina
  assert.equal(b.sent[1].jid, '40700000002@s.whatsapp.net');
  assert.match(b.sent[1].text, /Sarcină nouă.*#WA-12/);
  b.f.done(12);
});

test('findDuplicate: aceeași cerere deschisă e găsită; alt subiect sau tichet închis nu', async () => {
  const { findDuplicate } = await import('../src/assistant/tools.js');
  const mk = (id: number, title: string, status = 'todo') => ({ id, key: `WA-${id}`, title, description: '', priority: 'medium', status, assignee_id: null, reporter_jid: '', reporter_name: '', due_date: null });
  const open = [mk(3, 'Microfoane cu cablu la Scena Principală'), mk(7, 'Trimite fișierul md cu prompt history'), mk(9, 'Apă la Poarta 2', 'done')];
  assert.equal(findDuplicate(open, 'Microfon cu cablu la scena principala')?.key, 'WA-3');
  assert.equal(findDuplicate(open, 'Fișierul md cu prompt history pentru Alex')?.key, 'WA-7');
  assert.equal(findDuplicate(open, 'Apă la Poarta 2'), undefined); // cel vechi e închis: e o cerere nouă
  assert.equal(findDuplicate(open, 'Prelungitoare la Scena Principală'), undefined); // același loc, alt lucru
});

test('dispatch: aceeași cerere deja deschisă nu face alt tichet', async () => {
  const f = fake();
  await dispatch(f.deps, task({}), FROM);
  const r = await dispatch({ ...f.deps, backend: { ...f.deps.backend, tickets: async () => f.created.map((c, i) => ({ id: 20 + i, key: `WA-${20 + i}`, title: String(c.title), description: '', priority: 'medium', status: 'todo', assignee_id: null, reporter_jid: '', reporter_name: '', due_date: null })) } }, task({}), FROM);
  assert.equal(r.sentTo, 'duplicate');
  assert.equal(f.created.length, 1);
});
