import { client } from './rpc.js';
import { download, hasFiles, prune, remove, ROOT } from './files.js';
import { translator, guess, calmCaps } from './translate.js';
import { record } from './recorder.js';

const $ = (id) => document.getElementById(id);
const catalog = await (await fetch(new URL('models/catalog.json', ROOT))).json();
const langs = catalog.languages;

// ---------- Settings ----------
const defaults = {
  from: 'en', to: 'es', voice: 'whistle', ocr: 'small', speak: true,
  threads: Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) >> 1)), tuned: false,
};
let saved = {};
try { saved = JSON.parse(localStorage.getItem('ot-settings')) || {}; } catch { /* first run */ }
const S = { ...defaults, ...saved };
if (!langs[S.from] || !langs[S.to] || S.from === S.to) Object.assign(S, { from: 'en', to: 'es' });
if (!catalog.speech[S.voice]) S.voice = defaults.voice;
if (!catalog.ocr[S.ocr]) S.ocr = defaults.ocr;
const save = () => { try { localStorage.setItem('ot-settings', JSON.stringify(S)); } catch { /* private mode */ } };

let toastTimer;
function toast(msg, action, run) {
  const t = $('toast');
  t.textContent = msg;
  if (action) {
    const b = Object.assign(document.createElement('button'), { textContent: action });
    b.onclick = run;
    t.append(b);
  }
  // A modal dialog covers the page, so the message has to live inside it.
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(t);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), action ? 12000 : 4000);
}

// ---------- Packs ----------
/** Whistle is quick but knows seven languages; Whisper covers the rest. */
const whistles = (l) => catalog.speech.whistle.languages.includes(l);
const wanted = (l) => (S.voice === 'whistle' && whistles(l) ? 'whistle' : 'base');
const engineFiles = (name) => [...(name === 'base' ? [catalog.runtime] : []), ...Object.values(catalog.speech[name].files)];
/** The engine to use for a language: the wanted one, or whichever is on the phone. */
const usable = (l) => [wanted(l), 'base', 'whistle'].find((n) => have[`engine:${n}`] && (n === 'base' || whistles(l)));
const packs = {
  voice: { name: () => 'Voice', about: () => 'Speak instead of typing', files: () => [S.from, S.to].flatMap((l) => engineFiles(wanted(l))) },
  photo: { name: () => 'Photos', about: () => 'Signs, menus and notices', files: () => [catalog.runtime, ...Object.values(catalog.ocr[S.ocr])] },
};
for (const [code, l] of Object.entries(langs)) {
  if (code === 'en') continue; // every other language is paired with English
  packs[code] = {
    name: () => l.name,
    about: () => `${l.native} · ${l.photo.length ? 'text, voice and photos' : 'text and voice, no photos'}`,
    files: () => [catalog.translation.engine, ...[`en-${code}`, `${code}-en`].flatMap((p) => Object.values(catalog.translation.pairs[p]))],
  };
}
const isLanguage = (k) => k in langs;
/** What the main sheet lists: the languages in use, then voice and photos. */
const essentials = () => [...[S.from, S.to].filter((l) => l !== 'en').sort(), 'voice', 'photo'];
const setStatus = (t) => document.querySelectorAll('.dl-status').forEach((e) => { e.textContent = t; });
const unique = (files) => [...new Map(files.map((f) => [f.path, f])).values()];
const size = (files) => unique(files).reduce((s, f) => s + f.size, 0);
const MB = (n) => `${Math.max(1, Math.round(n / 1e6))} MB`;
const have = {};
let downloading = null, progress = null; // progress: { pack, bar }

async function checkPacks() {
  await Promise.all(Object.entries(packs).map(async ([k, p]) => { have[k] = await hasFiles(p.files()); }));
  for (const n of ['base', 'whistle']) have[`engine:${n}`] = await hasFiles(engineFiles(n));
  have.text = [S.from, S.to].every((l) => l === 'en' || have[l]);
  fillLanguages();
  $('photo-btn').classList.toggle('off', !have.photo);
  for (const b of mics) b.el.classList.toggle('off', !usable(b.lang));
}

async function missing(files) {
  const flags = await Promise.all(files.map((f) => hasFiles([f])));
  return files.filter((_, i) => !flags[i]);
}

