// Local Adjustments' Depth effect: a mask (brush, radial, linear or by depth) with `fx.depth` moves the depth under it nearer (below 0) or farther (above 0) before the
// depth of field blur is drawn, as a lens blur's refine brush does. The measured depth is kept as it is: the change is added to the depth the blur, the focus click,
// the depth ruler and the depth masks read (worker.js applyDepthEdits, ProcessedPicture.setDepthEdit), never to the depth kept with the photo.

import { maskWeight, resolveMasks } from './local.js';

// How far the depth moves at full strength (Depth at -100 or 100 with the mask's full weight), in focus units: about a third of the depth ruler.
export const DEPTH_PUSH = 1;

// The masks that move the depth: on, with a Depth effect.
export function depthEditMasks(masks) {
  return (masks || []).filter((m) => m && m.on && m.fx && Number.isFinite(m.fx.depth) && m.fx.depth !== 0);
}

// What the depth change depends on, as text: '' when no mask moves the depth.
export function depthEditKey(masks) {
  const list = depthEditMasks(masks);
  return list.length ? JSON.stringify(list.map(({ kind, invert, strength, x, y, w, h, feather, angle, width, near, far, strokes, size, aspect, depth, u0, v0, focus0, limit, tol, fx }) => [kind, invert, strength, x, y, w, h, feather, angle, width, near, far, strokes, size, aspect, depth, u0, v0, focus0, limit, tol, fx.depth])) : '';
}

// The change for each pixel of a w x h depth map (focus units, rows top to bottom), or null when nothing moves. `depth`: that depth (focus units) for the depth masks and
// a brush's depth limit; `frame` { x, y, width, height }: where a tile of a bigger picture sits in it (the masks are placed on the whole picture); `move`: the scene's
// movement per unit of viewpoint ({ kx, ky, still }, worker.js sceneMoveScale; or `k` for both), for the painted masks, which are moved to the middle viewpoint the depth map
// is seen from.
export function depthOffsets(masks, depth, w, h, { frame = null, k = 0, move = null } = {}) {
  const list = depthEditMasks(masks);
  if (!list.length || !(w > 0 && h > 0)) return null;
  const resolved = resolveMasks(list, { anchor: { k, ...move, u: 0, v: 0, focus: 0 } });
  const FW = frame ? frame.width : w;
  const FH = frame ? frame.height : h;
  const ox = frame ? frame.x : 0;
  const oy = frame ? frame.y : 0;
  const aspect = FW / FH;
  const out = new Float32Array(w * h);
  for (const m of resolved) {
    const amount = m.fx.depth * DEPTH_PUSH;
    if (!amount) continue;
    for (let y = 0; y < h; y++) {
      const ny = (oy + y + 0.5) / FH;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const d = depth ? depth[i] : null;
        const wt = maskWeight(m, (ox + x + 0.5) / FW, ny, aspect, Number.isFinite(d) ? d : null);
        if (wt > 0) out[i] += amount * wt;
      }
    }
  }
  return out;
}

// `depth` with the change added (a new array), or `depth` itself when nothing moves. `scale`: depth units per focus unit (1 for focus units; a processed photo's lambda
// per focus unit), with `toFocus` turning its values into focus units for the masks that read the depth.
export function editedDepth(masks, depth, w, h, { frame = null, k = 0, move = null, scale = 1, toFocus = null } = {}) {
  if (!depth || !depthEditMasks(masks).length) return depth;
  const focus = toFocus ? Float32Array.from(depth, toFocus) : depth;
  const off = depthOffsets(masks, focus, w, h, { frame, k, move });
  if (!off) return depth;
  const out = new Float32Array(depth.length);
  for (let i = 0; i < out.length; i++) out[i] = depth[i] + off[i] * scale;
  return out;
}
