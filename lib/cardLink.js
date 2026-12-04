// The one card this deck can be opened with.
//
// A shared card lives on the trnv Worker, not on this page: `/api/card?id=`
// answers it through the origin allowlist that Worker keeps (`worker/cards.js`
// there, `CARD_ORIGINS`). So a card link is a read, and this module is the
// read's shape. Nothing here invents a card, and every way the read can end has
// a name the panel can print — loading, read, missing, refused, unavailable,
// no answer — because a panel that only ever looks healthy is the bug.
//
// Pure: no fetch, no React, no URL object. The deck computes with it; the panel
// draws it.
const RAW_ORIGIN =
  (typeof process !== 'undefined' && process.env && process.env.EXPO_PUBLIC_CARD_ORIGIN) || '';

// The Worker that holds shared cards. Its own page is same-origin; this is the
// deck reading a card from where it lives.
export const CARD_ORIGIN = String(RAW_ORIGIN || 'https://trnv.ai-n.workers.dev').replace(/\/+$/, '');

// The Worker caps an id at 64 characters of [A-Za-z0-9_-]; anything else is not
// an id it could have issued.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

// A card that never lands must say so rather than sit on READING forever, which
// would be the panel looking healthy while it knows nothing.
export const CARD_TIMEOUT_MS = 8000;

const text = (v, max) => String(v == null ? '' : v).slice(0, max).trim();
const trim = (v) => String(v == null ? '' : v).trim();

// The id the deck was opened with, or '' when it was opened without one.
//
// `?card=<id>` is read from the path or from the hash, because a share writes
// the first and a page that was pushed into writes the second. The id comes back
// before it is validated so the panel can say "not a card id" instead of
// pretending nothing was asked for.
export function cardIdFromUrl(url) {
  const raw = String(url || '');
  if (!raw) return '';
  const hashAt = raw.indexOf('#');
  const path = hashAt < 0 ? raw : raw.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : raw.slice(hashAt + 1);
  const query = (part) => {
    const at = part.indexOf('?');
    return at < 0 ? '' : part.slice(at + 1);
  };
  const params = new URLSearchParams(query(path) || query(hash));
  // Not cut to 64 here: a link that carries too much is not a card id, and
  // shortening it would quietly read somebody else's card instead.
  return trim(params.get('card'));
}

export function validCardId(id) {
  return ID.test(trim(id));
}

export function cardUrl(id) {
  // Validated before it is cut, for the same reason.
  const clean = trim(id);
  if (!ID.test(clean)) return null;
  return CARD_ORIGIN + '/api/card?id=' + encodeURIComponent(clean);
}

// The card inside a `{ ok: true, card }` answer, or null. Every field is read as
// text and clamped to the same limits the Worker writes, so a body that is not a
// card cannot reach the panel as one.
export function cardFrom(payload) {
  if (!payload || typeof payload !== 'object' || payload.ok !== true) return null;
  const card = payload.card;
  if (!card || typeof card !== 'object') return null;
  const options = (Array.isArray(card.options) ? card.options : [])
    .map((option) => text(option, 80))
    .filter(Boolean)
    .slice(0, 8);
  return {
    id: text(card.id, 64),
    question: text(card.question, 200),
    answer: text(card.answer, 1200),
    options,
  };
}

// What a response to the read means. `ready` carries the card; every other state
// says why there is none, and none of them is a card.
export function arrivalOf({ status = 0, body = null } = {}) {
  const card = cardFrom(body);
  if (card) return { state: 'ready', card };
  const code = text(body && body.error, 40);
  const s = Number(status) || 0;
  // A refusal is a status the deck can see: the page it runs on is not on the
  // Worker's list, so it gets no card and no wildcard.
  if (s === 403 || code === 'origin_denied') return { state: 'refused', detail: code || 'origin_denied' };
  if (s === 404 || code === 'not_found') return { state: 'missing', detail: code || 'not_found' };
  if (s === 503 || s >= 500 || code === 'no_database' || code === 'database_unavailable') {
    return { state: 'unavailable', detail: code || 'server' };
  }
  return { state: 'failed', detail: code || (s ? 'http_' + s : 'no_answer') };
}

// The card the panel shows for an arrival: one card, full width, with the state
// said in words. It is never a blank card and never a card pretending to be the
// tape's evidence.
export function arrivalCard(arrival) {
  const state = text(arrival && arrival.state, 20) || 'failed';
  const id = text(arrival && arrival.id, 64);
  const named = id ? id.toUpperCase() : 'THE CARD';
  switch (state) {
    case 'loading':
      return {
        key: 'arrival',
        full: true,
        title: 'CARD',
        tone: 'warn',
        rows: [
          { text: 'READING ' + named + ' FROM TRNV' },
          { text: 'THE WORKER HAS NOT ANSWERED YET', tone: 'quiet' },
        ],
      };
    case 'ready': {
      const card = (arrival && arrival.card) || {};
      const long = String(card.answer || '').length > 200;
      const rows = [{ text: text(card.question, 200) || 'NO QUESTION ON THE CARD' }];
      rows.push({ text: text(card.answer, 200) ? text(card.answer, 200) + (long ? '…' : '') : 'NO ANSWER ON THE CARD' });
      if (card.options && card.options.length) {
        rows.push({ text: card.options.join(' · ').toUpperCase(), tone: 'quiet' });
      }
      rows.push({ text: 'READ FROM TRNV · NOT MEASURED', tone: 'quiet' });
      return { key: 'arrival', full: true, title: 'CARD', tone: 'plain', rows };
    }
    case 'missing':
      return {
        key: 'arrival',
        full: true,
        title: 'CARD',
        tone: 'warn',
        rows: [
          { text: 'NO CARD ' + named + ' ON TRNV' },
          { text: 'IT WAS NEVER SHARED, OR IT IS GONE', tone: 'quiet' },
        ],
      };
    case 'refused':
      return {
        key: 'arrival',
        full: true,
        title: 'CARD',
        tone: 'hot',
        rows: [
          { text: 'THIS DECK IS NOT ON THE LIST' },
          { text: 'TRNV REFUSED THE READ', tone: 'quiet' },
        ],
      };
    case 'unavailable':
      return {
        key: 'arrival',
        full: true,
        title: 'CARD',
        tone: 'hot',
        rows: [
          { text: 'TRNV COULD NOT ANSWER' },
          { text: 'ITS STORE IS NOT READY', tone: 'quiet' },
        ],
      };
    case 'invalid':
      return {
        key: 'arrival',
        full: true,
        title: 'CARD',
        tone: 'quiet',
        rows: [{ text: 'NOT A CARD ID' }, { text: named }],
      };
    default:
      return {
        key: 'arrival',
        full: true,
        title: 'CARD',
        tone: 'warn',
        rows: [
          { text: 'NO ANSWER FROM TRNV' },
          { text: 'THE NETWORK DID NOT REACH IT', tone: 'quiet' },
        ],
      };
  }
}
