// The fill model for viewpoints past the lens edge (Camera > Perspective > Fill with model): where a viewpoint moved on by the depth uncovers what no view of the photo saw (behind
// near objects, and at the picture's border), MI-GAN (Picsart AI Research, MIT license; "MI-GAN: A Simple Baseline for Image Inpainting on Mobile Devices", ICCV 2023)
// paints it from the picture around it, instead of the quick fill's stretched background. Its ONNX pipeline takes the whole picture and the mask (any size; it works on
// a 512 x 512 square around the area itself) and returns the picture with the area painted. Run with ONNX Runtime Web (vendored in app/vendor/ort), on the graphics card
// where WebGPU is, else on the processor (about 2 s for a 700 x 480 picture).
//
// LaMa (big-lama: Samsung AI Center, Apache 2.0; "Resolution-robust Large Mask Inpainting with Fourier Convolutions", WACV 2022) is the other choice: slower and
// larger, it fills big areas and repeating patterns better. Its ONNX port works on a 512 x 512 square, so each area is filled from a square around it (with the picture
// around the area for context), scaled to 512 and back (lamaCrops, fillWithLama).
//
// The models are not part of the app's download: each is fetched when its box in Settings > Fill model is ticked, from the pinned revision of the repository that
// publishes it (Hugging Face), checked against its size and SHA-256, and kept in the browser's cache until the box is unticked. With both, Settings says which is used.

import { loadOrt } from './ortload.js';
import { sha256Hex } from './upscalemodels.js';
import { aiUpscaleAvailable } from './aiupscale.js';
import { tr } from '../i18n.js';

const CACHE = 'illuminator-fill-models-v1';

export const FILL_MODEL = {
  id: 'migan',
  name: 'MI-GAN',
  note: 'MIT',
  url: 'https://huggingface.co/andraniksargsyan/migan/resolve/406830d0fa60666da0071c342ad2fbc8f30c5c64/migan_pipeline_v2.onnx',
  size: 28079181,
  sha256: '6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b',
};
export const LAMA_MODEL = {
  id: 'lama',
  name: 'LaMa',
  note: 'Apache 2.0',
  kind: 'lama',
  url: 'https://huggingface.co/Carve/LaMa-ONNX/resolve/c3c0c9e468934d62e79c329e35d82dd09ff8c444/lama_fp32.onnx',
  size: 208044816,
  sha256: '1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6',
};
export const FILL_MODELS = [FILL_MODEL, LAMA_MODEL];

// The model Fill with model uses: the one chosen in Settings > Fill model when it is downloaded, else the first downloaded (LaMa before MI-GAN), or null.
const CHOICE_KEY = 'illuminator.fillModel';
export function fillModelChoice() {
  try {
    return localStorage.getItem(CHOICE_KEY);
  } catch {
    return null;
  }
}
export function setFillModelChoice(id) {
  try {
    localStorage.setItem(CHOICE_KEY, id);
  } catch {
    // (kept for this visit only)
  }
  releaseFillSession();
}
export async function activeFillModel() {
  const ready = [];
  for (const m of [LAMA_MODEL, FILL_MODEL]) if ((await fillModelState(m)) === 'ready') ready.push(m);
  return ready.find((m) => m.id === fillModelChoice()) || ready[0] || null;
}

async function openCache() {
  try {
    return typeof caches !== 'undefined' ? await caches.open(CACHE) : null;
  } catch {
    return null;
  }
}

// 'none' (not downloaded), 'ready', or 'stale' (a file with another hash is kept).
export async function fillModelState(model = FILL_MODEL) {
  const cache = await openCache();
  const hit = cache && (await cache.match(model.url));
  if (!hit) return 'none';
  return hit.headers.get('x-sha256') === model.sha256 ? 'ready' : 'stale';
}

export async function removeFillModel(model = FILL_MODEL) {
  await releaseFillSession();
  if (fillModelChoice() === model.id) setFillModelChoice('');
  const cache = await openCache();
  if (cache) await cache.delete(model.url);
}

// Downloads the model (`onProgress(0..1)`), checks it and keeps it. Throws when it cannot be downloaded or is not the file expected; nothing is kept then.
export async function downloadFillModel(onProgress = () => {}, model = FILL_MODEL) {
  const cache = await openCache();
  if (!cache) throw new Error(tr('this_browser_cannot_keep_downloaded_models'));
  const res = await fetch(model.url);
  if (!res.ok) throw new Error(tr('could_not_download_name_status', { name: model.name, status: res.status }));
  const total = +res.headers.get('content-length') || model.size;
  const parts = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  if (bytes.length !== model.size || (await sha256Hex(bytes)) !== model.sha256) throw new Error(tr('name_did_not_download_correctly_try', { name: model.name }));
  await cache.put(model.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'x-sha256': model.sha256 } }));
}

async function readFillModel(model = FILL_MODEL) {
  const cache = await openCache();
  const hit = cache && (await cache.match(model.url));
  if (!hit || hit.headers.get('x-sha256') !== model.sha256) throw new Error(tr('name_is_not_downloaded_settings_fill', { name: model.name }));
  return new Uint8Array(await hit.arrayBuffer());
}

