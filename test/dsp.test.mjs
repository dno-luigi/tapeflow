// The speed changer, run without a browser.
//
// lib/audio/dsp.js is the claim the deck's key and speed controls make: a tape
// changes both together, a resample does the same, and the stretch is what
// changes one without the other. Nothing here reads a microphone or a file — the
// claims are measured on a tone and a click train, so a regression is a number
// rather than a listen.
//
// The one thing this file does NOT test is quality, because there is no
// instrument for it: the tree has no FFT, no spectrum and no null test. So the
// riskiest thing a stretch can be asked here is "the level and the pitch are
// still where they were", which is a measurement, not a verdict.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resample, timeStretch, pitchShift } from '../lib/audio/dsp.js';

const SR = 8000;
// Two seconds. A stretch works in windows of 2048 samples, so a take shorter
// than a few of them cannot reach its own end; the tones here are long enough
// to be a take rather than a corner case.
const N = 16000;

const tone = (hz = 220, n = N) => {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
};
// Zero crossings a second is the pitch, measured: a stretch must leave it where
// it was, a resample must move it by the ratio.
const crossings = (x) => {
  let n = 0;
  for (let i = 1; i < x.length; i += 1) if (x[i - 1] < 0 !== x[i] < 0) n += 1;
  return Math.round(n / (x.length / SR));
};
const level = (x, from = 0, to = x.length) => {
  let sum = 0;
  let n = 0;
  for (let i = from; i < to; i += 1) {
    sum += x[i] * x[i];
    n += 1;
  }
  return Math.sqrt(sum / Math.max(1, n));
};
const round3 = (v) => Math.round(v * 1000) / 1000;
const peak = (x) => {
  let top = 0;
  for (let i = 0; i < x.length; i += 1) top = Math.max(top, Math.abs(x[i]));
  return top;
};
// Cutting a take into sections is how a level that pumps is measured, while a
// single number for the whole take cannot see it.
const sections = (x, n) => Array.from({ length: n }, (_, i) => {
  const step = Math.floor(x.length / n);
  return x.subarray(i * step, i * step + step);
});
// The last window of a stretch is a release, not part of the take: the level is
// measured over the body, before it.
const body = (x) => x.subarray(0, Math.max(0, x.length - 2048));
// How much the end of a take repeats itself at the synthesis hop. A frozen
// window plays the same block again and again, which reads near 1; a release
// does not.
const selfSim = (x, lag, span = 8192) => {
  const from = Math.max(0, x.length - span);
  let num = 0;
  let a = 0;
  let b = 0;
  for (let i = from; i + lag < x.length; i += 1) {
    num += x[i] * x[i + lag];
    a += x[i] * x[i];
    b += x[i + lag] * x[i + lag];
  }
  return a > 1e-12 && b > 1e-12 ? num / Math.sqrt(a * b) : 0;
};

test('a stretch of 2 is twice as long, and a stretch of a half is half', () => {
  assert.equal(timeStretch([tone()], 2)[0].length, N * 2);
  assert.equal(timeStretch([tone()], 0.5)[0].length, N / 2);
  assert.equal(timeStretch([tone()], 1)[0].length, N);
});

test('a stretch moves the length and leaves the pitch', () => {
  const out = timeStretch([tone()], 2)[0];
  assert.equal(out.length, N * 2);
  // 220 Hz is 440 crossings a second, stretched or not. The release at the end
  // is not part of the take, so the pitch is read over the body.
  const rate = crossings(body(out));
  assert.ok(Math.abs(rate - 440) <= 4, 'pitch moved: ' + rate);
});

test('a resample moves the pitch and the length together', () => {
  const out = resample([tone()], 2)[0];
  assert.equal(out.length, N / 2);
  // Twice as fast is an octave up: 440 Hz is 880 crossings a second.
  assert.ok(Math.abs(crossings(out) - 880) <= 8, 'pitch did not follow the speed: ' + crossings(out));
});

test('the key moves by the semitones and the length stays exactly where it was', () => {
  const up = pitchShift([tone()], 12)[0];
  assert.equal(up.length, N, 'an octave up changed the length');
  const rate = crossings(body(up));
  assert.ok(Math.abs(rate - 880) <= 8, 'an octave up did not double the pitch: ' + rate);
  // The drift was here: +1 to +12 came back one sample short.
  for (const semis of [1, 3, 5, 7, 12, -12]) {
    assert.equal(pitchShift([tone()], semis)[0].length, N, 'pitch ' + semis + ' changed the length');
  }
  // No key change is the take itself, not a copy of it.
  const unchanged = [tone()];
  assert.equal(pitchShift(unchanged, 0), unchanged);
});

