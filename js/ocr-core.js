// The geometry around PP-OCR: probability map to rotated boxes, and boxes to
// paragraphs. No DOM or model code, so it can be unit-tested.

function hull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const h = [];
    for (const p of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/** Smallest rotated rectangle: centre, width along the text, height, angle. */
export function minAreaRect(pts) {
  const h = hull(pts);
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const t = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(t), s = Math.sin(t);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of h) {
      const u = x * c + y * s, v = y * c - x * s;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    const w = x1 - x0, g = y1 - y0;
    if (!best || w * g < best.w * best.h) {
      const u = (x0 + x1) / 2, v = (y0 + y1) / 2;
      best = { cx: u * c - v * s, cy: u * s + v * c, w, h: g, angle: t };
    }
  }
  if (!best) return null;
  // Fold the angle to within 45 degrees of horizontal.
  while (best.angle > Math.PI / 4) { best.angle -= Math.PI / 2; [best.w, best.h] = [best.h, best.w]; }
  while (best.angle < -Math.PI / 4) { best.angle += Math.PI / 2; [best.w, best.h] = [best.h, best.w]; }
  return best;
}

/** DB post-processing: connected text regions, scored, boxed and grown back. */
export function boxesFromMap(prob, W, H, { thresh = 0.2, boxThresh = 0.45, unclip = 1.4 } = {}) {
  const seen = new Uint8Array(W * H), stack = [], boxes = [];
  for (let s = 0; s < prob.length; s++) {
    if (seen[s] || prob[s] <= thresh) continue;
    stack.push(s); seen[s] = 1;
    const rows = new Map();
    let sum = 0, n = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % W, y = (p / W) | 0;
      sum += prob[p]; n++;
      const r = rows.get(y);
      if (!r) rows.set(y, [x, x]);
      else { if (x < r[0]) r[0] = x; if (x > r[1]) r[1] = x; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const q = Y * W + X;
        if (!seen[q] && prob[q] > thresh) { seen[q] = 1; stack.push(q); }
      }
    }
    if (n < 12 || sum / n < boxThresh) continue;
    const pts = [];
    for (const [y, [a, b]] of rows) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
    const r = minAreaRect(pts);
    if (!r || Math.min(r.w, r.h) < 3) continue;
    const grow = (r.w * r.h * unclip) / (2 * (r.w + r.h));
    boxes.push({ ...r, w: r.w + 2 * grow, h: r.h + 2 * grow, score: sum / n });
  }
  return boxes;
}

/** Greedy CTC decode of one line. */
export function ctc(data, steps, classes, dict) {
  let out = '', last = 0, conf = 0, n = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, at = t * classes;
    for (let c = 1; c < classes; c++) if (data[at + c] > data[at + best]) best = c;
    if (best && best !== last) { out += best <= dict.length ? dict[best - 1] : ' '; conf += data[at + best]; n++; }
    last = best;
  }
  return { text: out.trim(), score: n ? conf / n : 0 };
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const isCaps = (t) => /\p{Lu}/u.test(t) && !/\p{Ll}/u.test(t);

function bounds(lines, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const l of lines) {
    const u = l.cx * c + l.cy * s, v = l.cy * c - l.cx * s;
    x0 = Math.min(x0, u - l.w / 2); x1 = Math.max(x1, u + l.w / 2);
    y0 = Math.min(y0, v - l.h / 2); y1 = Math.max(y1, v + l.h / 2);
  }
  const u = (x0 + x1) / 2, v = (y0 + y1) / 2;
  return { cx: u * c - v * s, cy: u * s + v * c, w: x1 - x0, h: y1 - y0, angle };
}

/**
 * Joins lines that form one sentence, so it is translated as a whole, while
 * keeping list items (menus, timetables) apart.
 */
export function paragraphs(lines) {
  const angles = lines.map((l) => l.angle).sort((a, b) => a - b);
  const A = angles[angles.length >> 1] || 0, c = Math.cos(A), s = Math.sin(A);
  const L = lines.map((l) => ({ ...l, u: l.cx * c + l.cy * s, v: l.cy * c - l.cx * s }))
    .sort((a, b) => a.v - b.v || a.u - b.u);

  // Pieces of the same printed line.
  const rows = [];
  for (const l of L) {
    const r = rows.find((r) => Math.abs(r.v - l.v) < 0.4 * Math.min(r.h, l.h) && Math.max(r.h, l.h) < 1.5 * Math.min(r.h, l.h)
      && Math.abs(r.u - l.u) - (r.w + l.w) / 2 < 0.8 * Math.min(r.h, l.h));
    if (!r) { rows.push({ ...l, parts: [l] }); continue; }
    r.parts.push(l);
    const x0 = Math.min(r.u - r.w / 2, l.u - l.w / 2), x1 = Math.max(r.u + r.w / 2, l.u + l.w / 2);
    r.u = (x0 + x1) / 2; r.w = x1 - x0;
    r.text = r.parts.sort((a, b) => a.u - b.u).map((p) => p.text).join(' ');
  }

  const blocks = [];
  for (const r of rows) {
    const b = blocks.find((b) => {
      const up = b.rows[b.rows.length - 1], h = Math.min(up.h, r.h);
      if (Math.max(up.h, r.h) > 1.4 * h) return false;
      const gap = r.v - r.h / 2 - (up.v + up.h / 2);
      if (gap > 0.7 * h || gap < -0.6 * h) return false;
      const overlap = Math.min(up.u + up.w / 2, r.u + r.w / 2) - Math.max(up.u - up.w / 2, r.u - r.w / 2);
      if (overlap < 0.5 * Math.min(up.w, r.w)) return false;
      // Chinese and Japanese wrap mid-sentence without hyphens or capitals, so a
      // full-width line followed by another one continues.
      if (CJK.test(up.text) && CJK.test(r.text))
        return !/[。！？：:!?]$/.test(up.text) && up.text.length > 7 && up.w > 0.85 * Math.max(...b.rows.map((x) => x.w), r.w);
      if (/^[\p{Ll}]/u.test(r.text) || /[,\-–]$/.test(up.text)) return true;
      if (/[.!?:;]$/.test(up.text) || /^[\d•·*\-–]/.test(r.text)) return false;
      // Short centred capitals are usually one sign: "PROHIBIDO / APARCAR".
      return isCaps(up.text) && isCaps(r.text) && b.rows.length < 4
        && Math.abs(up.u - r.u) < 0.6 * h && Math.abs(up.u - up.w / 2 - (r.u - r.w / 2)) > 0.1 * h;
    });
    if (b) b.rows.push(r); else blocks.push({ rows: [r] });
  }

  return blocks.map(({ rows }) => {
    const text = rows.map((r) => r.text).reduce((a, t) =>
      (/\p{L}-$/u.test(a) && /^\p{Ll}/u.test(t) ? a.slice(0, -1) + t : CJK.test(a.slice(-1)) && CJK.test(t[0]) ? a + t : `${a} ${t}`));
    return { ...bounds(rows.flatMap((r) => r.parts), A), lineHeight: rows.reduce((s, r) => s + r.h, 0) / rows.length, text };
  });
}
