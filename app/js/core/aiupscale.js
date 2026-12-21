// Enlarging a picture with a super resolution model (core/upscalemodels.js), tile by tile so any picture size fits in the card's memory. Every tile is the same size
// (the model compiles once): a window of `tile` pixels whose outer `pad` pixels are context only, taken with the picture's edge pixels repeated where the window leaves
// the picture, and only the middle is kept. `run(chw)` takes one window as a float32 [3, tile, tile] array (RGB 0..1) and returns [3, tile * scale, tile * scale].

import { loadOrt } from './ortload.js';
import { fitsMemory, memoryProblem, modelRam } from './memorybudget.js';
import { debugFlags } from './debugflags.js';
import { tr } from '../i18n.js';

export const AI_TILE = 256;
export const AI_PAD = 16;
// A smaller tile where the video memory limit is low (Settings > Memory).
const SMALL_TILE = 128;
const LOW_VRAM = 1.5 * 1024 ** 3;
// What enlarging may hold in memory (modelRam: the result, a copy of it and the input; the result alone is scale squared times as many pixels): never more than this, and never more than the RAM limit.
const MAX_RESULT_BYTES = 1.5 * 1024 ** 3;

// rgb: Uint16Array (w * h * 3, interleaved, 0..65535). Returns the enlarged picture the same way (w*scale by h*scale).
// `feather` (pixels, at most `pad`): neighboring tiles overlap by twice that and are faded into each other across it, for a model whose result depends on the whole
// tile (as Restormer's attention), which would otherwise show the tiles' edges. Each row of tiles is faded together in a strip, then the strip into the picture.
// `guard` (a sharpening model, scale 1): a tile the model blows up on is made again (see guardTile).
// `mirror`: where a window leaves the picture it holds the picture mirrored at its edge instead of the edge pixels repeated, for a model that turns a run of
// repeated pixels into stripes (DAT2).
// A pixel index outside 0..n-1 brought into the picture: the edge pixel repeated, or (mirror) the picture mirrored at its edge without repeating the edge pixel.
export function edgeIndex(i, n, mirror = false) {
  if (mirror && n > 1) {
    const period = 2 * (n - 1);
    const k = ((i % period) + period) % period;
    return k < n ? k : period - k;
  }
  return Math.min(n - 1, Math.max(0, i));
}

