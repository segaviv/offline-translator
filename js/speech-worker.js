import { serve } from './rpc.js';
import { readFile } from './files.js';
import { ort, setup, session } from './ort.js';
import { RATE, logMel, detokenizer, quietCut, looping } from './whisper.js';

const SOT = 50258, TRANSCRIBE = 50359, NO_TIMES = 50363, EOT = 50257;
let enc, dec, text, model, stopped = 0, latest = 0;

async function load(m, runtime, threads) {
  model = m;
  await setup(runtime, threads);
  text = detokenizer(JSON.parse(new TextDecoder().decode(await readFile(m.files.vocab))));
  enc = await session(m.files.encoder);
  dec = await session(m.files.decoder);
}

async function encode(audio, seconds) {
  const { data, frames } = logMel(audio, seconds);
  const out = await enc.run({ input_features: new ort.Tensor('float32', data, [1, 80, frames]) });
  return out.last_hidden_state;
}

async function decode(hidden, lang, maxTokens, onToken, job = Infinity) {
  const past = {};
  for (const name of dec.inputNames)
    if (name.startsWith('past')) past[name] = new ort.Tensor('float32', new Float32Array(0), [1, model.heads, 0, 64]);
  const suppressed = model.suppress, out = [];
  let ids = [SOT, lang, TRANSCRIBE, NO_TIMES], cached = false;
  while (out.length < maxTokens) {
    if (out.length % 4 === 3) await new Promise((r) => setTimeout(r)); // lets a cancel arrive
    if (stopped >= job) return out;
    const res = await dec.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      encoder_hidden_states: hidden,
      use_cache_branch: new ort.Tensor('bool', [cached], [1]),
      ...past,
    });
    for (const name in past)
      if (!cached || name.includes('decoder')) past[name] = res[name.replace('past_key_values', 'present')];
    const size = res.logits.dims[2], logits = res.logits.data.subarray(-size);
    for (const s of suppressed) logits[s] = -Infinity;
    if (!out.length) logits[220] = logits[EOT] = -Infinity;
    let best = 0;
    for (let i = 1; i <= EOT; i++) if (logits[i] > logits[best]) best = i;
    if (best === EOT) break;
    out.push(best);
    const n = looping(out);
    if (n) { out.splice(-2 * n); break; }
    onToken?.(out);
    ids = [best]; cached = true;
  }
  return out;
}

async function transcribe(audio, lang) {
  const parts = [], job = ++latest;
  for (let at = 0; at < audio.length && stopped < job;) {
    const left = audio.length - at;
    const end = left <= 28 * RATE ? audio.length : Math.round(quietCut(audio, at + 18 * RATE, at + 28 * RATE));
    const clip = audio.subarray(at, end), secs = clip.length / RATE;
    at = end;
    if (secs < 0.3) continue;
    // Whisper was trained on 30 s windows. Going as low as 10 s keeps its accuracy
    // and is several times faster; below that it starts to repeat itself.
    const window = Math.min(30, Math.max(10, Math.ceil(secs) + 2));
    const hidden = await encode(clip, window);
    const ids = await decode(hidden, lang, Math.ceil(20 + secs * 12), (t) =>
      self.postMessage({ event: 'partial', text: [...parts, text(t)].join(' ') }), job);
    parts.push(text(ids));
  }
  return parts.join(' ').trim();
}

/** Seconds for a fixed workload, used to choose a thread count. */
async function benchmark() {
  const noise = Float32Array.from({ length: RATE * 3 }, (_, i) => Math.sin(i / 9) * 0.1);
  await encode(noise, 10);
  const t = performance.now();
  await decode(await encode(noise, 10), SOT + 1, 12);
  return (performance.now() - t) / 1000;
}

/** Gives up on everything asked for so far. */
function cancel() { stopped = latest; }

serve({ load, transcribe, cancel, benchmark });
