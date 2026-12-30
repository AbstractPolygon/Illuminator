// Retouching: spot removal (clone and heal), the healing brush and red-eye. gpu/renderer.js mirrors applySpots.
//
// A spot copies a patch from another place onto a blemish, over a soft round edge. Each spot is { id, on, mode ('heal' | 'clone'), x, y (the blemish's center, fractions of the
// picture), r (its radius, a fraction of the picture's longer side), feather (0..1, how much of the radius fades out), opacity (0..1), sx, sy (the source patch's center),
// depth, sdepth (the depth of the scene at the blemish and at the source, focus units: from the depth map when the spot was made, then measured with the tracking model
// where it is downloaded, worker.js trackSpot), u0, v0, focus0 (the viewpoint and the focus the spot was made at), and where they were measured: mdepth, smdepth (the depth
// map's values, for a light field's picture past its lens edge, which moves by them), pdepth (a stroke's depth at each path point), open0 (the aperture was open), tracked
// (measured by the tracking model) }.
//
// Anchored to the scene: the picture is made from a viewpoint (u, v) at a focus, and a point of the scene moves with the viewpoint by its depth. resolveSpots moves the
// blemish and the source by how far that is from where the spot was made, each by its depth, so the spot stays on the same blemish as the viewpoint or the focus changes.
// kx and ky turn the movement into fractions of the picture's width and height (see sceneMoveScale in worker.js).
//
// How a point at depth z moves (sceneMove), as the renderer moves it:
// - a light field: by z (u, v) inside the lens, whatever the focus (a refocused picture shifts each view against the aperture's middle, so it moves as a single view does);
//   past the lens edge the picture is moved on by the depth map (worker.js splitView), so by (zm - f) for the rest of the way, zm the depth map's value there and f the
//   depth held still then (the focus with the aperture open, else 0). `inside(u, v, open)` gives the part of (u, v) inside the lens.
// - a processed photo (one picture with a depth): by (z - still) (u, v), whatever the focus, its viewpoints held to the picture's (clamp).

import { smoothstepSafe as smooth } from './helpers.js';
import { reachToward } from './viewextend.js';

export const MAX_SPOTS = 32;
// The most round dabs (a spot is one, a stroke many) one picture uses.
export const MAX_DABS = 96;
export const MAX_PATH = 64;
export const SPOT_MODES = ['heal', 'clone', 'redeye'];

const newId = () => Math.random().toString(36).slice(2, 10);

export function defaultSpot() {
  return { id: newId(), on: true, mode: 'heal', x: 0.5, y: 0.5, r: 0.03, feather: 0.5, opacity: 1, sx: 0.56, sy: 0.5, depth: 0, sdepth: 0, u0: 0, v0: 0, focus0: 0 };
}

// A spot's settings (Retouch's Copy and Paste): its type, size, feather and opacity, not where or how far it is. Red-eye is a different tool, so a red-eye spot stays one, and
// a spot given a red-eye spot's settings keeps its type.
export function spotSettings(s) {
  return { mode: s.mode, r: s.r, feather: s.feather, opacity: s.opacity };
}

export function withSettings(s, settings) {
  const eye = s.mode === 'redeye' || settings.mode === 'redeye';
  return { ...s, ...settings, mode: eye ? s.mode : settings.mode };
}

