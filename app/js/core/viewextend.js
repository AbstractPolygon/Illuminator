// A viewpoint past the lens edge, on the CPU (the GPU's is EXTEND in gpu/renderer.js; the two match): a picture rendered from the edge viewpoint `edge` ([u, v]) moved on
// to `total` by the depth. A point at depth d at c in the center view's coordinates shows at c + (d - ref) * k * u for viewpoint u (k = `detail`, in depth-map pixels; the
// picture may be larger than the depth map). For each output pixel p, the points that can land there lie on the line c = p - t * k * total, t = d - ref. The search walks t
// from the nearest depth in the picture (`range[0]`, near is the smaller depth) to the farthest and takes the first place where the depth there matches t: the nearest
// surface, which hides what is behind it. The color is then taken from the edge picture at c + (d(c) - ref) * k * edge. Where a near object uncovers what no view saw, the
// only crossing is at the object's border, a jump in depth that does not match t: there the background just beside the border is taken (its last sample before the jump),
// so the background is stretched over the gap and the object keeps its shape. `rgb`: three floats per pixel, w x h; `depth`: dw x dh.

// The steps of the search: at least one per pixel of movement across the depth range, within these limits.
export const MIN_STEPS = 24;
export const MAX_STEPS = 128;

export function searchSteps(range, ref, total, detail) {
  const span = Math.abs(range[1] - range[0]) * detail * Math.hypot(total[0], total[1]);
  return Math.max(MIN_STEPS, Math.min(MAX_STEPS, Math.ceil(span)));
}

// The smallest and largest value of a depth map.
export function depthRange(depth) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const d of depth) {
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return lo <= hi ? [lo, hi] : [0, 0];
}

export function withExtension(rgb, w, h, depth, dw, dh, edge, total, ref, detail, range = depthRange(depth)) {
  const sx = dw / w;
  const sy = dh / h;
  const tx = detail * total[0] * (w / dw);
  const ty = detail * total[1] * (h / dh);
  const ex = detail * edge[0] * (w / dw);
  const ey = detail * edge[1] * (h / dh);
  const depthAt = (x, y) => {
    const dx = Math.min(dw - 1, Math.max(0, Math.floor((x + 0.5) * sx)));
    const dy = Math.min(dh - 1, Math.max(0, Math.floor((y + 0.5) * sy)));
    return depth[dy * dw + dx] - ref;
  };
  const t0 = range[0] - ref;
  const t1 = range[1] - ref;
  const n = searchSteps(range, ref, total, detail);
  const out = new Float32Array(rgb.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // g(t) = d(p - t T) - ref - t: at least 0 at the nearest depth, at most 0 at the farthest; the first crossing is the nearest surface.
      const step = (t1 - t0) / n;
      let tPrev = t0;
      let gPrev = depthAt(x - t0 * tx, y - t0 * ty) - t0;
      let cx = x - t1 * tx;
      let cy = y - t1 * ty;
      let d = depthAt(cx, cy);
      if (gPrev <= 0) {
        cx = x - t0 * tx;
        cy = y - t0 * ty;
        d = depthAt(cx, cy);
      } else {
        for (let i = 1; i <= n; i++) {
          const ti = t0 + step * i;
          const gi = depthAt(x - ti * tx, y - ti * ty) - ti;
          if (gi <= 0) {
            const t = tPrev + (gPrev / (gPrev - gi)) * (ti - tPrev);
            cx = x - t * tx;
            cy = y - t * ty;
            d = depthAt(cx, cy);
            if (Math.abs(d - t) > 1.5 * Math.abs(step)) {
              // (a jump: uncovered background; the sample before it, on the far side)
              cx = x - tPrev * tx;
              cy = y - tPrev * ty;
              d = gPrev + tPrev;
            }
            break;
          }
          tPrev = ti;
          gPrev = gi;
        }
      }
      const fx = cx + d * ex;
      const fy = cy + d * ey;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const ax = fx - x0;
      const ay = fy - y0;
      const xa = Math.max(0, Math.min(w - 1, x0));
      const xb = Math.max(0, Math.min(w - 1, x0 + 1));
      const ya = Math.max(0, Math.min(h - 1, y0));
      const yb = Math.max(0, Math.min(h - 1, y0 + 1));
      for (let c = 0; c < 3; c++) {
        const top = rgb[(ya * w + xa) * 3 + c] * (1 - ax) + rgb[(ya * w + xb) * 3 + c] * ax;
        const bottom = rgb[(yb * w + xa) * 3 + c] * (1 - ax) + rgb[(yb * w + xb) * 3 + c] * ax;
        out[(y * w + x) * 3 + c] = top * (1 - ay) + bottom * ay;
      }
    }
  }
  return out;
}

