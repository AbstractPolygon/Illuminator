// Depth editing (Local Adjustments' depth effects): a mask (brush, subject, radial, linear or by depth) changes the depth under it before anything reads it:
//   fx.depthFill  (0..1)  Fill: the depth under the mask made again from the depth around it (glass, thin wires, a sky the measurement got wrong), as a membrane
//                         stretched over the mask from its edges (pushPullFill);
//   fx.depthSmooth (0..1) Smooth: the depth under the mask averaged over a neighborhood that grows with the amount (splotches, noise);
//   fx.depthSet   (0..1)  Set: the depth under the mask taken to one depth, the mask's `depthTo` (focus units; picked from the photo);
//   fx.depth     (-1..1)  Move: the depth under the mask moved nearer (below 0) or farther (above 0), as a lens blur's refine brush does.
// They are applied in that order, each blended in by the mask's weight and amount. The measured depth is kept as it is: the change is added to the depth the blur, the
// focus click, the depth ruler, the depth view, the depth masks and the viewpoint of a processed photo read (worker.js applyDepthEdits, ProcessedPicture.setDepthEdit),
// never to the depth kept with the photo. The masks' weights are read from the depth before any change, so a depth mask selects what was measured.

import { maskWeight, resolveMasks, subjectSourceKey, subjectSerial } from './local.js';
import { boxBlur } from './helpers.js';

// How far the depth moves at full strength (Move at -100 or 100 with the mask's full weight), in focus units: about a third of the depth ruler.
export const DEPTH_PUSH = 1;
// The depth effects (in core/local.js's fx), in the order they are applied.
export const DEPTH_FX = ['depthFill', 'depthSmooth', 'depthSet', 'depth'];
// Smooth's neighborhood at 100: a radius of this fraction of the picture's longer side.
export const SMOOTH_REACH = 0.03;

const amountOf = (m, k) => (m.fx && Number.isFinite(m.fx[k]) ? m.fx[k] : 0);

// The masks that change the depth: on, with a depth effect.
export function depthEditMasks(masks) {
  return (masks || []).filter((m) => m && m.on && m.fx && DEPTH_FX.some((k) => amountOf(m, k) !== 0));
}

// Whether a change of the masks needs the depth around them (Fill and Smooth): a tile cannot be edited on its own.
const reachesOut = (list) => list.some((m) => amountOf(m, 'depthFill') > 0 || amountOf(m, 'depthSmooth') > 0);

// What the depth change depends on, as text: '' when no mask changes the depth.
export function depthEditKey(masks) {
  const list = depthEditMasks(masks);
  // (a subject mask by what it was asked, its edge and whether its coverage has come: subjectSerial)
  return list.length ? JSON.stringify(list.map((m) => {
    const { kind, invert, strength, x, y, w, h, feather, angle, width, near, far, strokes, size, aspect, depth, u0, v0, focus0, limit, tol, depthTo, grow, soft, fx } = m;
    const subject = kind === 'subject' ? [subjectSourceKey(m), subjectSerial(m)] : null;
    return [kind, invert, strength, x, y, w, h, feather, angle, width, near, far, strokes, size, aspect, depth, u0, v0, focus0, limit, tol, depthTo, grow, soft, subject, DEPTH_FX.map((k) => amountOf({ fx }, k))];
  })) : '';
}

// A mask's weight over a w x h depth (focus units, or null), for a mask resolved (core/local.js resolveMasks).
function weights(m, depth, w, h, frame) {
  const FW = frame ? frame.width : w;
  const FH = frame ? frame.height : h;
  const ox = frame ? frame.x : 0;
  const oy = frame ? frame.y : 0;
  const aspect = FW / FH;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const ny = (oy + y + 0.5) / FH;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const d = depth ? depth[i] : null;
      out[i] = maskWeight(m, (ox + x + 0.5) / FW, ny, aspect, Number.isFinite(d) ? d : null);
    }
  }
  return out;
}