async function drawPacks() {
  await checkPacks();
  const list = essentials(), all = list.every((k) => have[k]), first = !have.text;
  $('settings-title').textContent = first ? 'Get ready for offline' : 'Settings';
  $('settings-intro').textContent = first
    ? 'Download once, then translate anywhere without a connection. Wi-Fi is a good idea.' : '';
  $('settings-intro').hidden = !first;
  $('options').hidden = first;
  const row = (k, manage) => {
    const p = packs[k], li = document.createElement('li');
    li.innerHTML = '<div><b></b><span></span></div>';
    li.querySelector('b').textContent = p.name();
    li.querySelector('span').textContent = p.about();
    const removable = manage && have[k], mine = progress?.pack === k;
    const end = document.createElement(have[k] && !manage ? 'span' : 'button');
    end.textContent = mine ? 'Stop' : removable ? 'Remove' : have[k] ? 'Ready offline' : MB(size(p.files().filter((f) => !have.engine || f !== catalog.translation.engine)));
    if (end.tagName === 'BUTTON') {
      end.className = 'chip';
      end.setAttribute('aria-label', mine ? `Stop downloading ${p.name()}` : removable ? `Remove ${p.name()}` : `Download ${p.name()}, ${end.textContent}`);
      end.disabled = !!downloading && !mine;
      end.onclick = () => (mine ? downloading.abort() : removable ? removeLanguage(k) : get([k]));
    }
    li.append(end);
    if (mine) li.append(manage === $('languages').open ? progress.bar : '');
    return li;
  };
  const left = size(await missing(unique(list.flatMap((k) => packs[k].files()))));
  have.engine = await hasFiles([catalog.translation.engine]);
  $('packs').replaceChildren(...list.map((k) => row(k, false)));
  $('lang-list').replaceChildren(...Object.keys(packs).filter(isLanguage)
    .sort((a, b) => !!have[b] - !!have[a] || packs[a].name().localeCompare(packs[b].name())).map((k) => row(k, true)));
  $('get-all').hidden = all;
  $('get-all').textContent = downloading ? 'Stop downloading' : `Download everything (${MB(left)})`;
}

async function removeLanguage(k) {
  if (downloading) return;
  const l = langs[k].name;
  if (!confirm(`Remove ${l} from this phone? You can download it again when online.`)) return;
  await remove(packs[k].files().filter((f) => f !== catalog.translation.engine));
  if (S.from === k || S.to === k) {
    await checkPacks();
    const other = Object.keys(packs).find((c) => isLanguage(c) && have[c]) || 'es';
    Object.assign(S, { from: 'en', to: other });
    $('input').value = ''; translate.clear();
    drawLanguages();
  }
  await drawPacks();
  setStatus(`${l} removed.`);
}

async function get(keys) {
  if (downloading) return;
  downloading = new AbortController();
  navigator.storage?.persist?.();
  let lock;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  let problem = '';
  try {
    for (const k of keys) {
      if (have[k]) continue;
      const bar = document.createElement('progress');
      bar.setAttribute('aria-label', `${packs[k].name()} download`);
      progress = { pack: k, bar };
      await drawPacks();
      await download(packs[k].files(), (d, t) => {
        bar.max = t; bar.value = d;
        setStatus(`${packs[k].name()}: ${MB(d)} of ${MB(t)}`);
      }, downloading.signal);
      await checkPacks();
    }
  } catch (e) {
    console.error(e);
    problem = downloading.signal.aborted ? 'Stopped. Finished files are kept.'
      : e.name === 'QuotaExceededError' ? 'Not enough free space on this phone.'
      : navigator.onLine ? `${e.message}. Try again; finished files are kept.` : 'You are offline. Connect once to finish the download.';
  }
  downloading = progress = null;
  await drawPacks();
  if (!problem && have['engine:base'] && !S.tuned) await tune();
  lock?.release();
  const added = keys.filter(isLanguage).map((k) => langs[k].name);
  setStatus(problem || (essentials().every((k) => have[k]) && !added.length || keys.length > 1 ? 'All set. This app now works without a connection.'
    : added.length ? `${added.join(', ')} is ready to use offline.` : ''));
  if (have.text) translate();
}