// How far a single view can go in each direction before the lens images give out (Perspective > Reach): from the vignetting map (core/superres.js estimateVignetting:
// each channel's gain over offsets within the lens, 0 where too dark), the farthest offset along each of `dirs` directions where every channel is still at least `level` of
// the lens center's brightness, less `margin` sensor pixels for the sampling's footprint, and never less than `base` (the aperture radius the app has always used). The
// views are in the lens grid's frame, the map in the sensor's: `rotation` is the grid's. Returns { dirs, radius: Float32Array } in sensor pixels.
// Brightness alone is not enough near a neighboring lens: past about half the lens pitch toward it the samples take in that lens's image, which shows the scene from the
// other side, and the view comes out doubled (a second, fainter copy of every detail beside it) while it is still bright. So the reach also stays CROSSTALK pixels inside
// the lens's hexagonal cell (rows along the grid's x: the neighbors every 60 degrees from it at half the pitch, vg.rMax, the corners between them farther).
export const REACH_LEVEL = 0.4;
export const CROSSTALK = 2;
export function cellEdge(rMax, angle) {
  const sixth = Math.PI / 3;
  const off = angle - Math.round(angle / sixth) * sixth;
  return rMax / Math.cos(off);
}
export function reachProfile(vg, base, rotation = 0, { level = REACH_LEVEL, margin = 0.5, dirs = 72, crosstalk = CROSSTALK } = {}) {
  const { bins, rMax, gain } = vg;
  const tiles = (vg.tilesX || 1) * (vg.tilesY || 1);
  const mid = Math.floor((vg.tilesY || 1) / 2) * (vg.tilesX || 1) + Math.floor((vg.tilesX || 1) / 2);
  const offset = (tiles > 1 ? mid : 0) * bins * bins * 3;
  const bright = (x, y) => {
    const bu = Math.floor(((x / rMax + 1) / 2) * bins);
    const bv = Math.floor(((y / rMax + 1) / 2) * bins);
    if (bu < 0 || bv < 0 || bu >= bins || bv >= bins) return 0;
    let m = Infinity;
    for (let c = 0; c < 3; c++) {
      const g = gain[offset + (bv * bins + bu) * 3 + c];
      m = Math.min(m, g > 0 ? 1 / g : 0);
    }
    return m;
  };
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const radius = new Float32Array(dirs);
  for (let k = 0; k < dirs; k++) {
    const a = (2 * Math.PI * k) / dirs;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    let good = 0;
    for (let r = 0; r <= rMax; r += 0.1) {
      const u = ux * r;
      const v = uy * r;
      if (bright(cos * u - sin * v, sin * u + cos * v) < level) break;
      good = r;
    }
    radius[k] = Math.max(base, Math.min(good - margin, cellEdge(rMax, a) - crosstalk));
  }
  return { dirs, radius };
}

// The reach toward (u, v) (interpolated between the profile's directions).
export function reachToward(profile, u, v) {
  const { dirs, radius } = profile;
  let a = Math.atan2(v, u);
  if (a < 0) a += 2 * Math.PI;
  const f = (a / (2 * Math.PI)) * dirs;
  const i = Math.floor(f) % dirs;
  const t = f - Math.floor(f);
  return radius[i] * (1 - t) + radius[(i + 1) % dirs] * t;
}