// The model's session, kept for the model last used.
let pending = null;
let pendingFor = null;
async function session(model = FILL_MODEL) {
  if (pending && pendingFor !== model.id) await releaseFillSession();
  if (!pending) {
    pendingFor = model.id;
    pending = (async () => {
      const ort = await loadOrt();
      const bytes = await readFillModel(model);
      let s = null;
      if (await aiUpscaleAvailable()) {
        try {
          s = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'] });
        } catch {
          s = null;
        }
      }
      s ??= await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
      return { ort, session: s };
    })().catch((e) => {
      pending = null;
      throw e;
    });
  }
  return pending;
}

// Frees the model's session (its weights, or the graphics card's buffers).
export async function releaseFillSession() {
  const p = pending;
  pending = null;
  pendingFor = null;
  try {
    const entry = await p;
    if (entry && typeof entry.session?.release === 'function') await entry.session.release();
  } catch {
    // nothing to release
  }
}

// The mask grown by `grow` pixels (a square), so the fill also takes the stretched border pixels around each area: 1 = fill.
export function growMask(holes, w, h, grow = 2) {
  if (!(grow > 0)) return holes;
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on = 0;
      for (let i = Math.max(0, x - grow), e = Math.min(w - 1, x + grow); i <= e && !on; i++) on = holes[y * w + i];
      tmp[y * w + x] = on ? 1 : 0;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let on = 0;
      for (let j = Math.max(0, y - grow), e = Math.min(h - 1, y + grow); j <= e && !on; j++) on = tmp[j * w + x];
      out[y * w + x] = on;
    }
  }
  return out;
}

// The model's inputs from an RGBA picture and a mask (1 = fill): the picture as planar RGB bytes, as it is (the pipeline blends what is in the area into its edges:
// blacked out, the fills came back dark-rimmed; left as the quick fill made them, clean), and the mask the model wants (0 = fill, 255 = keep).
export function fillInputs(rgba, holes, w, h) {
  const n = w * h;
  const image = new Uint8Array(3 * n);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    mask[i] = holes[i] ? 0 : 255;
    image[i] = rgba[i * 4];
    image[n + i] = rgba[i * 4 + 1];
    image[2 * n + i] = rgba[i * 4 + 2];
  }
  return { image, mask };
}

// The picture with the filled area from the model's planar RGB result; the rest stays exactly as it was.
export function fillOutput(rgba, result, holes, w, h) {
  const n = w * h;
  const out = new Uint8ClampedArray(rgba);
  for (let i = 0; i < n; i++) {
    if (!holes[i]) continue;
    out[i * 4] = result[i];
    out[i * 4 + 1] = result[n + i];
    out[i * 4 + 2] = result[2 * n + i];
    out[i * 4 + 3] = 255;
  }
  return out;
}

// The edge of a filled area faded into the picture around it (Fill with model's Edge fade): where the painted area meets the picture around it (`original`: there the
// background, and on a near object's side, 2, the background colors the model was shown in its place, hideNearSide), the model's colors are shifted to those (each side's median over a few pixels, so texture and stray hairs do not streak it), and the shift fades out
// over `width` pixels into the area (a difference over MAX_SHIFT levels is another object there and is left out), so the fill meets the picture without a visible seam or a lighter or darker band; deeper in, the model's colors stay as they are.
// `filled`, `original`: RGBA; `painted`: the painted pixels (paintedArea). Returns `filled`, changed in place.
export function fadeEdges(filled, original, painted, holes, w, h, width) {
  const W = Math.round(width);
  if (!(W >= 1)) return filled;
  const n = w * h;
  const R = 4;
  const MAX_SHIFT = 24;
  const median = (v) => v.sort((p, q) => p - q)[v.length >> 1];
  const background = (j) => !painted[j] && holes[j] !== 1;
  const dist = new Uint16Array(n).fill(65535);
  const off = new Float32Array(3 * n);
  let ring = [];
  for (let i = 0; i < n; i++) {
    if (!painted[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (!((x > 0 && background(i - 1)) || (x < w - 1 && background(i + 1)) || (y > 0 && background(i - w)) || (y < h - 1 && background(i + w)))) continue;
    // (each side's median color in a small window around the edge pixel: a hair or a speck on either side does not pull it)
    const a = [[], [], []];
    const b = [[], [], []];
    for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++) {
      for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
        const j = yy * w + xx;
        if (background(j)) for (let c = 0; c < 3; c++) a[c].push(original[4 * j + c]);
        else if (painted[j]) for (let c = 0; c < 3; c++) b[c].push(filled[4 * j + c]);
      }
    }
    if (a[0].length < 3 || b[0].length < 3) continue;
    // (a large difference is another object at the edge, a hair or a speck, not a tone mismatch: left out)
    const d = [0, 1, 2].map((c) => median(a[c]) - median(b[c]));
    if (d.some((v) => Math.abs(v) > MAX_SHIFT)) continue;
    for (let c = 0; c < 3; c++) off[3 * i + c] = d[c];
    dist[i] = 0;
    ring.push(i);
  }
  if (!ring.length) return filled;
  // (inward, one ring at a time: each pixel the average shift of the pixels of the ring before that reached it)
  const sum = new Float32Array(3 * n);
  const cnt = new Uint16Array(n);
  for (let d = 1; d <= W && ring.length; d++) {
    const next = [];
    for (const i of ring) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i + w < n ? i + w : -1]) {
        if (j < 0 || !painted[j] || dist[j] < d) continue;
        if (dist[j] > d) {
          dist[j] = d;
          next.push(j);
        }
        for (let c = 0; c < 3; c++) sum[3 * j + c] += off[3 * i + c];
        cnt[j]++;
      }
    }
    for (const j of next) for (let c = 0; c < 3; c++) off[3 * j + c] = sum[3 * j + c] / cnt[j];
    ring = next;
  }
  // (the shift smoothed along the edge a little, then added, fading from all of it at the edge to none at W)
  const band = [];
  for (let i = 0; i < n; i++) if (dist[i] <= W) band.push(i);
  const tmp = new Float32Array(3 * n);
  for (let pass = 0; pass < 4; pass++) {
    for (const i of band) {
      const x = i % w;
      let k = 1;
      const t = [off[3 * i], off[3 * i + 1], off[3 * i + 2]];
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i + w < n ? i + w : -1]) {
        if (j < 0 || dist[j] > W) continue;
        for (let c = 0; c < 3; c++) t[c] += off[3 * j + c];
        k++;
      }
      for (let c = 0; c < 3; c++) tmp[3 * i + c] = t[c] / k;
    }
    for (const i of band) for (let c = 0; c < 3; c++) off[3 * i + c] = tmp[3 * i + c];
  }
  for (const i of band) {
    const f = 0.5 * (1 + Math.cos((Math.PI * dist[i]) / (W + 1)));
    for (let c = 0; c < 3; c++) filled[4 * i + c] = filled[4 * i + c] + off[3 * i + c] * f;
  }
  return filled;
}