// ---------- Translation ----------
const run = translator(catalog);
let typed = 0;
async function translate() {
  const text = $('input').value, id = ++typed;
  fit();
  if (!text.trim()) { $('output').textContent = ''; $('output').classList.remove('busy'); return ''; }
  if (!have.text) return openSettings();
  $('output').classList.add('busy');
  try {
    const [out] = await run([text], S.from, S.to);
    if (id !== typed) return null;
    $('output').textContent = out;
    fit();
    return out;
  } catch (e) {
    console.error(e);
    if (id === typed) toast(`Could not translate: ${e.message}`);
    return '';
  } finally {
    if (id === typed) { $('output').classList.remove('busy'); buttons(); }
  }
}
translate.clear = () => { typed++; $('output').textContent = ''; $('output').classList.remove('busy'); fit(); };
function fit() {
  const n = Math.max($('input').value.length, $('output').textContent.length);
  document.documentElement.style.setProperty('--size', n < 60 ? '28px' : n < 160 ? '23px' : '19px');
  buttons();
}
function buttons() {
  const a = !$('input').value, b = !$('output').textContent;
  $('clear').disabled = $('say-source').disabled = a;
  $('say-target').disabled = $('copy').disabled = $('show').disabled = b;
}
let debounce;
$('input').oninput = () => { clearTimeout(debounce); fit(); debounce = setTimeout(translate, 250); };
// Give the text more room while the keyboard is up. Focus alone says nothing:
// Android's Back button closes the keyboard and keeps the focus.
let tallest = 0, across = 0;
function keyboard() {
  if (innerWidth !== across) { across = innerWidth; tallest = 0; }
  tallest = Math.max(tallest, innerHeight);
  document.body.classList.toggle('typing', document.activeElement === $('input') && innerHeight < tallest * 0.75);
}
addEventListener('resize', keyboard);
$('input').onfocus = $('input').onblur = keyboard;
keyboard();
$('clear').onclick = () => { $('input').value = ''; translate(); $('input').focus(); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('output').textContent); toast('Copied'); } catch { toast('Copying is blocked by the browser'); }
};

// ---------- Languages ----------
const order = [S.from, S.to].sort(); // keeps each language's colour and side stable
const colour = (l) => (l === order[0] ? 'var(--a)' : 'var(--b)');
const mics = [{ el: $('mic-a') }, { el: $('mic-b') }];
/** The menus offer what is on the phone, plus a way to get more. */
function fillLanguages() {
  const ready = Object.keys(langs).filter((k) => k === 'en' || have[k] || k === S.from || k === S.to);
  for (const id of ['from', 'to']) {
    $(id).replaceChildren(...ready.map((k) => new Option(langs[k].native, k)), new Option('Add a language…', '+'));
    $(id).value = S[id];
  }
}

function drawLanguages() {
  fillLanguages();
  order.splice(0, 2, ...[S.from, S.to].sort());
  const root = document.documentElement.style;
  root.setProperty('--from', colour(S.from)); root.setProperty('--to', colour(S.to));
  $('input').lang = S.from; $('output').lang = S.to;
  mics.forEach((m, i) => {
    m.lang = order[i];
    m.el.style.setProperty('--c', colour(m.lang));
    if (!m.el.classList.contains('live')) m.el.lastElementChild.textContent = langs[m.lang].speak;
    m.el.lang = m.lang;
    m.el.setAttribute('aria-label', `Speak ${langs[m.lang].name}`);
  });
  save();
}
async function setLanguages(from, to) {
  Object.assign(S, { from, to });
  drawLanguages();
  await checkPacks();
  if (!have.text) openSettings();
}
$('swap').onclick = async () => {
  const out = $('output').textContent;
  await setLanguages(S.to, S.from);
  if (out) $('input').value = out;
  translate();
};
$('from').onchange = async (e) => { if (e.target.value === '+') return openLanguages(); await setLanguages(e.target.value, e.target.value === S.to ? S.from : S.to); translate(); };
$('to').onchange = async (e) => { if (e.target.value === '+') return openLanguages(); await setLanguages(e.target.value === S.from ? S.to : S.from, e.target.value); translate(); };

