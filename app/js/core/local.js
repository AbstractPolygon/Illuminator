// Local adjustments: up to 16 masks, each with its own effects, applied
// to the finished picture (linear output RGB, after the tone and color
// adjustments). gpu/renderer.js mirrors this.
//
// Mask kinds (positions are fractions of the picture, 0..1):
//   radial  { x, y, w, h, feather }   an ellipse centered at (x, y) with half
//           sizes w, h; full effect inside, fading over `feather` (0..1)
//   linear  { x, y, angle, width }    a graduated filter: full effect on one
//           side of the line through (x, y) at `angle` degrees, none on the
//           other, fading over `width`
//   depth   { near, far, feather }    by the depth map (focus values): full
//           effect between near and far, fading over `feather`
//   brush   { strokes, size, feather, aspect, depth, u0, v0, focus0, limit, tol }
//           painted by hand: strokes ({ erase, size, feather, points }) rasterized into a coverage map
//           (brushRaster). It sticks to the scene like a retouch spot (the spot's `depth`, `u0`, `v0`, `focus0`, see
//           core/retouch.js); with `limit` set it also stays within `tol` of that depth.
//   subject { source, points, grow, soft, depth, u0, v0, focus0, limit, tol }
//           the photo's subject, found by a model on the middle view (worker.js subjectCover): `source` 'auto' (the main subject, core/subjectmodel.js) or 'points'
//           (what the clicked `points` [x, y, 1 to add or 0 to leave out] belong to, core/segmodel.js). Its coverage is kept outside the mask (setSubjectBase, by
//           subjectSourceKey); `grow` (-1..1) moves its edge out or in and `soft` (0..1) softens it. It sticks to the scene like a brush mask, at its depth.
// Each mask: { id, kind, on, invert, strength (0..1, scales the effects),
// ...shape, fx: { exposure (EV), contrast, saturation, temperature, tint
// (each -1..1); haze (-1..1: fog toward a soft blue-gray airlight, or
// dehaze below 0); blur, pixelate, sketch, denoise (each 0..1: spatial effects, see
// applySpatial; denoise is an edge-keeping noise reduction); depth (-1..1: moves the depth under the mask nearer or farther before the blur), depthFill,
// depthSmooth, depthSet (0..1: the depth under the mask made again from around it, smoothed, or taken to the mask's `depthTo`; core/depthedit.js) } }.
// A depth mask with `follow` set moves with the focus:
// near and far shift by how far the focus is from `anchor`, the focus the
// mask was made at. A radial mask with `followView` set moves a little
// with the viewpoint, like the edge of a lens seen from off center.

import { boxBlur, smoothstepSafe as smooth } from './helpers.js';
import { sceneMove } from './retouch.js';

export const MAX_MASKS = 16;
export const MASK_KINDS = ['radial', 'linear', 'depth', 'brush', 'subject'];
export const MAX_BRUSH_MASKS = 4; // one channel each of the GPU's brush texture
export const MAX_STROKES = 64;
export const MAX_STROKE_POINTS = 400;
export const BRUSH_RES = 512;
// A subject mask's coverage: finer than a brush's, for hair and thin things.
export const SUBJECT_RES = 1024;

const newId = () => Math.random().toString(36).slice(2, 10);

export function defaultMask(kind) {
  const base = { id: newId(), kind, on: true, invert: false, strength: 1, follow: false, anchor: 0, depthTo: 0, fx: { exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, haze: 0, blur: 0, pixelate: 0, sketch: 0, denoise: 0, depth: 0, depthFill: 0, depthSmooth: 0, depthSet: 0, replace: 0 }, bg: '#808080', bgPicture: false, bgBlur: 0 };
  if (kind === 'radial') return { ...base, x: 0.5, y: 0.5, w: 0.25, h: 0.25, feather: 0.5 };
  if (kind === 'linear') return { ...base, x: 0.5, y: 0.5, angle: 90, width: 0.3 };
  if (kind === 'brush') return { ...base, strokes: [], size: 0.04, feather: 0.6, aspect: 1.5, depth: 0, u0: 0, v0: 0, focus0: 0, limit: false, tol: 0.3 };
  if (kind === 'subject') return { ...base, source: 'auto', points: [], grow: 0, soft: 0, depth: 0, u0: 0, v0: 0, focus0: 0, limit: false, tol: 0.3 };
  return { ...base, near: -0.3, far: 0.3, feather: 0.2 };
}

