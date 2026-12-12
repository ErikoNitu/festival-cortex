import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { TicketFeed } from '../src/ticketfeed.js';

test('TicketFeed: login la 401, doar tichete noi, persistă ultimul ID, re-login la sesiune expirată', async () => {
  let tickets = [{ id: 1, title: 'calul', priority: 'medium' }];
  let valid = 'session=abc';
  let logins = 0;
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.url === '/api/auth/login') {
        const b = JSON.parse(raw);
        if (b.email !== 'bot@x' || b.password !== 'pw') return void res.writeHead(401).end();
        logins++;
        res.writeHead(200, { 'Set-Cookie': `${valid}; HttpOnly; Path=/; SameSite=lax` }).end('{}');
      } else if (req.url === '/api/tickets') {
        if (req.headers.cookie !== valid) return void res.writeHead(401).end();
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([...tickets].reverse()));
      } else res.writeHead(404).end();
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const state = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'feed-')), 'last');
  try {
    const feed = new TicketFeed(url, 'bot@x', 'pw', state);
    assert.equal(feed.lastSeen(), 0);
    assert.deepEqual((await feed.fresh()).map((t) => t.id), [1]); // prima pornire: retrimite ce există
    assert.equal(logins, 1);
    feed.markSeen(1);
    assert.deepEqual(await feed.fresh(), []);
    tickets = [...tickets, { id: 2, title: 'a', priority: 'low' }, { id: 3, title: 'b', priority: 'urgent' }];
    assert.deepEqual((await feed.fresh()).map((t) => t.id), [2, 3]); // ordine crescătoare
    feed.markSeen(3);
    // după restart (instanță nouă) nu retrimite
    assert.deepEqual(await new TicketFeed(url, 'bot@x', 'pw', state).fresh(), []);
    valid = 'session=new'; // sesiune expirată -> re-login automat
    tickets = [...tickets, { id: 4, title: 'c', priority: 'high' }];
    assert.deepEqual((await feed.fresh()).map((t) => t.id), [4]);
    await assert.rejects(new TicketFeed(url, 'bot@x', 'gresit', state).fresh(), /login HTTP 401/);
  } finally {
    srv.close();
  }
});
