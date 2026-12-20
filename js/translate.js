import { client } from './rpc.js';
import { readFile } from './files.js';

/** Mozilla's Bergamot engine. Pairs without a direct model go through English. */
export function translator(catalog) {
  let call, starting;
  const loaded = new Set(); // oldest first
  const MAX_LOADED = 3; // the engine runs out of memory at about five

  async function start() {
    call = client(new Worker(new URL('../vendor/bergamot/translator-worker.js', import.meta.url)));
    await call('initialize', [{ cacheSize: 4096 }]);
  }
  async function need(pair) {
    if (loaded.has(pair)) return;
    const f = catalog.translation.pairs[pair], [from, to] = pair.split('-');
    const [model, shortlist, vocab, trgvocab] = await Promise.all([f.model, f.lex, f.vocab, f.trgvocab].filter(Boolean).map(readFile));
    const vocabs = trgvocab ? [vocab, trgvocab] : [vocab];
    await call('loadTranslationModel', [{ from, to }, { model, shortlist, vocabs }], [model, shortlist, ...vocabs]);
    loaded.add(pair);
  }
  let queue = Promise.resolve();
  const run = async (texts, from, to) => {
    await (starting ??= start().catch((e) => { starting = null; throw e; }));
    const route = catalog.translation.pairs[`${from}-${to}`] ? [[from, to]] : [[from, 'en'], ['en', to]];
    const wanted = route.map((r) => r.join('-')), extra = wanted.filter((p) => !loaded.has(p)).length;
    for (const p of [...loaded]) {
      if (loaded.size + extra <= MAX_LOADED) break;
      if (wanted.includes(p)) continue;
      const [f, t] = p.split('-');
      await call('freeTranslationModel', [{ from: f, to: t }]);
      loaded.delete(p);
    }
    for (const p of wanted) await need(p);
    const models = route.map(([f, t]) => ({ from: f, to: t }));
    const out = await call('translate', [{ models, texts: texts.map((text) => ({ text, html: false })) }]);
    return out.map((r) => r.target.text);
  };
  /** One at a time; returns an array of translations. */
  return (texts, from, to) => {
    // A crashed engine stays crashed, so start a fresh one and try once more.
    const job = queue.then(() => run(texts, from, to).catch((e) => {
      console.warn('Restarting the translation engine:', e.message);
      call?.terminate(); call = starting = null; loaded.clear();
      return run(texts, from, to);
    }));
    queue = job.catch(() => {});
    return job;
  };
}

export function pairsFor(catalog, from, to) {
  const p = catalog.translation.pairs;
  return p[`${from}-${to}`] ? [`${from}-${to}`] : [`${from}-en`, `en-${to}`].filter((k) => p[k]);
}

/** Which of two languages a text is in, judged by its common words; null if unclear. */
export function guess(text, a, b, languages) {
  const words = text.toLowerCase().match(/\p{L}+/gu) || [];
  const score = (l) => words.filter((w) => languages[l].words?.includes(w)).length
    + (l === 'es' ? words.filter((w) => /[ñáíóú¿]|ción$/.test(w)).length : 0);
  const x = score(a), y = score(b);
  return x >= y * 2 && x > 0 ? a : y >= x * 2 && y > 0 ? b : null;
}

/** Signs in capitals translate badly, so they are translated in sentence case. */
export function calmCaps(text) {
  const up = (text.match(/\p{Lu}/gu) || []).length, low = (text.match(/\p{Ll}/gu) || []).length;
  if (up < 4 || low > up * 0.15) return { text, restore: (t) => t };
  const s = text.toLowerCase();
  return { text: s.replace(/\p{L}/u, (c) => c.toUpperCase()), restore: (t) => t.toUpperCase() };
}
