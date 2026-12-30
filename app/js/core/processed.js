// Processed .lfp files: pictures exported by Lytro Desktop or shared online
// carry pre-rendered images instead of raw sensor data (see findImageStacks
// in lfp.js). This turns them into a picture the camera view can drive:
//   focus        refocus stack: the images on each side of the focus are
//                blended
//   perspective  images from several viewpoints: the nearest are blended
//   warp/single  all-in-focus image(s) with a depth map: pixels shift by
//                depth to change the viewpoint, and blur is drawn from the
//                depth map (aperture, depth of field, spread, tilt)
//
// Depth is in lambda, Lytro's focus units. The camera controls use focus
// values from -1.6 to 1.6 (as for raw photos); those map linearly onto the
// picture's lambda range.

import { applyDepthOfField, shapeOptions } from './dof.js';
import { fxOptions, applyBokehFx, addFxLight } from './bokehfx.js';
import { smoothDepth } from './depth.js';

// The depth smoothing on the graphics card (the renderer's smoothDepth), or null for the processor's: set by the worker that has the card.
let smoother = null;
export function setProcessedSmoother(f) {
  smoother = f || null;
}
import { nthSmallest } from './typed.js';
import { withExtension, uncoveredMask, depthRange, smoothMask, medianFilter, markNearSide } from './viewextend.js';

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export const FOCUS_RANGE = 1.6;
// Aperture radius in Lytro's aperture coordinates.
export const APERTURE_RADIUS = 0.5;

// Depth map bytes -> { width, height, lambda: Float32Array }.
// `image` is the decoded RGBA ({ width, height, data }) for PNG/BMP maps.
export function decodeDepth(desc, image) {
  const { width: w, height: h } = desc;
  const min = desc.minLambda ?? -10;
  const max = desc.maxLambda ?? 10;
  const bytes = desc.bytes;
  const lambda = new Float32Array(w * h);
  if (desc.representation === 'packedFloat') {
    if (bytes.length < w * h * 4) throw new Error('Depth map is too short');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Little-endian unless that gives values far outside the stated range.
    let little = true;
    let bad = 0;
    for (let i = 0; i < w * h; i += 97) {
      const v = view.getFloat32(i * 4, true);
      if (!Number.isFinite(v) || v < min - 1 || v > max + 1) bad++;
    }
    if (bad > (w * h) / 97 / 4) little = false;
    for (let i = 0; i < w * h; i++) lambda[i] = view.getFloat32(i * 4, little);
  } else {
    let src;
    let stride = 1;
    if (image) {
      src = image.data;
      stride = 4;
    } else if (bytes.length >= w * h) {
      src = bytes;
    } else {
      throw new Error(`Unsupported depth map (${desc.representation})`);
    }
    for (let i = 0; i < w * h; i++) lambda[i] = min + (src[i * stride] / 255) * (max - min);
  }
  return { width: w, height: h, lambda };
}

function percentile(values, p) {
  return nthSmallest(values, Math.min(values.length - 1, Math.max(0, Math.floor(p * (values.length - 1)))));
}

// Bilinear sample of a depth map at image position (x, y) of a w x h image.
function depthAt(depth, w, h, x, y) {
  const dx = Math.min(depth.width - 1, Math.max(0, ((x + 0.5) * depth.width) / w - 0.5));
  const dy = Math.min(depth.height - 1, Math.max(0, ((y + 0.5) * depth.height) / h - 0.5));
  const x0 = Math.floor(dx);
  const y0 = Math.floor(dy);
  const x1 = Math.min(depth.width - 1, x0 + 1);
  const y1 = Math.min(depth.height - 1, y0 + 1);
  const fx = dx - x0;
  const fy = dy - y0;
  const L = depth.lambda;
  const W = depth.width;
  const a = L[y0 * W + x0] * (1 - fx) + L[y0 * W + x1] * fx;
  const b = L[y1 * W + x0] * (1 - fx) + L[y1 * W + x1] * fx;
  return a * (1 - fy) + b * fy;
}

