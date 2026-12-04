// The diffops lens, run without a browser.
//
// The cards, the grid and the take list are readouts of session data, so the one
// thing they must never do is invent a number: a take with no audio is counted
// and said so, an empty tape says it is empty, and the meaning of any of it is
// left to the operator (docs/architecture.md 4.2 and 8.4 — TRNV inspects, it does
// not judge). These tests hold that line, and the beat the grid is drawn on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pulseGrid, beatSeconds, takeStatus, takeRows, evidenceCards, fmtClock, playingTake } from '../lib/lens.js';

// One track holding the takes it is given, with the active one named.
const track = (takes, activeTakeId = null) => ({ takes, activeTakeId });
// A take that resolves to audio on this page unless the test says otherwise.
const take = (over) => ({ id: 't1', n: 1, start: 0, duration: 2, uri: 'blob:t1', ...over });
const card = (cards, key) => cards.find((c) => c.key === key);
const texts = (found) => found.rows.map((r) => r.text);

test('a clock reads minutes, seconds and tenths', () => {
  assert.equal(fmtClock(0), '0:00.0');
  assert.equal(fmtClock(12.44), '0:12.4');
  assert.equal(fmtClock(61.9), '1:01.9');
  assert.equal(fmtClock(-3), '0:00.0');
  assert.equal(fmtClock(NaN), '0:00.0');
});

test('a beat is the beat the click counts', () => {
  assert.equal(beatSeconds(120), 0.5);
  assert.equal(beatSeconds(60), 1);
  // Nothing saved yet: the deck's own pace, not zero and not a divide by zero.
  assert.equal(beatSeconds(0), 0.625);
  assert.equal(beatSeconds(1000), 0.2); // clamped to the fastest the deck allows
});

test('the deck plays the chosen take, or the last one laid down', () => {
  const a = take({ id: 'a', start: 0, duration: 1 });
  const b = take({ id: 'b', n: 2, start: 1, duration: 1 });
  assert.equal(playingTake({ takes: [a, b], activeTakeId: 'a' }).id, 'a');
  // A choice that is no longer on the track falls back to the newest take.
  assert.equal(playingTake({ takes: [a, b], activeTakeId: 'gone' }).id, 'b');
  assert.equal(playingTake({ takes: [] }), null);
  assert.equal(playingTake(null), null);
});

test('the grid lights one cell per beat on the track that sounds', () => {
  const tracks = [
    track([take({ id: 'a', start: 0, duration: 2 })], 'a'),
    track([]),
    track([take({ id: 'c', start: 2, duration: 4 })], 'c'),
    track([]),
  ];
  const g = pulseGrid({ tracks, pos: 3, bpm: 60, columns: 4 }); // one column = one second
  assert.equal(g.columns, 4);
  assert.deepEqual(g.rows[0], [1, 1, 0, 0]);
  assert.deepEqual(g.rows[2], [0, 0, 1, 1]);
  assert.deepEqual(g.rows[1], [0, 0, 0, 0]);
  assert.equal(g.sounding, 4);
  assert.deepEqual(g.atHead, [2]);
});

test('a take the deck holds but is not playing reads dim, not lit', () => {
  const takes = [take({ id: 'a', start: 0, duration: 2 }), take({ id: 'b', n: 2, start: 2, duration: 2 })];
  const g = pulseGrid({ tracks: [track(takes, 'b')], pos: 3, bpm: 60, columns: 4 });
  // The head crosses TAKE 1 first: it is real, it is kept, the deck is not playing it.
  assert.deepEqual(g.rows[0], [0.45, 0.45, 1, 1]);
  assert.deepEqual(g.rows[1], [0, 0, 0, 0]);
});

test('the grid does not reach back past the start of the tape', () => {
  const g = pulseGrid({ tracks: [track([take({ id: 'a', start: 0, duration: 2 })], 'a')], pos: 0, bpm: 60, columns: 4 });
  assert.deepEqual(g.rows[0], [0, 0, 0, 1]);
});

test('a take with no length covers nothing', () => {
  const g = pulseGrid({ tracks: [track([take({ id: 'a', start: 1, duration: 0 })], 'a')], pos: 1, bpm: 60, columns: 2 });
  // Asked for fewer columns than the deck draws, and given the smallest grid it draws.
  assert.deepEqual(g.rows[0], [0, 0, 0, 0]);
  assert.equal(g.sounding, 0);
});

test('a grid asked for nonsense is still a grid', () => {
  const g = pulseGrid({ tracks: [], pos: NaN, bpm: 0, columns: 1 });
  assert.equal(g.rows.length, 4);
  assert.equal(g.columns, 4); // clamped to the smallest grid worth drawing
  assert.deepEqual(g.rows[0], [0, 0, 0, 0]);
  assert.equal(g.sounding, 0);
  assert.deepEqual(g.atHead, []);
});

test('a take is labelled by what its own record says', () => {
  assert.equal(takeStatus(take({ peak: 0 })), 'SILENT');
  assert.equal(takeStatus(take({ uri: 'https://x/y.mp3', preview: true })), 'PREVIEW');
  assert.equal(takeStatus(take({ uri: 'https://x/y.mp3' })), 'REMOTE');
  assert.equal(takeStatus({ id: 'z', start: 0, duration: 1 }), 'NO FILE');
  assert.equal(takeStatus(take({}), { active: true }), 'ACTIVE');
  assert.equal(takeStatus(take({}), {}), 'KEPT');
});

test('a take whose file this page cannot read is counted, not trusted', () => {
  // Before the device has been searched, a take is not missing — it is not read yet.
  assert.equal(takeStatus(take({}), { audioChecked: false, takeReady: () => false }), 'KEPT');
  assert.equal(takeStatus(take({}), { audioChecked: true, takeReady: () => false }), 'NO AUDIO');
  assert.equal(takeStatus(take({}), { audioChecked: true, takeReady: () => true }), 'KEPT');
});

