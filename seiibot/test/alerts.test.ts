import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HealthWatch, fmtDuration, outageAlert, ticketAlert } from '../src/alerts.js';
import { parseJidInput } from '../src/jid.js';

test('ALERT_NUMBER +40748020805 devine JID-ul corect', () => {
  assert.equal(parseJidInput('+40748020805'), '40748020805@s.whatsapp.net');
  assert.equal(parseJidInput('0748 020 805'), '40748020805@s.whatsapp.net');
  assert.equal(parseJidInput(''), null);
});

test('ticketAlert: urgent cu 🚨, normal cu 🆕, link și asignat', () => {
  const urgent = ticketAlert({ id: 3, title: 'Artist la aeroport', priority: 'urgent', category: 'logistica', assignee_name: 'Ana', reporter_name: 'Ion', queue_id: 1 }, 'https://hack.alexmicu.site/');
  assert.equal(urgent, '🚨 Tichet *#3*: Artist la aeroport\nPrioritate: *urgentă* · logistica\nAsignat: *Ana* · de la Ion\nhttps://hack.alexmicu.site/#q=1');
  // Aplicația nouă: tichetele din WhatsApp intră neasignate în coada de intake.
  const triage = ticketAlert({ id: 4, title: 'Afiș', priority: 'medium', assignee_name: null, queue_id: 1, queue_name: 'WhatsApp', reporter_name: 'Ion' }, 'https://hack.alexmicu.site');
  assert.equal(triage, '🆕 Tichet *#4*: Afiș\nPrioritate: *medie*\nDe triat în coada *WhatsApp* · de la Ion\nhttps://hack.alexmicu.site/#q=1');
  assert.equal(ticketAlert({ id: 5, title: 'x', priority: 'low' }, ''), '🆕 Tichet *#5*: x\nPrioritate: *scăzută*\nDe triat · de la ?');
  assert.match(ticketAlert({ id: 5, title: 'x', priority: 'high' }), /^🚨/);
});

test('outageAlert: nimic sub 3 minute (deploy), mesaj peste', () => {
  const now = Date.UTC(2026, 11, 12, 12, 0);
  assert.equal(outageAlert(undefined, now), null);
  assert.equal(outageAlert(now - 20_000, now), null);
  assert.match(outageAlert(now - 75 * 60_000, now) ?? '', /^⚠️ SeiiBot a fost offline ~1h 15min \(de la .*\)\. Acum e din nou conectat\.$/);
});

test('HealthWatch: alertă după 2 eșecuri, o singură dată, apoi la revenire', () => {
  const h = new HealthWatch('Aplicația de tichete');
  const t0 = Date.UTC(2026, 11, 12, 12, 0);
  assert.equal(h.record(true, t0), null);
  assert.equal(h.record(false, t0 + 60_000), null); // un singur eșec (ex. restart la deploy)
  assert.equal(h.record(true, t0 + 120_000), null);
  assert.equal(h.record(false, t0 + 180_000), null);
  assert.match(h.record(false, t0 + 240_000) ?? '', /^🔴 Aplicația de tichete nu răspunde/);
  assert.equal(h.record(false, t0 + 300_000), null); // fără spam cât e picată
  assert.equal(h.record(true, t0 + 600_000), '✅ Aplicația de tichete funcționează din nou (a fost picată ~7 min).');
  assert.equal(fmtDuration(59 * 60_000), '59 min');
});

test('ticketAlert cu arie: linia „Pentru tine”', () => {
  const t = ticketAlert({ id: 9, title: 'Leșinat la scenă', priority: 'urgent', queue_id: 1, queue_name: 'WhatsApp', reporter_name: 'Ana' }, '', 'Urgențe medicale / juridice');
  assert.equal(t, '🚨 Tichet *#9*: Leșinat la scenă\nPentru tine: *Urgențe medicale / juridice*\nPrioritate: *urgentă*\nDe triat în coada *WhatsApp* · de la Ana');
});

test('parseArea: doar ariile cunoscute, altfel „altele”', async () => {
  const { parseArea } = await import('../src/ai.js');
  assert.equal(parseArea('{"area":"artisti"}'), 'artisti');
  assert.equal(parseArea('{"area":"hacker"}'), 'altele');
  assert.equal(parseArea(null), 'altele');
});