// Which pixels of a picture moved on past the lens edge (withExtension, same arguments but the picture) show what no view saw: where the search meets a jump in depth
// (background uncovered behind a near object), where it lands on a steep slope in depth that the move stretches (the same gap, where the depth map's edge is soft, as
// real ones are: no jump there, the background is pulled out over it in streaks), and where the point it lands on lies outside the picture (the scene's edge brought
// in). 1 = not seen. The quick fill stretches these; Camera > Perspective > Fill with model paints them (core/fillmodel.js).
// The map on the graphics card (gpu/uncovered.js uncoveredGpu's function), or null for the processor's: set by the worker that has the card.
let maskOnCard = null;
export function setUncoveredGpu(fn) {
  maskOnCard = fn || null;
}

// A stretched slope: past the lens edge, the move from the edge picture spreads one of its pixels over more than STRETCH pixels (along the move), and the depth across
// STRETCH_SPAN depth-map pixels each way opens a gap of at least STRETCH_GAP pixels (smaller ones, and the depth map's noise, are left to the quick fill). Only soft
// slopes: where the depth changes across one pixel by more than STRETCH_SOFT of its change across the span, the edge is sharp and the jump test has it.
export const STRETCH = 1.2;
export const STRETCH_GAP = 2;
export const STRETCH_SPAN = 4;
export const STRETCH_SOFT = 0.75;

// The search both maps share (uncoveredMask, markNearSide): `find(x, y)` walks the ray from output pixel (x, y) and returns the point it lands on in the center view
// (cx, cy), its depth less ref (d), and at a jump the background's depth just before it (bg; else NaN); `stretched(cx, cy)` tells a stretched slope there and gives the
// depth at its far end (else NaN).
function search(w, h, depth, dw, dh, edge, total, ref, detail, range) {
  const sx = dw / w;
  const sy = dh / h;
  const tx = detail * total[0] * (w / dw);
  const ty = detail * total[1] * (h / dh);
  const ex = detail * edge[0] * (w / dw);
  const ey = detail * edge[1] * (h / dh);
  const depthAt = (x, y) => {
    const dx = Math.min(dw - 1, Math.max(0, Math.floor((x + 0.5) * sx)));
    const dy = Math.min(dh - 1, Math.max(0, Math.floor((y + 0.5) * sy)));
    return depth[dy * dw + dx] - ref;
  };
  const t0 = range[0] - ref;
  const t1 = range[1] - ref;
  const n = searchSteps(range, ref, total, detail);
  const step = (t1 - t0) / n;
  const jumpSize = 1.5 * Math.abs(step);
  const find = (x, y) => {
    let tPrev = t0;
    let gPrev = depthAt(x - t0 * tx, y - t0 * ty) - t0;
    if (gPrev <= 0) return { cx: x - t0 * tx, cy: y - t0 * ty, d: gPrev + t0, bg: NaN };
    for (let i = 1; i <= n; i++) {
      const ti = t0 + step * i;
      const gi = depthAt(x - ti * tx, y - ti * ty) - ti;
      if (gi <= 0) {
        const t = tPrev + (gPrev / (gPrev - gi)) * (ti - tPrev);
        const cx = x - t * tx;
        const cy = y - t * ty;
        const d = depthAt(cx, cy);
        return { cx, cy, d, bg: Math.abs(d - t) > jumpSize ? gPrev + tPrev : NaN };
      }
      tPrev = ti;
      gPrev = gi;
    }
    const cx = x - t1 * tx;
    const cy = y - t1 * ty;
    return { cx, cy, d: depthAt(cx, cy), bg: NaN };
  };
  // (the move from the edge picture: a point at depth d is at c + d E there and at c + d T here, so along the move a slope s spreads (1 + |T| s) / (1 + E·u s) to one;
  // the steps across the slope one depth-map pixel apart, in picture pixels)
  const tl = Math.hypot(tx, ty);
  const ux = tl > 0 ? tx / tl : 0;
  const uy = tl > 0 ? ty / tl : 0;
  const el = ex * ux + ey * uy;
  const px = Math.max(w / dw, h / dh);
  const stretched = (cx, cy) => {
    if (!(tl - el > 0)) return NaN;
    const step = depthAt(cx + px * ux, cy + px * uy) - depthAt(cx - px * ux, cy - px * uy);
    const s = step / (2 * px);
    if (1 + tl * s <= STRETCH * Math.max(1e-3, 1 + el * s)) return NaN;
    const far = depthAt(cx + STRETCH_SPAN * px * ux, cy + STRETCH_SPAN * px * uy);
    const across = far - depthAt(cx - STRETCH_SPAN * px * ux, cy - STRETCH_SPAN * px * uy);
    return across * (tl - el) >= STRETCH_GAP && step <= STRETCH_SOFT * across ? far : NaN;
  };
  return { find, stretched, ex, ey, jumpSize, job: { t: [tx, ty], e: [ex, ey], ref, t0, t1, n } };
}