// ---------- Reading aloud ----------
function say(text, lang) {
  if (!('speechSynthesis' in window)) return toast('This browser cannot read aloud');
  speechSynthesis.cancel();
  if (!text) return;
  const u = new SpeechSynthesisUtterance(text);
  const fits = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang));
  u.lang = langs[lang].tts;
  const voice = fits.find((v) => v.localService && v.lang.replace('_', '-') === u.lang) || fits.find((v) => v.localService) || fits[0];
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  u.onerror = (e) => { if (!/interrupted|canceled/.test(e.error)) toast(`No ${langs[lang].name} voice on this phone. Add one in Android's text-to-speech settings.`); };
  speechSynthesis.speak(u);
}
window.speechSynthesis?.getVoices();
$('say-source').onclick = () => say($('input').value, S.from);
$('say-target').onclick = () => say($('output').textContent, S.to);

// ---------- Voice ----------
let speech = null, recording = null, busy = false;
function speechEngine(name) {
  if (speech && speech.name !== name) stopSpeech();
  return (speech ??= (() => {
    const file = name === 'whistle' ? 'whistle-worker.js' : 'speech-worker.js';
    const call = client(new Worker(new URL(file, import.meta.url), { type: 'module' }), (e) => {
      if (busy && e.event === 'partial') { $('input').value = e.text; fit(); }
    });
    const ready = call('load', [catalog.speech[name], catalog.runtime, S.threads]);
    ready.catch(() => { speech = null; });
    return { name, call, ready };
  })());
}
function stopSpeech() { speech?.call.terminate(); speech = null; }

async function listen(mic) {
  if (!usable(mic.lang)) return openSettings();
  if (recording) { const same = recording.mic === mic; recording.stop(); if (same) return; }
  if (busy || recording) return;
  speechSynthesis?.cancel();
  busy = true;
  const label = mic.el.lastElementChild, icon = mic.el.querySelector('use'), L = langs[mic.lang];
  const reset = () => {
    mic.el.classList.remove('live'); mic.el.style.removeProperty('--level');
    label.textContent = L.speak; icon.setAttribute('href', '#i-mic');
    $('input').placeholder = idle;
  };
  if (mic.lang !== S.from) await setLanguages(mic.lang, S.from);
  $('input').value = ''; $('output').textContent = ''; typed++;
  fit();
  try {
    const engine = speechEngine(usable(mic.lang));
    engine.ready.catch(() => {});
    const hear = (a) => engine.ready.then(() =>
      engine.call('transcribe', [a, engine.name === 'whistle' ? mic.lang : L.whisper], [a.buffer]));
    // Work starts at the first short pause. If that was the end, the answer is
    // ready by the time the recording stops; if not, it is thrown away.
    let early = null;
    const { audio, heard } = await new Promise((resolve, reject) => {
      record({ onLevel: (v) => mic.el.style.setProperty('--level', v), onEnd: resolve,
        onPause: (a) => { early = hear(a); early.then((t) => { if (recording && early) $('input').value = t; }, () => {}); },
        onResume: () => { early = null; engine.call('cancel').catch(() => {}); } }).then((r) => {
        recording = { ...r, mic };
        mic.el.classList.add('live');
        label.textContent = L.listening; icon.setAttribute('href', '#i-stop');
        $('input').placeholder = `${L.listening}…`;
      }, reject);
    });
    recording = null;
    reset();
    if (!heard) { toast('No speech heard. Try again a little closer.'); return; }
    $('input').placeholder = '…';
    const text = await (early || hear(audio));
    $('input').value = text;
    if (!text) { toast('No words recognised. Try again.'); return; }
    busy = false;
    const out = await translate();
    if (out && S.speak) say(out, S.to);
  } catch (e) {
    console.error(e);
    toast(e.name === 'NotAllowedError' ? 'Allow the microphone for this app in Chrome, then try again.'
      : e.name === 'NotFoundError' ? 'No microphone found.' : `Voice failed: ${e.message}`);
  } finally {
    recording = null; busy = false;
    reset(); fit();
  }
}
const idle = $('input').placeholder;
for (const m of mics) m.el.onclick = () => listen(m);

