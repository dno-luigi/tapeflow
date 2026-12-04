// Opening the deck with a card.
//
// The card lives on the trnv Worker, so a link is a read across origins, and the
// one thing the panel must never do is look healthy with nothing behind it. These
// tests hold the two ends of that: which id a link carries, and what each way the
// read can end says — read, missing, refused, unavailable or no answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_ORIGIN,
  CARD_TIMEOUT_MS,
  cardIdFromUrl,
  validCardId,
  cardUrl,
  cardFrom,
  arrivalOf,
  arrivalCard,
} from '../lib/cardLink.js';

test('a link carries the card id, on the query or in the hash', () => {
  assert.equal(cardIdFromUrl('https://tapeflow.ai-n.workers.dev/?card=482ee23517c24bee'), '482ee23517c24bee');
  assert.equal(cardIdFromUrl('https://tapeflow.ai-n.workers.dev/#?card=abc_123'), 'abc_123');
  assert.equal(cardIdFromUrl('https://tapeflow.ai-n.workers.dev/?other=1'), '');
  assert.equal(cardIdFromUrl('https://tapeflow.ai-n.workers.dev/?card='), '');
  assert.equal(cardIdFromUrl(''), '');
  assert.equal(cardIdFromUrl(null), '');
});

test('an id is read before it is checked, so the panel can say it is not one', () => {
  // A page may be opened with anything; the id comes back so the card can say
  // "not a card id" rather than pretending nothing was asked for.
  assert.equal(cardIdFromUrl('?card=not%20a%20card!'), 'not a card!');
  assert.equal(validCardId('not a card!'), false);
  assert.equal(validCardId(''), false);
  assert.equal(cardUrl('not a card!'), null);
});

test('a card is only fetched from where it lives, and only for a real id', () => {
  assert.equal(cardUrl('abc_DEF-1'), CARD_ORIGIN + '/api/card?id=abc_DEF-1');
  assert.equal(cardUrl(''), null);
  assert.equal(cardUrl('<script>'), null);
  assert.equal(cardUrl('a'.repeat(65)), null);
  assert.equal(validCardId('a'.repeat(64)), true);
  assert.equal(CARD_TIMEOUT_MS > 0, true);
});

test('a body that is a card is read, and one that is not does not become one', () => {
  const card = cardFrom({
    ok: true,
    card: { id: 'abc', question: 'What held?', answer: 'The null test.', options: ['keep', '', 3, 'a'.repeat(200)] },
  });
  assert.equal(card.id, 'abc');
  assert.equal(card.question, 'What held?');
  assert.equal(card.answer, 'The null test.');
  // The Worker writes at most eight options of 80 characters, so anything longer
  // is cut here rather than printed whole in a panel that has no room for it.
  assert.deepEqual(card.options, ['keep', '3', 'a'.repeat(80)]);
  assert.equal(cardFrom({ ok: false, card: { id: 'abc' } }), null);
  assert.equal(cardFrom({ ok: true }), null);
  assert.equal(cardFrom(null), null);
});

test('every way the read can end has its own state, and none is a card', () => {
  const ready = arrivalOf({ status: 200, body: { ok: true, card: { id: 'abc', question: 'q', answer: 'a' } } });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.card.answer, 'a');
  assert.equal(arrivalOf({ status: 404, body: { ok: false, error: 'not_found' } }).state, 'missing');
  assert.equal(arrivalOf({ status: 403, body: { ok: false, error: 'origin_denied' } }).state, 'refused');
  assert.equal(arrivalOf({ status: 503, body: { ok: false, error: 'no_database' } }).state, 'unavailable');
  assert.equal(arrivalOf({ status: 502, body: null }).state, 'unavailable');
  // No answer arrived at all, which is not the same as a refusal.
  assert.equal(arrivalOf({ status: 0, body: null }).state, 'failed');
  assert.equal(arrivalOf({ status: 400, body: { ok: false, error: 'id_required' } }).state, 'failed');
});

test('the panel says one honest thing per state, and never invents a card', () => {
  const lines = (arrival) => arrivalCard(arrival).rows.map((r) => r.text);
  const loading = arrivalCard({ id: 'abc', state: 'loading' });
  assert.equal(loading.tone, 'warn');
  assert.equal(loading.full, true);
  assert.ok(lines({ id: 'abc', state: 'loading' })[0].includes('READING ABC FROM TRNV'));

  const missing = lines({ id: 'abc', state: 'missing' });
  assert.ok(missing[0].includes('NO CARD ABC ON TRNV'));

  assert.equal(arrivalCard({ id: 'abc', state: 'refused' }).tone, 'hot');
  assert.ok(lines({ id: 'abc', state: 'refused' })[0].includes('NOT ON THE LIST'));

  assert.ok(lines({ id: 'abc', state: 'unavailable' })[0].includes('COULD NOT ANSWER'));
  assert.ok(lines({ id: 'abc', state: 'failed' })[0].includes('NO ANSWER FROM TRNV'));
  assert.equal(lines({ id: 'nope', state: 'invalid' })[1], 'NOPE');

  const ready = arrivalCard({
    id: 'abc',
    state: 'ready',
    card: { id: 'abc', question: 'What held?', answer: 'a'.repeat(260), options: ['keep'] },
  });
  assert.equal(ready.tone, 'plain');
  assert.equal(ready.rows[0].text, 'What held?');
  // A long answer is cut with an ellipsis rather than silently reading as whole.
  assert.equal(ready.rows[1].text, 'a'.repeat(200) + '…');
  assert.equal(ready.rows[2].text, 'KEEP');
  assert.equal(ready.rows[3].text, 'READ FROM TRNV · NOT MEASURED');
});