// The median of each (2r + 1) square of `values` (w x h; clipped at the edges), on 1024 steps between the smallest and the largest value. A depth measured between two
// views can hold small patches that look sure but are wrong, where the picture is far out of focus: moving the viewpoint by them tears the picture into spikes. The
// median takes out what is smaller than about half the square and keeps the edges of what is bigger. A running count along each row: quick for any r.
export function medianFilter(values, w, h, r) {
  const BINS = 1024;
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of values) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  const out = new Float32Array(w * h);
  if (!(hi > lo) || !(r > 0)) {
    out.set(values);
    return out;
  }
  const k = (BINS - 1) / (hi - lo);
  const bin = new Uint16Array(w * h);
  for (let i = 0; i < bin.length; i++) bin[i] = Math.round((values[i] - lo) * k) || 0;
  const hist = new Int32Array(BINS);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    const rows = y1 - y0 + 1;
    hist.fill(0);
    let count = 0;
    // (m: the median's step; below: how many values lie under it)
    let m = 0;
    let below = 0;
    const column = (x, add) => {
      for (let yy = y0; yy <= y1; yy++) {
        const b = bin[yy * w + x];
        hist[b] += add;
        if (b < m) below += add;
      }
      count += add * rows;
    };
    for (let x = 0; x <= Math.min(w - 1, r); x++) column(x, 1);
    for (let x = 0; x < w; x++) {
      if (x > 0) {
        if (x - r - 1 >= 0) column(x - r - 1, -1);
        if (x + r < w) column(x + r, 1);
      }
      const half = count >> 1;
      while (m > 0 && below > half) {
        m--;
        below -= hist[m];
      }
      while (below + hist[m] <= half) {
        below += hist[m];
        m++;
      }
      out[y * w + x] = lo + m / k;
    }
  }
  return out;
}

// A mask (w x h, 0 = kept) with a smooth outline: each pixel set when at least half of the (2r + 1) square around it is (a majority filter). A depth map coarser than the
// picture opens thin cracks across a surface wherever it steps, and gives what a near thing uncovers an edge of square steps and loose pieces: the filter drops what is
// thinner than about r (the quick fill closes those cracks as well as any model), fills gaps narrower than that, and rounds the steps, so the model paints one whole area
// with a clean edge. Kept pixels keep their values, added ones are 1.
export function smoothMask(mask, w, h, r) {
  if (!mask || !(r >= 1)) return mask;
  // (the count of set pixels in each window: along rows, then those counts along columns, a running sum each)
  const rows = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    const o = y * w;
    for (let i = 0; i < Math.min(w, r); i++) sum += mask[o + i] ? 1 : 0;
    for (let x = 0; x < w; x++) {
      if (x + r < w) sum += mask[o + x + r] ? 1 : 0;
      if (x - r - 1 >= 0) sum -= mask[o + x - r - 1] ? 1 : 0;
      rows[o + x] = sum;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    const cols = Math.min(w - 1, x + r) - Math.max(0, x - r) + 1;
    let sum = 0;
    for (let j = 0; j < Math.min(h, r); j++) sum += rows[j * w + x];
    for (let y = 0; y < h; y++) {
      if (y + r < h) sum += rows[(y + r) * w + x];
      if (y - r - 1 >= 0) sum -= rows[(y - r - 1) * w + x];
      const area = cols * (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1);
      if (2 * sum >= area) out[y * w + x] = mask[y * w + x] || 1;
    }
  }
  return out;
}