// Whether a mask has anything to fill.
export const hasHoles = (holes) => !!holes && holes.some((v) => v);

// The squares LaMa fills a mask in (1 = fill, w x h): each area's bounding box, grown by context around it (half its size, at least 48 pixels), made square where the
// picture has room, boxes that overlap merged. [{ x, y, w, h }] in picture pixels.
export function lamaCrops(mask, w, h) {
  // (the areas' bounding boxes: one walk over each connected area)
  const seen = new Uint8Array(w * h);
  const boxes = [];
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && mask[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    boxes.push({ x0, y0, x1: x1 + 1, y1: y1 + 1 });
  }
  const grow = (b) => {
    const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
    const m = Math.max(48, Math.round(size / 2));
    // (square around the box's middle, as far as the picture goes)
    const side = Math.min(Math.max(w, h), size + 2 * m);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const sw = Math.min(w, Math.max(side, b.x1 - b.x0 + 2 * m));
    const sh = Math.min(h, Math.max(side, b.y1 - b.y0 + 2 * m));
    const x = Math.round(Math.min(w - sw, Math.max(0, cx - sw / 2)));
    const y = Math.round(Math.min(h - sh, Math.max(0, cy - sh / 2)));
    return { x0: x, y0: y, x1: x + sw, y1: y + sh };
  };
  let grown = boxes.map(grow);
  // (boxes that overlap become one, grown again, until none do)
  for (let changed = true; changed && grown.length > 1;) {
    changed = false;
    outer: for (let a = 0; a < grown.length; a++) {
      for (let b = a + 1; b < grown.length; b++) {
        const A = grown[a];
        const B = grown[b];
        if (A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1) {
          grown[a] = grow({ x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1) });
          grown.splice(b, 1);
          changed = true;
          break outer;
        }
      }
    }
  }
  // (many small areas: one crop over all of them)
  if (grown.length > 12) grown = [grow({ x0: Math.min(...grown.map((b) => b.x0)), y0: Math.min(...grown.map((b) => b.y0)), x1: Math.max(...grown.map((b) => b.x1)), y1: Math.max(...grown.map((b) => b.y1)) })];
  return grown.map((b) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }));
}

const LAMA_SIZE = 512;

