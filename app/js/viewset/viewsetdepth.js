// The depth of a light field kept as a set of views (./viewset.js): measured from the views themselves, as a Lytro raw photo's is (core/depth.js estimateDepth), or
// taken from the true disparity the set brings. Depth here is in lambda as the processed photos have it (core/processed.js): a point at lambda moves by -lambda pixels
// (of the views' full size) for each step of the viewpoint to the right or down, so nearer things have the larger lambda.
//
// Data sets do not agree on which way their rows and columns run, nor on the sign of their disparity; what the pictures show decides: the sign that makes one view
// match another, and which of two things that land on the same place hides the other (the nearer one is seen).
import { estimateDepth } from '../core/depth.js';
import { reducePicture } from '../core/processed.js';

const SRGB = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

// A picture (RGBA bytes) at w x h as linear RGB.
function linearAt(picture, w, h) {
  const data = picture.width === w && picture.height === h ? picture.data : reducePicture(picture.data, picture.width, picture.height, w, h);
  const out = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    out[3 * i] = SRGB[data[4 * i]];
    out[3 * i + 1] = SRGB[data[4 * i + 1]];
    out[3 * i + 2] = SRGB[data[4 * i + 2]];
  }
  return out;
}

const lumOf = (rgb) => {
  const out = new Float32Array(rgb.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = 0.2126 * rgb[3 * i] + 0.7152 * rgb[3 * i + 1] + 0.0722 * rgb[3 * i + 2];
  return out;
};

// Bilinear sample of a one-channel w x h map at (x, y), or NaN outside.
function sample(map, w, h, x, y) {
  if (!(x >= 0 && y >= 0 && x <= w - 1 && y <= h - 1)) return NaN;
  const x0 = Math.min(w - 2, Math.floor(x));
  const y0 = Math.min(h - 2, Math.floor(y));
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * w + x0;
  return (map[i] * (1 - fx) + map[i + 1] * fx) * (1 - fy) + (map[i + w] * (1 - fx) + map[i + w + 1] * fx) * fy;
}

// A map (w x h) resampled to W x H (bilinear, by position).
function resample(map, w, h, W, H) {
  if (w === W && h === H) return Float32Array.from(map);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / H - 0.5));
    for (let x = 0; x < W; x++) out[y * W + x] = sample(map, w, h, Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / W - 0.5)), sy);
  }
  return out;
}

// How well `other` (seen from offset (du, dv) grid steps) matches `ref` when each point moves by `shift(i)` pixels per step: the mean difference (lower is better).
function matchError(ref, other, w, h, du, dv, shift) {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const s = shift(i);
      const v = sample(other, w, h, x + s * du, y + s * dv);
      if (Number.isNaN(v)) continue;
      sum += Math.abs(v - ref[i]);
      n++;
    }
  }
  return n ? sum / n : Infinity;
}

// Which way the depth runs, as told by one other view: with each point of `ref` moved to its place in `other` (offset (du, dv) steps; a point at lambda moves by
// -lambda per step), where two points at clearly different depths land on the same pixel the nearer one is what `other` should show. Returns { near, far, n }: how far
// `other` is from the point with the larger lambda and from the one with the smaller, summed over the n pixels where two such points landed.
export function depthEvidence(ref, other, w, h, lambda, du, dv) {
  const hiL = new Float32Array(w * h).fill(-Infinity);
  const loL = new Float32Array(w * h).fill(Infinity);
  const hiV = new Float32Array(w * h);
  const loV = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const L = lambda[i];
      const tx = Math.round(x - L * du);
      const ty = Math.round(y - L * dv);
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      const t = ty * w + tx;
      if (L > hiL[t]) {
        hiL[t] = L;
        hiV[t] = ref[i];
      }
      if (L < loL[t]) {
        loL[t] = L;
        loV[t] = ref[i];
      }
    }
  }
  // (only where the two that landed there move more than 1.5 pixels apart)
  const step = Math.hypot(du, dv);
  let near = 0;
  let far = 0;
  let n = 0;
  for (let t = 0; t < w * h; t++) {
    if (!(hiL[t] - loL[t] > 1.5 / step)) continue;
    near += Math.abs(hiV[t] - other[t]);
    far += Math.abs(loV[t] - other[t]);
    n++;
  }
  return { near, far, n };
}

