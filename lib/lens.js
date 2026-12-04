// ── The DIFFOPS lens ────────────────────────────────────────────────────────
// What the deck shows behind the DIFFOPS switch: the evidence cards, the pulse
// grid and the takes. Every line here is derived from the session that is
// already on the tape — nothing is invented, nothing is scored.
//
// docs/architecture.md is explicit about the boundary: TRNV displays and
// supports inspection and does not issue a verdict (4.2), PULSE notices and
// surfaces activity but does not interpret it for the operator (4.4), and
// whether a mix is better is "not measured" (8.4). So the cards say what was
// inspected, what held, what changed, what is unresolved and what needs a hand,
// and they say "not measured" where that is the truth.
//
// Pure: no React, no audio, no storage. The deck computes with it; the lens
// draws it.

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const isRemote = (tk) => /^https?:/i.test((tk && tk.uri) || '');
const takeStart = (tk) => Math.max(0, num(tk && tk.start));
const takeLength = (tk) => Math.max(0, num(tk && tk.duration));
// A take covers an instant if the head would be inside it. A zero-length take
// covers nothing: it is a place on the tape, not a sound.
const covers = (tk, at) => takeLength(tk) > 0 && at >= takeStart(tk) && at < takeStart(tk) + takeLength(tk);

export function fmtClock(seconds) {
  const v = Math.max(0, num(seconds));
  const m = Math.floor(v / 60);
  const s = Math.floor(v % 60);
  const tenth = Math.floor((v * 10) % 10);
  return m + ':' + String(s).padStart(2, '0') + '.' + tenth;
}

// One beat at a tempo. The grid and the click count the same beat, so the
// picture and the sound agree.
export function beatSeconds(bpm) {
  return 60 / clamp(num(bpm, 96) || 96, 20, 300);
}

// The take the deck would play on a track: the active one, or the last one laid
// down when nothing has been chosen. The same rule the deck uses.
export function playingTake(track) {
  const takes = (track && track.takes) || [];
  if (!takes.length) return null;
  const active = track.activeTakeId ? takes.find((tk) => tk.id === track.activeTakeId) : null;
  return active || takes[takes.length - 1];
}

// One column is one beat, the newest at the head — the same grid the click
// counts, so the picture and the sound agree. A cell says what that track had
// under the head at that instant: 1 the take the deck would play, less than 1 a
// take it holds but is not playing, 0 nothing.
export function pulseGrid({ tracks = [], pos = 0, bpm = 96, columns = 12 } = {}) {
  const cols = clamp(Math.round(num(columns, 12)) || 12, 4, 32);
  const beat = beatSeconds(bpm);
  const head = Math.max(0, num(pos));
  const rows = [];
  for (let i = 0; i < 4; i += 1) rows.push(new Array(cols).fill(0));
  for (let i = 0; i < 4; i += 1) {
    const tr = tracks[i] || {};
    const takes = tr.takes || [];
    if (!takes.length) continue;
    const playing = playingTake(tr);
    for (let c = 0; c < cols; c += 1) {
      const at = head - (cols - 1 - c) * beat;
      if (at < 0) continue;
      if (playing && covers(playing, at)) rows[i][c] = 1;
      else if (takes.some((tk) => covers(tk, at))) rows[i][c] = 0.45;
    }
  }
  const atHead = [];
  for (let i = 0; i < 4; i += 1) if (rows[i][cols - 1] === 1) atHead.push(i);
  let sounding = 0;
  for (let c = 0; c < cols; c += 1) if (rows.some((row) => row[c] > 0)) sounding += 1;
  return { rows, atHead, sounding, columns: cols, beat };
}

// What a take's own record says about it. A take that cannot resolve is counted,
// not trusted (architecture 8.4): it is listed with the reason, never hidden.
export function takeStatus(tk, { audioChecked = false, takeReady = null, active = false } = {}) {
  if (!tk) return 'EMPTY';
  if (tk.peak === 0) return 'SILENT';
  if (isRemote(tk)) return tk.preview ? 'PREVIEW' : 'REMOTE';
  if (!tk.uri) return 'NO FILE';
  if (audioChecked && typeof takeReady === 'function' && !takeReady(tk)) return 'NO AUDIO';
  return active ? 'ACTIVE' : 'KEPT';
}

export function takeRows({ tracks = [], audioChecked = false, takeReady = null } = {}) {
  const rows = [];
  for (let i = 0; i < 4; i += 1) {
    const tr = tracks[i] || {};
    const takes = tr.takes || [];
    takes.forEach((tk, idx) => {
      const active = tr.activeTakeId ? tk.id === tr.activeTakeId : idx === takes.length - 1;
      const status = takeStatus(tk, { audioChecked, takeReady, active });
      const start = takeStart(tk);
      rows.push({
        key: (tk && tk.id) || i + '-' + idx,
        track: i,
        n: num(tk.n, idx + 1) || idx + 1,
        start,
        duration: takeLength(tk),
        active,
        status,
        flagged: status === 'SILENT' || status === 'NO AUDIO' || status === 'NO FILE' || status === 'PREVIEW',
        span: fmtClock(start) + ' → ' + fmtClock(start + takeLength(tk)),
      });
    });
  }
  return rows;
}

