import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Triage } from '../src/ai.js';
import type { Backend, Member, Ticket } from '../src/assistant/tools.js';
import { decide, dispatch } from '../src/dispatch.js';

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