// LaMa's inputs for a crop of an RGBA picture (w wide) and its mask: the crop scaled to fit 512 x 512 (its longer side 512; the rest of the square the crop's edge
// repeated, kept), the picture 0..1 with the area to fill black, the mask 1 = fill. Also the scale.
export function lamaInputs(rgba, mask, w, crop) {
  const S = LAMA_SIZE;
  const k = S / Math.max(crop.w, crop.h);
  const image = new Float32Array(3 * S * S);
  const m = new Float32Array(S * S);
  const at = (x, y) => (Math.min(crop.y + crop.h - 1, Math.max(crop.y, y)) * w + Math.min(crop.x + crop.w - 1, Math.max(crop.x, x)));
  for (let v = 0; v < S; v++) {
    const inside = v < crop.h * k;
    const sy = crop.y + Math.min(crop.h - 1, (v + 0.5) / k - 0.5);
    for (let u = 0; u < S; u++) {
      const sx = crop.x + Math.min(crop.w - 1, (u + 0.5) / k - 0.5);
      const o = v * S + u;
      // (the mask: the nearest pixel's; outside the crop, kept)
      const keep = !(inside && u < crop.w * k && mask[at(Math.round(sx), Math.round(sy))]);
      m[o] = keep ? 0 : 1;
      if (!keep) continue;
      // (the picture: bilinear)
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = 4 * at(x0, y0);
      const i10 = 4 * at(x0 + 1, y0);
      const i01 = 4 * at(x0, y0 + 1);
      const i11 = 4 * at(x0 + 1, y0 + 1);
      for (let c = 0; c < 3; c++) {
        const top = rgba[i00 + c] * (1 - fx) + rgba[i10 + c] * fx;
        const bottom = rgba[i01 + c] * (1 - fx) + rgba[i11 + c] * fx;
        image[c * S * S + o] = (top * (1 - fy) + bottom * fy) / 255;
      }
    }
  }
  return { image, mask: m, k };
}

// LaMa's output (planar RGB 0..255, 512 x 512) put back into the crop's area to fill, scaled back (bilinear); the rest of the picture stays as it was.
export function lamaOutput(out, result, mask, w, crop, k) {
  const S = LAMA_SIZE;
  const px = (u, v, c) => result[c * S * S + Math.min(S - 1, Math.max(0, v)) * S + Math.min(S - 1, Math.max(0, u))];
  for (let y = crop.y; y < crop.y + crop.h; y++) {
    for (let x = crop.x; x < crop.x + crop.w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const su = (x - crop.x + 0.5) * k - 0.5;
      const sv = (y - crop.y + 0.5) * k - 0.5;
      const u0 = Math.floor(su);
      const v0 = Math.floor(sv);
      const fu = su - u0;
      const fv = sv - v0;
      for (let c = 0; c < 3; c++) {
        const top = px(u0, v0, c) * (1 - fu) + px(u0 + 1, v0, c) * fu;
        const bottom = px(u0, v0 + 1, c) * (1 - fu) + px(u0 + 1, v0 + 1, c) * fu;
        out[4 * i + c] = top * (1 - fv) + bottom * fv;
      }
      out[4 * i + 3] = 255;
    }
  }
}

// LaMa over each crop in turn (a later crop sees the earlier ones filled). `run(image, mask)`: the model, resolving its planar RGB output. `write`: the pixels whose
// painted color is kept (default: the whole mask; with hidden pixels, hideNearSide, only the area to fill).
export async function fillWithLama(rgba, mask, w, h, run, write = mask) {
  const out = new Uint8ClampedArray(rgba);
  for (const crop of lamaCrops(mask, w, h)) {
    const { image, mask: m, k } = lamaInputs(out, mask, w, crop);
    lamaOutput(out, await run(image, m), write, w, crop, k);
  }
  return out;
}

// Depth-aware filling: the pixels a mask marks 2 (a near object beside an area it uncovered: core/viewextend.js markNearSide) are shown to the model as background, so it
// paints the area from the background around it and not from the object's edge, which would smear into it. `fill`: the area to paint (1); the hidden pixels take the
// color of the background across the area (the nearest seen pixel beside the area), and the model sees them so; one no background reaches stays under the mask.
// Returns { rgba, mask (1 = to paint, or hidden under the mask) }, or null when nothing is marked 2.
export function hideNearSide(rgba, fill, holes, w, h) {
  const n = w * h;
  const inside = new Uint8Array(n);
  let hidden = 0;
  for (let i = 0; i < n; i++) {
    if (fill[i]) inside[i] = 1;
    else if (holes[i] === 2) {
      inside[i] = 1;
      hidden++;
    }
  }
  if (!hidden) return null;
  // (inward from the background around the area (seen pixels, not the near object) through the area and the hidden pixels, each taking the color of the background pixel
  // that reached it first: across the area, the hidden near object takes the background's colors)
  const from = new Int32Array(n).fill(-1);
  let ring = [];
  // (seeds: background pixels beside the area itself, not those beside the near object, which are more of the object)
  for (let i = 0; i < n; i++) {
    if (inside[i] || holes[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    if ((x > 0 && fill[i - 1]) || (x < w - 1 && fill[i + 1]) || (y > 0 && fill[i - w]) || (y < h - 1 && fill[i + w])) {
      from[i] = i;
      ring.push(i);
    }
  }
  const out = new Uint8ClampedArray(rgba);
  while (ring.length) {
    const next = [];
    for (const i of ring) {
      const x = i % w;
      const y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0 || from[j] >= 0 || !inside[j]) continue;
        from[j] = from[i];
        for (let c = 0; c < 3; c++) out[4 * j + c] = rgba[4 * from[i] + c];
        next.push(j);
      }
    }
    ring = next;
  }
  // (the model sees the hidden pixels so colored as background, and fills only the area; a hidden pixel no background reached stays hidden under the mask)
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = fill[i] || (holes[i] === 2 && from[i] < 0) ? 1 : 0;
  return { rgba: out, mask };
}