function toLinear(rgba, n) {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[3 * i] = SRGB_TO_LINEAR[rgba[4 * i]];
    out[3 * i + 1] = SRGB_TO_LINEAR[rgba[4 * i + 1]];
    out[3 * i + 2] = SRGB_TO_LINEAR[rgba[4 * i + 2]];
  }
  return out;
}

// RGBA bytes (w x h) reduced to W x H (each no larger): each pixel the average of the area of the picture it covers, partly covered pixels weighed by how much.
export function reducePicture(src, w, h, W, H) {
  // (the weights along one side: for each output position, the first source position and the share of each source position after it)
  const spans = (n, N) => {
    const step = n / N;
    return Array.from({ length: N }, (_, i) => {
      const a = i * step;
      const b = Math.min(n, a + step);
      const first = Math.floor(a);
      const weights = [];
      for (let s = first; s < b; s++) weights.push((Math.min(b, s + 1) - Math.max(a, s)) / step);
      return { first, weights };
    });
  };
  const xs = spans(w, W);
  const ys = spans(h, H);
  // (across first, into a row of W pixels for each source row, then down)
  const rows = new Float32Array(W * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < W; x++) {
      const { first, weights } = xs[x];
      const o = 4 * (y * W + x);
      for (let j = 0; j < weights.length; j++) {
        const s = 4 * (y * w + first + j);
        const f = weights[j];
        rows[o] += src[s] * f;
        rows[o + 1] += src[s + 1] * f;
        rows[o + 2] += src[s + 2] * f;
        rows[o + 3] += src[s + 3] * f;
      }
    }
  }
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const { first, weights } = ys[y];
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let j = 0; j < weights.length; j++) {
        const s = 4 * ((first + j) * W + x);
        const f = weights[j];
        r += rows[s] * f;
        g += rows[s + 1] * f;
        b += rows[s + 2] * f;
        a += rows[s + 3] * f;
      }
      const o = 4 * (y * W + x);
      out[o] = Math.round(r);
      out[o + 1] = Math.round(g);
      out[o + 2] = Math.round(b);
      out[o + 3] = Math.round(a);
    }
  }
  return out;
}

export class ProcessedPicture {
  // images: [{ width, height, data (RGBA bytes), lambda?, u?, v? }], all one
  // size. depth: decodeDepth() result or null. pitchRatio: image pixels per
  // microlens pitch ratio from the file ({ x, y }).
  constructor({ kind, source, images, depth = null, pitchRatio = null }) {
    this.kind = kind;
    this.source = source;
    this.width = images[0].width;
    this.height = images[0].height;
    this.images = images.map((img) => ({ ...img, u: img.u ?? 0, v: img.v ?? 0 }));
    if (kind === 'focus') this.images.sort((a, b) => (a.lambda ?? 0) - (b.lambda ?? 0));
    this.depth = depth;
    // Image pixels shifted per lambda per unit of aperture coordinate.
    this.pxPerLambda = pitchRatio && pitchRatio.x > 0 ? 1 / pitchRatio.x : 1;
    let lo;
    let hi;
    if (kind === 'focus' && this.images.some((i) => i.lambda !== undefined)) {
      lo = this.images[0].lambda ?? 0;
      hi = this.images[this.images.length - 1].lambda ?? 0;
    } else if (depth) {
      lo = percentile(depth.lambda, 0.01);
      hi = percentile(depth.lambda, 0.99);
    } else {
      lo = -1;
      hi = 1;
    }
    if (!(hi > lo)) hi = lo + 1;
    this.lambdaRange = [lo, hi];
    // (a set of views reaches its outermost row and column, extra/viewsetopen.js: the corners are past the radius, reached with Reach)
    const coords = this.images.map((i) => (source === 'views' ? Math.max(Math.abs(i.u), Math.abs(i.v)) : Math.hypot(i.u, i.v)));
    this.radius = kind === 'perspective' ? Math.max(1e-3, ...coords)
      : depth && (kind === 'warp' || kind === 'single') ? APERTURE_RADIUS : 0;
    // (a set of views is moved on by its depth at most one grid step past its outermost row and column: the depth measured between the views is too rough at the edges
    // of things to go farther, inView)
    this.viewBox = source === 'views' && kind === 'perspective' && images.length > 1 && pitchRatio ? this.radius + pitchRatio.x : 0;
  }

