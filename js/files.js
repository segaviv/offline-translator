// Model storage. Every file is fetched once, checked against its SHA-256 and
// kept in the Cache API; the service worker and the workers read it from there.
export const MODEL_CACHE = 'ot-models';
// Languages beyond Spanish come from npm packages on these CDNs, checksums pinned.
const CDNS = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'];
export const ROOT = new URL('../', import.meta.url);
const keyOf = (f) => new URL(`${f.path}?h=${f.sha256.slice(0, 12)}`, ROOT).href;

export async function readFile(file) {
  const key = keyOf(file);
  const hit = await (await caches.open(MODEL_CACHE)).match(key);
  const res = hit || (await fetch(key));
  if (!res.ok) throw new Error(`Missing file: ${file.path}`);
  return res.arrayBuffer();
}

export async function hasFiles(files) {
  const cache = await caches.open(MODEL_CACHE);
  const hits = await Promise.all(files.map((f) => cache.match(keyOf(f))));
  return hits.every(Boolean);
}

async function fetchOne(file, onBytes, signal, attempt) {
  const urls = file.parts ? file.parts.map((p) => CDNS[(attempt - 1) % CDNS.length] + p) : [keyOf(file)];
  const buf = new Uint8Array(file.size);
  let at = 0;
  try {
    for (const url of urls) {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (at + value.length > buf.length) throw new Error('File is larger than expected');
        buf.set(value, at);
        at += value.length;
        onBytes(value.length);
      }
    }
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))]
      .map((b) => b.toString(16).padStart(2, '0')).join('');
    if (at !== file.size || hash !== file.sha256) throw new Error('File arrived damaged');
  } catch (e) {
    onBytes(-at);
    throw e;
  }
  const type = file.path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
  await (await caches.open(MODEL_CACHE)).put(
    keyOf(file),
    new Response(buf, { headers: { 'Content-Type': type, 'Content-Length': String(at) } }),
  );
}

/** Downloads what is missing. Finished files survive an interruption. */
export async function download(files, onProgress, signal) {
  const unique = [...new Map(files.map((f) => [keyOf(f), f])).values()];
  const total = unique.reduce((s, f) => s + f.size, 0);
  let done = 0;
  for (const file of unique) {
    if (await hasFiles([file])) { done += file.size; onProgress(done, total); continue; }
    for (let attempt = 1; ; attempt++) {
      try {
        await fetchOne(file, (n) => { done += n; onProgress(done, total); }, signal, attempt);
        break;
      } catch (e) {
        if (signal?.aborted || attempt === 3) throw e;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
}

export async function remove(files) {
  const cache = await caches.open(MODEL_CACHE);
  for (const f of files) await cache.delete(keyOf(f));
}

/** Removes cached files that the catalog no longer mentions. */
export async function prune(allFiles) {
  const keep = new Set(allFiles.map(keyOf));
  const cache = await caches.open(MODEL_CACHE);
  for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
}
