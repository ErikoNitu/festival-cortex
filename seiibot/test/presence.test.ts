import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Presence, ZONE_FRESH_MS, zoneFor } from '../src/presence.js';

const ZONES = [
  { id: 'zone:main-stage', name: 'Main Stage' },
  { id: 'zone:vip-main', name: 'VIP Main Stage' },
  { id: 'zone:food-court-2', name: 'Food Court 2 (NE stalls)' },
  { id: 'zone:gate-north', name: 'North Gate (General Access Parcare)' },
  { id: 'zone:parking', name: 'Parking' },
  { id: 'zone:path-beach', name: 'Beach Promenade (Faleza)' },
  { id: 'zone:beach', name: 'Beach' },
];

test('zoneFor: nume din hartă și cum le spun oamenii, cea mai lungă potrivire câștigă', () => {
  assert.equal(zoneFor('sunt la food court 2', ZONES), 'zone:food-court-2');
  assert.equal(zoneFor('lângă scena mare, în spate', ZONES), 'zone:main-stage');
  assert.equal(zoneFor('la VIP main stage', ZONES), 'zone:vip-main');
  assert.equal(zoneFor('Poarta Nord', ZONES), 'zone:gate-north');
  assert.equal(zoneFor('în parcare', ZONES), 'zone:parking');
  assert.equal(zoneFor('pe faleză', ZONES), 'zone:path-beach');
  assert.equal(zoneFor('pe plajă', ZONES), 'zone:beach');
  assert.equal(zoneFor('acasă', ZONES), undefined);
});

test('presence: pauză, zonă proaspătă, păstrată pe disc', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'presence-')), 'p.json');
  const p = new Presence(file);
  const jid = '40700000001@s.whatsapp.net';
  p.set(jid, { zone: 'zone:beach' }, 1000);
  assert.equal(p.zone(jid, 1000 + 60_000), 'zone:beach');
  assert.equal(p.zone(jid, 1000 + ZONE_FRESH_MS + 1), undefined);
  assert.equal(p.away(jid), false);
  p.set(jid, { available: false }, 2000);
  assert.equal(p.away(jid), true);
  assert.equal(new Presence(file).get(jid)?.zone, 'zone:beach'); // după restart
});
