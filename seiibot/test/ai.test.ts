import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isForBot, stripMention } from '../src/ai.js';

const own = ['40759389042@s.whatsapp.net', '86870864175113@lid'];

test('isForBot: mention (număr sau LID, cu sufix de device)', () => {
  assert.equal(isForBot({ mentionedJid: ['86870864175113:1@lid'] }, own), true);
  assert.equal(isForBot({ mentionedJid: ['40759389042@s.whatsapp.net'] }, own), true);
  assert.equal(isForBot({ mentionedJid: ['40700000000@s.whatsapp.net'] }, own), false);
});

test('isForBot: reply la bot da, reply la altcineva nu', () => {
  assert.equal(isForBot({ participant: '86870864175113@lid', quotedMessage: { conversation: 'x' } }, own), true);
  assert.equal(isForBot({ participant: '111@lid', quotedMessage: { conversation: 'x' } }, own), false);
  assert.equal(isForBot(undefined, own), false);
});

test('stripMention scoate tag-ul botului', () => {
  assert.equal(stripMention('@86870864175113  ce faci?', own), 'ce faci?');
  assert.equal(stripMention('salut @40759389042', own), 'salut');
});

test('parseTriage: validează tot, numele doar de pe listă', async () => {
  const { parseTriage } = await import('../src/ai.js');
  const people = ['Matei Mihut', 'Ana Pop'];
  const ok = parseTriage('```json\n{"p":0.95,"title":"Apă la Poarta 2","description":"adu 2 baxuri","location":"Poarta 2","priority":"high","area":"altele","critical":false,"named":"matei mihut"}\n```', people);
  assert.deepEqual(ok, { p: 0.95, title: 'Apă la Poarta 2', description: 'adu 2 baxuri', location: 'Poarta 2', priority: 'high', area: 'altele', critical: false, named: 'Matei Mihut', needs: { carry_kg: 0, skills: [], languages: [] }, zone: null });
  const odd = parseTriage('{"p":0.9,"title":"x","priority":"maxim","area":"hacker","named":"Ion Necunoscut"}', people);
  assert.deepEqual([odd.priority, odd.area, odd.named, odd.critical], ['medium', 'altele', null, true]); // la dubiu: critic
  assert.equal(parseTriage('{"p": 7, "title":"x"}', people).p, 0);
  assert.equal(parseTriage('{"p": 0.9}', people).p, 0); // fără titlu nu e tichet
  assert.equal(parseTriage(null, people).p, 0);
  assert.equal(parseTriage('nu știu', people).p, 0);
});
