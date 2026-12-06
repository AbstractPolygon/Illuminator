// Blemish removal (Retouch): finds the small spots on skin (pimples, whiteheads, moles, red marks), for heal spots (core/retouch.js) to cover.
//
// A blemish is a small, round place that is darker, lighter or redder than the skin around it, where that skin is even at the blemish's scale. Each size from the
// smallest to `maxRadius` is tried, and a place counts when
// - the ring around it is skin (by its color), so eyes, lips, hair, clothes and the background are left alone;
// - it stands out from the ring by more than the ring varies: the ring is cut into eight parts, and parts that differ (an edge, the corner of the mouth, a nostril,
//   the line of an eyebrow) mean it is not even. Fine texture (pores, the shine of oily skin) is allowed, less so;
// - it is round, not long: the curvature (box-filter second derivatives) is about the same in every direction, so hairs, wrinkles and creases are left alone;
// - a lighter spot keeps some of the skin's color (a whitehead is cream), so the white shine of skin and the catchlights in eyes are left alone.
// Places are compared with box sums (integral images), so a picture of a couple of million pixels takes a moment.
// Where faces are found (their landmarks, core/facemesh.js), only their skin is searched, its color learned from them, and their eyes, brows, lips and nostrils
// and the places next to them are left alone.
//
// Works on a copy of the picture (`img`: { width, height, data } with RGBA bytes, as ImageData). Positions and sizes are in its pixels.

import { polygonDistance } from './facemesh.js';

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

// Whether a color can be skin, of any tone and under any grading: warm (red over green over blue) and not gray or nearly black. Wide on purpose: hair, wood and
// beige walls pass too; the evenness and roundness tests below keep their detail out.
export function isSkin(r, g, b) {
  return r + g + b > 60 && r >= g - 3 && g >= b - 6 && r - b >= 0.08 * r;
}

// What Sensitivity (0..1) asks of a spot: how much it stands out from its ring, how many times the ring's variation, and how even that ring must be.
export function blemishThresholds(sensitivity) {
  const raw = Math.min(1, Math.max(0, sensitivity));
  const s = raw <= 0.5 ? raw : 0.5 + (raw - 0.5) / 2; // (the upper half asks less, step by step: beyond it the corners of the eyes and mouth come in)
  return { contrast: 0.05 - 0.035 * s, ratio: 4 - 2.2 * s, sectors: 0.03 + 0.02 * s, texture: 0.08 + 0.04 * s };
}

const SECTORS = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);

// Whether a spot (x, y, radius r) is on a face's eyes, brows, lips or nostrils, or next to them. `faces`: from core/facemesh.js faceRegions.
export function onFeature(faces, x, y, r = 0) {
  return faces.some((f) => f.parts.some((p) => polygonDistance(p.poly, x, y) < p.margin + 0.7 * r));
}
const inFace = (faces, x, y) => faces.some((f) => polygonDistance(f.oval, x, y) === 0);
const inBody = (faces, x, y) => faces.some((f) => f.body && polygonDistance(f.body, x, y) === 0);

// The skin of the faces found, learned from them: its colors (each a share of red and of green, so shading does not matter) and how light it is. Returns a test
// (r, g, b) -> whether a pixel is that skin, which also holds under colored light (a face lit blue), or null when the faces show too little skin.
export function faceSkin(img, faces) {
  const { width: w, height: h, data } = img;
  const rs = [];
  const gs = [];
  const ls = [];
  for (const f of faces) {
    const xs = f.oval.map((p) => p[0]);
    const ys = f.oval.map((p) => p[1]);
    const step = Math.max(1, f.width / 50);
    for (let y = Math.max(0, Math.min(...ys)); y < Math.min(h, Math.max(...ys)); y += step) {
      for (let x = Math.max(0, Math.min(...xs)); x < Math.min(w, Math.max(...xs)); x += step) {
        if (polygonDistance(f.oval, x, y) > 0 || f.parts.some((p) => polygonDistance(p.poly, x, y) < 2 * p.margin + 0.02 * f.width)) continue;
        const i = 4 * (Math.floor(y) * w + Math.floor(x));
        const t = data[i] + data[i + 1] + data[i + 2];
        if (t < 30) continue;
        rs.push(data[i] / t);
        gs.push(data[i + 1] / t);
        ls.push(t / 765);
      }
    }
  }
  if (rs.length < 50) return null;
  const median = (a) => [...a].sort((p, q) => p - q)[a.length >> 1];
  const spread = (a, m) => median(a.map((v) => Math.abs(v - m)));
  const mr = median(rs);
  const mg = median(gs);
  const tr = Math.max(0.025, 4 * spread(rs, mr));
  const tg = Math.max(0.02, 4 * spread(gs, mg));
  const dark = 0.4 * median(ls);
  // (and not much lighter than its lighter parts: a white collar has nearly gray colors, close to pale skin's but far brighter than dark skin)
  const light = Math.min(1, 1.5 * [...ls].sort((p, q) => p - q)[Math.floor(0.95 * (ls.length - 1))]);
  return (r, g, b) => {
    const t = r + g + b;
    return t / 765 >= dark && t / 765 <= light && Math.abs(r / t - mr) < tr && Math.abs(g / t - mg) < tg;
  };
}