  // Edge-aware smoothing of the file's depth map (Depth > Smoothing), guided
  // by the picture scaled to the depth map's size.
  // The picture at the smallest size that still has `maxWidth` pixels across (a Light L16 photo keeps smaller copies, `levels`, for the quick views: zoomed out, or while the
  // viewpoint is dragged, a smaller picture is as sharp on the screen and much quicker to make). The full size one when none is wide enough or none is asked for.
  levelFor(maxWidth) {
    if (!this.levels || !(maxWidth > 0)) return this;
    let best = this;
    for (const l of this.levels) if (l.width >= maxWidth && l.width < best.width) best = l;
    return best;
  }

  // A depth model's depth mixed into the photo's (Camera > Depth > Depth method): `model` is { apply(lambda, w, h) -> lambda } or null for the photo's depth alone. The
  // smoothing is applied again on the mix.
  setModel(model) {
    if (this.levels) for (const l of this.levels) if (l !== this) l.setModel(model);
    if (this.model === model) return;
    this.model = model;
    this.mixed = null;
    if (this.smoothing !== undefined) {
      const amount = this.smoothing;
      this.smoothing = undefined;
      this.setSmoothing(amount);
    }
  }

  setSmoothing(amount) {
    if (this.levels) for (const l of this.levels) if (l !== this) l.setSmoothing(amount);
    if (!this.depth) return;
    if (!this.depthOriginal) this.depthOriginal = this.depth;
    if (this.smoothing === amount) return;
    this.smoothing = amount;
    this.alpha = null;
    let d = this.depthOriginal;
    if (this.model) {
      if (!this.mixed) this.mixed = { ...d, lambda: this.model.apply(d.lambda, d.width, d.height) };
      d = this.mixed;
    }
    if (!(amount > 0)) {
      this.depth = d;
      return;
    }
    // (the picture's linear colors at the depth's pixels: from the linear copy where it is made already, else looked up from the picture there, the same values)
    const first = this.images[0];
    const img = first.linear || null;
    const src = first.data;
    const { width: w, height: h } = this;
    const guide = new Float32Array(d.width * d.height * 3);
    for (let y = 0; y < d.height; y++) {
      const sy = Math.min(h - 1, Math.floor(((y + 0.5) * h) / d.height));
      for (let x = 0; x < d.width; x++) {
        const sx = Math.min(w - 1, Math.floor(((x + 0.5) * w) / d.width));
        const j = sy * w + sx;
        for (let c = 0; c < 3; c++) guide[3 * (y * d.width + x) + c] = img ? img[3 * j + c] : SRGB_TO_LINEAR[src[4 * j + c]];
      }
    }
    // (on the graphics card where there is one, the renderer's smoothDepth, as a raw photo's depth; here if it fails)
    let lambda = null;
    if (smoother) {
      try {
        lambda = smoother(d.lambda, d.width, d.height, guide, { amount });
      } catch (e) {
        console.warn('Depth smoothing on the graphics card failed; smoothing here', e);
        smoother = null;
      }
    }
    this.depth = { ...d, lambda: lambda || smoothDepth(d.lambda, d.width, d.height, guide, { amount }) };
  }