test('the level comes back within a tenth, and the ends are where it is loosest', () => {
  const before = level(tone());
  const stretched = level(timeStretch([tone()], 1.5)[0]);
  // Measured: 2.5% over the whole take, 2.6% over the first 800 samples and
  // 7.5% over the last 800 — the ends are covered by one window and its own
  // taper, so a tenth is the honest bound rather than "unchanged".
  assert.ok(Math.abs(stretched - before) / before < 0.05, 'stretch level moved: ' + round3(stretched) + ' from ' + round3(before));
  const out = timeStretch([tone()], 2)[0];
  assert.ok(Math.abs(level(out, 0, 800) - before) / before < 0.1, 'the head faded past a tenth');
  assert.ok(Math.abs(level(body(out)) - before) / before < 0.1, 'the body faded past a tenth');
  // The end is a release now, so it is quiet on purpose rather than repeated.
  assert.ok(level(out, out.length - 64) < before * 0.2, 'the take did not release at its end');
});

test('a key change comes back at the level it went in at, section by section', () => {
  const before = level(tone());
  // Measured before the fix: +12 was 15% quieter over the whole take, and its
  // sections moved between 0.26 and 0.42 of 0.35, which one gain for the whole
  // take left at 0.26 to 0.42.
  for (const semis of [1, 5, 12, -1, -12]) {
    const out = pitchShift([tone()], semis)[0];
    const after = level(body(out));
    assert.ok(Math.abs(after - before) / before < 0.02, 'key ' + semis + ' level moved: ' + round3(after) + ' from ' + round3(before));
  }
  // Measured now: the sections of an octave up move 0.352 to 0.354 of 0.354,
  // because the windows sit on the take's own periods. The bound is a
  // twentieth, so a stretch that dips in its last sixth (0.26 before) fails.
  const out = pitchShift([tone()], 12)[0];
  const parts = sections(body(out), 20);
  parts.forEach((part, i) => {
    const after = level(part);
    assert.ok(Math.abs(after - before) / before < 0.05, 'section ' + i + ' is ' + round3(after) + ' against ' + round3(before));
  });
  // Silence has no level to match, and must not be raised.
  assert.equal(level(pitchShift([new Float32Array(400)], 12)[0]), 0);
});

test('the level follows a take that changes its level', () => {
  // The first half is loud, the second quiet: one gain for the whole take made
  // the quiet half 0.125 against 0.106, 18% too loud, because it only knew the
  // take's level as a whole. Measured now: 0.115 against 0.106, a tenth, since
  // the step itself is smeared by the overlap.
  const take = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    take[i] = (i < N / 2 ? 0.5 : 0.15) * Math.sin((2 * Math.PI * 220 * i) / SR);
  }
  const out = pitchShift([take], 12)[0];
  const halves = [out.subarray(0, N / 2), body(out).subarray(N / 2)];
  const source = [take.subarray(0, N / 2), take.subarray(N / 2, N)];
  halves.forEach((half, i) => {
    const before = level(source[i]);
    const after = level(half);
    assert.ok(Math.abs(after - before) / before < 0.1, 'half ' + i + ' is ' + round3(after) + ' against ' + round3(before));
  });
});

test('the end of a take is released instead of a block played again', () => {
  // A noise take has no pitch to line the windows up with, which is the case
  // where the last windows used to freeze at the end of the take and play the
  // same block again: measured, the end read 0.39 against itself at the hop
  // before the release, and 0.015 after it.
  const noise = new Float32Array(N);
  let seed = 11;
  for (let i = 0; i < N; i += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    noise[i] = 0.35 * ((seed / 2147483648) * 2 - 1);
  }
  const out = pitchShift([noise], 12)[0];
  assert.ok(Math.abs(selfSim(out, 1024)) < 0.2, 'the end repeats itself at the hop: ' + round3(selfSim(out, 1024)));
  assert.ok(selfSim(out, 2048) < 0.2, 'the end repeats itself two hops out');
});