// The cards. One card per question the architecture says a card answers, in the
// order it asks them: which source, what was inspected, what held, what changed,
// what is unresolved, what needs the operator.
export function evidenceCards({
  session = null,
  tracks = [],
  pos = 0,
  mode = 'stop',
  bpm = 96,
  semis = 0,
  speed = 1,
  tempoOn = false,
  loopIn = null,
  loopOut = null,
  audioChecked = false,
  takeReady = null,
  rows: givenRows = null,
} = {}) {
  const rows = givenRows || takeRows({ tracks, audioChecked, takeReady });
  const total = rows.length;
  const head = Math.max(0, num(pos));
  const activeRows = rows.filter((r) => r.active);
  const silent = rows.filter((r) => r.status === 'SILENT');
  const lost = rows.filter((r) => r.status === 'NO AUDIO' || r.status === 'NO FILE');
  const previews = rows.filter((r) => r.status === 'PREVIEW');
  const audible = total - silent.length - lost.length;
  const trackCount = tracks.length || 4;
  const usedTracks = tracks.filter((tr) => ((tr && tr.takes) || []).length > 0).length;
  const span = num(session && session.duration);
  // The take the head is inside, preferring the one the deck would play.
  const under = rows.filter((r) => head >= r.start && head < r.start + r.duration).sort((a, b) => Number(b.active) - Number(a.active))[0] || null;

  const cards = [];

  cards.push({
    key: 'source',
    title: 'SOURCE',
    tone: 'plain',
    rows: [
      { text: String((session && session.name) || 'UNTITLED').toUpperCase().slice(0, 28) },
      { text: trackCount + ' TRACKS · ' + usedTracks + ' IN USE · ' + total + ' TAKES' },
      { text: 'SPAN ' + fmtClock(0) + ' → ' + fmtClock(span) },
    ],
  });

  cards.push({
    key: 'inspected',
    title: 'INSPECTED',
    tone: 'plain',
    rows: [
      { text: String(mode || 'stop').toUpperCase() + ' · HEAD ' + fmtClock(head) },
      {
        text: under ? 'TRK 0' + (under.track + 1) + ' · TAKE ' + under.n + ' UNDER THE HEAD' : 'NOTHING UNDER THE HEAD',
      },
    ],
  });

  cards.push({
    key: 'held',
    title: 'HELD',
    tone: lost.length ? 'warn' : 'plain',
    rows: [
      { text: audioChecked ? audible + ' OF ' + total + ' TAKES RESOLVE TO AUDIO' : 'TAKE AUDIO NOT READ YET' },
      { text: activeRows.length + ' ACTIVE · ' + Math.max(0, total - activeRows.length) + ' KEPT BUT NOT PLAYING' },
    ],
  });

  cards.push({
    key: 'changed',
    title: 'CHANGED',
    tone: 'plain',
    rows: [
      {
        text:
          'SPEED ' + Math.round(num(speed, 1) * 100) + '% · KEY ' +
          (num(semis) > 0 ? '+' : '') + num(semis).toFixed(2) + ' ST',
      },
      { text: 'TEMPO ' + (Math.round(num(bpm, 96)) || 96) + ' BPM' + (tempoOn ? ' · TAPE FOLLOWS' : ' · TAPE AT ITS OWN') },
      {
        text:
          loopIn != null && loopOut != null
            ? 'LOOP ' + fmtClock(loopIn) + ' → ' + fmtClock(loopOut)
            : loopIn != null
              ? 'LOOP IN ' + fmtClock(loopIn) + ' · NO OUT'
              : 'NO LOOP',
      },
      { text: 'DIFFERENCE MEASURED · MEANING NOT', tone: 'quiet' },
    ],
  });

  const unresolved = [];
  if (silent.length) unresolved.push({ text: silent.length + ' SILENT · THE MIC HEARD NOTHING', tone: 'warn' });
  if (lost.length) unresolved.push({ text: lost.length + ' WITH NO AUDIO TO PLAY', tone: 'hot' });
  if (previews.length) unresolved.push({ text: previews.length + ' PREVIEW TAKES · NOT PUBLISHABLE', tone: 'warn' });
  cards.push({
    key: 'unresolved',
    title: 'UNRESOLVED',
    tone: unresolved.length ? 'warn' : 'plain',
    rows: unresolved.length ? unresolved : [{ text: 'NOTHING UNRESOLVED', tone: 'quiet' }],
  });

  const needs = [];
  if (!total) needs.push({ text: 'ARM A TRACK AND REC', tone: 'hot' });
  if (loopIn != null && loopOut == null) needs.push({ text: 'LOOP IN HAS NO OUT', tone: 'warn' });
  if (!audioChecked) needs.push({ text: 'TAKE AUDIO NOT READ YET', tone: 'quiet' });
  if (previews.length) needs.push({ text: 'PREVIEWS STAY OFF THE PRINT', tone: 'warn' });
  cards.push({
    key: 'operator',
    title: 'OPERATOR',
    tone: needs.length ? 'hot' : 'plain',
    rows: needs.length ? needs : [{ text: 'NOTHING NEEDS A HAND', tone: 'quiet' }],
  });

  return cards;
}

export const LENS_TABS = ['cards', 'pulse', 'takes'];