export function parseSpots(text) {
  let list;
  try {
    list = JSON.parse(text || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => s && typeof s === 'object')
    .slice(0, MAX_SPOTS)
    .map((s, i) => {
      const d = defaultSpot();
      const out = { ...d, id: typeof s.id === 'string' && s.id ? s.id : `s${i}` };
      // A saved file can hold anything: a field of the wrong type falls back to the default instead of turning into NaN in the render.
      for (const [k, def] of Object.entries(d)) {
        if (k === 'id') continue;
        if (typeof def === 'number') out[k] = typeof s[k] === 'number' && Number.isFinite(s[k]) ? s[k] : def;
        else if (typeof def === 'boolean') out[k] = typeof s[k] === 'boolean' ? s[k] : def;
      }
      out.mode = SPOT_MODES.includes(s.mode) ? s.mode : 'heal';
      if (Array.isArray(s.path)) {
        const path = s.path.filter((p) => Array.isArray(p) && p.length >= 2 && p.slice(0, 2).every((v) => typeof v === 'number' && Number.isFinite(v))).slice(0, MAX_PATH).map((p) => [p[0], p[1]]);
        if (path.length) out.path = path;
      }
      for (const k of ['mdepth', 'smdepth']) if (typeof s[k] === 'number' && Number.isFinite(s[k])) out[k] = s[k];
      for (const k of ['open0', 'tracked']) if (typeof s[k] === 'boolean') out[k] = s[k];
      if (out.path && Array.isArray(s.pdepth) && s.pdepth.length === out.path.length && s.pdepth.every((v) => typeof v === 'number' && Number.isFinite(v))) out.pdepth = s.pdepth.slice();
      out.r = Math.min(0.5, Math.max(0.002, out.r));
      out.feather = Math.min(1, Math.max(0, out.feather));
      out.opacity = Math.min(1, Math.max(0, out.opacity));
      return out;
    });
}

// The part of a viewpoint (u, v) inside a light field's lenses, from the edges worker.js viewEdges gives ({ aperture, single, limit }): a refocused picture's (`open`) or a
// single view's in that direction.
export function insideFrom(edges) {
  if (!edges) return null;
  return (u, v, open) => {
    const len = Math.hypot(u, v);
    const R = open ? edges.aperture : reachToward({ dirs: edges.single.length, radius: edges.single }, u, v) * (edges.limit || 1);
    if (!(len > 0) || !(R > 0) || !(len > R)) return [u, v];
    return [(u * R) / len, (v * R) / len];
  };
}

// Where a point at depth `z` (and `zm` in the depth map) is in the picture `view` ({ u, v, focus, open }) is made at, in fractions of the picture, from where it is at
// the middle viewpoint.
function placeIn(a, view, z, zm) {
  const kx = a.kx ?? a.k ?? 0;
  const ky = a.ky ?? a.k ?? 0;
  if (Number.isFinite(a.still)) {
    const [u, v] = a.clamp ? a.clamp(view.u || 0, view.v || 0) : [view.u || 0, view.v || 0];
    return [kx * u * (z - a.still), ky * v * (z - a.still)];
  }
  const u = view.u || 0;
  const v = view.v || 0;
  const f = view.focus || 0;
  const [ui, vi] = a.inside ? a.inside(u, v, view.open ?? f !== 0) : [u, v];
  return [kx * (ui * z + (u - ui) * (zm - f)), ky * (vi * z + (v - vi) * (zm - f))];
}

// How far a point of the scene at `depth` (`mdepth` in the depth map, past a light field's lens edge; the same when not given) has moved, [x, y] in fractions of the
// picture, from where something stuck to the scene was made (`made`: { u0, v0, focus0, open0 }, the viewpoint there, the depth held still past the edge and whether the
// aperture was open) to the picture `anchor` is for: { u, v, focus, open (the same for it), kx, ky, still, clamp, inside (see above) }.
export function sceneMove(anchor, depth, made, mdepth = depth) {
  const a = anchor || {};
  if ((!(a.kx ?? a.k) && !(a.ky ?? a.k)) || !Number.isFinite(depth)) return [0, 0];
  const zm = Number.isFinite(mdepth) ? mdepth : depth;
  const now = placeIn(a, a, depth, zm);
  const then = placeIn(a, { u: made.u0, v: made.v0, focus: made.focus0, open: made.open0 }, depth, zm);
  return [now[0] - then[0], now[1] - then[1]];
}

// A spot's depths in the depth map (its extension past the lens edge moves by them): those read when it was measured, else its depths.
const mapDepth = (s) => (Number.isFinite(s.mdepth) ? s.mdepth : s.depth);
const mapSourceDepth = (s) => (Number.isFinite(s.smdepth) ? s.smdepth : s.sdepth);
// A stroke's depth at each path point (pdepth, measured along it), else the spot's.
const pathDepth = (s, i) => (s.pdepth && Number.isFinite(s.pdepth[i]) ? s.pdepth[i] : s.depth);

// The spot as the picture `anchor` is for sees it, as if made there: the same spot (it is drawn in the same place in every picture), its places those of this picture. For
// moving and drawing a spot on the picture shown.
export function rebaseSpot(s, anchor) {
  const [dx, dy] = sceneMove(anchor, s.depth, s, mapDepth(s));
  const [sdx, sdy] = sceneMove(anchor, s.sdepth, s, mapSourceDepth(s));
  const a = anchor || {};
  const [u0, v0] = a.clamp ? a.clamp(a.u || 0, a.v || 0) : [a.u || 0, a.v || 0];
  const out = { ...s, x: s.x + dx, y: s.y + dy, sx: s.sx + sdx, sy: s.sy + sdy, u0, v0, focus0: Number.isFinite(a.still) ? s.focus0 : a.focus || 0, open0: a.open ?? (a.focus || 0) !== 0 };
  if (s.path) {
    out.path = s.path.map(([px, py], i) => {
      const [qx, qy] = s.pdepth ? sceneMove(anchor, pathDepth(s, i), s, mapDepth(s) + pathDepth(s, i) - s.depth) : [dx, dy];
      return [px + qx, py + qy];
    });
  }
  return out;
}

// A stroke's depth at `at` along its path (path point index and fraction).
function depthAlong(s, at) {
  const i = Math.max(0, Math.min(s.path.length - 1, Math.floor(at)));
  const j = Math.min(s.path.length - 1, i + 1);
  const t = at - i;
  return pathDepth(s, i) * (1 - t) + pathDepth(s, j) * t;
}

// The spots as one picture sees them: moved for the viewpoint and the focus (`anchor`, see sceneMove), for the scene they were anchored in, and strokes expanded into round
// dabs. Only spots that are on.
export function resolveSpots(spots, anchor = {}) {
  const dabs = [];
  for (const s of spots || []) {
    if (!s.on) continue;
    const [dx, dy] = sceneMove(anchor, s.depth, s, mapDepth(s));
    const [sdx, sdy] = sceneMove(anchor, s.sdepth, s, mapSourceDepth(s));
    // the source's offset from the blemish, after both have moved
    const ox = s.sx + sdx - (s.x + dx);
    const oy = s.sy + sdy - (s.y + dy);
    const points = s.path && s.path.length > 1 ? s.path : [[s.x, s.y]];
    // dabs along the path, spaced by a third of the radius (wider when the picture would get too many)
    const along = [];
    let spacing = Math.max(0.35 * s.r, 1e-3);
    const length = points.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
    spacing = Math.max(spacing, length / Math.max(1, Math.floor(MAX_DABS / 2)));
    let carry = 0;
    along.push([points[0][0], points[0][1], 0]);
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      const seg = Math.hypot(bx - ax, by - ay);
      if (!seg) continue;
      let t = spacing - carry;
      while (t <= seg) {
        along.push([ax + ((bx - ax) * t) / seg, ay + ((by - ay) * t) / seg, i - 1 + t / seg]);
        t += spacing;
      }
      carry = (carry + seg) % spacing;
    }
    if (points.length > 1) along.push([points[points.length - 1][0], points[points.length - 1][1], points.length - 1]);
    for (const [px, py, at] of along) {
      if (dabs.length >= MAX_DABS) break;
      // (a stroke measured along its path: each dab moves by the depth there, its source with the source)
      const [qx, qy] = s.pdepth && Number.isFinite(at) ? sceneMove(anchor, depthAlong(s, at), s, mapDepth(s) + depthAlong(s, at) - s.depth) : [dx, dy];
      const x = px + qx;
      const y = py + qy;
      dabs.push({ ...s, path: undefined, x, y, sx: x - qx + dx + ox, sy: y - qy + dy + oy });
    }
  }
  return dabs;
}