test('a music-like take keeps its level: chords, noise and transients', () => {
  // Chords with a little noise and a strum every quarter second, which is the
  // material the module actually sees: a take with both tonal and broadband
  // content, and transients that no gain envelope or period can follow.
  const music = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    const t = i / SR;
    music[i] = 0.14 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 330 * t));
    music[i] += 0.02 * (Math.sin(i * 0.7) * Math.cos(i * 0.13));
  }
  for (let hit = 0; hit < 8; hit += 1) {
    const at = hit * 2000 + 400;
    for (let k = 0; k < 1200 && at + k < N; k += 1) {
      music[at + k] += 0.35 * Math.exp(-k / 250) * (0.6 * (Math.sin((at + k) * 0.31) * Math.cos(k * 0.7)) + 0.4 * Math.sin((2 * Math.PI * 330 * k) / SR));
    }
  }
  const before = level(body(music));
  for (const semis of [12, 5, -12]) {
    const out = pitchShift([music], semis)[0];
    const after = level(body(out));
    assert.ok(Math.abs(after - before) / before < 0.05, 'music at ' + semis + ' is ' + round3(after) + ' against ' + round3(before));
    const parts = sections(body(out), 10);
    parts.forEach((part, i) => {
      const v = level(part);
      assert.ok(Math.abs(v - before) / before < 0.2, 'music at ' + semis + ' section ' + i + ' is ' + round3(v));
    });
  }
});

test('a take that already peaks at full scale does not clip and keeps its level', () => {
  // Measured: a take that peaks at 0.999 comes back at 0.99, and its level is
  // 0.9% lower (0.700 against 0.706). Scaling the whole take down to its peak,
  // which is what the level stage used to do, gave up 7.6% instead.
  const hot = new Float32Array(N);
  for (let i = 0; i < N; i += 1) hot[i] = 0.999 * Math.sin((2 * Math.PI * 220 * i) / SR);
  for (const semis of [1, 5, 12, -12]) {
    const out = pitchShift([hot], semis)[0];
    assert.ok(peak(out) <= 1 + 1e-6, 'key ' + semis + ' peaked at ' + round3(peak(out)));
    assert.ok(Math.abs(level(body(out)) - level(body(hot))) / level(body(hot)) < 0.02, 'key ' + semis + ' lost its level: ' + round3(level(body(out))));
    // Nothing is flat-topped: only the samples nearest each peak are turned down.
    let flat = 0;
    for (let i = 0; i < out.length; i += 1) if (Math.abs(out[i]) >= 0.989) flat += 1;
    assert.ok(flat / out.length < 0.1, 'key ' + semis + ' has ' + flat + ' samples pinned at the limit');
  }
});

test('a take of transients keeps its level when its peaks have to come down', () => {
  // A click train is the material the whole-take cap failed: its level lives in
  // the tails while its full-scale impulses set the peak, so scaling the take to
  // the peak threw away 26% of it at +12 and left the peaks at full scale
  // anyway. Measured here: level within 2%, peak at 0.99, five samples at the
  // limit out of 16000.
  const clicks = new Float32Array(N);
  let seed = 5;
  for (let at = 0; at < N; at += 3000) {
    for (let k = 0; k < 1200 && at + k < N; k += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const tail = (seed / 2147483648) * 2 - 1;
      clicks[at + k] = (k === 0 ? 1 : 0.35 * tail) * Math.exp(-k / 400);
    }
  }
  const before = level(body(clicks));
  for (const semis of [12, 5, -12]) {
    const out = pitchShift([clicks], semis)[0];
    assert.ok(peak(out) <= 1 + 1e-6, 'key ' + semis + ' peaked at ' + round3(peak(out)));
    const after = level(body(out));
    assert.ok(Math.abs(after - before) / before < 0.02, 'clicks at ' + semis + ' came back at ' + round3(after) + ' from ' + round3(before));
  }
});