export async function tiledUpscale(rgb, w, h, scale, run, { tile = AI_TILE, pad = AI_PAD, feather = 0, guard = false, mirror = false, onProgress = () => {} } = {}) {
  const core = tile - 2 * pad;
  const f = Math.max(0, Math.min(pad, Math.floor(feather)));
  const check = guard && scale === 1 ? tileGuard(rgb, w, h, tile, run) : null;
  const W = w * scale;
  const H = h * scale;
  const out = new Uint16Array(W * H * 3);
  const cols = Math.ceil(w / core);
  const rows = Math.ceil(h / core);
  const plane = tile * tile;
  const chw = new Float32Array(3 * plane);
  const xs = new Int32Array(tile);
  const T = tile * scale;
  const F = f * scale;
  // (the strip: the output rows of one row of tiles, with the overlap above and below)
  const stripRows = f ? (core + 2 * f) * scale : 0;
  const strip = f ? new Float32Array(W * stripRows * 3) : null;
  const to16 = (v) => (v <= 0 ? 0 : v >= 1 ? 65535 : Math.round(v * 65535));
  let done = 0;
  for (let ty = 0; ty < rows; ty++) {
    const y0 = ty * core;
    const ch = Math.min(core, h - y0);
    // the rows this row of tiles gives (output coordinates): its own, and the overlap with the rows of tiles above and below
    const top = ty > 0 ? F : 0;
    const bottom = ty < rows - 1 ? Math.min(F, H - (y0 + ch) * scale) : 0;
    const sy0 = y0 * scale - top;
    for (let tx = 0; tx < cols; tx++) {
      const x0 = tx * core;
      for (let i = 0; i < tile; i++) xs[i] = edgeIndex(x0 - pad + i, w, mirror);
      for (let j = 0; j < tile; j++) {
        const row = edgeIndex(y0 - pad + j, h, mirror) * w;
        for (let i = 0; i < tile; i++) {
          const s = 3 * (row + xs[i]);
          const d = j * tile + i;
          chw[d] = rgb[s] / 65535;
          chw[plane + d] = rgb[s + 1] / 65535;
          chw[2 * plane + d] = rgb[s + 2] / 65535;
        }
      }
      const res = await run(chw);
      // (the part of the window that is used: the middle, with the overlap faded into the neighbors)
      if (check) await check(res, chw, x0 - pad, y0 - pad, pad - f, core + 2 * f);
      const cw = Math.min(core, w - x0);
      if (!f) {
        for (let j = 0; j < ch * scale; j++) {
          const oy = y0 * scale + j;
          const sy = pad * scale + j;
          for (let i = 0; i < cw * scale; i++) {
            const o = 3 * (oy * W + x0 * scale + i);
            const s = sy * T + pad * scale + i;
            for (let c = 0; c < 3; c++) out[o + c] = to16(res[c * T * T + s]);
          }
        }
      } else {
        // into the strip: the tile's columns with the overlap on each side that has a neighbor; the left overlap faded over what the tile to the left gave
        const left = tx > 0 ? F : 0;
        const right = tx < cols - 1 ? Math.min(F, W - (x0 + cw) * scale) : 0;
        for (let j = 0; j < top + ch * scale + bottom; j++) {
          const sy = pad * scale - top + j;
          for (let i = -left; i < cw * scale + right; i++) {
            const X = x0 * scale + i;
            const o = 3 * (j * W + X);
            const s = sy * T + pad * scale + i;
            const k = left && i < F ? (i + F + 0.5) / (2 * F) : 1;
            for (let c = 0; c < 3; c++) {
              const v = res[c * T * T + s];
              strip[o + c] = k === 1 ? v : strip[o + c] + (v - strip[o + c]) * k;
            }
          }
        }
      }
      done++;
      onProgress(done / (cols * rows));
    }
    if (f) {
      // the strip into the picture: its top overlap faded over what the row of tiles above gave
      for (let j = 0; j < top + ch * scale + bottom; j++) {
        const oy = sy0 + j;
        const k = top && j < 2 * F ? (j + 0.5) / (2 * F) : 1;
        for (let X = 0; X < W; X++) {
          const o = 3 * (oy * W + X);
          const s = 3 * (j * W + X);
          for (let c = 0; c < 3; c++) {
            const v = to16(strip[s + c]);
            out[o + c] = k === 1 ? v : Math.round(out[o + c] + (v - out[o + c]) * k);
          }
        }
      }
    }
  }
  return out;
}

// A sharpening model (NAFNet deblur) sometimes blows up on a tile: the result there is colored noise far outside 0..1, the whole tile at once, and not only on
// half-precision weights (the original weights do it too). It depends on what is around: the same part of the picture with other context around it comes out
// right. So a used square of a window (`at`, size `size`, from window position `wx`, `wy`) that changed too much is made again in quarters, each in a window of its
// own centered on it (then moved a little each way), and again in quarters of those; what still blows up keeps the picture as it was there.
const BLOWN_CHANGE = 0.25;
const BLOWN_SHARE = 0.001;
function tileGuard(rgb, w, h, tile, run) {
  const plane = tile * tile;
  const win = new Float32Array(3 * plane);
  const shift = Math.round((tile * 3) / 16);
  // the window at picture position (wx, wy) into `buf`, the edge pixels repeated outside the picture
  const fill = (buf, wx, wy) => {
    for (let j = 0; j < tile; j++) {
      const row = Math.min(h - 1, Math.max(0, wy + j)) * w;
      for (let i = 0; i < tile; i++) {
        const s = 3 * (row + Math.min(w - 1, Math.max(0, wx + i)));
        const d = j * tile + i;
        buf[d] = rgb[s] / 65535;
        buf[plane + d] = rgb[s + 1] / 65535;
        buf[2 * plane + d] = rgb[s + 2] / 65535;
      }
    }
  };
  // whether the square (ox, oy, size) of a result `res` for the window `inp` changed too much
  const blown = (res, inp, ox, oy, size) => {
    let bad = 0;
    for (let j = oy; j < oy + size; j++) {
      for (let i = ox; i < ox + size; i++) {
        const d = j * tile + i;
        for (let c = 0; c < 3; c++) {
          const v = res[c * plane + d];
          if (!(v > -0.1 && v < 1.1) || Math.abs(v - inp[c * plane + d]) > BLOWN_CHANGE) {
            bad++;
            break;
          }
        }
      }
    }
    return bad > Math.max(4, BLOWN_SHARE * size * size);
  };
  // the square at picture position (X, Y) made again into `res` at (ox, oy): in its own window, else in quarters (`depth` levels down), else the picture itself
  const redo = async (res, ox, oy, X, Y, size, depth) => {
    const tries = [[0, 0], [-shift, -shift], [shift, shift], [-shift, shift], [shift, -shift]];
    for (const [dx, dy] of tries) {
      const wx = X + (size >> 1) - (tile >> 1) + dx;
      const wy = Y + (size >> 1) - (tile >> 1) + dy;
      fill(win, wx, wy);
      const got = await run(win);
      const gx = X - wx;
      const gy = Y - wy;
      if (blown(got, win, gx, gy, size)) continue;
      for (let c = 0; c < 3; c++) {
        for (let j = 0; j < size; j++) res.set(got.subarray(c * plane + (gy + j) * tile + gx, c * plane + (gy + j) * tile + gx + size), c * plane + (oy + j) * tile + ox);
      }
      return;
    }
    if (depth < 2 && size >= 32) {
      await quarters(res, ox, oy, X, Y, size, depth + 1);
      return;
    }
    // (blown however it was framed: the picture as it was)
    fill(win, X, Y);
    for (let c = 0; c < 3; c++) {
      for (let j = 0; j < size; j++) res.set(win.subarray(c * plane + j * tile, c * plane + j * tile + size), c * plane + (oy + j) * tile + ox);
    }
  };
  // (the four quarters of a square, overlapping by a pixel where its size is odd)
  const quarters = async (res, ox, oy, X, Y, size, depth) => {
    const q = size - (size >> 1);
    for (const b of [0, size - q]) for (const a of [0, size - q]) await redo(res, ox + a, oy + b, X + a, Y + b, q, depth);
  };
  return async (res, inp, wx, wy, at, size) => {
    if (blown(res, inp, at, at, size)) await quarters(res, at, at, wx + at, wy + at, size, 1);
  };
}