// The pixels the model paints: the area no view saw (1), grown by `grow` pixels, with the gaps of a few pixels inside it closed (the specks the quick stretch fill leaves
// between its streaks, which would stay dark in the painted area), but not into a near object beside it (2: hidden from the model and kept as it is, hideNearSide), so the
// near object's edge stays its own; only its splinters (pieces wholly inside the painted area) are painted over.
export const PAINT_CLOSE = 3;
export function paintedArea(holes, w, h, grow = 2) {
  const n = w * h;
  const near = holes.some((v) => v === 2);
  const grown = growMask(near ? Array.from(holes, (v) => (v === 1 ? 1 : 0)) : holes, w, h, grow + PAINT_CLOSE);
  // (closing: grown by PAINT_CLOSE more, then shrunk by it again)
  const outside = growMask(Uint8Array.from(grown, (v) => (v ? 0 : 1)), w, h, PAINT_CLOSE);
  const mask = Uint8Array.from(outside, (v) => (v ? 0 : 1));
  if (!near) return mask;
  const seen = new Uint8Array(n);
  const stack = [];
  const part = [];
  for (let i = 0; i < n; i++) {
    if (holes[i] !== 2 || seen[i]) continue;
    // (each piece of the near object: kept unless it is a splinter inside the painted area)
    part.length = 0;
    let inside = true;
    seen[i] = 1;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop();
      part.push(j);
      if (!mask[j]) inside = false;
      const x = j % w;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j >= w ? j - w : -1, j + w < n ? j + w : -1]) {
        if (k >= 0 && !seen[k] && holes[k] === 2) {
          seen[k] = 1;
          stack.push(k);
        }
      }
    }
    if (!inside) for (const j of part) mask[j] = 0;
  }
  return mask;
}

// A 16-bit picture's unseen parts painted by the fill model (Save Image at 16 bits): the model works on the 8-bit picture, and only the pixels it paints take its
// colors (made 16-bit), so the rest keeps every level it had. `rgb`: 3 or 4 values a pixel. Returns a new array, or `rgb` itself when there is nothing to fill.
// (`fill`: the 8-bit fill, fillPicture; tests pass their own)
export async function fillBits16(rgb, w, h, holes, { grow = 2, fill = fillPicture } = {}) {
  const n = w * h;
  const ch = rgb.length / n;
  if (!hasHoles(holes) || holes.length !== n || (ch !== 3 && ch !== 4)) return rgb;
  const bytes = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) bytes[4 * i + c] = Math.round(rgb[ch * i + c] / 257);
    bytes[4 * i + 3] = 255;
  }
  const filled = await fill(typeof ImageData !== 'undefined' ? new ImageData(bytes, w, h) : { data: bytes, width: w, height: h }, holes, { grow });
  const painted = paintedArea(holes, w, h, grow);
  const out = new Uint16Array(rgb);
  for (let i = 0; i < n; i++) if (painted[i]) for (let c = 0; c < 3; c++) out[ch * i + c] = filled.data[4 * i + c] * 257;
  return out;
}

// MI-GAN at the picture's edge: an area that touches a side of the picture (the strip a viewpoint past the lens brings in at the frame's edge) has nothing beyond it to
// go on, and the model paints it as one flat smear. The picture is mirrored outward on those sides first, the area with it, so the area lies inside a picture that goes
// on past it, and the model continues what is beside it; the result is cropped back. How far each side is mirrored: three times the deepest the area reaches in from
// it, at least MIRROR_MIN pixels and at most the picture's size. { left, right, top, bottom }, all 0 when no area touches a side.
export const MIRROR_MIN = 32;
export function borderPads(holes, w, h) {
  // (how far the area reaches in from a side, along the rows or columns where it touches that side; a row or column the area crosses whole is a strip along the other
  // sides, as the strip down a left edge is in each of its columns, and does not count)
  const run = (n, at) => {
    let k = 0;
    while (k < n && holes[at(k)]) k++;
    return k < n ? k : 0;
  };
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;
  for (let y = 0; y < h; y++) {
    left = Math.max(left, run(w, (k) => y * w + k));
    right = Math.max(right, run(w, (k) => y * w + w - 1 - k));
  }
  for (let x = 0; x < w; x++) {
    top = Math.max(top, run(h, (k) => k * w + x));
    bottom = Math.max(bottom, run(h, (k) => (h - 1 - k) * w + x));
  }
  const pad = (k, n) => (k ? Math.min(n, Math.max(MIRROR_MIN, 3 * k)) : 0);
  return { left: pad(left, w), right: pad(right, w), top: pad(top, h), bottom: pad(bottom, h) };
}