/** Phones mix fast and slow cores, so the best thread count has to be measured. */
async function tune() {
  if (busy || recording) return;
  busy = true;
  $('tune').disabled = true;
  stopSpeech(); stopOcr();
  let best = Infinity, pick = S.threads;
  const max = self.crossOriginIsolated ? navigator.hardwareConcurrency || 4 : 1;
  try {
    for (const n of [1, 2, 3, 4, 6].filter((n) => n <= max)) {
      setStatus(`Finding the fastest setup for this phone (${n} ${n > 1 ? 'threads' : 'thread'})…`);
      S.threads = n;
      const e = speechEngine('base');
      await e.ready;
      const t = await e.call('benchmark');
      console.info(`threads ${n}: ${t.toFixed(2)} s`);
      stopSpeech();
      if (t < best * 0.95) { best = t; pick = n; }
      else if (t > best * 1.4) break;
    }
    S.tuned = true;
    setStatus(`Fastest with ${pick} ${pick > 1 ? 'threads' : 'thread'}.`);
  } catch (e) { console.error(e); setStatus('The speed test did not finish.'); }
  S.threads = pick;
  save();
  busy = false;
  $('tune').disabled = false;
  $('threads').textContent = S.threads;
}

// ---------- Photos ----------
let ocr = null, stream = null, shot = 0, photoDir = null, photoBlocks = null;
function ocrEngine() {
  return (ocr ??= (() => {
    const call = client(new Worker(new URL('ocr-worker.js', import.meta.url), { type: 'module' }), (e) => {
      if (e.event === 'progress') $('result-status').textContent = `Reading line ${e.done} of ${e.total}…`;
    });
    const ready = call('load', [catalog.ocr[S.ocr], catalog.runtime, S.threads]);
    ready.catch(() => { ocr = null; });
    return { call, ready };
  })());
}
function stopOcr() { ocr?.call.terminate(); ocr = null; }

/** Languages the photo model in use can read. */
const readable = (l) => langs[l].photo.includes(S.ocr);
async function openCamera() {
  if (!have.photo) return openSettings();
  if (!readable(S.from) && !readable(S.to)) return toast(`Photos cannot be read in ${langs[S.from].name} or ${langs[S.to].name} yet.`);
  ocrEngine().ready.catch(() => {});
  if (!$('camera').open) $('camera').showModal();
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1440 } } });
    if (!$('camera').open) { s.getTracks().forEach((t) => t.stop()); return; }
    stream = s;
    $('video').srcObject = s;
    await $('video').play();
    $('shutter').disabled = false;
  } catch (e) {
    console.error(e);
    $('shutter').disabled = true;
    toast(e.name === 'NotAllowedError' ? 'Allow the camera for this app in Chrome, or choose a photo.' : 'No camera available. Choose a photo instead.');
  }
}
function closeCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $('video').srcObject = null;
  if ($('camera').open) $('camera').close();
}
$('photo-btn').onclick = openCamera;
$('camera-close').onclick = closeCamera;
$('camera').addEventListener('close', closeCamera);
$('shutter').onclick = async () => {
  const bmp = await createImageBitmap($('video'));
  closeCamera();
  readPhoto(bmp);
};
$('pick').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const bmp = await createImageBitmap(file);
    closeCamera();
    readPhoto(bmp);
  } catch { toast('That file is not a picture this phone can open.'); }
};

async function readPhoto(bmp) {
  const id = ++shot, k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = $('photo');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  photoBlocks = null;
  photoDir = [S.from, S.to];
  $('overlay').replaceChildren(); $('result-list').replaceChildren();
  $('result-dir').hidden = $('result-toggle').hidden = true;
  $('result').classList.remove('original');
  $('result-toggle').setAttribute('aria-pressed', 'false');
  $('result-status').textContent = 'Looking for text…';
  if (!$('result').open) $('result').showModal();
  try {
    const e = ocrEngine();
    await e.ready;
    const img = await createImageBitmap(c);
    const { blocks } = await e.call('read', [img], [img]);
    if (id !== shot) return;
    if (!blocks.length) { $('result-status').textContent = 'No text found. Move closer, hold steady and try again.'; return; }
    photoBlocks = blocks;
    const found = guess(blocks.map((b) => b.text).join(' '), S.from, S.to, langs);
    if (found && found !== photoDir[0]) photoDir.reverse();
    if (!readable(photoDir[0])) {
      const l = langs[photoDir[0]];
      toast(l.photo.length ? `To read ${l.name} photos, set the photo model to Accurate.` : `${l.name} photos cannot be read yet. Reading ${langs[photoDir[1]].name} instead.`);
      photoDir.reverse();
    }
    await translatePhoto(id);
  } catch (e) {
    console.error(e);
    if (id === shot) $('result-status').textContent = `Could not read the photo: ${e.message}`;
  }
}