  // The picture at `k` (below 1) times its size, for Render Settings > Resolution: views and animation frames made from it take less time. A kept smaller copy
  // (levels) of that size is used as it is; otherwise the pictures are reduced (each pixel the average of the area it covers) and the depth map is shared (it is read
  // by position), with k times the pixels of shift per lambda. This picture itself for k of 1 or more.
  scaledTo(k) {
    if (!(k > 0 && k < 1)) return this;
    const kept = this.keptLevel(k);
    if (kept) return kept;
    const [width, height] = this.scaledSize(k);
    if (!this.reduced || this.reduced.width !== width || this.reduced.height !== height) {
      this.reduced = {
        width,
        height,
        images: this.images.map((img) => ({ width, height, data: reducePicture(img.data, this.width, this.height, width, height), lambda: img.lambda, u: img.u, v: img.v })),
        copy: null,
      };
    }
    const r = this.reduced;
    if (!r.copy || r.copy.depth !== this.depth) {
      const copy = new ProcessedPicture({ kind: this.kind, source: this.source, images: r.images });
      copy.pxPerLambda = this.pxPerLambda * (width / this.width);
      for (const key of ['depth', 'depthOriginal', 'model', 'mixed', 'smoothing', 'lambdaRange', 'radius', 'viewBox', 'moveFilter', 'veil']) if (this[key] !== undefined) copy[key] = this[key];
      r.copy = copy;
    }
    return r.copy;
  }

  // The size scaledTo(k) gives: [width, height].
  scaledSize(k) {
    if (!(k > 0 && k < 1)) return [this.width, this.height];
    const kept = this.keptLevel(k);
    // (rounded up: a picture made for a video's size is never smaller than it)
    return kept ? [kept.width, kept.height] : [Math.max(1, Math.ceil(this.width * k - 1e-6)), Math.max(1, Math.ceil(this.height * k - 1e-6))];
  }

  keptLevel(k) {
    const width = Math.round(this.width * k);
    const height = Math.round(this.height * k);
    return (this.levels && this.levels.find((l) => l !== this && Math.abs(l.width - width) <= 1 && Math.abs(l.height - height) <= 1)) || null;
  }

  get canDrag() {
    return this.radius > 0;
  }

  get hasDepth() {
    return !!this.depth;
  }

  // Camera focus value (-1.6..1.6) <-> lambda.
  toLambda(alpha) {
    const [lo, hi] = this.lambdaRange;
    return (lo + hi) / 2 + (alpha / FOCUS_RANGE) * ((hi - lo) / 2);
  }

  toAlpha(lambda) {
    const [lo, hi] = this.lambdaRange;
    return Math.max(-FOCUS_RANGE, Math.min(FOCUS_RANGE, ((lambda - (lo + hi) / 2) / ((hi - lo) / 2)) * FOCUS_RANGE));
  }

  lambdaAt(x, y) {
    return this.depth ? depthAt(this.depthGrid(), this.width, this.height, x, y) : null;
  }

  linear(img) {
    if (!img.linear) {
      img.linear = toLinear(img.data, this.width * this.height);
      // (a picture of many views keeps the linear copies of the few used last: every one kept would take three times the views' memory)
      if (this.images.length > 8) {
        this.recent = (this.recent || []).filter((r) => r !== img);
        this.recent.push(img);
        while (this.recent.length > 4) this.recent.shift().linear = null;
      }
    }
    return img.linear;
  }

  // Base picture (linear RGB) for viewpoint (u, v) and focus lambda.
  // The viewpoint (u, v) as far as the picture goes: within viewBox for a set of views, as it is otherwise.
  inView(u, v) {
    const b = this.viewBox;
    return b > 0 ? [Math.max(-b, Math.min(b, u)), Math.max(-b, Math.min(b, v))] : [u, v];
  }