// The picture (RGBA) and its mask mirrored outward by `pads` (borderPads): { rgba, holes, w, h } of the larger picture.
export function mirrorPad(rgba, holes, w, h, pads) {
  const pw = w + pads.left + pads.right;
  const ph = h + pads.top + pads.bottom;
  const out = new Uint8ClampedArray(pw * ph * 4);
  const mask = new Uint8Array(pw * ph);
  const mirror = (i, n) => {
    let k = i;
    while (k < 0 || k >= n) k = k < 0 ? -k - 1 : 2 * n - k - 1;
    return k;
  };
  for (let y = 0; y < ph; y++) {
    const sy = mirror(y - pads.top, h);
    for (let x = 0; x < pw; x++) {
      const si = sy * w + mirror(x - pads.left, w);
      const di = y * pw + x;
      for (let c = 0; c < 4; c++) out[4 * di + c] = rgba[4 * si + c];
      mask[di] = holes[si];
    }
  }
  return { rgba: out, holes: mask, w: pw, h: ph };
}

// The middle of a mirrored picture (mirrorPad) back at its size: RGBA, w x h.
export function cropPad(rgba, pw, w, h, pads) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(rgba.subarray(4 * ((y + pads.top) * pw + pads.left), 4 * ((y + pads.top) * pw + pads.left + w)), 4 * y * w);
  return out;
}

// Fills the masked area of a picture (ImageData, or anything drawable with width and height, such as an ImageBitmap) with the model. Returns ImageData of the same size.
// MI-GAN's pipeline holds the whole picture it is given (and copies of it) in memory, which a camera raw's 24 megapixels do not fit in, and paints a 512 x 512 square
// around the whole area, which for an area across such a picture is an eighth of its detail. A larger picture is painted a tile at a time (FILL_TILE square, with
// FILL_CONTEXT pixels of the picture around it): the areas in each tile at close to their full detail, each tile seeing those before it filled.
export const MIGAN_MAX = 2048 * 2048;
export const FILL_TILE = 768;
export const FILL_CONTEXT = 128;

// What a fill stopped part way throws (`cancelled` said so between tiles): the picture it was for is no longer wanted.
export class FillCancelled extends Error {
  constructor() {
    super('fill cancelled');
    this.name = 'FillCancelled';
  }
}
export const isFillCancelled = (err) => err instanceof FillCancelled;

// A picture larger than MIGAN_MAX filled a tile at a time (`fill(imageData, holes)`: the fill of one tile and the picture around it). Only the painted pixels change.
// `cancelled()`, checked before each tile, stops it (FillCancelled).
export async function fillInParts(rgba, holes, w, h, grow, fill, cancelled = null) {
  const out = new Uint8ClampedArray(rgba);
  // (what is still to fill: a later tile sees the earlier ones filled, and the unfilled area around it marked, not taken as the picture)
  const left = Uint8Array.from(holes);
  for (let ty = 0; ty < h; ty += FILL_TILE) {
    for (let tx = 0; tx < w; tx += FILL_TILE) {
      const tw = Math.min(FILL_TILE, w - tx);
      const th = Math.min(FILL_TILE, h - ty);
      let any = false;
      for (let y = ty; y < ty + th && !any; y++) for (let x = tx; x < tx + tw && !any; x++) any = left[y * w + x] !== 0;
      if (!any) continue;
      if (cancelled && cancelled()) throw new FillCancelled();
      const x0 = Math.max(0, tx - FILL_CONTEXT);
      const y0 = Math.max(0, ty - FILL_CONTEXT);
      const pw = Math.min(w, tx + tw + FILL_CONTEXT) - x0;
      const ph = Math.min(h, ty + th + FILL_CONTEXT) - y0;
      const part = new Uint8ClampedArray(pw * ph * 4);
      const marks = new Uint8Array(pw * ph);
      for (let y = 0; y < ph; y++) {
        part.set(out.subarray(4 * ((y0 + y) * w + x0), 4 * ((y0 + y) * w + x0 + pw)), 4 * y * pw);
        marks.set(left.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + pw), y * pw);
      }
      const painted = paintedArea(marks, pw, ph, grow);
      const filled = (await fill(new ImageData(part, pw, ph), marks)).data;
      for (let y = ty - y0; y < ty - y0 + th; y++) {
        for (let x = tx - x0; x < tx - x0 + tw; x++) {
          const i = y * pw + x;
          const o = (y0 + y) * w + x0 + x;
          if (painted[i]) for (let c = 0; c < 4; c++) out[4 * o + c] = filled[4 * i + c];
          left[o] = 0;
        }
      }
    }
  }
  return out;
}

// The pixels `rect` (fractions [x0, y0, x1, y1] of a w x h picture: the crop) covers, with FILL_CONTEXT pixels of picture around them for the model to fill from.
export function fillArea(rect, w, h) {
  const x0 = Math.max(0, Math.floor(rect[0] * w) - FILL_CONTEXT);
  const y0 = Math.max(0, Math.floor(rect[1] * h) - FILL_CONTEXT);
  const x1 = Math.min(w, Math.ceil(rect[2] * w) + FILL_CONTEXT);
  const y1 = Math.min(h, Math.ceil(rect[3] * h) + FILL_CONTEXT);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
// Whether the crop `inner` lies within `outer` (null: the whole picture).
export const rectCovers = (outer, inner) => !outer || (!!inner && outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3]);