async function translatePhoto(id = ++shot) {
  const [from, to] = photoDir;
  $('result-status').textContent = 'Translating…';
  const calm = photoBlocks.map((b) => calmCaps(b.text));
  // Prices and numbers need no translation.
  const wordy = calm.map((c) => /\p{L}{2}|\p{Script=Han}/u.test(c.text));
  if (!wordy.some(Boolean)) { $('result-status').textContent = 'Only numbers or symbols found, nothing to translate.'; return; }
  const out = await run(calm.filter((_, i) => wordy[i]).map((c) => c.text), from, to);
  if (id !== shot) return;
  let n = 0;
  const done = photoBlocks.map((b, i) => ({ ...b, plain: !wordy[i], out: wordy[i] ? calm[i].restore(out[n++]) : b.text }));
  drawOverlay(done.filter((b) => !b.plain), to);
  $('result-list').replaceChildren(...done.filter((b) => !b.plain).map((b) => {
    const li = document.createElement('li'), small = document.createElement('small');
    li.lang = to; small.lang = from; li.dir = small.dir = 'auto'; small.textContent = b.text;
    li.append(b.out, small);
    return li;
  }));
  $('result-dir').textContent = `${langs[from].native} → ${langs[to].native}`;
  $('result-dir').setAttribute('aria-label', `Translating from ${langs[from].name} to ${langs[to].name}. Tap to reverse.`);
  $('result-dir').hidden = $('result-toggle').hidden = false;
  $('result-status').textContent = '';
}
$('result-dir').onclick = () => {
  if (!readable(photoDir[1])) return toast(`${langs[photoDir[1]].name} photos cannot be read with this model.`);
  photoDir.reverse(); translatePhoto().catch((e) => toast(e.message)); };
$('result-toggle').onclick = (e) => {
  const on = $('result').classList.toggle('original');
  e.currentTarget.setAttribute('aria-pressed', on);
};
$('result-close').onclick = () => { shot++; $('result').close(); };
$('retake').onclick = () => { shot++; $('result').close(); openCamera(); };

/** Background and ink colours, sampled from the printed text itself. */
function inkOf(b) {
  const g = $('photo').getContext('2d'), c = Math.cos(b.angle), s = Math.sin(b.angle), px = [];
  const w = $('photo').width, h = $('photo').height;
  for (let i = 0; i < 24; i++) for (let j = 0; j < 12; j++) {
    const u = ((i + 0.5) / 24 - 0.5) * b.w, v = ((j + 0.5) / 12 - 0.5) * b.h;
    const x = Math.round(b.cx + u * c - v * s), y = Math.round(b.cy + u * s + v * c);
    if (x >= 0 && y >= 0 && x < w && y < h) px.push([...g.getImageData(x, y, 1, 1).data].slice(0, 3));
  }
  const lum = (p) => 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2];
  px.sort((p, q) => lum(p) - lum(q));
  if (!px.length) return ['#fff', '#111'];
  // Printed text covers less area than its background.
  const mean = px.reduce((t, p) => t + lum(p), 0) / px.length, mid = lum(px[px.length >> 1]);
  const bg = px[Math.floor(px.length * (mid > mean ? 0.8 : 0.2))];
  return [`rgb(${bg})`, lum(bg) > 125 ? '#12141d' : '#fff'];
}

function drawOverlay(blocks, lang) {
  const box = $('overlay'), c = $('photo');
  const k = c.clientWidth / c.width;
  box.lang = lang;
  box.replaceChildren();
  for (const b of blocks) {
    const d = document.createElement('div');
    const [bg, ink] = inkOf(b);
    d.textContent = b.out; d.dir = 'auto';
    Object.assign(d.style, {
      left: `${(b.cx - b.w / 2) * k}px`, top: `${(b.cy - b.h / 2) * k}px`, width: `${b.w * k}px`, height: `${b.h * k}px`,
      transform: `rotate(${b.angle}rad)`, background: bg, color: ink, padding: '0 2px',
      whiteSpace: b.h < b.lineHeight * 1.5 ? 'nowrap' : 'normal',
    });
    box.append(d);
    let size = Math.max(6, b.lineHeight * k * 0.86);
    d.style.fontSize = `${size}px`;
    while (size > 6 && ((b.h >= b.lineHeight * 1.5 && d.scrollHeight > d.clientHeight + 1) || d.scrollWidth > d.clientWidth + 1)) d.style.fontSize = `${(size *= 0.93)}px`;
  }
}

