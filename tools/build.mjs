// Writes models/catalog.json (sizes and checksums) and sw.js (offline file list).
// Run after changing any file: node tools/build.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const file = (path) => ({ path, size: statSync(join(root, path)).size, sha256: sha(readFileSync(join(root, path))) });
const src = JSON.parse(readFileSync(join(root, 'tools/catalog.source.json')));
const resolve = (v) => typeof v === 'string' && /^(models|vendor)\//.test(v) ? file(v)
  : Array.isArray(v) ? v.map(resolve)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v;
writeFileSync(join(root, 'models/catalog.json'), JSON.stringify(resolve(src)));

const walk = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
const shell = ['index.html', 'app.css', 'manifest.webmanifest', 'models/catalog.json',
  ...walk('js'), ...walk('icons'), ...walk('vendor').filter((f) => /\.(m?js|woff2)$/.test(f))].sort();
const template = readFileSync(join(root, 'tools/sw.template.js'), 'utf8');
const version = sha(template + shell.map((f) => f + sha(readFileSync(join(root, f)))).join()).slice(0, 10);
writeFileSync(join(root, 'sw.js'), template
  .replace('__VERSION__', version).replace('__SHELL__', JSON.stringify(['./', ...shell], null, 1)));
console.log(`sw.js ${version}, ${shell.length} files`);
