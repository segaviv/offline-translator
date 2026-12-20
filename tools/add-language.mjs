// Adds a language to the app, both to and from English.
//   node tools/add-language.mjs fr "French" "Français" "Parlez" "J'écoute" fr-FR
// Other pairs (say French to Spanish) then work through English automatically.
// Models are Mozilla's, taken from the @langle/mt-* npm packages and checked
// against the checksums in Mozilla's own model repository.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [code, name, native, speak = 'Speak', listening = 'Listening', tts = code] = process.argv.slice(2);
if (!/^[a-z]{2,3}$/.test(code || '') || !native) {
  console.error('Usage: node tools/add-language.mjs <code> <English name> <own name> [speak] [listening] [locale]');
  process.exit(1);
}
const root = new URL('..', import.meta.url).pathname, srcPath = join(root, 'tools/catalog.source.json');
const src = JSON.parse(readFileSync(srcPath)), sha = (b) => createHash('sha256').update(b).digest('hex');
// Whisper's language order; token 50259 is English.
const whisper = 'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'.split(' ');
if (!whisper.includes(code)) throw new Error(`Whisper does not know "${code}"`);

for (const pair of [`en-${code}`, `${code}-en`]) {
  const tmp = mkdtempSync(join(tmpdir(), 'mt-'));
  const tgz = execFileSync('npm', ['pack', `@langle/mt-${pair}`, '--silent'], { cwd: tmp, encoding: 'utf8' }).trim().split('\n').pop();
  execFileSync('tar', ['xzf', tgz], { cwd: tmp });
  const dir = join(tmp, 'package'), man = JSON.parse(readFileSync(join(dir, 'manifest.json')));
  const out = `models/translate/${pair}`, entry = {}, names = { model: 'model.bin', lex: 'lex.bin', vocab: 'vocab.spm', srcvocab: 'vocab.spm', trgvocab: 'trgvocab.spm' };
  mkdirSync(join(root, out), { recursive: true });
  for (const [kind, f] of Object.entries(man.files)) {
    if (!names[kind]) throw new Error(`Unexpected file "${kind}" in ${pair}: ${readdirSync(dir)}`);
    const data = Buffer.concat(f.parts.map((p) => readFileSync(join(dir, p.path))));
    if (sha(data) !== f.sha256) throw new Error(`${pair} ${kind} is damaged`);
    if (kind === 'model') await verify(pair.replace('-', ''), sha(data));
    if (data.length > 99e6) throw new Error(`${pair} ${kind} is too large for GitHub`);
    writeFileSync(join(root, out, names[kind]), data);
    entry[kind === 'srcvocab' ? 'vocab' : kind] = `${out}/${names[kind]}`;
  }
  src.translation.pairs[pair] = entry;
}

async function verify(dir, hash) {
  for (const size of ['base-memory', 'base', 'tiny']) {
    const r = await fetch(`https://raw.githubusercontent.com/mozilla/firefox-translations-models/main/models/${size}/${dir}/metadata.json`);
    if (r.ok && (await r.json()).hash === hash) return console.log(`${dir}: matches Mozilla's ${size} model`);
  }
  console.warn(`${dir}: not found among Mozilla's published checksums; check it before publishing`);
}

src.languages[code] = { name, native, whisper: 50259 + whisper.indexOf(code), tts, speak, listening, words: [] };
writeFileSync(srcPath, JSON.stringify(src, null, 1));
execFileSync('node', [join(root, 'tools/build.mjs')], { stdio: 'inherit' });
console.log(`Added ${name}. For automatic photo direction, list some common words under languages.${code}.words in tools/catalog.source.json, then run tools/build.mjs.`);