// ---------- Full-screen translation ----------
$('show').onclick = () => {
  const p = $('big').querySelector('p'), t = $('output').textContent;
  p.textContent = t; p.lang = S.to;
  $('big').classList.remove('flipped');
  $('big').showModal();
  let size = 92;
  do p.style.fontSize = `${size}px`; while ((p.scrollHeight > p.clientHeight || p.scrollWidth > p.clientWidth) && (size -= 4) > 22);
};
$('big-flip').onclick = () => $('big').classList.toggle('flipped');
$('big-close').onclick = () => $('big').close();

// ---------- Settings sheet ----------
async function openSettings() {
  $('opt-speech').value = S.voice; $('tune-row').hidden = !have['engine:base']; $('opt-ocr').value = S.ocr; $('opt-speak').checked = S.speak;
  $('threads').textContent = S.threads;
  $('about').textContent = 'Nothing you type, say or photograph leaves this phone. Translation by Mozilla, voice by Cactus Whistle and OpenAI Whisper, photo reading by PaddleOCR.';
  const shell = (await caches.keys()).filter((k) => k.startsWith('ot-shell-')).map((k) => k.slice(9));
  $('about').textContent += ` Version ${shell[0] || 'online'}.`;
  if (!downloading && !busy) setStatus('');
  await drawPacks();
  if (!$('settings').open) $('settings').showModal();
}
async function openLanguages() {
  fillLanguages(); // puts the menu back on the current language
  if (!downloading) setStatus('');
  if (!$('languages').open) $('languages').showModal();
  await drawPacks();
}
$('more-langs').onclick = openLanguages;
$('languages-close').onclick = () => $('languages').close();
$('languages').onclick = (e) => { if (e.target === $('languages')) $('languages').close(); };
$('languages').addEventListener('close', () => drawPacks());
$('settings-btn').onclick = openSettings;
$('settings-close').onclick = () => $('settings').close();
$('settings').onclick = (e) => { if (e.target === $('settings')) $('settings').close(); };
$('get-all').onclick = () => (downloading ? downloading.abort() : get(essentials()));
$('opt-speak').onchange = (e) => { S.speak = e.target.checked; save(); };
$('tune').onclick = tune;
for (const [id, key, stop] of [['opt-speech', 'voice', stopSpeech], ['opt-ocr', 'ocr', stopOcr]])
  $(id).onchange = async (e) => {
    S[key] = e.target.value;
    save(); stop();
    setStatus('');
    await drawPacks();
    $('tune-row').hidden = !have['engine:base'];
    if (!have[key === 'ocr' ? 'photo' : 'voice']) setStatus('That model needs a download.');
  };

// ---------- Installing and updating ----------
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); $('install').hidden = false; });
addEventListener('appinstalled', () => { $('install').hidden = true; });
$('install').onclick = () => { location.href = new URL('install.html', ROOT).href; };

async function startServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.register(new URL('sw.js', ROOT));
  // The first visit is not yet controlled, so it lacks the headers for threads.
  if (!navigator.serviceWorker.controller) {
    await navigator.serviceWorker.ready;
    if (!sessionStorage.getItem('ot-reloaded')) { sessionStorage.setItem('ot-reloaded', '1'); location.reload(); await new Promise(() => {}); }
  }
  const offer = (w) => toast('A new version is ready.', 'Update', () => {
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    w.postMessage('update');
  });
  if (reg.waiting) offer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
  });
}

// ---------- Start ----------
drawLanguages();
fit();
await startServiceWorker().catch((e) => console.error(e));
const everything = [];
JSON.stringify(catalog, (_, v) => { if (v?.sha256) everything.push(v); return v; });
prune(everything);
await checkPacks();
if (!have.text) openSettings();
else {
  run(['.'], S.from, S.to).catch((e) => console.error(e)); // warm up
  if (usable(S.from) === 'whistle') speechEngine('whistle').ready.catch((e) => console.error(e));
  if (usable(S.from) && !have.voice && navigator.onLine && S.voice === 'whistle' && whistles(S.from))
    toast(`A faster voice model is available (${MB(size(await missing(packs.voice.files())))}).`, 'Download', () => { openSettings().then(() => get(['voice'])); });
}
document.documentElement.dataset.ready = '1';
