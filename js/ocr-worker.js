import { serve } from './rpc.js';
import { readFile } from './files.js';
import { ort, setup, session } from './ort.js';
import { boxesFromMap, ctc, paragraphs } from './ocr-core.js';

let det, rec, dict;
const canvas = new OffscreenCanvas(32, 32);
const g = canvas.getContext('2d', { willReadFrequently: true });

async function load(files, runtime, threads) {
  await setup(runtime, threads);
  dict = JSON.parse(new TextDecoder().decode(await readFile(files.dict)));
  det = await session(files.det);
  rec = await session(files.rec);
}

// Canvas pixels to a planar BGR tensor, the layout PaddleOCR was trained on.
function tensor(w, h, mean, std) {
  const px = g.getImageData(0, 0, w, h).data, n = w * h, out = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) {
    const m = mean[c], s = std[c], o = c * n;
    for (let i = 0, p = 2 - c; i < n; i++, p += 4) out[o + i] = (px[p] / 255 - m) / s;
  }
  return new ort.Tensor('float32', out, [1, 3, h, w]);
}

function resize(w, h) {
  canvas.width = w; canvas.height = h;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
}

async function detect(img, maxSide) {
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(32, Math.round((img.width * k) / 32) * 32), h = Math.max(32, Math.round((img.height * k) / 32) * 32);
  resize(w, h);
  g.drawImage(img, 0, 0, w, h);
  const out = await det.run({ [det.inputNames[0]]: tensor(w, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) });
  const sx = img.width / w, sy = img.height / h;
  return boxesFromMap(out[det.outputNames[0]].data, w, h)
    .map((b) => ({ ...b, cx: b.cx * sx, cy: b.cy * sy, w: b.w * sx, h: b.h * sy }));
}

async function readLine(img, box) {
  const tall = box.h > box.w * 1.5; // sideways text
  const bw = tall ? box.h : box.w, bh = tall ? box.w : box.h, k = 48 / bh;
  const w = Math.min(1600, Math.max(16, Math.ceil(bw * k))), full = Math.max(320, w);
  resize(full, 48);
  g.fillStyle = 'rgb(127,127,127)';
  g.fillRect(0, 0, full, 48);
  g.beginPath(); g.rect(0, 0, w, 48); g.clip();
  g.translate(w / 2, 24);
  g.scale(w / bw, k);
  g.rotate(-box.angle + (tall ? Math.PI / 2 : 0));
  g.translate(-box.cx, -box.cy);
  g.drawImage(img, 0, 0);
  const res = (await rec.run({ [rec.inputNames[0]]: tensor(full, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) }))[rec.outputNames[0]];
  return ctc(res.data, res.dims[1], res.dims[2], dict);
}

async function read(img, maxSide = 960) {
  const boxes = await detect(img, maxSide), lines = [];
  for (const [i, b] of boxes.entries()) {
    const { text, score } = await readLine(img, b);
    if (score > 0.5 && /[\p{L}\p{N}]/u.test(text)) lines.push({ ...b, text, score });
    self.postMessage({ event: 'progress', done: i + 1, total: boxes.length });
  }
  img.close();
  return { blocks: paragraphs(lines), lines };
}

serve({ load, read });
