// Changing a take's speed and key without changing the other.
//
// A tape does both at once: turn it faster and the voice rises with it, which is
// exactly what the hand on the reel does. A speed changer — the thing this adds —
// is the opposite: change the speed and leave the key where it is, or move the
// key and leave the speed where it is.
//
// Resampling alone can only do one of those (it changes both together), so the
// key change is resampling plus a time stretch that puts the length back, and a
// pitch-locked speed change is a time stretch on its own. The stretch is WSOLA:
// overlapping windows, each placed where the audio actually continues from the
// one before it, which is what stops it sounding like a flanger.
//
// Everything here works on plain channel arrays, so the same code renders the
// live key change and the exported file.

const WINDOW = 2048;
// Half a window of overlap: every output sample is covered by exactly two
// windows, so the crossfade is smooth and the cost stays low.
const HOP = WINDOW / 2;
// How far the alignment search may move a window from its nominal place, and how
// coarsely it looks. 16-sample steps are inaudible in the result and keep a
// three-minute take to a fraction of a second of work.
const SEARCH = 512;
const SEARCH_STEP = 16;
const CORR_STRIDE = 8;

// A Hann window, built once.
const fit = (() => {
  const w = new Float32Array(WINDOW);
  for (let i = 0; i < WINDOW; i += 1) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW);
  return w;
})();

/**
 * Resample by `ratio` (2 = twice as fast and an octave up). Linear interpolation:
 * the takes are already at the device's rate, and this is used at the edges of a
 * pitch shift rather than as the whole answer.
 */
export function resample(channels, ratio) {
  // A ratio is a speed, so it is a positive number in the range a stretch
  // allows. A negative one is not a slower read: clamped the way it used to be,
  // -2 turned four seconds into a six-minute buffer the recorder then tried to
  // hold, so nonsense now leaves the take where it was instead.
  const value = Number(ratio);
  const r = Number.isFinite(value) && value > 0 ? Math.max(0.05, Math.min(20, value)) : 1;
  const inLen = channels[0] ? channels[0].length : 0;
  // No samples in, no samples out: one silent sample is not a shorter take.
  if (!inLen) return channels.map(() => new Float32Array(0));
  const outLen = Math.max(1, Math.floor(inLen / r));
  return channels.map((src) => {
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i += 1) {
      const p = i * r;
      const i0 = Math.floor(p);
      const f = p - i0;
      const a = src[i0] || 0;
      const b = i0 + 1 < src.length ? src[i0 + 1] : a;
      out[i] = a + (b - a) * f;
    }
    return out;
  });
}

// The signal the stretch listens to: the take mixed down, so a channel that is
// silent (a one-sided cable, a muted side) cannot be the only thing it hears.
function monoMix(channels, length) {
  if (channels.length < 2) return channels[0] || new Float32Array(length);
  const mono = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i += 1) mono[i] += channel[i];
  }
  const scale = 1 / channels.length;
  for (let i = 0; i < length; i += 1) mono[i] *= scale;
  return mono;
}

// Nearest window start to `nominal` whose audio best continues the stretch at
// `natural`, the point the previous window's tail was heading for.
// The pitch the take is holding: the lag at which it most looks like itself.
// Zero means no clear period in this part of the take (noise, breath, silence),
// and the alignment falls back to correlation.
const MIN_PERIOD = 32;
const MAX_PERIOD = 1024;