  base(atU, atV, lambda) {
    const [u, v] = this.inView(atU, atV);
    const { images } = this;
    if (this.kind === 'focus' && images.length > 1) {
      let k = 0;
      while (k < images.length - 2 && (images[k + 1].lambda ?? 0) < lambda) k++;
      const a = images[k];
      const b = images[k + 1];
      const span = (b.lambda ?? 0) - (a.lambda ?? 0);
      const t = Math.max(0, Math.min(1, span ? (lambda - (a.lambda ?? 0)) / span : 0));
      const A = this.linear(a);
      const B = this.linear(b);
      const out = new Float32Array(A.length);
      for (let i = 0; i < A.length; i++) out[i] = A[i] + (B[i] - A[i]) * t;
      return out;
    }
    // (a set of views with a depth, source 'views': the nearest view moved the rest of the way by the depth, below, rather than three views blended, which doubles
    // what is not at the focus)
    if (this.blendsViews()) {
      // (with a depth, the viewpoints past the saved ones (a row of three, a raw's two half pictures and the whole one: above or below it, or beyond its ends) are the mix at the nearest point
      // among them, moved the rest of the way by the depth, as the nearest view is below)
      const at = this.depth ? this.anchorOf(u, v) : { u, v };
      const mixed = this.mixViews(at.u, at.v);
      const du = u - at.u;
      const dv = v - at.v;
      if (!this.depth || (Math.abs(du) < 1e-6 && Math.abs(dv) < 1e-6)) return mixed;
      return this.extend(mixed, du, dv);
    }
    // Nearest image, shifted by depth for the viewpoint change.
    const best = this.nearestImage(u, v);
    const src = this.linear(best);
    const du = u - best.u;
    const dv = v - best.v;
    if (!this.depth || (Math.abs(du) < 1e-6 && Math.abs(dv) < 1e-6)) return Float32Array.from(src);
    // The viewpoint is moved on from the picture the way a Lytro photo is moved past its lens edge, nearest surface first, with the background stretched over what a near
    // thing uncovers (core/viewextend.js), so Fill with model can paint what that is (holes): a Light L16 photo, a camera raw or picture with a depth, a set of views past
    // its nearest view.
    return this.extend(src, du, dv);
  }

  // Inverse-distance blend of the three saved viewpoints nearest (u, v).
  mixViews(u, v) {
    const { images, width: w, height: h } = this;
    const near = images
      .map((img) => ({ img, d: Math.hypot(img.u - u, img.v - v) }))
      .sort((p, q) => p.d - q.d)
      .slice(0, 3);
    if (near[0].d < 1e-6) return Float32Array.from(this.linear(near[0].img));
    const ws = near.map((p) => 1 / (p.d * p.d));
    const total = ws.reduce((s, x) => s + x, 0);
    const out = new Float32Array(w * h * 3);
    near.forEach((p, j) => {
      const L = this.linear(p.img);
      const f = ws[j] / total;
      for (let i = 0; i < L.length; i++) out[i] += L[i] * f;
    });
    return out;
  }

  // Whether the picture for a viewpoint among the saved ones is their mix (mixViews): a set of viewpoints other than a set of views with a depth (a raw's two half
  // pictures and the whole one).
  blendsViews() {
    return this.kind === 'perspective' && this.images.length > 1 && !(this.source === 'views' && this.depth);
  }

  // Where the picture for (u, v) comes from before the depth moves it the rest of the way: { u, v, img }. The nearest image (img); for mixed viewpoints, the nearest
  // point within them (their bounding box: a row of viewpoints is a line), mixed there (img null).
  anchorOf(u, v) {
    if (this.blendsViews()) {
      const us = this.images.map((i) => i.u);
      const vs = this.images.map((i) => i.v);
      return { u: Math.max(Math.min(...us), Math.min(Math.max(...us), u)), v: Math.max(Math.min(...vs), Math.min(Math.max(...vs), v)), img: null };
    }
    const img = this.nearestImage(u, v);
    return { u: img.u, v: img.v, img };
  }

  // The image a viewpoint is moved on from: the nearest of a set of views, else the one picture.
  nearestImage(u, v) {
    let best = this.images[0];
    for (const img of this.images) if (Math.hypot(img.u - u, img.v - v) < Math.hypot(best.u - u, best.v - v)) best = img;
    return best;
  }

  // Whether the picture for a viewpoint is moved on by the depth (base, extend) from where anchorOf puts it, the way holes() marks what that uncovers: any picture with a
  // depth but a focus stack.
  movesByDepth() {
    return !!this.depth && this.kind !== 'focus';
  }