// A picture larger than MIGAN_MAX filled quickly (`quick`): made smaller to fit MIGAN_MAX, filled in one run, and the painted pixels enlarged back into the picture. A tile at a
// time at full detail (fillInParts) takes a model run per tile, about ten times as long on a 150% or 200% Resolution picture; that is for what is saved (Render, Save Image,
// Export video), while the live picture after a change and the preview's frames, which are seen on the screen, use this. `fill(small, smallHoles)` fills the smaller picture
// (still quick: the picture mirrored outward at its edges, borderPads, can be larger again, and is then made smaller once more rather than filled in tiles).
export async function fillReduced(rgba, holes, w, h, grow, fill) {
  const s = Math.sqrt(MIGAN_MAX / (w * h));
  const sw = Math.max(1, Math.floor(w * s));
  const sh = Math.max(1, Math.floor(h * s));
  // (each small pixel: the average of the seen pixels it covers; unseen (1) when any pixel it covers is; a near object beside an area (2, hideNearSide) when it covers
  // one and nothing unseen, so the model still leaves it out)
  const sum = new Float64Array(sw * sh * 3);
  const count = new Uint32Array(sw * sh);
  const nearSum = new Float64Array(sw * sh * 3);
  const nearCount = new Uint32Array(sw * sh);
  const small = new Uint8ClampedArray(sw * sh * 4);
  const smallHoles = new Uint8Array(sw * sh);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / w));
      const j = sy * sw + sx;
      const i = y * w + x;
      const v = holes[i];
      if (v === 1) {
        smallHoles[j] = 1;
        continue;
      }
      const s = v === 2 ? nearSum : sum;
      s[3 * j] += rgba[4 * i];
      s[3 * j + 1] += rgba[4 * i + 1];
      s[3 * j + 2] += rgba[4 * i + 2];
      if (v === 2) nearCount[j]++;
      else count[j]++;
    }
  }
  for (let j = 0; j < sw * sh; j++) {
    if (nearCount[j] && smallHoles[j] !== 1) smallHoles[j] = 2;
    const near = !count[j] && nearCount[j];
    const s = near ? nearSum : sum;
    const n = (near ? nearCount[j] : count[j]) || 1;
    small[4 * j] = s[3 * j] / n;
    small[4 * j + 1] = s[3 * j + 1] / n;
    small[4 * j + 2] = s[3 * j + 2] / n;
    small[4 * j + 3] = 255;
  }
  const filled = (await fill(new ImageData(small, sw, sh), smallHoles)).data;
  // (the painted pixels from the filled small picture, enlarged smoothly; the rest as it was)
  const painted = paintedArea(holes, w, h, grow);
  const out = new Uint8ClampedArray(rgba);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ay = fy - y0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!painted[i]) continue;
      const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const ax = fx - x0;
      for (let c = 0; c < 3; c++) {
        const top = filled[4 * (y0 * sw + x0) + c] * (1 - ax) + filled[4 * (y0 * sw + x1) + c] * ax;
        const bottom = filled[4 * (y1 * sw + x0) + c] * (1 - ax) + filled[4 * (y1 * sw + x1) + c] * ax;
        out[4 * i + c] = top * (1 - ay) + bottom * ay;
      }
      out[4 * i + 3] = 255;
    }
  }
  return out;
}