export function uncoveredMask(w, h, depth, dw, dh, edge, total, ref, detail, range = depthRange(depth)) {
  const { find, stretched, ex, ey, job } = search(w, h, depth, dw, dh, edge, total, ref, detail, range);
  if (maskOnCard) {
    // (on the graphics card, gpu/uncovered.js: the same search and tests; here if it fails)
    try {
      return maskOnCard({ w, h, depth, dw, dh, ...job });
    } catch (e) {
      console.warn('The uncovered places on the graphics card failed; finding them here', e);
      maskOnCard = null;
    }
  }
  const out = new Uint8Array(w * h);
  const outside = (x, y) => x < -0.5 || y < -0.5 || x > w - 0.5 || y > h - 0.5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const { cx, cy, d, bg } = find(x, y);
      // (the point in the center view, and where the edge picture has it: either outside the picture is a part of the scene no view held)
      if (bg === bg || outside(cx, cy) || outside(cx + d * ex, cy + d * ey) || !Number.isNaN(stretched(cx, cy))) out[y * w + x] = 1;
    }
  }
  return out;
}

// Depth-aware filling: next to each area a near object uncovered (uncoveredMask's jumps and stretched slopes), the pixels that belong to the near object, marked 2 in a
// copy of the mask, so the fill model paints the area from the background beside it instead of from the object's edge, which otherwise bleeds into the gap
// (core/fillmodel.js fillPicture hides them from the model and keeps them as they are). Each area pixel's background is the depth just before the jump, or at the slope's
// far end, and a pixel within `radius` of an area is the near object's when it is nearer than that background by more than a jump (a farther one is the
// background's, as the slope's far side is). Areas at the picture's edge have
// no near side. Returns the mask unchanged when nothing is marked.
export function markNearSide(mask, w, h, depth, dw, dh, edge, total, ref, detail, range = depthRange(depth), radius = Math.max(6, Math.round(0.03 * Math.max(w, h)))) {
  const { find, stretched, jumpSize } = search(w, h, depth, dw, dh, edge, total, ref, detail, range);
  const background = (x, y) => {
    const f = find(x, y);
    return f.bg === f.bg ? f.bg : stretched(f.cx, f.cy);
  };
  // (outward from the areas, one ring at a time, each pixel taking the background of the area pixel that reached it first)
  const N = w * h;
  const bg = new Float32Array(N).fill(NaN);
  const dist = new Uint16Array(N).fill(65535);
  let ring = [];
  for (let i = 0; i < N; i++) {
    if (!mask[i]) continue;
    dist[i] = 0;
    const x = i % w;
    const y = (i - x) / w;
    // (only area pixels at the area's border start the walk)
    if (!((x > 0 && !mask[i - 1]) || (x < w - 1 && !mask[i + 1]) || (y > 0 && !mask[i - w]) || (y < h - 1 && !mask[i + w]))) continue;
    bg[i] = background(x, y);
    if (bg[i] === bg[i]) ring.push(i);
  }
  const out = new Uint8Array(mask);
  let marked = 0;
  for (let r = 1; r <= radius && ring.length; r++) {
    const next = [];
    for (const i of ring) {
      const x = i % w;
      const y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0 || dist[j] <= r) continue;
        dist[j] = r;
        bg[j] = bg[i];
        const jx = j % w;
        if (bg[j] - find(jx, (j - jx) / w).d > jumpSize) {
          out[j] = 2;
          marked++;
          // (the walk goes on through the near object only: past it, the background is context again)
          next.push(j);
        }
      }
    }
    ring = next;
  }
  return marked ? out : mask;
}