// For the GPU: two vec4 per dab.
export function packSpots(resolved) {
  const list = resolved.slice(0, MAX_DABS);
  const a = new Float32Array(4 * MAX_DABS);
  const b = new Float32Array(4 * MAX_DABS);
  list.forEach((s, i) => {
    a.set([s.x, s.y, s.r, s.feather], 4 * i);
    b.set([s.sx, s.sy, s.opacity, s.mode === 'heal' ? 1 : s.mode === 'redeye' ? 2 : 0], 4 * i);
  });
  return { count: list.length, a, b };
}

// The ring the heal compares colors on, in units of the spot's radius, and its taps.
export const RING_RADIUS = 1.25;
export const RING_TAPS = 8;

// Linear RGB (w x h) with the spots applied. `resolved` from resolveSpots.
export function applySpots(rgb, w, h, resolved) {
  if (!resolved || !resolved.length) return rgb;
  const out = Float32Array.from(rgb);
  const big = Math.max(w, h);
  const at = (x, y, c) => rgb[3 * (Math.min(h - 1, Math.max(0, Math.floor(y))) * w + Math.min(w - 1, Math.max(0, Math.floor(x)))) + c];
  for (const s of resolved) {
    const R = s.r * big;
    const cx = s.x * w;
    const cy = s.y * h;
    const dx = (s.sx - s.x) * w;
    const dy = (s.sy - s.y) * h;
    const shift = [0, 0, 0];
    if (s.mode === 'heal') {
      // The median of the ring's differences (a blemish that reaches the ring does not pull the color).
      const diffs = [[], [], []];
      for (let t = 0; t < RING_TAPS; t++) {
        const a = (2 * Math.PI * t) / RING_TAPS;
        const ox = Math.cos(a) * R * RING_RADIUS;
        const oy = Math.sin(a) * R * RING_RADIUS;
        for (let c = 0; c < 3; c++) diffs[c].push(at(cx + ox, cy + oy, c) - at(cx + ox + dx, cy + oy + dy, c));
      }
      for (let c = 0; c < 3; c++) {
        diffs[c].sort((p, q) => p - q);
        shift[c] = (diffs[c][RING_TAPS / 2 - 1] + diffs[c][RING_TAPS / 2]) / 2;
      }
    }
    const x0 = Math.max(0, Math.floor(cx - R));
    const x1 = Math.min(w - 1, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R));
    const y1 = Math.min(h - 1, Math.ceil(cy + R));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / R;
        if (d >= 1) continue;
        const wgt = s.opacity * (1 - smooth(1 - s.feather, 1, d));
        if (wgt <= 0) continue;
        if (s.mode === 'redeye') {
          const i = 3 * (y * w + x);
          const [r, g, b] = [out[i], out[i + 1], out[i + 2]];
          const red = Math.min(1, Math.max(0, ((r - Math.max(g, b)) / (r + 1e-3)) * 2));
          const neutral = (g + b) / 2;
          const k = wgt * red;
          out[i] = r + (neutral * 0.6 - r) * k;
          out[i + 1] = g + (g * 0.6 - g) * k;
          out[i + 2] = b + (b * 0.6 - b) * k;
          continue;
        }
        for (let c = 0; c < 3; c++) {
          const src = Math.max(0, at(x + dx, y + dy, c) + shift[c]);
          const i = 3 * (y * w + x) + c;
          out[i] = out[i] + (src - out[i]) * wgt;
        }
      }
    }
  }
  return out;
}
