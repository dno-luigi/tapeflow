// TRNV at /card/ — the machine as a card on somebody else's board.
//
// A card is a viewer, not a second deck: no microphone, no storage, no idea what
// a take is. It shows the face of the deck it is plugged into, and reports a
// hand turning its disc, because that is all a board needs from it.
//
// The conversation is two small versioned messages, and it is a DISPLAY channel
// in both directions: nothing here may mutate the host, and the host only ever
// says what to show. Origins are pinned on both sides, and every piece of text
// is written with textContent — a name from a deck is data, never markup.
//
//   card -> host   { v:1, card:'trnv', type:'ready' }
//                  { v:1, card:'trnv', type:'face', name, line, led }
//                  { v:1, card:'trnv', type:'turn', delta, total }
//                  { v:1, card:'trnv', type:'press' | 'release' }
//   host -> card   { v:1, type:'face' | 'turn' | 'press' | 'release' }
//
// `led` is one of: off, idle, play, rec, wind. Anything else is shown as idle,
// so a host that invents a sixth state gets a lamp rather than a blank card.
//
// Standalone, the same page takes ?name=&line=&led= — useful for checking a
// style and for an iframe that has nothing to talk to yet.

const VERSION = 1;
const LEDS = new Set(['off', 'idle', 'play', 'rec', 'wind']);
const MAX_NAME = 80;
const MAX_LINE = 140;
const MAX_COUNT = 24;
const TURN_MIN = -180;
const TURN_MAX = 180;

const els = {
  card: document.querySelector('.card'),
  name: document.getElementById('name'),
  line: document.getElementById('line'),
  count: document.getElementById('count'),
  led: document.getElementById('led'),
  disc: document.getElementById('disc'),
  protocol: document.getElementById('protocol'),
  hint: document.getElementById('hint'),
};

const state = {
  name: '',
  line: '',
  count: '',
  led: 'off',
};

// ── Talking to the host ────────────────────────────────────────────────────

let hostOrigin = null;

function embedded() {
  try {
    return !!(window.parent && window.parent !== window);
  } catch (e) {
    // A cross-origin ancestor can throw on the comparison in some browsers.
    return true;
  }
}

function send(type, payload) {
  if (!embedded()) return;
  const message = Object.assign({ v: VERSION, card: 'trnv', type }, payload || {});
  try {
    // Until a host has spoken, the origin is not known; the only thing that can
    // be said before then is 'ready', which carries no deck data.
    window.parent.postMessage(message, hostOrigin || '*');
  } catch (e) {
    // A host that went away mid-drag is not this card's problem.
  }
}

function announce() {
  send('face', { name: state.name, line: state.line, led: state.led });
}

// ── Drawing ────────────────────────────────────────────────────────────────

