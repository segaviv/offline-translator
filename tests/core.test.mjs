// node --test tests/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { logMel, detokenizer, looping } from '../js/whisper.js';
import { boxesFromMap, ctc, paragraphs } from '../js/ocr-core.js';
import { calmCaps, guess } from '../js/translate.js';

test('mel: a pure tone peaks in the right band', () => {
  const { data, frames } = logMel(Float32Array.from({ length: 16000 }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / 16000)), 10);
  assert.equal(frames, 1000);
  const col = Array.from({ length: 80 }, (_, m) => data[m * frames + 50]);
  const peak = col.indexOf(Math.max(...col));
  assert.ok(peak >= 24 && peak <= 27, `band ${peak}`);
});
test('tokens decode to accented text', () => assert.equal(detokenizer({ 'ĠEspa': 0, 'Ã±a': 1 })([0, 1]), 'España'));
test('repetition is caught', () => { assert.equal(looping([9, 1, 2, 1, 2, 1, 2]), 2); assert.equal(looping([1, 2, 3, 4, 5, 6]), 0); });
test('box is found in a probability map', () => {
  const p = new Float32Array(100 * 40);
  for (let y = 15; y < 25; y++) for (let x = 20; x < 80; x++) p[y * 100 + x] = 0.9;
  const [b] = boxesFromMap(p, 100, 40);
  assert.ok(Math.abs(b.cx - 50) < 1 && Math.abs(b.cy - 20) < 1 && b.w > 60 && b.h > 10);
});
test('ctc collapses repeats and blanks', () =>
  assert.equal(ctc(Float32Array.from([0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), 5, 3, ['a', 'b']).text, 'aab'));
const line = (text, cx, cy, w, h = 20) => ({ text, cx, cy, w, h, angle: 0 });
test('a wrapped sentence joins, menu items do not', () => {
  assert.deepEqual(paragraphs([line('Towels are at the', 100, 10, 200), line('front desk.', 60, 36, 120)]).map((b) => b.text), ['Towels are at the front desk.']);
  assert.equal(paragraphs([line('Sopa de ajo', 60, 10, 120), line('Gazpacho', 45, 36, 90)]).length, 2);
});
test('capitals are calmed and restored', () => { const c = calmCaps('PROHIBIDO APARCAR'); assert.equal(c.text, 'Prohibido aparcar'); assert.equal(c.restore('No parking'), 'NO PARKING'); });
test('language guess', () => {
  const l = { en: { words: ['the', 'is'] }, es: { words: ['el', 'de'] } };
  assert.equal(guess('el menú de hoy', 'en', 'es', l), 'es'); assert.equal(guess('12 345', 'en', 'es', l), null);
});
