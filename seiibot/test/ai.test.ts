import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMessages, isForBot, stripMention } from '../src/ai.js';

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

test('buildMessages pune istoricul și întrebarea', () => {
  const m = buildMessages([{ name: 'Ana', text: 'hei' }, { name: 'SeiiBot', text: 'salut', bot: true }], 'Ion', 'ce e un API?');
  assert.equal(m[0].role, 'system');
  assert.match(m[1].content, /Ana: hei\nSeiiBot: salut/);
  assert.match(m[1].content, /Ion îți scrie: ce e un API\?$/);
});

test('withSources: adaugă max 3 surse unice și scoate link-urile Markdown', async () => {
  const { withSources } = await import('../src/ai.js');
  const c = (url: string) => ({ type: 'url_citation', url_citation: { url } });
  const out = withSources('vezi **[UNTOLD](https://untold.com)** azi', [c('https://a.ro'), c('https://a.ro'), c('https://b.ro'), c('https://c.ro'), c('https://d.ro')]);
  assert.equal(out, 'vezi *UNTOLD* azi\n\n_Surse:_\nhttps://a.ro\nhttps://b.ro\nhttps://c.ro');
  assert.equal(withSources('fără căutare', []), 'fără căutare');
});

test('buildMessages în privat spune că e conversație privată', () => {
  const m = buildMessages([{ name: 'Ana', text: 'salut' }], 'Ana', 'ce faci?', false);
  assert.match(m[1].content, /^Conversația privată cu Ana până acum:\nAna: salut\n\nAna îți scrie în privat: ce faci\?$/);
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
