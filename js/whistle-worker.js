// Speech to text with Cactus Whistle: small, quick, seven European languages.
import createNeedle from '../vendor/whistle/needle.js';
import { serve } from './rpc.js';
import { readFile } from './files.js';
import { RATE, quietCut } from './whisper.js';

let m;
const OUT = 65536;
const fail = () => {
  const p = m._needle_last_error();
  return new Error(new TextDecoder().decode(m.HEAPU8.slice(p, m.HEAPU8.indexOf(0, p))) || 'The voice engine failed');
};
function put(bytes) {
  const p = m._malloc(bytes.length);
  if (!p) throw new Error('Out of memory');
  m.HEAPU8.set(bytes, p);
  return p;
}

async function load(model) {
  m = await createNeedle({ wasmBinary: await readFile(model.files.engine) });
  const bytes = new Uint8Array(await readFile(model.files.model));
  // The engine keeps reading from this buffer, so it is never freed.
  if (m._needle_load(put(bytes), BigInt(bytes.length)) < 0) throw fail();
}

function clip(audio, lang) {
  const pcm = put(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength));
  const code = put(new TextEncoder().encode(`${lang}\0`)), out = m._malloc(OUT);
  try {
    if (m._needle_transcribe(pcm, audio.length, code, 0, 0, out, OUT) < 0) throw fail();
    return JSON.parse(new TextDecoder().decode(m.HEAPU8.slice(out, m.HEAPU8.indexOf(0, out)))).text.trim();
  } finally {
    for (const p of [pcm, code, out]) m._free(p);
  }
}

function transcribe(audio, lang) {
  const parts = [];
  for (let at = 0; at < audio.length;) {
    const end = audio.length - at <= 28 * RATE ? audio.length : Math.round(quietCut(audio, at + 18 * RATE, at + 28 * RATE));
    if (end - at > 0.3 * RATE) parts.push(clip(audio.slice(at, end), lang));
    at = end;
  }
  return parts.filter(Boolean).join(' ');
}

serve({ load, transcribe, cancel() {} });