test('the limiter works in milliseconds, not in samples of an assumed rate', () => {
  // The lookahead and the release are times: 1.33 ms and a quarter of a
  // millisecond. A take at 8 kHz gets 11 samples of lookahead, not the 64 an
  // assumed 48 kHz would give it, which would duck six times as long. Measured
  // on this click take at +2 semitones: 95% of the level back with the take's
  // own rate, 94% with 48 kHz's timing, 76% under the whole-take cap.
  const clicks = new Float32Array(N);
  let seed = 11;
  for (let at = 0; at < N; at += SR / 4) {
    for (let k = 0; k < SR * 0.08 && at + k < N; k += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const tail = (seed / 2147483648) * 2 - 1;
      clicks[at + k] = (k === 0 ? 1 : 0.3 * tail) * Math.exp(-k / (SR * 0.008));
    }
  }
  const before = level(body(clicks));
  const atRate = pitchShift([clicks], 2, SR)[0];
  const at48 = pitchShift([clicks], 2, 48000)[0];
  assert.ok(peak(atRate) <= 1 + 1e-6, 'peaked at ' + round3(peak(atRate)));
  assert.ok(level(body(atRate)) / before > 0.9, 'came back at ' + round3(level(body(atRate))) + ' from ' + round3(before));
  // The right timing is never the worse one.
  assert.ok(level(body(atRate)) >= level(body(at48)) - before * 0.02, 'the 48 kHz timing did better: ' + round3(level(body(at48))));
});

test('silence stays silence, and nothing in is nothing out', () => {
  const silent = timeStretch([new Float32Array(400)], 2)[0];
  assert.equal(silent.length, 800);
  assert.equal(level(silent), 0);
  for (const fn of [timeStretch, resample]) {
    assert.deepEqual(fn([new Float32Array(0)], 2).map((c) => c.length), [0]);
    assert.deepEqual(fn([], 2), []);
  }
  assert.equal(pitchShift([new Float32Array(0)], 12)[0].length, 0);
});

test('a ratio that is not a speed leaves the take where it was', () => {
  // -2 used to read as 0.01 and hand back a 100x buffer (400 000 samples).
  const negative = resample([tone()], -2)[0];
  assert.equal(negative.length, N);
  assert.equal(resample([tone()], 0)[0].length, N);
  assert.equal(resample([tone()], NaN)[0].length, N);
  // 0.05 is a real stretch and stays allowed; nonsense is not clamped to it.
  assert.equal(timeStretch([tone()], -2)[0].length, N);
  // A huge ratio is still bounded by the range the stretch allows.
  assert.equal(resample([tone()], 100)[0].length, Math.floor(N / 20));
});

test('the same take renders the same samples, and the input is not touched', () => {
  const source = tone();
  const copy = Float32Array.from(source);
  const a = timeStretch([source], 1.37)[0];
  const b = timeStretch([source], 1.37)[0];
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.deepEqual(Array.from(source), Array.from(copy), 'the input was rewritten');
});

test('a take whose left channel is silent is still stretched on its right', () => {
  // A one-sided cable or a muted side leaves channels[0] empty. Reading only
  // that channel finds no pitch and no alignment, so the windows land wherever
  // the clock says: measured, the right side swung 0.305 to 0.457 section by
  // section at +5 semitones and its end was not released (0.194 in the last
  // 256 samples). Mixed down, the same take stays at 0.353 to 0.354.
  const left = new Float32Array(N);
  const right = tone(220);
  const before = level(body(right));
  for (const semis of [12, 5, -12]) {
    const out = pitchShift([left, right], semis);
    assert.equal(out.length, 2);
    assert.equal(peak(out[0]), 0, 'the silent side picked up audio at ' + semis);
    const after = level(body(out[1]));
    assert.ok(Math.abs(after - before) / before < 0.02, 'the right side came back at ' + round3(after) + ' from ' + round3(before));
    sections(body(out[1]), 10).forEach((part, i) => {
      const v = level(part);
      assert.ok(Math.abs(v - before) / before < 0.05, 'right side section ' + i + ' at ' + semis + ' is ' + round3(v));
    });
    if (semis > 0) {
      // Upwards the analysis runs out before the output does, so the end is a
      // release; downwards the take's own tail is still there to the end.
      assert.ok(level(out[1], out[1].length - 64) < before * 0.2, 'the end was not released at ' + semis);
    }
  }
  const stretched = timeStretch([left, tone(220)], 2);
  assert.ok(Math.abs(level(body(stretched[1])) - before) / before < 0.02, 'a silent side threw the stretch level off');
  assert.equal(peak(stretched[0]), 0);
});

test('two channels stay two channels of the same length', () => {
  const left = tone(220);
  const right = tone(330);
  const out = timeStretch([left, right], 2);
  assert.equal(out.length, 2);
  assert.equal(out[0].length, out[1].length);
  // Each side keeps its own pitch: a stretch must not fold the two together.
  const rate = crossings(body(out[1]));
  assert.ok(Math.abs(rate - 660) <= 12, 'the right side lost its pitch: ' + rate);
});
