import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createTicket, parseTicketCommand } from '../src/tickets.js';

test('parseTicketCommand: text după comandă', () => {
  assert.deepEqual(parseTicketCommand('/tichet  nu merge wifi-ul la scena 2 '), { text: 'nu merge wifi-ul la scena 2' });
  assert.deepEqual(parseTicketCommand('/TICHET linia 1\nlinia 2'), { text: 'linia 1\nlinia 2' });
});

test('parseTicketCommand: reply la mesaj', () => {
  assert.deepEqual(parseTicketCommand('/tichet', 'artistul X a uitat ochelarii la hotel'), { text: 'artistul X a uitat ochelarii la hotel' });
  assert.deepEqual(parseTicketCommand('/tichet urgent', 'citat'), { text: 'urgent' }); // textul explicit are prioritate
});

test('parseTicketCommand: gol sau altă comandă', () => {
  assert.deepEqual(parseTicketCommand('/tichet'), { usage: true });
  assert.deepEqual(parseTicketCommand('/tichet   ', '  '), { usage: true });
  assert.equal(parseTicketCommand('/tichete ceva'), null);
  assert.equal(parseTicketCommand('vreau un /tichet'), null);
  assert.equal(parseTicketCommand('/ping'), null);
});

test('createTicket: trimite token, body corect și întoarce reply; eroare HTTP fără text', async () => {
  let seen: { auth?: string; body?: any } = {};
  let status = 200;
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      seen = { auth: req.headers.authorization, body: JSON.parse(raw) };
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ticket: { id: 7, title: 'wifi picat', priority: 'high' }, reply: '*#7* asignat lui Ana' }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    const { reply, ticket } = await createTicket(url, 'secret', {
      text: 'wifi picat', senderName: 'Ion', senderJid: '40700000000@s.whatsapp.net',
      context: [{ name: 'Ana', text: 'salut' }, { name: 'SeiiBot', text: 'hei', bot: true }],
    });
    assert.equal(reply, '*#7* asignat lui Ana');
    assert.equal(ticket.id, 7);
    assert.equal(seen.auth, 'Bearer secret');
    assert.deepEqual(seen.body, {
      text: 'wifi picat', sender_name: 'Ion', sender_jid: '40700000000@s.whatsapp.net',
      context: [{ from: 'Ana', text: 'salut' }, { from: 'SeiiBot', text: 'hei' }],
    });
    status = 401;
    await assert.rejects(createTicket(url, 'gresit', { text: 'wifi picat', senderName: 'Ion', senderJid: 'x', context: [] }), (e: Error) => e.message === 'tickets: HTTP 401');
  } finally {
    srv.close();
  }
});