const sessions = new Map();

async function hasWebGpu() {
  try {
    return !!(typeof navigator !== 'undefined' && navigator.gpu && (await navigator.gpu.requestAdapter()));
  } catch {
    return false;
  }
}

export const aiUpscaleAvailable = () => hasWebGpu();

// A model's ONNX Runtime session (on the card, WebGPU); loaded once per model.
export async function loadUpscaleSession(model, readModel) {
  if (!sessions.has(model.id)) {
    sessions.set(model.id, (async () => {
      if (!(await hasWebGpu()) && !debugFlags().aiCpu) throw new Error(tr('upscaling_models_need_a_graphics_card'));
      const ort = await loadOrt();
      const bytes = await readModel(model);
      const gpu = await hasWebGpu();
      const session = await ort.InferenceSession.create(bytes, { executionProviders: [gpu ? 'webgpu' : 'wasm'] });
      return { ort, session };
    })().catch((e) => {
      sessions.delete(model.id);
      throw e;
    }));
  }
  return sessions.get(model.id);
}

// Enlarges `rgb` (see tiledUpscale) with `model`. Returns { rgb, width, height }.
// Whether a w x h picture is small enough for an upscaling model (aiUpscale throws otherwise): for callers that enlarge the rest another way without a notice.
export const aiUpscaleFits = (model, w, h) => {
  const need = modelRam(w, h, model.scale);
  return need <= MAX_RESULT_BYTES && fitsMemory('ram', need);
};

export async function aiUpscale(model, readModel, rgb, w, h, onProgress = () => {}) {
  const need = modelRam(w, h, model.scale);
  if (need > MAX_RESULT_BYTES || !fitsMemory('ram', need)) {
    throw new Error(memoryProblem('ram', need, tr('enlarging_w_h_with_a_model', { w, h }), tr('lower_the_render_size_or_the')));
  }
  onProgress(tr('loading_the_upscaling_model'), 0);
  const { ort, session } = await loadUpscaleSession(model, readModel);
  const tile = fitsMemory('vram', LOW_VRAM) ? AI_TILE : SMALL_TILE;
  const run = async (chw) => {
    const out = await session.run({ input: new ort.Tensor('float32', chw, [1, 3, tile, tile]) });
    return out.output.data;
  };
  // (a model may ask for more context around each tile, for the tiles to be faded into each other and for the picture to be mirrored at its edges: see tiledUpscale)
  const pad = model.pad ? Math.min(model.pad, tile / 4) : AI_PAD;
  const big = await tiledUpscale(rgb, w, h, model.scale, run, { tile, pad, feather: model.feather || 0, mirror: !!model.mirror, onProgress: (p) => onProgress(tr('enlarging_with_name', { name: model.name }), p) });
  return { rgb: big, width: w * model.scale, height: h * model.scale };
}