function text(value, limit) {
  return String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function render() {
  els.name.textContent = state.name || 'NO DECK ATTACHED';
  els.line.textContent = state.line || 'This card shows the deck it is plugged into.';
  els.count.textContent = state.count || '';
  els.led.dataset.led = state.led;
  els.led.setAttribute('aria-label', 'Status: ' + state.led);
  els.card.classList.toggle('is-playing', state.led === 'play');
  document.title = state.name ? state.name + ' · TRNV' : 'TRNV card';
}

function setFace(next) {
  const before = state.name + '\u0000' + state.line + '\u0000' + state.count + '\u0000' + state.led;
  if (typeof next.name === 'string') state.name = text(next.name, MAX_NAME);
  if (typeof next.line === 'string') state.line = text(next.line, MAX_LINE);
  if (typeof next.count === 'string' || typeof next.count === 'number') {
    state.count = text(next.count, MAX_COUNT);
  }
  if (typeof next.led === 'string' && LEDS.has(next.led)) state.led = next.led;
  const after = state.name + '\u0000' + state.line + '\u0000' + state.count + '\u0000' + state.led;
  if (before === after) return;
  render();
  // An acknowledgement, not a request: a host that ignores identical faces
  // hears nothing back from this line.
  announce();
}

// ── The disc ───────────────────────────────────────────────────────────────

let angle = 0;
let dragging = false;
let lastPointerAngle = 0;
let pendingDelta = 0;
let lastSent = 0;

function applyAngle(next) {
  angle = next;
  els.disc.style.setProperty('--angle', angle.toFixed(2) + 'deg');
  const shown = Math.round(((angle % 360) + 360) % 360);
  els.disc.setAttribute('aria-valuenow', String(shown));
  els.disc.setAttribute('aria-valuetext', shown + ' degrees');
}

function turn(delta) {
  const step = Math.max(TURN_MIN, Math.min(TURN_MAX, Number(delta) || 0));
  if (!step) return;
  applyAngle(angle + step);
}

function pointerAngle(event) {
  const box = els.disc.getBoundingClientRect();
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  return (Math.atan2(event.clientY - cy, event.clientX - cx) * 180) / Math.PI;
}

function endDrag() {
  if (!dragging) return;
  dragging = false;
  delete document.body.dataset.pressed;
  if (pendingDelta) {
    send('turn', { delta: Math.round(pendingDelta * 100) / 100, total: Math.round(angle) });
    pendingDelta = 0;
  }
  send('release');
}

els.disc.addEventListener('pointerdown', (event) => {
  if (event.button !== undefined && event.button !== 0) return;
  dragging = true;
  pendingDelta = 0;
  lastPointerAngle = pointerAngle(event);
  document.body.dataset.pressed = '1';
  try {
    els.disc.setPointerCapture(event.pointerId);
  } catch (e) {
    /* a browser without pointer capture still gets the moves */
  }
  send('press');
  event.preventDefault();
});

els.disc.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  const now = pointerAngle(event);
  let delta = now - lastPointerAngle;
  // Crossing the top of the disc is a 360 jump in radians; the short way round
  // is the way the hand actually went.
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  lastPointerAngle = now;
  pendingDelta += delta;
  applyAngle(angle + delta);

  const stamp = Date.now();
  if (stamp - lastSent >= 50) {
    send('turn', { delta: Math.round(pendingDelta * 100) / 100, total: Math.round(angle) });
    pendingDelta = 0;
    lastSent = stamp;
  }
});

els.disc.addEventListener('pointerup', endDrag);
els.disc.addEventListener('pointercancel', endDrag);

els.disc.addEventListener('keydown', (event) => {
  const step = event.shiftKey ? 90 : 15;
  let delta = 0;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') delta = -step;
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') delta = step;
  if (!delta) return;
  event.preventDefault();
  turn(delta);
  send('turn', { delta, total: Math.round(angle) });
});

// ── Listening to the host ──────────────────────────────────────────────────

window.addEventListener('message', (event) => {
  if (!embedded() || event.source !== window.parent) return;
  // The first host to speak pins the origin; a later one that does not match is
  // not the host, it is a page that found the frame.
  if (hostOrigin && event.origin !== hostOrigin) return;
  const data = event.data;
  if (!data || data.v !== VERSION || typeof data.type !== 'string') return;
  if (!hostOrigin && event.origin && event.origin !== 'null') hostOrigin = event.origin;

  switch (data.type) {
    case 'face':
      setFace(data);
      break;
    case 'turn':
      turn(data.delta);
      break;
    case 'press':
      document.body.dataset.pressed = '1';
      break;
    case 'release':
      delete document.body.dataset.pressed;
      break;
    default:
      break;
  }
});

// ── Opening state ──────────────────────────────────────────────────────────

const params = new URLSearchParams(window.location.search);
if (params.get('name')) state.name = text(params.get('name'), MAX_NAME);
if (params.get('line')) state.line = text(params.get('line'), MAX_LINE);
if (LEDS.has(params.get('led'))) state.led = params.get('led');

applyAngle(0);
render();

if (embedded()) {
  send('ready');
  announce();
} else {
  // Nothing to talk to: say so in the footer rather than pretending.
  els.protocol.textContent = 'STANDALONE · v' + VERSION;
  els.hint.textContent = 'OPEN FROM A BOARD';
}
