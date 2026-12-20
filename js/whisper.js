// Whisper's fixed parts: audio to log-mel spectrogram, and tokens to text.
export const RATE = 16000;
const N = 400, HOP = 160, BINS = 201, MELS = 80;

const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const COS = Float64Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * i) / N));
const SIN = Float64Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N));

const bank = (() => {
  const toMel = (h) => (h < 1000 ? (h * 3) / 200 : 15 + (Math.log(h / 1000) * 27) / Math.log(6.4));
  const toHz = (m) => (m < 15 ? (m * 200) / 3 : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)));
  const top = toMel(RATE / 2);
  const edge = Array.from({ length: MELS + 2 }, (_, i) => toHz((top * i) / (MELS + 1)));
  return Array.from({ length: MELS }, (_, m) => {
    const [a, b, c] = [edge[m], edge[m + 1], edge[m + 2]];
    const start = Math.ceil(a / 40), w = [];
    for (let k = start; k < BINS && k * 40 < c; k++)
      w.push(Math.max(0, Math.min((k * 40 - a) / (b - a), (c - k * 40) / (c - b))) * (2 / (c - a)));
    return { start, w };
  });
})();

// Radix-2 down to length 25, then a plain DFT. Output is interleaved re/im.
function fft(x, off, step, n, out, o) {
  if (n === 25) {
    for (let k = 0; k < n; k++) {
      let re = 0, im = 0;
      for (let t = 0; t < n; t++) {
        const p = (k * t * 16) % N, v = x[off + t * step];
        re += v * COS[p]; im -= v * SIN[p];
      }
      out[o + 2 * k] = re; out[o + 2 * k + 1] = im;
    }
    return;
  }
  const h = n / 2, s = N / n;
  fft(x, off, step * 2, h, out, o);
  fft(x, off + step, step * 2, h, out, o + n);
  for (let k = 0; k < h; k++) {
    const i = o + 2 * k, j = i + n, c = COS[k * s], d = -SIN[k * s];
    const re = c * out[j] - d * out[j + 1], im = c * out[j + 1] + d * out[j];
    out[j] = out[i] - re; out[j + 1] = out[i + 1] - im;
    out[i] += re; out[i + 1] += im;
  }
}

/** Log-mel features for `seconds` of audio, zero-padded if the clip is shorter. */
export function logMel(audio, seconds) {
  const len = Math.round(seconds * RATE), frames = len / HOP;
  const pad = new Float64Array(len + N);
  pad.set(audio.subarray(0, len), N / 2);
  for (let i = 1; i <= N / 2; i++) {
    pad[N / 2 - i] = pad[N / 2 + i];
    pad[N / 2 + len - 1 + i] = pad[N / 2 + len - 1 - i];
  }
  const out = new Float32Array(MELS * frames), win = new Float64Array(N), spec = new Float64Array(2 * N);
  let max = -Infinity;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) win[i] = pad[f * HOP + i] * hann[i];
    fft(win, 0, 1, N, spec, 0);
    for (let m = 0; m < MELS; m++) {
      const { start, w } = bank[m];
      let e = 0;
      for (let k = 0; k < w.length; k++) {
        const b = 2 * (start + k);
        e += w[k] * (spec[b] * spec[b] + spec[b + 1] * spec[b + 1]);
      }
      const v = Math.log10(Math.max(e, 1e-10));
      out[m * frames + f] = v;
      if (v > max) max = v;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i], max - 8) + 4) / 4;
  return { data: out, frames };
}

/** GPT-2 byte-level vocabulary to readable text. */
export function detokenizer(vocab) {
  const words = [];
  for (const [w, i] of Object.entries(vocab)) words[i] = w;
  const bytes = new Map();
  let extra = 256;
  for (let b = 0; b < 256; b++) {
    const plain = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174;
    bytes.set(String.fromCharCode(plain ? b : extra++), b);
  }
  return (ids) => new TextDecoder().decode(
    Uint8Array.from(ids.flatMap((i) => [...(words[i] || '')].map((c) => bytes.get(c)))),
  ).replace(/\uFFFD+$/, '').trim();
}

/** Index of the quietest moment in the last part of a window, to cut long audio at. */
export function quietCut(audio, from, to) {
  const w = RATE / 5;
  let best = to, low = Infinity;
  for (let i = from; i + w <= to; i += w / 4) {
    let e = 0;
    for (let k = 0; k < w; k += 4) e += audio[i + k] ** 2;
    if (e < low) { low = e; best = i + w / 2; }
  }
  return best;
}

/** True when the output has started to repeat itself, a known Whisper failure. */
export function looping(t) {
  for (let n = 2; n <= 16; n++) {
    if (t.length < n * 3) break;
    let same = true;
    for (let i = 1; i <= n * 2 && same; i++) same = t[t.length - i] === t[t.length - i - n];
    if (same) return n;
  }
  return 0;
}