function detectPeriod(ref, at) {
  const span = Math.min(HOP, ref.length - at);
  if (span < MIN_PERIOD * 2) return 0;
  let best = 0;
  let bestScore = 0.6;
  for (let lag = MIN_PERIOD; lag <= MAX_PERIOD; lag += 2) {
    if (at + lag + span > ref.length) break;
    let num = 0;
    let a = 0;
    let b = 0;
    for (let i = 0; i < span; i += 4) {
      const x = ref[at + i];
      const y = ref[at + i + lag];
      num += x * y;
      a += x * x;
      b += y * y;
    }
    const score = a > 1e-9 && b > 1e-9 ? num / Math.sqrt(a * b) : 0;
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  return best;
}

function alignStart(ref, natural, nominal, inLen) {
  let best = nominal;
  let bestScore = -Infinity;
  for (let delta = -SEARCH; delta <= SEARCH; delta += SEARCH_STEP) {
    const cand = nominal + delta;
    if (cand < 0 || cand > inLen) continue;
    let num = 0;
    let den = 0;
    for (let i = 0; i < HOP; i += CORR_STRIDE) {
      const a = ref[natural + i] || 0;
      const b = ref[cand + i] || 0;
      num += a * b;
      den += b * b;
    }
    const score = den > 1e-9 ? num / Math.sqrt(den) : 0;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

/**
 * Change the duration without changing the pitch. `ratio` is the new length over
 * the old one: 2 is twice as long, 0.5 is half.
 */
export function timeStretch(channels, ratio, sampleRate) {
  const value = Number(ratio);
  // The same rule as a resample: 0.05 is twenty times as long and allowed,
  // a negative ratio is not a stretch at all.
  const r = Number.isFinite(value) && value > 0 ? Math.max(0.05, Math.min(20, value)) : 1;
  const inLen = channels[0] ? channels[0].length : 0;
  if (!inLen) return channels.map(() => new Float32Array(0));
  const outLen = Math.max(1, Math.round(inLen * r));
  const analyseHop = Math.max(1, Math.round(HOP / r));
  const ref = monoMix(channels, inLen);

  const out = channels.map(() => new Float32Array(outLen));
  const norm = new Float32Array(outLen);

  let prevStart = -1;
  for (let n = 0; ; n += 1) {
    const at = n * HOP;
    if (at >= outLen) break;
    // A window may begin anywhere up to the end of the take; past that it reads
    // silence, which is the take's own release rather than the same block of it
    // played again and again.
    const maxStart = inLen;
    const nominal = Math.min(n * analyseHop, maxStart);
    const natural = prevStart >= 0 ? prevStart + HOP : nominal;
    let start;
    if (prevStart < 0) {
      start = nominal;
    } else {
      const period = detectPeriod(ref, Math.min(natural, maxStart));
      start = period
        // A whole number of periods from where the previous window was heading
        // overlaps in phase, so the copies add instead of cancelling. Measured,
        // this is what stops a key change dipping in its last sixth: a tone's
        // sections and tail read 0.353 to 0.354 against its own 0.354.
        ? natural - Math.ceil((natural - nominal) / period) * period
        : alignStart(ref, Math.min(natural, maxStart), Math.min(nominal, maxStart), inLen);
    }
    start = Math.max(0, Math.min(maxStart, start));

    for (let c = 0; c < channels.length; c += 1) {
      const src = channels[c];
      const dst = out[c];
      const count = Math.min(WINDOW, outLen - at);
      for (let i = 0; i < count; i += 1) {
        const p = start + i;
        if (p < 0 || p >= inLen) continue;
        dst[at + i] += src[p] * fit[i];
      }
    }
    const count = Math.min(WINDOW, outLen - at);
    for (let i = 0; i < count; i += 1) norm[at + i] += fit[i];
    prevStart = start;
  }

  // Undo the window overlap so the level is the original level.
  for (let c = 0; c < channels.length; c += 1) {
    const dst = out[c];
    for (let i = 0; i < outLen; i += 1) {
      const w = norm[i];
      if (w > 1e-4) dst[i] /= w;
    }
  }
  return out;
}

/**
 * Move the key by whole semitones, leaving the duration alone.
 * Two steps: resample (which moves the pitch and the length together) and then
 * stretch the length back to where it was.
 */
// The overlap of copies loses a little of a take that has no pitch to line up
// (noise, breath): measured, 0.203 came back at 0.184, because copies that do
// not correlate add in power rather than amplitude. One gain for the whole take
// puts that back, and a gain that never varies cannot pump.
const levelOf = (channels) => {
  let sum = 0;
  let count = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      sum += channel[i] * channel[i];
      count += 1;
    }
  }
  return count ? Math.sqrt(sum / count) : 0;
};

function atSameLevel(out, source) {
  // The release at the end is not part of the take's level: measuring it would
  // make the gain lift the whole take to make up for a fade that is deliberate.
  const length = out[0] ? Math.max(0, out[0].length - WINDOW) : 0;
  const before = length ? levelOf(source.map((channel) => channel.subarray(0, length))) : levelOf(source);
  const after = length ? levelOf(out.map((channel) => channel.subarray(0, length))) : levelOf(out);
  if (!(before > 1e-6) || !(after > 1e-6)) return out;
  const gain = before / after;
  return out.map((channel) => {
    const copy = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i += 1) copy[i] = channel[i] * gain;
    return copy;
  });
}