// `quick`: a picture larger than MIGAN_MAX is filled made smaller (fillReduced), for what is seen on the screen; otherwise a tile at a time at full detail. `cancelled()`: checked
// between model runs, stops the fill (FillCancelled) when the picture is no longer wanted (Play, Stop, another change). `info.reduced` is set when it was made smaller.
// `rect` ([x0, y0, x1, y1], fractions of the picture: the crop): only the part inside it, with FILL_CONTEXT pixels around it, is filled; the rest keeps the quick stretch fill.
async function fillPlain(img, holes, { grow = 2, model = null, noMirror = false, quick = false, cancelled = null, info = null, rect = null } = {}) {
  const w = img.width;
  const h = img.height;
  let data;
  if (typeof ImageData !== 'undefined' && img instanceof ImageData) data = img;
  else {
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    data = g.getImageData(0, 0, w, h);
  }
  if (!hasHoles(holes) || holes.length !== w * h) return data;
  const part = rect && fillArea(rect, w, h);
  if (part && (part.w < w || part.h < h)) {
    const { x: px, y: py, w: pw, h: ph } = part;
    const sub = new Uint8ClampedArray(pw * ph * 4);
    const subHoles = new Uint8Array(pw * ph);
    for (let y = 0; y < ph; y++) {
      sub.set(data.data.subarray(((py + y) * w + px) * 4, ((py + y) * w + px + pw) * 4), y * pw * 4);
      for (let x = 0; x < pw; x++) subHoles[y * pw + x] = holes[(py + y) * w + px + x];
    }
    if (!hasHoles(subHoles)) return data;
    const filled = await fillPlain(new ImageData(sub, pw, ph), subHoles, { grow, model, noMirror, quick, cancelled, info });
    const out = new Uint8ClampedArray(data.data);
    for (let y = 0; y < ph; y++) out.set(filled.data.subarray(y * pw * 4, (y + 1) * pw * 4), ((py + y) * w + px) * 4);
    return new ImageData(out, w, h);
  }
  if (cancelled && cancelled()) throw new FillCancelled();
  const use = model || (await activeFillModel()) || FILL_MODEL;
  if (quick && use.kind !== 'lama' && w * h > MIGAN_MAX) {
    const holeArr = holes instanceof Uint8Array ? holes : Uint8Array.from(holes);
    if (info) info.reduced = true;
    return new ImageData(await fillReduced(data.data, holeArr, w, h, grow, (part, ph) => fillPlain(part, ph, { grow, model: use, noMirror, quick: true, cancelled })), w, h);
  }
  if (use.kind !== 'lama' && !noMirror) {
    // (MI-GAN, an area at the picture's edge: filled in the picture mirrored outward, borderPads; LaMa's crops already do well there)
    const pads = borderPads(holes, w, h);
    if (pads.left + pads.right + pads.top + pads.bottom) {
      const big = mirrorPad(data.data, holes, w, h, pads);
      const filled = await fillPlain(new ImageData(big.rgba, big.w, big.h), big.holes, { grow, model: use, noMirror: true, quick, cancelled, info });
      return new ImageData(cropPad(filled.data, big.w, w, h, pads), w, h);
    }
  }
  if (use.kind !== 'lama' && w * h > MIGAN_MAX) {
    const holeArr = holes instanceof Uint8Array ? holes : Uint8Array.from(holes);
    return new ImageData(await fillInParts(data.data, holeArr, w, h, grow, (part, ph) => fillPlain(part, ph, { grow, model: use, noMirror: true, cancelled }), cancelled), w, h);
  }
  const mask = paintedArea(holes, w, h, grow);
  const hide = hideNearSide(data.data, mask, holes, w, h);
  const source = hide ? hide.rgba : data.data;
  const modelMask = hide ? hide.mask : mask;
  if (use.kind === 'lama') {
    const { ort, session: s } = await session(use);
    const S = LAMA_SIZE;
    const run = async (image, m) => {
      const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', image, [1, 3, S, S]), [s.inputNames[1]]: new ort.Tensor('float32', m, [1, 1, S, S]) });
      return r[s.outputNames[0]].data;
    };
    const out = await fillWithLama(source, modelMask, w, h, run, mask);
    // (the hidden pixels back as they were)
    if (hide) for (let i = 0; i < w * h; i++) if (!mask[i]) for (let c = 0; c < 4; c++) out[4 * i + c] = data.data[4 * i + c];
    return new ImageData(out, w, h);
  }
  const { ort, session: s } = await session(use);
  const { image, mask: m } = fillInputs(source, modelMask, w, h);
  const r = await s.run({ image: new ort.Tensor('uint8', image, [1, 3, h, w]), mask: new ort.Tensor('uint8', m, [1, 1, h, w]) });
  const result = r[s.outputNames[0]];
  if (!result || result.dims[2] !== h || result.dims[3] !== w) throw new Error(tr('the_fill_model_returned_a_picture'));
  return new ImageData(fillOutput(data.data, result.data, mask, w, h), w, h);
}

// Edge fade (Camera > Perspective > Edge fade, kept in this browser): how wide the fade at a filled area's edge is (fadeEdges), in pixels per 1000 pixels of the picture's
// longer side, so it looks the same at every Resolution. Read where it is used: the page and the Render Queue's frame keep it in localStorage, a worker has none.
export const FILL_FADE_DEFAULT = 0;
export function fillFade() {
  try {
    const v = globalThis.localStorage && localStorage.getItem('illuminator.fillFade');
    return v != null && v !== '' && Number.isFinite(+v) ? Math.max(0, +v) : FILL_FADE_DEFAULT;
  } catch {
    return FILL_FADE_DEFAULT;
  }
}

// The picture with what no view saw painted by the fill model (fillPlain), its edges faded into the picture around them (`fade`, as fillFade: Edge fade by default).
export async function fillPicture(img, holes, opts = {}) {
  const fade = opts.fade ?? fillFade();
  if (!(fade > 0) || !hasHoles(holes) || holes.length !== img.width * img.height) return fillPlain(img, holes, opts);
  const w = img.width;
  const h = img.height;
  let data = img;
  if (!(typeof ImageData !== 'undefined' && img instanceof ImageData)) {
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    data = g.getImageData(0, 0, w, h);
  }
  const filled = await fillPlain(data, holes, opts);
  if (filled === data) return filled;
  const painted = paintedArea(holes, w, h, opts.grow ?? 2);
  // (on the near object's side, the background the model was shown there, hideNearSide, is what the edge fades to)
  const hide = hideNearSide(data.data, painted, holes, w, h);
  fadeEdges(filled.data, hide ? hide.rgba : data.data, painted, holes, w, h, Math.max(1, (fade * Math.max(w, h)) / 1000));
  return filled;
}
