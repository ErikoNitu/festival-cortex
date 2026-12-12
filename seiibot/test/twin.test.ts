import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WebSocketServer } from 'ws';
import { Phones, TwinClient, envelope, parseAck, taskMessage, ulid } from '../src/twin.js';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/; // același pattern ca în contracts/py/octa_contracts/envelope.py

test('ulid: format valid și ordonat după timp', () => {
  const a = ulid(1_700_000_000_000);
  const b = ulid(1_700_000_000_001);
  assert.match(a, ULID);
  assert.match(b, ULID);
  assert.ok(a.slice(0, 10) < b.slice(0, 10));
});

test('envelope: exact câmpurile plicului, scenario live', () => {
  const e = envelope('message.received', 'staff:ana-pop', { chat_id: 'x' }, new Date('2027-07-10T19:09:40Z'));
  assert.deepEqual(Object.keys(e).sort(), ['emitted_at', 'entity', 'id', 'payload', 'scenario', 'source', 'time', 'type', 'version']);
  assert.equal(e.time, '2027-07-10T19:09:40.000Z');
  assert.equal(e.scenario, 'live');
  assert.match(e.id, ULID);
});

test('Phones: citește harta și dă entitatea celui care scrie', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'phones-')), 'phones.local.yaml');
  fs.writeFileSync(f, '# demo\nstaff:ana-pop: 0748 000 001  # Ana Pop\nstaff:dan-ionescu: "+40 748 000 002"\nlinie stricată\n');
  const p = Phones.load(f);
  assert.equal(p.byStaff.get('staff:ana-pop'), '40748000001@s.whatsapp.net');
  assert.equal(p.byStaff.get('staff:dan-ionescu'), '40748000002@s.whatsapp.net');
  assert.equal(p.byStaff.size, 2);
  assert.equal(p.names.get('staff:ana-pop'), 'Ana Pop');
  assert.equal(p.names.get('staff:dan-ionescu'), undefined);
  assert.deepEqual(p.entityFor(['123@lid', '40748000001@s.whatsapp.net']), { entity: 'staff:ana-pop', known: true });
  const unknown = p.entityFor(['40711111111@s.whatsapp.net']);
  assert.equal(unknown.known, false);
  assert.match(unknown.entity, /^contact:[0-9a-f]{12}$/);
  assert.ok(!unknown.entity.includes('40711111111')); // numărul nu iese din bot
  assert.equal(p.contacts.get(unknown.entity), '40711111111@s.whatsapp.net'); // dar i se poate răspunde
  assert.equal(Phones.load('/nu/exista').byStaff.size, 0);
  const dir = Phones.load(path.dirname(f)); // un director nu se poate citi: hartă goală, fără excepție
  assert.equal(dir.byStaff.size, 0);
  assert.ok(dir.error);
});

test('parseAck: OK, ETA, refuz, altceva', () => {
  assert.deepEqual(parseAck('ajung în 3 minute'), { accepted: true, eta_min: 3 });
  assert.deepEqual(parseAck('Ajung in 10 min'), { accepted: true, eta_min: 10 });
  assert.deepEqual(parseAck('ok'), { accepted: true });
  assert.deepEqual(parseAck('OK, merg acum'), { accepted: true });
  assert.deepEqual(parseAck('nu pot, sunt la alt incident'), { accepted: false });
  assert.deepEqual(parseAck('Nu ajung'), { accepted: false });
  assert.equal(parseAck('Nu merge casa de marcat la bar 3'), null); // raport, nu refuz
  assert.equal(parseAck('Vin doi oameni beți spre poarta 2 și împing lumea la intrare'), null);
  assert.equal(parseAck('la ce oră e concertul?'), null);
  assert.equal(parseAck(''), null);
});

test('taskMessage: text, ce s-a întâmplat, unde, cum se răspunde', () => {
  const m = taskMessage({ text: 'Medic necesar la bariera stângă' }, { zone: 'Main Stage', description: 'Un om a leșinat' });
  assert.match(m, /Task nou\*: Medic necesar la bariera stângă/);
  assert.match(m, /Ce s-a întâmplat: Un om a leșinat/);
  assert.match(m, /Unde: \*Main Stage\*/);
  assert.match(m, /OK\* sau cu ETA/);
});

test('TwinClient: publish la /events, zonă din /state, abonare pe /ws cu reconectare', async () => {
  const got: unknown[] = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/events') {
        got.push(JSON.parse(raw));
        res.writeHead(202, { 'Content-Type': 'application/json' }).end('{"accepted":1}');
      } else if (req.url?.startsWith('/state?entity=incident%3A01')) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ layers: { 'incident.reported': { payload: { zone: 'zone:main-stage', description: 'leșin' } } } }),
        );
      } else if (req.url === '/entities?kind=zone') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([{ id: 'zone:main-stage', name: 'Main Stage' }]));
      } else res.writeHead(404).end();
    });
  });
  const wss = new WebSocketServer({ server: srv });
  const paths: string[] = [];
  let first = true;
  wss.on('connection', (ws, req) => {
    paths.push(req.url ?? '');
    if (first) return void ((first = false), ws.close()); // prima conexiune cade: clientul trebuie să revină
    ws.send(JSON.stringify(envelope('task.assigned', 'task:01', { assignee: 'staff:ana-pop', text: 'du-te' })));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    const t = new TwinClient(url);
    await t.publish(envelope('message.received', 'staff:ana-pop', { chat_id: 'staff:ana-pop' }));
    assert.equal((got[0] as { type: string }).type, 'message.received');
    assert.deepEqual(await t.incident('incident:01'), { zone: 'Main Stage', description: 'leșin' });
    const received = await new Promise<{ type: string }>((resolve) => {
      const stop = t.subscribe(['task.assigned', 'outbound.message'], (e) => (stop(), resolve(e)));
    });
    assert.equal(received.type, 'task.assigned');
    assert.equal(paths.length, 2);
    assert.equal(paths[0], '/ws?types=task.assigned,outbound.message&scenario=live');
    await assert.rejects(new TwinClient('http://127.0.0.1:1').publish(envelope('x', 'staff:a', {})));
  } finally {
    wss.close();
    srv.close();
  }
});

test('exemplele din contracts/examples trec prin bot', () => {
  const ex = (t: string) => JSON.parse(fs.readFileSync(new URL(`../../contracts/examples/${t}.json`, import.meta.url), 'utf8'));
  const task = ex('task.assigned');
  assert.equal(task.payload.assignee, 'staff:ioana-ciobanu');
  assert.match(taskMessage(task.payload), /Mergi la bariera stanga/);
  const out = ex('outbound.message');
  assert.equal(typeof out.payload.text, 'string');
  const ack = ex('task.acknowledged');
  const mine = envelope('task.acknowledged', ack.entity, { by: ack.payload.by, ...parseAck('ajung în 3 minute')! });
  assert.deepEqual(mine.payload, ack.payload);
  const msg = ex('message.received');
  assert.deepEqual(Object.keys(envelope('message.received', msg.entity, msg.payload)).sort(), Object.keys(msg).sort());
});