  // The depth as viewextend.js wants it for this picture: a point at lambda l shows at c - l * du * pxPerLambda, so the value there is -l with no reference, and `detail` turns its
  // shift in depth map pixels into this picture's.
  // (the depth with the depth edits, as everything else reads it: core/depthedit.js)
  extension() {
    const d = this.depthGrid();
    if (!this.ext || this.ext.of !== d.lambda) {
      // (moveFilter: a radius in depth pixels, set by the builder for a measured depth with small sure-looking errors: the depth the viewpoint moves by, median filtered)
      const by = this.moveFilter > 0 ? medianFilter(d.lambda, d.width, d.height, this.moveFilter) : d.lambda;
      const neg = new Float32Array(by.length);
      for (let i = 0; i < neg.length; i++) neg[i] = -by[i];
      this.ext = { of: d.lambda, neg, range: depthRange(neg), detail: (this.pxPerLambda * d.width) / this.width };
    }
    return this.ext;
  }

  extend(src, du, dv) {
    const e = this.extension();
    const d = this.depth;
    return withExtension(src, this.width, this.height, e.neg, d.width, d.height, [0, 0], [du, dv], 0, e.detail, e.range);
  }

  // Which pixels of the picture for viewpoint (u, v) show what no camera view held (for Fill with model): 1 = not seen. Null for a picture that is not moved this way.
  holes(atU, atV) {
    if (!this.movesByDepth()) return null;
    const [u, v] = this.inView(atU, atV);
    const at = this.anchorOf(u, v);
    const du = u - at.u;
    const dv = v - at.v;
    if (Math.abs(du) < 1e-6 && Math.abs(dv) < 1e-6) return null;
    const e = this.extension();
    const d = this.depth;
    // (its outline smoothed over about two pixels of the depth, smoothMask: without the cracks and steps a coarser depth makes; the near object beside each area marked 2,
    // markNearSide, so the fill model paints the area from the background, not from the object's edge, which would smear into it)
    const args = [e.neg, d.width, d.height, [0, 0], [du, dv], 0, e.detail, e.range];
    const mask = smoothMask(uncoveredMask(this.width, this.height, ...args), this.width, this.height, Math.round((2 * this.width) / d.width));
    return markNearSide(mask, this.width, this.height, ...args);
  }

  // The picture for the camera controls: { u, v, alpha (focus), blur (0 = no
  // blur, 1 = the camera's own f/2 blur), bokeh options with spread and tilt
  // in camera focus units }. Returns linear RGB (width x height).
  render({ u = 0, v = 0, alpha = 0, blur = 0, bokeh = {} }) {
    const lambda = this.toLambda(alpha);
    const rgb = this.base(u, v, lambda);
    // (the lens effects round bright points need no depth)
    const fx = fxOptions(bokeh);
    // (a tile of a bigger picture, bokeh.frame, gets the glow and flare made once from the whole picture, bokeh.fxLight: the effects reach across tiles)
    const effects = (img) => (bokeh.fxLight ? addFxLight(img, this.width, this.height, bokeh.fxLight, bokeh.frame || null) : applyBokehFx(img, this.width, this.height, fx, 1));
    if (!(blur > 0 || bokeh.blur > 0) || !this.depth || this.kind === 'focus') return effects(rgb);
    const scale = (this.lambdaRange[1] - this.lambdaRange[0]) / 2 / FOCUS_RANGE;
    const lambdaGrid = this.depthGrid();
    return effects(applyDepthOfField(rgb, this.width, this.height, lambdaGrid.lambda, lambdaGrid.width, lambdaGrid.height, lambda,
      blur * (bokeh.size ?? 1), APERTURE_RADIUS * this.pxPerLambda, {
        ...shapeOptions(bokeh),
        highlights: bokeh.highlights,
        clip: 1,
        spread: (bokeh.spread || 0) * scale,
        smooth: (bokeh.smooth || 0) * scale,
        blur: (bokeh.blur || 0) * scale * APERTURE_RADIUS * this.pxPerLambda,
        tilt: (bokeh.tilt || [0, 0]).map((t) => t * scale),
        point: bokeh.point,
        frame: bokeh.frame || null,
      }));
  }