test('the take list marks the one the deck would play', () => {
  const tracks = [
    track([take({ id: 'a', n: 1, start: 0, duration: 2 }), take({ id: 'b', n: 2, start: 2, duration: 2 })], 'a'),
    track([take({ id: 'c', n: 1, start: 1, duration: 3 })]),
    track([]),
    track([]),
  ];
  const rows = takeRows({ tracks });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.track), [0, 0, 1]);
  assert.deepEqual(rows.map((r) => r.status), ['ACTIVE', 'KEPT', 'ACTIVE']);
  assert.equal(rows[0].span, '0:00.0 → 0:02.0');
  assert.equal(rows[1].active, false);
});

test('the cards answer the six questions, in order', () => {
  const cards = evidenceCards({ tracks: [track([]), track([]), track([]), track([])] });
  assert.deepEqual(cards.map((c) => c.title), ['SOURCE', 'INSPECTED', 'HELD', 'CHANGED', 'UNRESOLVED', 'OPERATOR']);
});

test('an empty tape says so rather than reading as nothing to do', () => {
  const cards = evidenceCards({ tracks: [track([]), track([]), track([]), track([])] });
  assert.equal(texts(card(cards, 'source'))[1], '4 TRACKS · 0 IN USE · 0 TAKES');
  assert.equal(texts(card(cards, 'held'))[0], 'TAKE AUDIO NOT READ YET');
  assert.equal(texts(card(cards, 'unresolved'))[0], 'NOTHING UNRESOLVED');
  assert.equal(texts(card(cards, 'operator'))[0], 'ARM A TRACK AND REC');
});

test('silent takes, lost takes and previews are each counted where they belong', () => {
  const tracks = [
    track([take({ id: 'a', start: 0, duration: 2 })]),
    track([take({ id: 'b', start: 0, duration: 2, peak: 0 })]),
    track([take({ id: 'c', start: 0, duration: 2, uri: 'https://x/y.mp3', preview: true })]),
    track([{ id: 'd', n: 1, start: 0, duration: 2 }]),
  ];
  const cards = evidenceCards({ tracks, audioChecked: true, takeReady: () => true });
  assert.equal(texts(card(cards, 'held'))[0], '2 OF 4 TAKES RESOLVE TO AUDIO');
  const unresolved = texts(card(cards, 'unresolved'));
  assert.ok(unresolved.includes('1 SILENT · THE MIC HEARD NOTHING'));
  assert.ok(unresolved.includes('1 WITH NO AUDIO TO PLAY'));
  assert.ok(unresolved.includes('1 PREVIEW TAKES · NOT PUBLISHABLE'));
  // A preview cannot be published, so it also needs the operator — it is not hidden.
  assert.ok(texts(card(cards, 'operator')).includes('PREVIEWS STAY OFF THE PRINT'));
});

test('the head card names the take the head is inside', () => {
  const tracks = [
    track([take({ id: 'a', n: 1, start: 0, duration: 2 }), take({ id: 'b', n: 2, start: 2, duration: 4 })], 'b'),
  ];
  const cards = evidenceCards({ tracks, pos: 3, mode: 'play', audioChecked: true, takeReady: () => true });
  assert.equal(texts(card(cards, 'inspected'))[0], 'PLAY · HEAD 0:03.0');
  // Both takes are under the head here; the one the deck is playing wins.
  assert.equal(texts(card(cards, 'inspected'))[1], 'TRK 01 · TAKE 2 UNDER THE HEAD');
});

test('the head card says plainly when nothing is under the head', () => {
  const cards = evidenceCards({ tracks: [track([take({ id: 'a', start: 0, duration: 1 })], 'a')], pos: 5 });
  assert.equal(texts(card(cards, 'inspected'))[1], 'NOTHING UNDER THE HEAD');
});

test('the changed card reports the settings and refuses to judge them', () => {
  const cards = evidenceCards({ tracks: [], bpm: 120, speed: 1.12, semis: 0.05, tempoOn: true, loopIn: 1 });
  const changed = texts(card(cards, 'changed'));
  assert.equal(changed[0], 'SPEED 112% · KEY +0.05 ST');
  assert.equal(changed[1], 'TEMPO 120 BPM · TAPE FOLLOWS');
  assert.equal(changed[2], 'LOOP IN 0:01.0 · NO OUT');
  // The measurement is the claim; what it means is the operator's.
  assert.equal(changed[3], 'DIFFERENCE MEASURED · MEANING NOT');
  assert.ok(texts(card(cards, 'operator')).includes('LOOP IN HAS NO OUT'));
});

test('cards can read the take list the takes pane already built', () => {
  const tracks = [track([take({ id: 'a', start: 0, duration: 2 })], 'a')];
  const rows = takeRows({ tracks });
  // The deck hands the same rows to both panes, so the cards must count them
  // rather than build their own list from tracks.
  const cards = evidenceCards({ tracks: [], rows, audioChecked: true, takeReady: () => true });
  assert.equal(texts(card(cards, 'held'))[0], '1 OF 1 TAKES RESOLVE TO AUDIO');
  assert.equal(texts(card(cards, 'inspected'))[1], 'TRK 01 · TAKE 1 UNDER THE HEAD');
});

test('a session with no name and no length still reads', () => {
  const cards = evidenceCards({ tracks: [track([])] });
  assert.equal(texts(card(cards, 'source'))[0], 'UNTITLED');
  assert.equal(texts(card(cards, 'source'))[2], 'SPAN 0:00.0 → 0:00.0');
});