// Sharpens `rgb` (see tiledUpscale) with a sharpening model (scale 1, as NAFNet deblur): the picture at its size, mixed with the original by `amount` 0..1.
export async function aiSharpen(model, readModel, rgb, w, h, amount = 1, onProgress = () => {}) {
  if (!(amount > 0)) return rgb;
  const need = modelRam(w, h, 1);
  if (need > MAX_RESULT_BYTES || !fitsMemory('ram', need)) {
    throw new Error(memoryProblem('ram', need, tr('sharpening_w_h_with_a_model', { w, h }), tr('lower_the_render_size_or_raise')));
  }
  onProgress(tr('loading_the_sharpening_model'), 0);
  const { ort, session } = await loadUpscaleSession(model, readModel);
  const tile = fitsMemory('vram', LOW_VRAM) ? AI_TILE : SMALL_TILE;
  const run = async (chw) => (await session.run({ input: new ort.Tensor('float32', chw, [1, 3, tile, tile]) })).output.data;
  // (a model may ask for more context around each tile, and for the tiles to be faded into each other: see tiledUpscale)
  const pad = model.pad ? Math.min(model.pad, tile / 4) : AI_PAD;
  const sharp = await tiledUpscale(rgb, w, h, 1, run, { tile, pad, feather: model.feather || 0, guard: true, onProgress: (p) => onProgress(tr('sharpening_with_name', { name: model.name }), p) });
  return mixRgb16(rgb, sharp, amount);
}

// `a` and `b` (16-bit RGB of the same size) mixed: 0 is `a`, 1 is `b`.
export function mixRgb16(a, b, t) {
  if (!(t < 1)) return b;
  const out = new Uint16Array(a.length);
  for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

// Before enlarging: a light edge-preserving smoothing of the picture (16-bit RGB, 3 per pixel), so the model does not take noise for texture and sharpen it. `amount` 0..1 is
// how much of the smoothed picture replaces the original; the smoothing keeps strong edges (a 3 x 3 neighbourhood weighted by how close each neighbour's color is).
export function denoiseRgb16(rgb, w, h, amount) {
  if (!(amount > 0)) return rgb;
  const out = new Uint16Array(rgb.length);
  const sigma = 0.03 + 0.1 * amount;
  const k = -1 / (2 * sigma * sigma);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = 3 * (y * w + x);
      let r = 0;
      let g = 0;
      let b = 0;
      let ws = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const q = 3 * (yy * w + Math.min(w - 1, Math.max(0, x + dx)));
          const dr = (rgb[q] - rgb[p]) / 65535;
          const dg = (rgb[q + 1] - rgb[p + 1]) / 65535;
          const db = (rgb[q + 2] - rgb[p + 2]) / 65535;
          const wt = Math.exp(k * (dr * dr + dg * dg + db * db));
          r += wt * rgb[q];
          g += wt * rgb[q + 1];
          b += wt * rgb[q + 2];
          ws += wt;
        }
      }
      out[p] = rgb[p] + (r / ws - rgb[p]) * amount;
      out[p + 1] = rgb[p + 1] + (g / ws - rgb[p + 1]) * amount;
      out[p + 2] = rgb[p + 2] + (b / ws - rgb[p + 2]) * amount;
    }
  }
  return out;
}

// After enlarging: fine film-like grain added to the 16-bit RGB picture, strongest in the mid-tones, because a model's result is smoother than a photograph. `amount` 0..1;
// the same picture always gets the same grain (it comes from the pixel's position).
export function addGrain16(rgb, w, h, amount) {
  if (!(amount > 0)) return rgb;
  const out = new Uint16Array(rgb.length);
  const peak = amount * 0.035 * 65535;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = 3 * (y * w + x);
      // two hashes of the position, added: a triangular distribution around zero
      let a = Math.imul(x * 73856093 ^ y * 19349663, 0x45d9f3b) >>> 0;
      a = ((a >>> 16) ^ a) >>> 0;
      let b = Math.imul(x * 83492791 ^ y * 2654435761, 0x2c1b3c6d) >>> 0;
      b = ((b >>> 16) ^ b) >>> 0;
      const noise = ((a & 0xffff) + (b & 0xffff)) / 65535 - 1;
      const l = (0.2126 * rgb[p] + 0.7152 * rgb[p + 1] + 0.0722 * rgb[p + 2]) / 65535;
      const d = noise * peak * (4 * l * (1 - l));
      for (let c = 0; c < 3; c++) out[p + c] = Math.min(65535, Math.max(0, rgb[p + c] + d));
    }
  }
  return out;
}