// The evidence of several views together: +1 when the larger lambda is the nearer (as it should be), -1 when the smaller one fits what the views show clearly better, 0
// when they do not tell.
export function depthDirection(evidence) {
  let near = 0;
  let far = 0;
  let n = 0;
  for (const e of evidence) {
    near += e.near;
    far += e.far;
    n += e.n;
  }
  if (n < 30) return 0;
  if (far < 0.85 * near) return -1;
  if (near < 0.85 * far) return 1;
  return 0;
}

// Measured depth (lambda, full size pixels per step) from views [{ rgb, u, v }] at w x h, `ref` the index of the middle one, the search over +-`reach` pixels per step
// of the full size picture (`scale`: the working size over the full size). Returns { lambda, confidence }.
function measure(views, ref, w, h, reach, scale, onProgress) {
  // (core/depth.js wants the middle view in the middle of the list; a view at u moves by alpha * u * detail pixels there)
  const others = views.filter((_, i) => i !== ref);
  const ordered = [...others.slice(0, others.length >> 1), views[ref], ...others.slice(others.length >> 1)];
  const detail = (reach * scale) / 1.6;
  const result = estimateDepth(ordered.map((v) => ({ rgb: v.rgb, u: v.u, v: v.v, gain: 1, detail })), w, h, { onProgress });
  const lambda = new Float32Array(w * h);
  for (let i = 0; i < lambda.length; i++) lambda[i] = (-result.alpha[i] * detail) / scale;
  return { lambda, confidence: result.confidence };
}