// The blemishes, strongest first: [{ x, y, r (the radius a heal spot needs to cover it), score }]. `avoid`: circles ({ x, y, r }) already retouched; `limit`: the most to give;
// `faces`: the faces' parts (core/facemesh.js faceRegions): only their skin is searched, and their eyes, brows, lips and nostrils are left alone; `body`: the neck and
// shoulders below each face are searched too.
export function findBlemishes(img, { sensitivity = 0.5, maxRadius = 12, minRadius, limit = 32, avoid = [], faces = [], body = false } = {}) {
  const w = img.width;
  const h = img.height;
  const { data } = img;
  if (!(w >= 16 && h >= 16) || limit <= 0) return [];
  const lum = (i) => (0.2126 * data[4 * i] + 0.7152 * data[4 * i + 1] + 0.0722 * data[4 * i + 2]) / 255;
  const L = integral(w, h, lum);
  const L2 = integral(w, h, (i) => lum(i) ** 2);
  const A = integral(w, h, (i) => (data[4 * i] - data[4 * i + 1]) / 255);
  // (where faces were found, their skin decides what is skin: hair, clothes and the background are not, whatever their color)
  const skin = (faces.length && faceSkin(img, faces)) || isSkin;
  const S = integral(w, h, (i) => (skin(data[4 * i], data[4 * i + 1], data[4 * i + 2]) ? 1 : 0));
  const W1 = w + 1;
  const sum = (T, x0, y0, x1, y1) => T[y1 * W1 + x1] - T[y0 * W1 + x1] - T[y1 * W1 + x0] + T[y0 * W1 + x0];
  // the mean of T over the square of half-size b around (x, y)
  const box = (T, x, y, b) => sum(T, x - b, y - b, x + b + 1, y + b + 1) / (2 * b + 1) ** 2;
  const { contrast: minContrast, ratio: minRatio, sectors: maxSectors, texture: maxTexture } = blemishThresholds(sensitivity);
  // (smaller than a dot of 0.3% of the picture is a pore or a hair's tip, too small to see; smaller light specks are shine)
  if (minRadius === undefined) minRadius = Math.max(1.5, 0.0015 * Math.max(w, h));
  const lightMin = Math.max(3, 0.002 * Math.max(w, h));
  const lightMax = Math.max(lightMin, 0.006 * Math.max(w, h)); // (a larger light place is a highlight: the tip of the nose, a cheekbone)
  // Where the fine dots are (small places darker, or lighter, than what is just around them): stubble, pores and hair are full of dark ones, oily skin of light ones
  // (shine); even skin has few.
  const dots = new Uint8Array(w * h);
  for (let y = 3; y < h - 3; y++) {
    for (let x = 3; x < w - 3; x++) {
      const c = box(L, x, y, 1);
      const around = (box(L, x, y, 3) * 49 - c * 9) / 40;
      if (around - c > 0.04) dots[y * w + x] = 1;
      else if (c - around > 0.04) dots[y * w + x] = 2;
    }
  }
  const darkDots = integral(w, h, (i) => (dots[i] === 1 ? 1 : 0));
  const lightDots = integral(w, h, (i) => (dots[i] === 2 ? 1 : 0));
  const found = [];
  for (let r = Math.max(1, minRadius); r <= Math.max(minRadius, maxRadius) * 1.0001; r *= 1.3) {
    const inner = Math.max(1, Math.round(0.7 * r));
    const gap = Math.max(inner + 1, Math.round(1.4 * r));
    const outer = Math.max(gap + 2, Math.round(2.4 * r));
    const sb = Math.max(1, Math.round(0.45 * r)); // a sector's half-size
    const sd = (gap + outer) / 2; // its distance
    const hd = Math.max(inner + 1, Math.round(1.6 * r)); // the curvature's reach
    const hb = Math.max(1, Math.round(0.6 * r));
    const dd = Math.max(1, Math.round(hd * 0.75));
    const reach = Math.max(outer, hd + hb, Math.ceil(sd + sb) + 1, dd + hb);
    const step = Math.max(1, Math.round(r / 2));
    const innerArea = (2 * inner + 1) ** 2;
    const ringArea = (2 * outer + 1) ** 2 - (2 * gap + 1) ** 2;
    const ring = (T, x, y) => (sum(T, x - outer, y - outer, x + outer + 1, y + outer + 1) - sum(T, x - gap, y - gap, x + gap + 1, y + gap + 1)) / ringArea;
    for (let y = reach; y < h - reach; y += step) {
      for (let x = reach; x < w - reach; x += step) {
        const c = sum(L, x - inner, y - inner, x + inner + 1, y + inner + 1) / innerArea;
        const m = ring(L, x, y);
        const ca = sum(A, x - inner, y - inner, x + inner + 1, y + inner + 1) / innerArea;
        const ra = ring(A, x, y);
        // (darker, lighter, or redder: lighter counts for less, and a spot is one of them)
        const dark = m - c;
        const light = 0.7 * (c - m);
        const red = 0.8 * (ca - ra);
        const kind = dark >= light && dark >= red ? 'dark' : light >= red ? 'light' : 'red';
        const contrast = Math.max(dark, light, red);
        if (contrast < minContrast) continue;
        if (kind === 'light' && (r < lightMin || r > lightMax)) continue;
        if (ring(S, x, y) < 0.8 || SECTORS.some(([dx, dy]) => box(S, Math.round(x + dx * sd), Math.round(y + dy * sd), sb) < 0.5)) continue;
        // the ring's variation: between its eight parts (edges, creases; a steady slope of light across it is allowed), and within it (texture, counted less)
        let sectors = 0;
        for (const T of [L, A]) {
          let v1 = 0;
          let v2 = 0;
          let vc = 0;
          let vs = 0;
          for (const [dx, dy] of SECTORS) {
            const v = box(T, Math.round(x + dx * sd), Math.round(y + dy * sd), sb);
            v1 += v;
            v2 += v * v;
            vc += v * dx;
            vs += v * dy;
          }
          const resid = Math.sqrt(Math.max(0, v2 / 8 - (v1 / 8) ** 2 - ((vc / 4) ** 2 + (vs / 4) ** 2) / 2));
          sectors += T === L ? resid : 0.8 * resid;
        }
        const texture = Math.sqrt(Math.max(0, ring(L2, x, y) - m * m));
        const spread = 1.5 * sectors + 0.15 * texture + 0.004;
        const ratio = contrast / spread;
        if (ratio < minRatio) continue;
        // (and skin is even whatever stands on it: around an eye, a nostril, the mouth or in hair it is not, however strong the spot)
        if (sectors > maxSectors || texture > maxTexture) continue;
        // round: the curvature across it is about the same in every direction (a hair or a crease curves one way only)
        const T = kind === 'red' ? A : L;
        const sign = kind === 'light' || kind === 'red' ? -1 : 1;
        const b0 = box(T, x, y, hb);
        const dxx = sign * (box(T, x - hd, y, hb) + box(T, x + hd, y, hb) - 2 * b0);
        const dyy = sign * (box(T, x, y - hd, hb) + box(T, x, y + hd, hb) - 2 * b0);
        const dxy = (sign * (box(T, x + dd, y + dd, hb) + box(T, x - dd, y - dd, hb) - box(T, x + dd, y - dd, hb) - box(T, x - dd, y + dd, hb))) / 2;
        const half = (dxx + dyy) / 2;
        const root = Math.sqrt(((dxx - dyy) / 2) ** 2 + dxy * dxy);
        const lo = half - root;
        const hi = half + root;
        if (!(hi > 0) || lo < 0.55 * hi) continue;
        if (kind === 'light') {
          // a whitehead keeps a skin color; shine and catchlights are white (or clipped)
          let cr = 0;
          let cg = 0;
          let cbl = 0;
          let top = 0;
          for (let yy = y - inner; yy <= y + inner; yy++) {
            for (let xx = x - inner; xx <= x + inner; xx++) {
              const i = 4 * (yy * w + xx);
              cr += data[i];
              cg += data[i + 1];
              cbl += data[i + 2];
              top = Math.max(top, data[i], data[i + 1], data[i + 2]);
            }
          }
          const mx = Math.max(cr, cg, cbl);
          if (top >= 252 || mx - Math.min(cr, cg, cbl) < 0.15 * mx || cr < cbl) continue;
        }
        // filled: most of it stands out (a hair seen at a larger size is a thin line through it, only a few of its pixels dark)
        let filled = 0;
        for (let yy = y - inner; yy <= y + inner; yy++) {
          for (let xx = x - inner; xx <= x + inner; xx++) {
            const i = yy * w + xx;
            const d = kind === 'dark' ? m - lum(i) : kind === 'light' ? 0.7 * (lum(i) - m) : 0.8 * ((data[4 * i] - data[4 * i + 1]) / 255 - ra);
            if (d > contrast / 2) filled++;
          }
        }
        if (filled < 0.35 * innerArea) continue;
        found.push({ x, y, size: r, kind, contrast, score: contrast * Math.min(ratio, 6) * Math.sqrt(lo / hi) });
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  // The strongest of overlapping finds (the same spot at neighboring places and sizes) is kept.
  const all = [];
  for (const f of found) {
    const r = 1.6 * f.size + 1;
    if (all.some((k) => Math.hypot(k.x - f.x, k.y - f.y) < 1.1 * (k.r + r))) continue;
    all.push({ ...f, r });
  }
  // Where faces were found, only their skin is searched (in a portrait the rest is mostly hair, clothes and hands), and with `body` their necks and shoulders; a face's features are not blemishes, and do not count
  // as spots crowding the ones near them.
  const spots = faces.length ? all.filter((f) => (inFace(faces, f.x, f.y) || (body && inBody(faces, f.x, f.y))) && !onFeature(faces, f.x, f.y, f.r)) : all;
  // Blemishes are few and apart. Where many spots of a size crowd together it is texture (stubble, pores, hair), and two dark spots side by side of the same
  // size and darkness, deep shadows a few sizes apart, are nostrils: those are left alone (on a face that was found, its nostrils are known).
  const crowded = (f) => spots.filter((k) => k !== f && Math.hypot(k.x - f.x, k.y - f.y) < 7 * f.size + k.size && k.size < 2.2 * f.size && f.size < 2.2 * k.size).length >= 3;
  const paired = (f) =>
    f.kind === 'dark' &&
    !inFace(faces, f.x, f.y) &&
    spots.some((k) => {
      if (k === f || k.kind !== 'dark') return false;
      const dx = Math.abs(k.x - f.x);
      const dy = Math.abs(k.y - f.y);
      const size = Math.max(k.size, f.size);
      return dx > 3 * size && dx < 12 * size && dy < 0.45 * dx && Math.max(k.size, f.size) < 1.7 * Math.min(k.size, f.size) && Math.max(k.contrast, f.contrast) < 1.8 * Math.min(k.contrast, f.contrast) && Math.min(k.contrast, f.contrast) > 0.12;
    });
  // the share of fine dots around a spot (leaving out the spot itself): those of its kind, and half of the others
  const dotShare = (f) => {
    const B = Math.max(10, Math.round(6 * f.size));
    const b = Math.round(1.6 * f.size + 1);
    const x0 = Math.max(0, f.x - B);
    const y0 = Math.max(0, f.y - B);
    const x1 = Math.min(w, f.x + B + 1);
    const y1 = Math.min(h, f.y + B + 1);
    const [D, other] = f.kind === 'light' ? [lightDots, darkDots] : [darkDots, lightDots];
    const count = (T) => sum(T, x0, y0, x1, y1) - sum(T, f.x - b, f.y - b, f.x + b + 1, f.y + b + 1);
    const all = count(D) + 0.5 * count(other);
    return all / ((x1 - x0) * (y1 - y0) - (2 * b + 1) ** 2);
  };
  const kept = [];
  for (const f of spots) {
    if (crowded(f) || paired(f) || dotShare(f) > 0.16) continue;
    if (avoid.some((a) => Math.hypot(a.x - f.x, a.y - f.y) < a.r + f.r)) continue;
    kept.push({ x: f.x, y: f.y, r: f.r, score: f.score });
    if (kept.length >= limit) break;
  }
  return kept;
}

// Where to copy a blemish from: a place close by (2.5 to 6 radii away) whose surroundings look like the blemish's and which is itself even, not another blemish
// nor a face's feature (`faces`, as findBlemishes takes).
// Returns { x, y } in the picture's pixels, or null when nothing near fits (at the edges of a small picture).
export function nearSource(img, x, y, r, faces = []) {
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
      if (faces.length && onFeature(faces, sx, sy, r)) continue;
      const theirs = ring(sx, sy, 1.4);
      const inside = [at(sx, sy), ...ring(sx, sy, 0.6)];
      let s = 0;
      for (let k = 0; k < 12; k++) for (let c = 0; c < 3; c++) s += (theirs[k][c] - near[k][c]) ** 2;
      // (the source itself should look like its surroundings, and be skin)
      const mean = [0, 1, 2].map((c) => theirs.reduce((m, p) => m + p[c], 0) / 12);
      for (const p of inside) for (let c = 0; c < 3; c++) s += 2 * (p[c] - mean[c]) ** 2;
      s += 40 * d; // (nearer is better: skin changes across a face)
      if (!best || s < best.s) best = { s, x: sx, y: sy };
    }
  }
  return best && { x: best.x, y: best.y };
}