export function parseMasks(text) {
  let list;
  try {
    list = JSON.parse(text || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((m) => m && MASK_KINDS.includes(m.kind))
    .slice(0, MAX_MASKS)
    .map((m, i) => {
      const d = defaultMask(m.kind);
      // Masks saved before ids existed are named by their place.
      const id = typeof m.id === 'string' && m.id ? m.id : `m${i}`;
      const out = { ...d, ...m, id, kind: m.kind, fx: sanitizeFx(d.fx, m.fx) };
      // A saved file can hold anything: a field of the wrong type (x: "a", on: "yes") falls back to the default instead of turning into NaN in the render.
      for (const [k, def] of Object.entries(d)) {
        if (k === 'id' || k === 'kind' || k === 'fx') continue;
        if (typeof def === 'number' && !(typeof m[k] === 'number' && Number.isFinite(m[k]))) out[k] = def;
        else if (typeof def === 'boolean' && typeof m[k] !== 'boolean') out[k] = def;
      }
      if ('followView' in out && typeof out.followView !== 'boolean') delete out.followView;
      if (out.kind === 'brush') out.strokes = sanitizeStrokes(m.strokes);
      if (!(typeof out.bg === 'string' && /^#[0-9a-f]{6}$/i.test(out.bg))) out.bg = d.bg;
      out.bgBlur = Math.min(1, Math.max(0, out.bgBlur));
      if (out.kind === 'subject') {
        out.source = m.source === 'points' ? 'points' : 'auto';
        out.points = sanitizePoints(m.points);
      }
      return out;
    });
}

// A subject mask's clicked points from a saved file: [x, y, 1 or 0], x and y in 0..1, at most MAX_SUBJECT_POINTS.
export const MAX_SUBJECT_POINTS = 24;
function sanitizePoints(list) {
  if (!Array.isArray(list)) return [];
  const ok = (v) => typeof v === 'number' && Number.isFinite(v);
  return list
    .filter((p) => Array.isArray(p) && ok(p[0]) && ok(p[1]))
    .slice(0, MAX_SUBJECT_POINTS)
    .map((p) => [Math.min(1, Math.max(0, p[0])), Math.min(1, Math.max(0, p[1])), p[2] === 0 ? 0 : 1]);
}

// Strokes from a saved file: only well-formed ones, with points in 0..1 and numbers in range.
function sanitizeStrokes(list) {
  if (!Array.isArray(list)) return [];
  const num = (v, lo, hi, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  return list
    .filter((s) => s && Array.isArray(s.points))
    .slice(0, MAX_STROKES)
    .map((s) => ({
      erase: s.erase === true,
      size: num(s.size, 0.005, 0.3, 0.04),
      feather: num(s.feather, 0, 1, 0.6),
      points: s.points
        .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .slice(0, MAX_STROKE_POINTS)
        .map((p) => [num(p[0], -0.5, 1.5, 0), num(p[1], -0.5, 1.5, 0)]),
    }))
    .filter((s) => s.points.length);
}

function sanitizeFx(defaults, saved) {
  const fx = { ...defaults };
  if (!saved || typeof saved !== 'object') return fx;
  for (const [k, v] of Object.entries(saved)) {
    if (typeof v === 'number' && Number.isFinite(v)) fx[k] = v;
  }
  return fx;
}

// The masks as one picture uses them: `overrides[id]` ({ attr: value },
// an animation's values for this frame: strength, shape or effect) applied,
// effects scaled by the strength, and depth masks that follow the focus
// moved to `focus`.
export function resolveMasks(masks, { focus = null, overrides = null, view = null, anchor = null } = {}) {
  return (masks || []).map((m) => {
    const out = { ...m, fx: { ...m.fx } };
    for (const [a, v] of Object.entries((overrides && overrides[m.id]) || {})) {
      if (!Number.isFinite(v)) continue;
      if (a in out.fx) out.fx[a] = v;
      else out[a] = v;
    }
    const s = Math.min(1, Math.max(0, out.strength ?? 1));
    for (const k of Object.keys(out.fx)) out.fx[k] *= s;
    if (out.kind === 'radial' && out.followView && view && view.r > 0) {
      out.x += 0.12 * (view.u / view.r);
      out.y += 0.12 * (view.v / view.r);
    }
    if (out.kind === 'subject') {
      out.raster = subjectRaster(out);
      [out.dx, out.dy] = sceneMove(anchor, out.depth, out);
    }
    if (out.kind === 'brush') {
      out.raster = brushRaster(out);
      // Moved for the viewpoint and the focus like a spot at its depth (resolveSpots in core/retouch.js).
      [out.dx, out.dy] = sceneMove(anchor, out.depth, out);
    }
    if (out.kind === 'depth' && out.follow && Number.isFinite(focus)) {
      const shift = focus - (out.anchor || 0);
      out.near += shift;
      out.far += shift;
    }
    return out;
  });
}

// The strokes of a brush mask as a BRUSH_RES x BRUSH_RES coverage map over the picture (rows top to bottom), 0..255. A dab is an ellipse so that it is round on the picture: `size` is its
// radius in fractions of the long side. Kept for the last few brushes: painting is slow and every frame asks again.
const rasterCache = new Map();
let rasterSerial = 0;
export function brushRaster(m) {
  const aspect = m.aspect > 0 ? m.aspect : 1;
  const key = `${aspect}|${JSON.stringify(m.strokes || [])}`;
  const hit = rasterCache.get(key);
  if (hit) {
    rasterCache.delete(key);
    rasterCache.set(key, hit);
    return hit;
  }
  const N = BRUSH_RES;
  const acc = new Float32Array(N * N);
  const stamp = aspect >= 1 ? [1, aspect] : [1 / aspect, 1]; // normalized units per long-side unit: x, y
  for (const stroke of m.strokes || []) {
    const rx = stroke.size * stamp[0];
    const ry = stroke.size * stamp[1];
    const pts = stroke.points;
    const pxr = Math.max(1, Math.min(rx, ry) * N); // radius in pixels (the smaller axis)
    const spacing = Math.max(0.5, pxr * 0.25) / N; // normalized
    const dabs = [];
    dabs.push(pts[0]);
    let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      const seg = Math.hypot((bx - ax) * N, (by - ay) * N) / N;
      if (!seg) continue;
      let t = spacing - carry;
      while (t <= seg) {
        dabs.push([ax + ((bx - ax) * t) / seg, ay + ((by - ay) * t) / seg]);
        t += spacing;
      }
      carry = (carry + seg) % spacing;
    }
    const soft = Math.min(0.999, stroke.feather);
    for (const [cx, cy] of dabs) {
      const x0 = Math.max(0, Math.floor((cx - rx) * N));
      const x1 = Math.min(N - 1, Math.ceil((cx + rx) * N));
      const y0 = Math.max(0, Math.floor((cy - ry) * N));
      const y1 = Math.min(N - 1, Math.ceil((cy + ry) * N));
      for (let y = y0; y <= y1; y++) {
        const dy = ((y + 0.5) / N - cy) / ry;
        for (let x = x0; x <= x1; x++) {
          const dx = ((x + 0.5) / N - cx) / rx;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d >= 1) continue;
          const a = 1 - smooth(1 - soft, 1, d);
          const i = y * N + x;
          // painting grows toward 1 without ever passing it; erasing fades toward 0
          acc[i] = stroke.erase ? acc[i] * (1 - a) : acc[i] + (1 - acc[i]) * a;
        }
      }
    }
  }
  const data = new Uint8Array(N * N);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(Math.min(1, acc[i]) * 255);
  const out = { n: N, data, serial: ++rasterSerial };
  rasterCache.set(key, out);
  if (rasterCache.size > 8) rasterCache.delete(rasterCache.keys().next().value);
  return out;
}

// ---- subject masks' coverage: the model's answer (the base, SUBJECT_RES square over the picture, rows top to bottom, 0..255), kept here by what it was asked
// (subjectSourceKey) for the photo open, and the raster a mask uses: the base with the mask's edge moved and softened.
const subjectBases = new Map();
let baseSerial = 0;
export const subjectSourceKey = (m) => JSON.stringify([m.source === 'points' ? 'points' : 'auto', m.source === 'points' ? m.points || [] : []]);
export function setSubjectBase(key, base) {
  subjectBases.set(key, { ...base, serial: ++baseSerial });
}
export const subjectBase = (key) => subjectBases.get(key) || null;
export function clearSubjectBases() {
  subjectBases.clear();
  subjectCache.clear();
}
// The base's serial (0 when it is not there yet): what a subject mask's picture depends on, for the keys of what is made from it.
export const subjectSerial = (m) => (subjectBases.get(subjectSourceKey(m)) || {}).serial || 0;

const subjectCache = new Map();
export function subjectRaster(m) {
  const base = subjectBases.get(subjectSourceKey(m));
  if (!base) return null;
  const grow = Math.max(-1, Math.min(1, m.grow || 0));
  const soft = Math.max(0, Math.min(1, m.soft || 0));
  const key = `${base.serial}|${grow}|${soft}`;
  const hit = subjectCache.get(key);
  if (hit) return hit;
  const N = base.n;
  let a = base.data;
  if (grow || soft) {
    let f = Float32Array.from(a, (x) => x / 255);
    // (the edge moved by up to 1% of the picture: the coverage spread over that much, then what reached half of it made whole, or what was not whole left out)
    if (grow) {
      const b = boxBlur(f, N, N, Math.max(1, Math.round(Math.abs(grow) * 0.01 * N)), { passes: 2 });
      f = grow > 0 ? Float32Array.from(b, (x) => Math.min(1, 2 * x)) : Float32Array.from(b, (x) => Math.max(0, 2 * x - 1));
    }
    if (soft) f = boxBlur(f, N, N, Math.max(1, Math.round(soft * 0.01 * N)), { passes: 2 });
    a = Uint8Array.from(f, (x) => Math.round(Math.min(1, Math.max(0, x)) * 255));
  }
  const out = { n: N, data: a, serial: ++rasterSerial };
  subjectCache.set(key, out);
  if (subjectCache.size > 8) subjectCache.delete(subjectCache.keys().next().value);
  return out;
}

// Bilinear coverage 0..1 of a raster at (nx, ny) (fractions of the picture; outside is 0).
function sampleRaster(r, nx, ny) {
  const N = r.n;
  if (nx < 0 || ny < 0 || nx > 1 || ny > 1) return 0;
  const fx = Math.min(N - 1, Math.max(0, nx * N - 0.5));
  const fy = Math.min(N - 1, Math.max(0, ny * N - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(N - 1, x0 + 1);
  const y1 = Math.min(N - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  const d = r.data;
  const top = d[y0 * N + x0] * (1 - ax) + d[y0 * N + x1] * ax;
  const bot = d[y1 * N + x0] * (1 - ax) + d[y1 * N + x1] * ax;
  return (top * (1 - ay) + bot * ay) / 255;
}

// Masks that change something.
export function activeMasks(masks) {
  return (masks || []).filter((m) => m.on && Object.values(m.fx).some((v) => v));
}

// Mask weight 0..1 at (nx, ny); `aspect` is width / height; `depth` the
// focus value there (or null).
export function maskWeight(m, nx, ny, aspect, depth) {
  let w = 0;
  if (m.kind === 'radial') {
    const u = (nx - m.x) / Math.max(1e-4, m.w);
    const v = (ny - m.y) / Math.max(1e-4, m.h);
    const d = Math.sqrt(u * u + v * v);
    w = 1 - smooth(1 - Math.min(0.999, m.feather), 1, d);
  } else if (m.kind === 'linear') {
    const a = (m.angle * Math.PI) / 180;
    const t = ((nx - m.x) * aspect * Math.cos(a) + (ny - m.y) * Math.sin(a)) / Math.max(1e-4, m.width) + 0.5;
    w = 1 - smooth(0, 1, t);
  } else if (m.kind === 'depth') {
    if (depth == null) return 0;
    const f = Math.max(1e-4, m.feather);
    w = smooth(m.near - f, m.near, depth) * (1 - smooth(m.far, m.far + f, depth));
  } else if (m.kind === 'brush' || m.kind === 'subject') {
    const r = m.kind === 'brush' ? m.raster || brushRaster(m) : m.raster || subjectRaster(m);
    // (a subject not found yet covers nothing, inverted or not)
    if (!r) return 0;
    w = sampleRaster(r, nx - (m.dx || 0), ny - (m.dy || 0));
    if (m.limit && depth != null) {
      const f = Math.max(1e-4, 0.5 * m.tol);
      w *= smooth(m.depth - m.tol - f, m.depth - m.tol, depth) * (1 - smooth(m.depth + m.tol, m.depth + m.tol + f, depth));
    }
  }
  return m.invert ? 1 - w : w;
}

// The color distant haze fades toward (linear RGB).
export const AIRLIGHT = [0.5, 0.56, 0.68];

// Adjusts one linear RGB pixel `px` (length 3) by mask weight `w`.
export function applyEffects(px, fx, w) {
  if (!(w > 0)) return;
  let [r, g, b] = px;
  if (fx.haze) {
    if (fx.haze > 0) {
      // Fog: the picture fades toward the airlight.
      const k = 0.75 * fx.haze * w;
      r += (AIRLIGHT[0] - r) * k;
      g += (AIRLIGHT[1] - g) * k;
      b += (AIRLIGHT[2] - b) * k;
    } else {
      // Dehaze: take the airlight back out and stretch what is left.
      const k = -0.5 * fx.haze * w;
      r = Math.max(0, (r - AIRLIGHT[0] * k) / (1 - k));
      g = Math.max(0, (g - AIRLIGHT[1] * k) / (1 - k));
      b = Math.max(0, (b - AIRLIGHT[2] * k) / (1 - k));
    }
  }
  if (fx.exposure) {
    const k = 2 ** (fx.exposure * w);
    r *= k;
    g *= k;
    b *= k;
  }
  if (fx.temperature || fx.tint) {
    r *= 1 + 0.25 * fx.temperature * w;
    b *= 1 - 0.25 * fx.temperature * w;
    g *= 1 - 0.15 * fx.tint * w;
  }
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (fx.contrast && y > 1e-6) {
    // Around middle gray, in a perceptual (log) sense.
    const k = (y / 0.18) ** (fx.contrast * w * 0.6);
    r *= k;
    g *= k;
    b *= k;
  }
  if (fx.saturation) {
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const s = Math.max(0, 1 + fx.saturation * w);
    r = l + (r - l) * s;
    g = l + (g - l) * s;
    b = l + (b - l) * s;
  }
  px[0] = Math.max(0, r);
  px[1] = Math.max(0, g);
  px[2] = Math.max(0, b);
}

// All masks at (nx, ny). `show`: index of a mask to tint red (or -1).
export function applyLocal(px, masks, nx, ny, aspect, depth, show = -1) {
  for (let i = 0; i < masks.length; i++) {
    const m = masks[i];
    const w = maskWeight(m, nx, ny, aspect, depth);
    applyEffects(px, m.fx, w);
    if (i === show) {
      px[0] = px[0] * (1 - 0.5 * w) + 0.8 * w * 0.5;
      px[1] *= 1 - 0.5 * w;
      px[2] *= 1 - 0.5 * w;
    }
  }
}

// Uniform data for the GPU: per mask a kind code, shape and effects.
export function packMasks(masks) {
  const kinds = new Int32Array(MAX_MASKS).fill(-1);
  const shape = new Float32Array(MAX_MASKS * 4);
  const extra = new Float32Array(MAX_MASKS * 4); // feather, haze, -, invert
  const fx = new Float32Array(MAX_MASKS * 4);
  const fx2 = new Float32Array(MAX_MASKS * 4);
  const fx3 = new Float32Array(MAX_MASKS * 4); // denoise, replace, picture (1) or color (0)
  const bg = new Float32Array(MAX_MASKS * 4); // the color put behind (linear), the picture's blur
  const brushes = [];
  masks.slice(0, MAX_MASKS).forEach((m, i) => {
    kinds[i] = MASK_KINDS.indexOf(m.kind);
    let depthCenter = 0;
    if (m.kind === 'radial') shape.set([m.x, m.y, m.w, m.h], 4 * i);
    else if (m.kind === 'linear') shape.set([m.x, m.y, m.angle, m.width], 4 * i);
    else if (m.kind === 'brush' || m.kind === 'subject') {
      // (dx, dy, channel of the brush texture, depth range or -1 when not limited); the range's middle goes in extra.z. A subject is drawn as a painted mask is.
      const channel = brushes.length;
      const raster = m.kind === 'brush' ? m.raster || brushRaster(m) : m.raster || subjectRaster(m);
      kinds[i] = raster ? MASK_KINDS.indexOf('brush') : -1;
      if (channel >= MAX_BRUSH_MASKS) kinds[i] = -1;
      else if (raster) brushes.push(raster);
      shape.set([m.dx || 0, m.dy || 0, channel, m.limit ? Math.max(1e-3, m.tol) : -1], 4 * i);
      depthCenter = m.depth || 0;
    } else shape.set([m.near, m.far, m.feather, 0], 4 * i);
    extra.set([m.kind === 'radial' ? m.feather : 0, m.fx.haze || 0, depthCenter, m.invert ? 1 : 0], 4 * i);
    fx.set([m.fx.exposure, m.fx.contrast, m.fx.saturation, m.fx.temperature], 4 * i);
    fx2.set([m.fx.tint, m.fx.blur || 0, m.fx.pixelate || 0, m.fx.sketch || 0], 4 * i);
    fx3.set([m.fx.denoise || 0, m.fx.replace || 0, m.bgPicture ? 1 : 0, 0], 4 * i);
    bg.set([...hexLinear(m.bg), m.bgBlur || 0], 4 * i);
  });
  return { count: Math.min(MAX_MASKS, masks.length), kinds, shape, extra, fx, fx2, fx3, bg, brush: packBrushes(brushes) };
}

// The painted and subject masks' coverage maps as the channels of one RGBA8 picture for the GPU (`key` says when it changes), or null. Its size is the largest map's;
// a smaller one is read into it between its pixels.
let lastAtlas = null;
function packBrushes(rasters) {
  if (!rasters.length) return null;
  const key = rasters.map((r) => r.serial).join(',');
  if (lastAtlas && lastAtlas.key === key) return lastAtlas;
  const N = Math.max(...rasters.map((r) => r.n));
  const data = new Uint8Array(N * N * 4);
  rasters.forEach((r, c) => {
    if (r.n === N) {
      for (let i = 0; i < N * N; i++) data[4 * i + c] = r.data[i];
      return;
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) data[4 * (y * N + x) + c] = Math.round(255 * sampleRaster(r, (x + 0.5) / N, (y + 0.5) / N));
  });
  // (named by its key in the worker's cache keys, which are JSON)
  lastAtlas = { key, n: N, data, toJSON: () => key };
  return lastAtlas;
}

// ---------------------------------------------------------------- spatial

// Masks with an effect that looks at neighbouring pixels.
export function hasSpatial(masks) {
  return (masks || []).some((m) => m.fx.blur > 0 || m.fx.pixelate > 0 || m.fx.sketch > 0 || m.fx.denoise > 0 || m.fx.replace > 0);
}

// ---------------------------------------------------------------- background replacement
// A mask's Replace puts a color or a picture (the photo's backdrop, kept with its edits) where the mask covers. At a soft edge (hair, fur) a pixel is part subject, part
// background, c = (1 - w) F + w B: the old background's share is taken out and the new one's put in, out = c + w (N - B), with B the old background there, estimated from the
// pixels nearby that are wholly background (a push-pull of the covered pixels: the finest level of a pyramid that has enough of them). So no halo of the old background
// stays around the subject.

// '#rrggbb' as linear RGB.
export function hexLinear(hex) {
  const v = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#808080';
  return [1, 3, 5].map((i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
}

// How much a pixel the mask covers by `w` counts as wholly background for the estimate (only the nearly whole ones: a pixel of the edge holds some of the subject).
export const knownBackground = (w) => Math.min(1, Math.max(0, (w - 0.85) / 0.15)) ** 2;

// The pyramid of (c k, k) a background estimate reads (level 0 the picture; each next half the size, 2 x 2 means, as the GPU's mipmaps), RGBA.
export function backgroundLevels(src, known, w, h) {
  const levels = [];
  let data = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const k = known[i];
    data[4 * i] = src[3 * i] * k;
    data[4 * i + 1] = src[3 * i + 1] * k;
    data[4 * i + 2] = src[3 * i + 2] * k;
    data[4 * i + 3] = k;
  }
  let lw = w;
  let lh = h;
  levels.push({ w, h, data });
  while (lw > 1 || lh > 1) {
    const nw = Math.max(1, lw >> 1);
    const nh = Math.max(1, lh >> 1);
    const next = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const x0 = Math.min(lw - 1, 2 * x);
        const x1 = Math.min(lw - 1, 2 * x + 1);
        const y0 = Math.min(lh - 1, 2 * y);
        const y1 = Math.min(lh - 1, 2 * y + 1);
        for (let c = 0; c < 4; c++) next[4 * (y * nw + x) + c] = 0.25 * (data[4 * (y0 * lw + x0) + c] + data[4 * (y0 * lw + x1) + c] + data[4 * (y1 * lw + x0) + c] + data[4 * (y1 * lw + x1) + c]);
      }
    }
    data = next;
    lw = nw;
    lh = nh;
    levels.push({ w: lw, h: lh, data });
  }
  return levels;
}

// A level read between its pixels at (u, v) in 0..1, as a texture is.
function levelAt(L, u, v, out) {
  const fx = Math.min(L.w - 1, Math.max(0, u * L.w - 0.5));
  const fy = Math.min(L.h - 1, Math.max(0, v * L.h - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(L.w - 1, x0 + 1);
  const y1 = Math.min(L.h - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  for (let c = 0; c < 4; c++) {
    const a = L.data[4 * (y0 * L.w + x0) + c] * (1 - ax) + L.data[4 * (y0 * L.w + x1) + c] * ax;
    const b = L.data[4 * (y1 * L.w + x0) + c] * (1 - ax) + L.data[4 * (y1 * L.w + x1) + c] * ax;
    out[c] = a * (1 - ay) + b * ay;
  }
  return out;
}

// The old background at (u, v) (gpu/renderer.js LOCAL_SPATIAL does the same with mipmaps): from the coarsest level, each finer one taking over where it has enough.
export function backgroundAt(levels, u, v, out = [0, 0, 0]) {
  const s = [0, 0, 0, 0];
  for (let l = levels.length - 1; l >= 0; l--) {
    levelAt(levels[l], u, v, s);
    const a = s[3];
    if (!(a > 1e-6)) continue;
    const t = l === levels.length - 1 ? 1 : Math.min(1, a * 4);
    for (let c = 0; c < 3; c++) out[c] += (s[c] / a - out[c]) * t;
  }
  return out;
}

// The backdrop picture ({ w, h, data: linear RGB }) blurred by `blur` (0..1, up to 3% of its longer side), kept on it for the next frame.
export function blurredBackdrop(bd, blur) {
  if (!bd || !(blur > 0)) return bd;
  bd.blurred ||= new Map();
  const key = Math.round(blur * 100);
  if (!bd.blurred.has(key)) {
    if (bd.blurred.size > 3) bd.blurred.clear();
    const r = Math.max(1, Math.round((key / 100) * 0.03 * Math.max(bd.w, bd.h)));
    const serial = `${bd.serial}:${key}`;
    bd.blurred.set(key, { w: bd.w, h: bd.h, data: boxBlur(bd.data, bd.w, bd.h, r, { channels: 3, passes: 3 }), serial, toJSON: () => serial });
  }
  return bd.blurred.get(key);
}

// Where (u, v) of the whole picture (0..1) is in a backdrop that covers it (its middle, cut to the picture's shape).
export function backdropUv(u, v, aspect, bdAspect) {
  return bdAspect > aspect ? [0.5 + ((u - 0.5) * aspect) / bdAspect, v] : [u, 0.5 + ((v - 0.5) * bdAspect) / aspect];
}

function backdropAt(bd, u, v, out) {
  const fx = Math.min(bd.w - 1, Math.max(0, u * bd.w - 0.5));
  const fy = Math.min(bd.h - 1, Math.max(0, v * bd.h - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(bd.w - 1, x0 + 1);
  const y1 = Math.min(bd.h - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  for (let c = 0; c < 3; c++) {
    const a = bd.data[3 * (y0 * bd.w + x0) + c] * (1 - ax) + bd.data[3 * (y0 * bd.w + x1) + c] * ax;
    const b = bd.data[3 * (y1 * bd.w + x0) + c] * (1 - ax) + bd.data[3 * (y1 * bd.w + x1) + c] * ax;
    out[c] = a * (1 - ay) + b * ay;
  }
  return out;
}

const lum = (p, i) => 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];

// The spatial effects of masks on linear RGB (w x h), before tone mapping
// (gpu/renderer.js mirrors this): blur (radius up to 2% of the picture),
// pixelate (tiles up to 4%) and sketch (pencil outlines over light colors),
// each blended in by the mask's weight. `local` as for toneMap.
// `local.frame` ({ x, y, width, height }): the picture is a tile of a bigger one, whose corner sits at x, y of a width x height whole; the masks and sizes are the whole picture's.
export function applySpatial(rgb, w, h, local) {
  const fr = local.frame || { x: 0, y: 0, width: w, height: h };
  const big = Math.max(fr.width, fr.height);
  const aspect = fr.width / fr.height;
  let out = rgb;
  for (const m of local.masks) {
    const { blur = 0, pixelate = 0, sketch = 0, denoise = 0, replace = 0 } = m.fx;
    if (!(blur > 0 || pixelate > 0 || sketch > 0 || denoise > 0 || replace > 0)) continue;
    const weight = new Float32Array(w * h);
    let any = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = (x + 0.5 + fr.x) / fr.width;
        const ny = (y + 0.5 + fr.y) / fr.height;
        let d = null;
        if (local.depth) d = local.depth[Math.min(local.dh - 1, Math.floor(ny * local.dh)) * local.dw + Math.min(local.dw - 1, Math.floor(nx * local.dw))];
        const v = maskWeight(m, nx, ny, aspect, d);
        weight[y * w + x] = v;
        any = any || v > 0;
      }
    }
    if (!any) continue;
    const src = out;
    const next = new Float32Array(src);
    const blend = (i, r, g, b, k) => {
      next[3 * i] += (r - next[3 * i]) * k;
      next[3 * i + 1] += (g - next[3 * i + 1]) * k;
      next[3 * i + 2] += (b - next[3 * i + 2]) * k;
    };
    if (denoise > 0) {
      // Noise reduction: a bilateral filter, averaging the neighbors that look like the pixel (so edges stay). Radius 1 to 4 and the tolerance grow with the amount; the tolerance follows the brightness.
      const R = 1 + Math.floor(denoise * 3.99);
      const sp = 0.5 * R + 0.5;
      const at = (x, y, c) => src[3 * (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) + c];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!(weight[i] > 0)) continue;
          const r0 = src[3 * i];
          const g0 = src[3 * i + 1];
          const b0 = src[3 * i + 2];
          const sig = (0.03 + 0.15 * denoise) * (lum(src, 3 * i) + 0.02);
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let sw = 0;
          for (let dy = -R; dy <= R; dy++) {
            for (let dx = -R; dx <= R; dx++) {
              const r = at(x + dx, y + dy, 0);
              const g = at(x + dx, y + dy, 1);
              const b = at(x + dx, y + dy, 2);
              const dc = (r - r0) ** 2 + (g - g0) ** 2 + (b - b0) ** 2;
              const k = Math.exp(-(dx * dx + dy * dy) / (2 * sp * sp) - dc / (2 * sig * sig));
              sr += k * r;
              sg += k * g;
              sb += k * b;
              sw += k;
            }
          }
          blend(i, sr / sw, sg / sw, sb / sw, weight[i]);
        }
      }
    }
    if (blur > 0) {
      const b = boxBlur(src, w, h, Math.max(1, Math.round(blur * 0.02 * big * 0.5)), { channels: 3, passes: 2 });
      for (let i = 0; i < w * h; i++) if (weight[i] > 0) blend(i, b[3 * i], b[3 * i + 1], b[3 * i + 2], weight[i]);
    }
    if (pixelate > 0) {
      const s = Math.max(2, Math.floor(pixelate * 0.04 * big));
      // (the blocks line up with the whole picture's)
      for (let by = -(((fr.y % s) + s) % s); by < h; by += s) {
        for (let bx = -(((fr.x % s) + s) % s); bx < w; bx += s) {
          let r = 0;
          let g = 0;
          let bl = 0;
          let n = 0;
          for (let y = Math.max(0, by); y < Math.min(h, by + s); y++) {
            for (let x = Math.max(0, bx); x < Math.min(w, bx + s); x++) {
              const i = 3 * (y * w + x);
              r += src[i];
              g += src[i + 1];
              bl += src[i + 2];
              n++;
            }
          }
          for (let y = Math.max(0, by); y < Math.min(h, by + s); y++) for (let x = Math.max(0, bx); x < Math.min(w, bx + s); x++) {
            const i = y * w + x;
            if (weight[i] > 0) blend(i, r / n, g / n, bl / n, weight[i]);
          }
        }
      }
    }
    if (sketch > 0) {
      const L = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) L[i] = Math.log2(lum(src, 3 * i) + 1e-4);
      const at = (x, y) => L[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!(weight[i] > 0)) continue;
          const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
          const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
          const g = Math.hypot(gx, gy) / 4;
          const e = Math.min(1, Math.max(0, (g - 0.15) / 0.6));
          const l = lum(src, 3 * i);
          // Light, washed colors with dark strokes along the edges.
          const k = 1.25 * (1 - 0.85 * e);
          blend(i, (0.65 * src[3 * i] + 0.35 * l) * k, (0.65 * src[3 * i + 1] + 0.35 * l) * k, (0.65 * src[3 * i + 2] + 0.35 * l) * k, weight[i] * sketch);
        }
      }
    }
    if (replace > 0) {
      // (the new background in the colors the picture is in here: local.toScene, from display-linear RGB)
      const T = local.toScene || [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const bd = m.bgPicture && local.backdrop ? blurredBackdrop(local.backdrop, m.bgBlur) : null;
      const color = hexLinear(m.bg);
      const known = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) known[i] = knownBackground(weight[i]);
      const levels = backgroundLevels(src, known, w, h);
      const B = [0, 0, 0];
      const N = [0, 0, 0];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const k = weight[i] * replace;
          if (!(k > 0)) continue;
          B[0] = B[1] = B[2] = 0;
          backgroundAt(levels, (x + 0.5) / w, (y + 0.5) / h, B);
          if (bd) {
            const [bu, bv] = backdropUv((x + 0.5 + fr.x) / fr.width, (y + 0.5 + fr.y) / fr.height, aspect, bd.w / bd.h);
            backdropAt(bd, bu, bv, N);
          } else [N[0], N[1], N[2]] = color;
          for (let c = 0; c < 3; c++) next[3 * i + c] += k * (T[3 * c] * N[0] + T[3 * c + 1] * N[1] + T[3 * c + 2] * N[2] - B[c]);
        }
      }
    }
    out = next;
  }
  return out;
}