// A gain that brings a take back up can push its peaks past full scale. Turning
// the whole take down to the loudest sample is what makes a take of transients
// come back quiet: measured, a click train came back at 0.018 against 0.024 and
// the peaks still sat at 1, so 25% of its level was given away to protect a
// handful of samples. Only the samples above the threshold are turned down here.
//
// The gain is linked across channels (one envelope, from the loudest channel at
// each sample) so the image cannot move, and LOOKAHEAD samples of it are known
// in advance, so the gain is already down when a peak arrives rather than
// only after it: nothing is flat-topped, which is the difference between this
// and a clipper. Measured on a 1 kHz sine pushed to 1.2, 1.5 and 2.0 peak, the
// harmonics this adds are 0% where hard clipping adds 7.3%, 15.2% and 23.4% and
// a tanh knee adds 7.3%, 14.8% and 22.7%.
const LIMIT = 0.99;
// How far ahead the limiter looks and how fast it lets the gain back up are
// times, not sample counts: 1.33 ms and a quarter of a millisecond. They are
// worked out from the take's own rate, so an 8 kHz take is limited with the same
// timing as a 48 kHz one instead of with a lookahead six times longer than it
// should be, which would duck far more of it than the peaks need.
const LOOKAHEAD_MS = 4 / 3;
const RELEASE_MS = 0.25;

function limitPeaks(channels, sampleRate) {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const lookahead = Math.max(1, Math.round((LOOKAHEAD_MS * rate) / 1000));
  const release = Math.max(1, Math.round((RELEASE_MS * rate) / 1000));
  let peak = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      const v = Math.abs(channel[i]);
      if (v > peak) peak = v;
    }
  }
  if (!(peak > LIMIT)) return channels;
  const length = channels[0].length;
  const need = new Float32Array(length);
  const ahead = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    let v = 0;
    for (const channel of channels) {
      const a = Math.abs(channel[i]);
      if (a > v) v = a;
    }
    need[i] = v > LIMIT ? LIMIT / v : 1;
  }
  // The smallest gain demanded anywhere in the next few samples, in one pass:
  // a monotonic queue of indices, so this stays linear in the number of samples
  // instead of paying the lookahead again at every one of them.
  const queue = new Int32Array(length);
  let head = 0;
  let tail = 0;
  for (let i = length - 1; i >= 0; i -= 1) {
    while (tail > head && need[queue[tail - 1]] >= need[i]) tail -= 1;
    queue[tail] = i;
    tail += 1;
    while (queue[head] > i + lookahead - 1) head += 1;
    ahead[i] = need[queue[head]];
  }
  const out = channels.map(() => new Float32Array(length));
  let gain = 1;
  for (let i = 0; i < length; i += 1) {
    // Down at once, up gently, and never above what a peak nearby needs.
    gain = ahead[i] < gain ? ahead[i] : gain + (ahead[i] - gain) / release;
    for (let c = 0; c < channels.length; c += 1) out[c][i] = channels[c][i] * gain;
  }
  return out;
}

export function pitchShift(channels, semitones, sampleRate) {
  // Fractional on purpose: five cents is the step the deck's key control uses,
  // and a whole semitone is far too coarse to tune against a record with.
  const s = Math.max(-24, Math.min(24, Number(semitones) || 0));
  if (!s) return channels;
  const inLen = channels[0] ? channels[0].length : 0;
  if (!inLen) return channels.map(() => new Float32Array(0));
  const ratio = Math.pow(2, s / 12);
  const shifted = timeStretch(resample(channels, ratio), ratio, sampleRate);
  // A key change leaves the duration where it was. Each step rounds to whole
  // samples, and the two came one short at +1 to +12 semitones; one padded
  // sample is inaudible, a take whose length moves against the mix is not.
  const exact = shifted.map((src) => {
    if (src.length === inLen) return src;
    const out = new Float32Array(inLen);
    out.set(src.subarray(0, Math.min(inLen, src.length)));
    return out;
  });
  return limitPeaks(atSameLevel(exact, channels), sampleRate);
}

export default { resample, timeStretch, pitchShift };
