// Blemish removal (Retouch): finds the small spots that stand out from even surroundings (skin blemishes, dust), for heal spots (core/retouch.js) to cover.
//
// A blemish is a small round place darker or redder than a ring around it, where the ring itself is even: its brightness varies little. That keeps out edges,
// texture (hair, grass, fabric) and the corners of things, whose rings are uneven, and bright spots (the catchlights in eyes) are left alone. Each size from the
// smallest to `maxRadius` is tried; places are compared with box sums (integral images), so a picture of a few million pixels takes a moment.
//
// Works on a copy of the picture (`img`: { width, height, data } with RGBA bytes, as ImageData). Positions and sizes are in its pixels.

// Integral image of `f(i)` for each pixel: (w + 1) x (h + 1), the sum of everything above and left of each corner.
function integral(w, h, f) {
  const s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += f(y * w + x);
      s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row;
    }
  }
  return s;
}

// What Sensitivity (0..1) asks of a spot: how much darker (or redder) than its ring, and how many times the ring's own variation.
export function blemishThresholds(sensitivity) {
  const s = Math.min(1, Math.max(0, sensitivity));
  return { contrast: 0.06 - 0.045 * s, ratio: 5 - 3 * s };
}

// The blemishes, strongest first: [{ x, y, r (the radius a heal spot needs to cover it), score }]. `avoid`: circles ({ x, y, r }) already retouched; `limit`: the most to give.
export function findBlemishes(img, { sensitivity = 0.5, maxRadius = 12, minRadius = 1.5, limit = 32, avoid = [] } = {}) {
  const w = img.width;
  const h = img.height;
  const { data } = img;
  if (!(w >= 16 && h >= 16) || limit <= 0) return [];
  const lum = (i) => (0.2126 * data[4 * i] + 0.7152 * data[4 * i + 1] + 0.0722 * data[4 * i + 2]) / 255;
  const L = integral(w, h, lum);
  const L2 = integral(w, h, (i) => lum(i) ** 2);
  const A = integral(w, h, (i) => (data[4 * i] - data[4 * i + 1]) / 255);
  const W1 = w + 1;
  const sum = (S, x0, y0, x1, y1) => S[y1 * W1 + x1] - S[y0 * W1 + x1] - S[y1 * W1 + x0] + S[y0 * W1 + x0];
  const { contrast: minContrast, ratio: minRatio } = blemishThresholds(sensitivity);
  const found = [];
  for (let r = Math.max(1, minRadius); r <= Math.max(minRadius, maxRadius) * 1.0001; r *= 1.4) {
    const inner = Math.max(1, Math.round(0.8 * r));
    const gap = Math.max(inner + 1, Math.round(1.4 * r));
    const outer = Math.max(gap + 2, Math.round(2.4 * r));
    const step = Math.max(1, Math.round(r / 2));
    const innerArea = (2 * inner + 1) ** 2;
    const ringArea = (2 * outer + 1) ** 2 - (2 * gap + 1) ** 2;
    for (let y = outer; y < h - outer; y += step) {
      for (let x = outer; x < w - outer; x += step) {
        const c = sum(L, x - inner, y - inner, x + inner + 1, y + inner + 1) / innerArea;
        const ringSum = sum(L, x - outer, y - outer, x + outer + 1, y + outer + 1) - sum(L, x - gap, y - gap, x + gap + 1, y + gap + 1);
        const ringMean = ringSum / ringArea;
        const dark = ringMean - c;
        const ca = sum(A, x - inner, y - inner, x + inner + 1, y + inner + 1) / innerArea;
        const ra = (sum(A, x - outer, y - outer, x + outer + 1, y + outer + 1) - sum(A, x - gap, y - gap, x + gap + 1, y + gap + 1)) / ringArea;
        const contrast = Math.max(dark, 0.6 * (ca - ra));
        if (contrast < minContrast) continue;
        const ring2 = (sum(L2, x - outer, y - outer, x + outer + 1, y + outer + 1) - sum(L2, x - gap, y - gap, x + gap + 1, y + gap + 1)) / ringArea;
        const spread = Math.sqrt(Math.max(0, ring2 - ringMean * ringMean)) + 0.004;
        const ratio = contrast / spread;
        if (ratio < minRatio) continue;
        found.push({ x, y, size: r, score: ratio * contrast });
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  // The strongest of overlapping finds (the same spot at neighboring places and sizes) is kept, away from what is already retouched.
  const kept = [];
  for (const f of found) {
    const r = 1.6 * f.size + 1;
    if (avoid.some((a) => Math.hypot(a.x - f.x, a.y - f.y) < a.r + r)) continue;
    if (kept.some((k) => Math.hypot(k.x - f.x, k.y - f.y) < 1.1 * (k.r + r))) continue;
    kept.push({ x: f.x, y: f.y, r, score: f.score });
    if (kept.length >= limit) break;
  }
  return kept;
}

// Where to copy a blemish from: a place close by (2.5 to 6 radii away) whose surroundings look like the blemish's and which is itself even, not another blemish.
// Returns { x, y } in the picture's pixels, or null when nothing near fits (at the edges of a small picture).
export function nearSource(img, x, y, r) {
  const w = img.width;
  const h = img.height;
  const { data } = img;
  const at = (px, py) => {
    const i = 4 * (Math.min(h - 1, Math.max(0, Math.round(py))) * w + Math.min(w - 1, Math.max(0, Math.round(px))));
    return [data[i], data[i + 1], data[i + 2]];
  };
  const ring = (cx, cy, k) => Array.from({ length: 12 }, (_, n) => at(cx + k * r * Math.cos((n * Math.PI) / 6), cy + k * r * Math.sin((n * Math.PI) / 6)));
  const near = ring(x, y, 1.4);
  let best = null;
  for (const d of [2.5, 3.5, 5, 6]) {
    for (let n = 0; n < 16; n++) {
      const sx = x + d * r * Math.cos((n * Math.PI) / 8);
      const sy = y + d * r * Math.sin((n * Math.PI) / 8);
      if (sx < 1.5 * r || sy < 1.5 * r || sx > w - 1 - 1.5 * r || sy > h - 1 - 1.5 * r) continue;
      const theirs = ring(sx, sy, 1.4);
      const inside = [at(sx, sy), ...ring(sx, sy, 0.6)];
      let s = 0;
      for (let k = 0; k < 12; k++) for (let c = 0; c < 3; c++) s += (theirs[k][c] - near[k][c]) ** 2;
      // (the source itself should look like its surroundings)
      const mean = [0, 1, 2].map((c) => theirs.reduce((m, p) => m + p[c], 0) / 12);
      for (const p of inside) for (let c = 0; c < 3; c++) s += 2 * (p[c] - mean[c]) ** 2;
      s += 40 * d; // (nearer is better: skin changes across a face)
      if (!best || s < best.s) best = { s, x: sx, y: sy };
    }
  }
  return best && { x: best.x, y: best.y };
}
