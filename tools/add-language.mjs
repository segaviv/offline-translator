// Offers another language in the app, both to and from English.
//   node tools/add-language.mjs fr
// The phone downloads the models itself, from the @langle/mt-* npm packages on a
// public CDN. This script pins the exact version and checksums, after checking
// them against Mozilla's own published ones. Nothing large is added to the repo.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const code = process.argv[2];
const root = new URL('..', import.meta.url).pathname, srcPath = join(root, 'tools/catalog.source.json');
const src = JSON.parse(readFileSync(srcPath)), sha = (b) => createHash('sha256').update(b).digest('hex');
const info = JSON.parse(readFileSync(join(root, 'tools/languages.json')))[code];
// Models newer than Mozilla's archive: checksums from Firefox's live list, at
// firefox.settings.services.mozilla.com (collection translations-models).
const { checksums = {}, ...about } = info || {};
if (!info) throw new Error(`Describe "${code}" in tools/languages.json first`);
// Whisper's language order; token 50259 is English.
const whisper = 'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'.split(' ');
if (!whisper.includes(code)) throw new Error(`Whisper does not know "${code}"`);

async function official(dir) {
  for (const size of ['base-memory', 'base', 'tiny']) {
    const r = await fetch(`https://raw.githubusercontent.com/mozilla/firefox-translations-models/main/models/${size}/${dir}/metadata.json`);
    if (r.ok) return (await r.json()).hash;
  }
}
for (const pair of [`en-${code}`, `${code}-en`]) {
  const pkg = `@langle/mt-${pair}`, tmp = mkdtempSync(join(tmpdir(), 'mt-'));
  const version = execFileSync('npm', ['view', pkg, 'version'], { encoding: 'utf8' }).trim();
  const tgz = execFileSync('npm', ['pack', `${pkg}@${version}`, '--silent'], { cwd: tmp, encoding: 'utf8' }).trim().split('\n').pop();
  execFileSync('tar', ['xzf', tgz], { cwd: tmp });
  const dir = join(tmp, 'package'), entry = {};
  for (const [kind, f] of Object.entries(JSON.parse(readFileSync(join(dir, 'manifest.json'))).files)) {
    const data = Buffer.concat(f.parts.map((p) => readFileSync(join(dir, p.path))));
    if (data.length !== f.size || sha(data) !== f.sha256) throw new Error(`${pair} ${kind} is damaged`);
    if (kind === 'model' && sha(data) !== (checksums[pair] || await official(pair.replace('-', '')))) throw new Error(`${pair} differs from Mozilla's model`);
    entry[kind === 'srcvocab' ? 'vocab' : kind] = {
      path: `remote/${pair}/${kind}`, size: f.size, sha256: f.sha256, parts: f.parts.map((p) => `${pkg}@${version}/${p.path}`),
    };
  }
  rmSync(tmp, { recursive: true });
  src.translation.pairs[pair] = entry;
  console.log(`${pair}: matches Mozilla's model`);
}
src.languages[code] = { ...about, whisper: 50259 + whisper.indexOf(code) };
writeFileSync(srcPath, JSON.stringify(src, null, 1));
execFileSync('node', [join(root, 'tools/build.mjs')], { stdio: 'inherit' });