// The depth of a set of views: `views` [{ picture (RGBA), u, v }] (u, v: offsets from the middle view in grid steps, u across and v down), `ref` the middle view's
// index, `disparity` the true disparity the set brings (readPfm's result, pixels per step in the set's own sign) or null, `range` the disparity's span the set's settings
// give ([min, max], pixels per step) or null. Returns { width, height, lambda, flipV, flip } at up to `size` pixels across: `flipV` when the rows run the other way to
// the columns (v is turned), `flip` when both do (u, v and lambda are turned); the views' offsets are to be changed to match.
export function viewSetDepth(views, ref, { disparity = null, range = null, size = 640, onProgress = () => {} } = {}) {
  const W = views[ref].picture.width;
  const H = views[ref].picture.height;
  const scale = Math.min(1, size / Math.max(W, H));
  const w = Math.max(8, Math.round(W * scale));
  const h = Math.max(8, Math.round(H * scale));
  const rgb = new Map();
  const rgbOf = (k) => {
    if (!rgb.has(k)) rgb.set(k, linearAt(views[k].picture, w, h));
    return rgb.get(k);
  };
  const lums = new Map();
  const lumAt = (k) => {
    if (!lums.has(k)) lums.set(k, lumOf(rgbOf(k)));
    return lums.get(k);
  };
  const refLum = lumAt(ref);
  // (the views farthest across on the middle row, and down the middle column)
  const farthest = (pick) => {
    let best = -1;
    views.forEach((v, k) => {
      if (k !== ref && pick(v) && (best < 0 || Math.hypot(v.u, v.v) > Math.hypot(views[best].u, views[best].v))) best = k;
    });
    return best;
  };
  const across = farthest((v) => Math.abs(v.v) < 1e-6);
  const down = farthest((v) => Math.abs(v.u) < 1e-6);
  let lambda;
  let flipV = false;
  if (disparity) {
    // The set's own disparity: its sign is the one that makes the view across match the middle one (and likewise down).
    const d = resample(disparity.data, disparity.width, disparity.height, w, h);
    const signOf = (k) => {
      if (k < 0) return 0;
      const { u, v } = views[k];
      const plus = matchError(refLum, lumAt(k), w, h, u, v, (i) => d[i] * scale);
      const minus = matchError(refLum, lumAt(k), w, h, u, v, (i) => -d[i] * scale);
      return plus <= minus ? 1 : -1;
    };
    const sx = signOf(across);
    const sy = signOf(down);
    const s = sx || sy || 1;
    if (sx && sy && sx !== sy) flipV = true;
    lambda = new Float32Array(w * h);
    for (let i = 0; i < lambda.length; i++) lambda[i] = -s * d[i];
    onProgress(0.9);
  } else {
    // Measured: first small and coarse along the middle row and the middle column apart, over a wide span (a tenth of the picture across the whole grid), which says
    // whether the rows run the way the columns do and how far the depth really reaches; then over that reach with all the views (up to 9 x 9 of them).
    const extent = Math.max(1, ...views.map((v) => Math.max(Math.abs(v.u), Math.abs(v.v))));
    let reach = range ? Math.max(Math.abs(range[0]), Math.abs(range[1])) * 1.15 + 0.25 : null;
    const row = views.map((v, k) => k).filter((k) => Math.abs(views[k].v) < 1e-6);
    const col = views.map((v, k) => k).filter((k) => Math.abs(views[k].u) < 1e-6);
    const cs = Math.min(1, 256 / Math.max(W, H));
    const cw = Math.max(8, Math.round(W * cs));
    const ch = Math.max(8, Math.round(H * cs));
    const coarse = (ks, wide) => {
      const list = ks.map((k) => ({ rgb: linearAt(views[k].picture, cw, ch), u: views[k].u, v: views[k].v }));
      return measure(list, ks.indexOf(ref), cw, ch, wide, cs, () => {});
    };
    const wide = (0.1 * W) / extent;
    const rowD = row.length >= 3 ? coarse(row, reach || wide) : null;
    onProgress(0.15);
    const colD = col.length >= 3 ? coarse(col, reach || wide) : null;
    onProgress(0.3);
    if (rowD && colD) {
      // (the two depths go the same way where both are sure, unless the rows run the other way)
      let sxy = 0;
      let mr = 0;
      let mc = 0;
      let wsum = 0;
      for (let i = 0; i < rowD.lambda.length; i++) {
        const c = Math.min(rowD.confidence[i], colD.confidence[i]);
        wsum += c;
        mr += c * rowD.lambda[i];
        mc += c * colD.lambda[i];
      }
      mr /= wsum || 1;
      mc /= wsum || 1;
      for (let i = 0; i < rowD.lambda.length; i++) sxy += Math.min(rowD.confidence[i], colD.confidence[i]) * (rowD.lambda[i] - mr) * (colD.lambda[i] - mc);
      if (sxy < 0) flipV = true;
    }
    if (!reach) {
      // (how far the depth reaches, either way: the 98th percentile of its size)
      const all = Float32Array.from([...(rowD ? rowD.lambda : []), ...(colD ? colD.lambda : [])], Math.abs).sort();
      const far = all.length ? all[Math.floor(all.length * 0.98)] : wide;
      reach = Math.min(wide, Math.max(0.5, far * 1.3 + 0.3));
    }
    const list = views.map((v) => ({ u: v.u, v: flipV ? -v.v : v.v }));
    const ks = views.map((_, k) => k);
    const measured = measure(ks.map((k) => ({ rgb: rgbOf(k), ...list[k] })), ref, w, h, reach, scale, (p) => onProgress(0.3 + 0.6 * p));
    lambda = measured.lambda;
  }
  // Nearer things have the larger lambda: where the pictures say the other way round, the set's columns run from the right (u, v and lambda are all turned).
  // (told by the views around the edge of the grid: the corners and the middles of the sides, each moved from the middle view)
  const reachOut = Math.max(...views.map((v) => Math.hypot(v.u, v.v)));
  const outer = views.map((_, k) => k).filter((k) => k !== ref && Math.hypot(views[k].u, views[k].v) >= reachOut * 0.7);
  const tests = outer.length > 8 ? outer.filter((_, i) => i % Math.ceil(outer.length / 8) === 0) : outer;
  const scaled = Float32Array.from(lambda, (x) => x * scale);
  const way = depthDirection(tests.map((k) => depthEvidence(refLum, lumAt(k), w, h, scaled, views[k].u, flipV ? -views[k].v : views[k].v)));
  let flip = false;
  if (way < 0) {
    flip = true;
    for (let i = 0; i < lambda.length; i++) lambda[i] = -lambda[i];
  }
  onProgress(1);
  return { width: w, height: h, lambda, flipV, flip };
}
