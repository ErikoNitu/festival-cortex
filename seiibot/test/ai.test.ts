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

test('parseClassification: probabilitate validă sau 0', async () => {
  const { parseClassification } = await import('../src/ai.js');
  assert.equal(parseClassification('{"p": 0.95}'), 0.95);
  assert.equal(parseClassification('```json\n{"p": 1}\n```'), 1);
  assert.equal(parseClassification('{"p": 7}'), 0);
  assert.equal(parseClassification('{"p": "0.9"}'), 0);
  assert.equal(parseClassification(null), 0); // conținut gol (ex. modelul a „gândit” până la limită)
  assert.equal(parseClassification('nu știu'), 0);
});