// `values` (w x h) filled where `known` (0..1, how much each value is to be kept) is low from the values around, smoothly: a pyramid of weighted means, each level half
// the size of the one before, taken down to one cell, then back up, each level filling what it was missing from the coarser one ("push-pull"). Values with weight 1
// come back as they were.
export function pushPullFill(values, known, w, h) {
  const levels = [];
  let v = new Float32Array(w * h);
  let k = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const c = Number.isFinite(values[i]) ? Math.min(1, Math.max(0, known[i])) : 0;
    k[i] = c;
    v[i] = c > 0 ? values[i] * c : 0;
  }
  let lw = w;
  let lh = h;
  levels.push({ v, k, w: lw, h: lh });
  while (lw > 1 || lh > 1) {
    const nw = Math.max(1, Math.ceil(lw / 2));
    const nh = Math.max(1, Math.ceil(lh / 2));
    const nv = new Float32Array(nw * nh);
    const nk = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        let sv = 0;
        let sk = 0;
        for (let dy = 0; dy < 2; dy++) {
          const yy = 2 * y + dy;
          if (yy >= lh) continue;
          for (let dx = 0; dx < 2; dx++) {
            const xx = 2 * x + dx;
            if (xx >= lw) continue;
            sv += v[yy * lw + xx];
            sk += k[yy * lw + xx];
          }
        }
        // (kept premultiplied, the weight capped at 1 so a full block counts as one known value)
        const c = Math.min(1, sk);
        nv[y * nw + x] = sk > 0 ? (sv / sk) * c : 0;
        nk[y * nw + x] = c;
      }
    }
    v = nv;
    k = nk;
    lw = nw;
    lh = nh;
    levels.push({ v, k, w: lw, h: lh });
  }
  // back up: each level's missing part from the level above it, read between its cells (bilinear) so the fill is smooth
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l];
    const coarse = levels[l + 1];
    for (let y = 0; y < fine.h; y++) {
      const cy = Math.min(coarse.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const y0 = Math.floor(cy);
      const y1 = Math.min(coarse.h - 1, y0 + 1);
      const ay = cy - y0;
      for (let x = 0; x < fine.w; x++) {
        const i = y * fine.w + x;
        const c = fine.k[i];
        if (c >= 1) continue;
        const cx = Math.min(coarse.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const x0 = Math.floor(cx);
        const x1 = Math.min(coarse.w - 1, x0 + 1);
        const ax = cx - x0;
        const at = (a) => (a[y0 * coarse.w + x0] * (1 - ax) + a[y0 * coarse.w + x1] * ax) * (1 - ay) + (a[y1 * coarse.w + x0] * (1 - ax) + a[y1 * coarse.w + x1] * ax) * ay;
        const ck = at(coarse.k);
        const mean = ck > 0 ? at(coarse.v) / ck : 0;
        fine.v[i] += mean * (1 - c);
        fine.k[i] = 1;
      }
    }
  }
  return Float32Array.from(levels[0].v);
}