  // The depth everything reads (the blur, the focus, the depth view, the viewpoint): the photo's, with the depth edits added when there are some (setDepthEdit).
  depthGrid() {
    const d = this.depth;
    if (!this.depthEdit || !d) return d;
    if (!this.editedGrid || this.editedGrid.of !== d) this.editedGrid = { of: d, grid: { ...d, lambda: this.depthEdit(d, this) } };
    return this.editedGrid.grid;
  }

  // Local Adjustments' Depth effect (core/depthedit.js): `edit(depth, picture)` gives the blur's depth (lambda) for the picture's depth, or null for none; `key` names it.
  setDepthEdit(edit, key = '') {
    if (this.levels) for (const l of this.levels) if (l !== this) l.setDepthEdit(edit, key);
    this.depthEdit = edit || null;
    this.depthEditKey = key;
    this.editedGrid = null;
  }

  // Index of the sharpest focus-stack image around (x, y).
  sharpestAt(x, y, radius = 10) {
    const { width: w, height: h } = this;
    let best = 0;
    let bestScore = -Infinity;
    this.images.forEach((img, k) => {
      const d = img.data;
      let s = 0;
      let m = 0;
      for (let yy = Math.max(1, Math.round(y - radius)); yy < Math.min(h - 1, Math.round(y + radius)); yy++) {
        for (let xx = Math.max(1, Math.round(x - radius)); xx < Math.min(w - 1, Math.round(x + radius)); xx++) {
          const o = 4 * (yy * w + xx);
          const gx = d[o + 5] - d[o - 3];
          const gy = d[o + 4 * w + 1] - d[o - 4 * w + 1];
          s += gx * gx + gy * gy;
          m += d[o + 1];
        }
      }
      const score = s / Math.max(1, m * m);
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    });
    return best;
  }

  // Focus value that makes (x, y) sharp.
  focusAt(x, y) {
    if (this.depth) return this.toAlpha(this.lambdaAt(x, y));
    if (this.kind === 'focus') return this.toAlpha(this.images[this.sharpestAt(x, y)].lambda ?? 0);
    return 0;
  }

  // Depth in camera focus units at image resolution (for the depth view
  // and the spread overlay).
  // (the same arithmetic as toAlpha(lambdaAt(x, y)) for every pixel, with each column's and row's lookup worked out once)
  alphaMap() {
    if (!this.depth) return null;
    const { width: w, height: h } = this;
    const out = new Float32Array(w * h);
    const D = this.depthGrid();
    const L = D.lambda;
    const W = D.width;
    const [lo, hi] = this.lambdaRange;
    const mid = (lo + hi) / 2;
    const half = (hi - lo) / 2;
    const cx0 = new Int32Array(w);
    const cx1 = new Int32Array(w);
    const cfx = new Float64Array(w);
    for (let x = 0; x < w; x++) {
      const dx = Math.min(D.width - 1, Math.max(0, ((x + 0.5) * D.width) / w - 0.5));
      cx0[x] = Math.floor(dx);
      cx1[x] = Math.min(D.width - 1, cx0[x] + 1);
      cfx[x] = dx - cx0[x];
    }
    for (let y = 0; y < h; y++) {
      const dy = Math.min(D.height - 1, Math.max(0, ((y + 0.5) * D.height) / h - 0.5));
      const y0 = Math.floor(dy);
      const y1 = Math.min(D.height - 1, y0 + 1);
      const fy = dy - y0;
      const r0 = y0 * W;
      const r1 = y1 * W;
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const fx = cfx[x];
        const a = L[r0 + cx0[x]] * (1 - fx) + L[r0 + cx1[x]] * fx;
        const b = L[r1 + cx0[x]] * (1 - fx) + L[r1 + cx1[x]] * fx;
        const lambda = a * (1 - fy) + b * fy;
        out[o + x] = Math.max(-FOCUS_RANGE, Math.min(FOCUS_RANGE, ((lambda - mid) / half) * FOCUS_RANGE));
      }
    }
    return out;
  }
}