// The change of each pixel of a w x h depth map (focus units, rows top to bottom), or null when nothing changes. `depth`: that depth (focus units; Fill, Smooth and Set need
// it, the depth masks and a brush's depth limit read it); `frame` { x, y, width, height }: where a tile of a bigger picture sits in it (the masks are placed on the whole
// picture; a tile whose masks look around takes its change from the whole picture's instead: editedDepth's `whole`); `move`: the scene's movement per unit of viewpoint
// ({ kx, ky, still }, worker.js sceneMoveScale; or `k` for both), for the masks painted on the scene, which are moved to the middle viewpoint the depth map is seen from.
export function depthOffsets(masks, depth, w, h, { frame = null, k = 0, move = null } = {}) {
  const list = depthEditMasks(masks);
  if (!list.length || !(w > 0 && h > 0)) return null;
  const resolved = resolveMasks(list, { anchor: { k, ...move, u: 0, v: 0, focus: 0 } });
  const out = new Float32Array(w * h);
  // the depth as it is being changed (Fill, Smooth and Set look at it; Move only adds)
  const cur = depth ? Float32Array.from(depth) : null;
  const FW = frame ? frame.width : w;
  for (const m of resolved) {
    const wt = weights(m, depth, w, h, frame);
    const fill = Math.min(1, amountOf(m, 'depthFill'));
    const smooth = Math.min(1, amountOf(m, 'depthSmooth'));
    const set = Math.min(1, amountOf(m, 'depthSet'));
    const push = amountOf(m, 'depth') * DEPTH_PUSH;
    if (cur && fill > 0) {
      // (what the mask covers fully is made only from what is around it: the depth counts as known where the weight is low)
      const known = Float32Array.from(wt, (x) => 1 - Math.min(1, x / 0.98));
      const filled = pushPullFill(cur, known, w, h);
      for (let i = 0; i < cur.length; i++) if (wt[i] > 0) cur[i] += (filled[i] - cur[i]) * fill * wt[i];
    }
    if (cur && smooth > 0) {
      // (the radius on the whole picture, in this map's pixels)
      const r = Math.max(1, Math.round(smooth * SMOOTH_REACH * Math.max(FW, frame ? frame.height : h) * (w / FW)));
      const blurred = boxBlur(cur, w, h, r, { passes: 2 });
      for (let i = 0; i < cur.length; i++) if (wt[i] > 0) cur[i] += (blurred[i] - cur[i]) * wt[i];
    }
    if (cur && set > 0 && Number.isFinite(m.depthTo)) {
      for (let i = 0; i < cur.length; i++) if (wt[i] > 0) cur[i] += (m.depthTo - cur[i]) * set * wt[i];
    }
    if (push) for (let i = 0; i < out.length; i++) if (wt[i] > 0) out[i] += push * wt[i];
  }
  if (cur) for (let i = 0; i < out.length; i++) if (Number.isFinite(depth[i])) out[i] += cur[i] - depth[i];
  return out;
}

// `depth` with the change added (a new array), or `depth` itself when nothing changes. `scale`: depth units per focus unit (1 for focus units; a processed photo's lambda
// per focus unit), with `toFocus` turning its values into focus units for the masks and the effects that read the depth. `whole` ({ change, width, height }, from
// wholeDepthChange): the change worked out on the whole picture, read here for a tile at `frame` when its masks look around (Fill, Smooth).
export function editedDepth(masks, depth, w, h, { frame = null, k = 0, move = null, scale = 1, toFocus = null, whole = null } = {}) {
  const list = depthEditMasks(masks);
  if (!depth || !list.length) return depth;
  let off;
  if (frame && whole && reachesOut(list)) off = sampleChange(whole, frame, w, h);
  else off = depthOffsets(list, toFocus ? Float32Array.from(depth, toFocus) : depth, w, h, { frame, k, move });
  if (!off) return depth;
  const out = new Float32Array(depth.length);
  for (let i = 0; i < out.length; i++) out[i] = depth[i] + off[i] * scale;
  return out;
}

// The change on the whole picture (w x h, its depth in focus units after `toFocus`), for its tiles (editedDepth's `whole`). Null when the masks do not look around: a tile
// is then changed on its own, exactly.
export function wholeDepthChange(masks, depth, w, h, { k = 0, move = null, toFocus = null } = {}) {
  const list = depthEditMasks(masks);
  if (!depth || !reachesOut(list)) return null;
  const change = depthOffsets(list, toFocus ? Float32Array.from(depth, toFocus) : depth, w, h, { k, move });
  return change ? { change, width: w, height: h } : null;
}

// The whole picture's change read for a w x h tile at `frame` (bilinear).
function sampleChange(whole, frame, w, h) {
  const { change, width: W, height: H } = whole;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(H - 1, Math.max(0, ((frame.y + y + 0.5) / frame.height) * H - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(H - 1, y0 + 1);
    const ay = sy - y0;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(W - 1, Math.max(0, ((frame.x + x + 0.5) / frame.width) * W - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(W - 1, x0 + 1);
      const ax = sx - x0;
      out[y * w + x] = (change[y0 * W + x0] * (1 - ax) + change[y0 * W + x1] * ax) * (1 - ay) + (change[y1 * W + x0] * (1 - ax) + change[y1 * W + x1] * ax) * ay;
    }
  }
  return out;
}
