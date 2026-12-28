// The tracking model: BootsTAPIR (Google DeepMind, Apache License 2.0), in its online form, which follows points from one picture to the next. Retouching uses it to
// measure how far a spot really moves between viewpoints (worker.js trackSpot), so the spot stays on the scene where the depth map is off. Two files (about 220 MB),
// downloaded in Settings > Models and kept in the browser's cache; run with ONNX Runtime Web (on the graphics card where there is one).
//
// The model sees a square of SIZE pixels: `features` gives a picture's feature grids and, for asked points, what they look like; `track` finds those points in another
// picture's grids. Points are y, x in the square's pixels going in, x, y coming out.

import { loadOrt } from './ortload.js';
import { modelStore } from './modelstore.js';
import { aiUpscaleAvailable } from './aiupscale.js';
import { tr } from '../i18n.js';

const REVISION = 'af0efd7173fda763ae9f0130976aa2bddb73add8';
const BASE = `https://huggingface.co/kurzemnieks/bootstapir-online-onnx/resolve/${REVISION}/`;
export const TRACK_MODEL = {
  id: 'bootstapir',
  name: 'BootsTAPIR',
  get note() { return tr('google_deepmind_apache_2_0'); },
  files: [
    { name: 'tapir_features.onnx', size: 115318660, sha256: 'f280e6563a4ab4f6b386c86bd8610c276de72b7fbf77fb8d5f5ea43b35125572' },
    { name: 'tapir_track.onnx', size: 104564475, sha256: 'b8555276d9754569309669fd949257d3729c3b0b6128bcb150d11d4534092a16' },
  ],
  get size() { return this.files.reduce((n, f) => n + f.size, 0); },
};
export const TRACK_MODELS = [TRACK_MODEL];

// The square the model sees, and how many points it follows at once.
export const SIZE = 512;
export const POINTS = 128;
const MEMORY = [[4, 12, POINTS, 2, 512], [4, 12, POINTS, 2, 2048]];

const store = modelStore('illuminator-models-v1');
const urlOf = (f) => BASE + f.name;

// 'none' (not downloaded), 'ready', or 'stale' (a file with another hash is kept).
export async function trackModelState() {
  const states = await Promise.all(TRACK_MODEL.files.map((f) => store.state(urlOf(f), f.sha256)));
  if (states.every((s) => s === 'ready')) return 'ready';
  return states.includes('stale') ? 'stale' : 'none';
}

export async function downloadTrackModel(_m = TRACK_MODEL, onProgress = () => {}) {
  const total = TRACK_MODEL.size;
  let before = 0;
  for (const f of TRACK_MODEL.files) {
    await store.download(urlOf(f), [urlOf(f)], { ...f, name: TRACK_MODEL.name }, (p) => onProgress((before + p * f.size) / total));
    before += f.size;
  }
}

export async function removeTrackModel() {
  await releaseTrackModel();
  for (const f of TRACK_MODEL.files) await store.remove(urlOf(f));
}

let loading = null;

async function sessions() {
  loading ??= (async () => {
    const ort = await loadOrt();
    const bytes = [];
    for (const f of TRACK_MODEL.files) {
      const b = await store.read(urlOf(f), f.sha256);
      if (!b) throw Object.assign(new Error(tr('name_is_not_downloaded_settings_models', { name: TRACK_MODEL.name })), { code: 'not-downloaded' });
      bytes.push(b);
    }
    const make = async (provider) => ({ ort, features: await ort.InferenceSession.create(bytes[0], { executionProviders: [provider] }), track: await ort.InferenceSession.create(bytes[1], { executionProviders: [provider] }) });
    if (await aiUpscaleAvailable()) {
      try {
        return await make('webgpu');
      } catch {
        // (on the processor below)
      }
    }
    return make('wasm');
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

// Frees the model's sessions; the next use loads them again.
export async function releaseTrackModel() {
  const pending = loading;
  loading = null;
  try {
    const s = await pending;
    for (const k of ['features', 'track']) if (typeof s?.[k]?.release === 'function') await s[k].release();
  } catch {
    // nothing to release
  }
}

// Follows `points` ([x, y] in the square's pixels, at most POINTS) from picture `a` to each picture of `others` (each a SIZE x SIZE RGB Float32Array, values 0..1,
// display encoded). Returns, for each of `others`, the points' places there and whether each was seen: [{ at: [[x, y], ...], seen: [0..1, ...] }]. The places in `a` itself
// come first (the model's own reading of where the points are, which the movement is measured from).
export async function trackPoints(a, others, points) {
  const { ort, features, track } = await sessions();
  const n = Math.min(POINTS, points.length);
  const asked = new Float32Array(POINTS * 2);
  for (let i = 0; i < POINTS; i++) {
    const [x, y] = points[Math.min(i, n - 1)];
    asked[2 * i] = y;
    asked[2 * i + 1] = x;
  }
  const featuresOf = (frame) => features.run({ frame: new ort.Tensor('float32', frame, [1, SIZE, SIZE, 3]), points: new ort.Tensor('float32', asked, [1, POINTS, 2]) });
  const zeros = (dims) => new ort.Tensor('float32', new Float32Array(dims.reduce((p, q) => p * q, 1)), dims);
  const A = await featuresOf(a);
  const query = { query_lowres: A.query_lowres, query_hires: A.query_hires };
  const read = (r) => {
    const tr = r.tracks.data;
    const occ = r.occlusion.data;
    const ed = r.expected_dist.data;
    const sig = (z) => 1 / (1 + Math.exp(-z));
    const at = [];
    const seen = [];
    for (let i = 0; i < n; i++) {
      at.push([tr[2 * i], tr[2 * i + 1]]);
      seen.push((1 - sig(occ[i])) * (1 - sig(ed[i])));
    }
    return { at, seen };
  };
  const first = await track.run({ lowres: A.lowres, hires: A.hires, ...query, causal_1: zeros(MEMORY[0]), causal_2: zeros(MEMORY[1]) });
  const out = [read(first)];
  for (const b of others) {
    const B = await featuresOf(b);
    // (each picture followed on from the first: their order says nothing)
    out.push(read(await track.run({ lowres: B.lowres, hires: B.hires, ...query, causal_1: first.causal_1_out, causal_2: first.causal_2_out })));
  }
  return out;
}

// The SIZE x SIZE square of a picture (`rgb`, interleaved, w x h, linear light) whose corner is at (x0, y0) in picture pixels, `scale` square pixels to a picture pixel
// (bilinear; outside the picture, its edge), divided by `white` and display encoded, for the model.
export function cropForModel(rgb, w, h, x0, y0, scale, white) {
  const out = new Float32Array(SIZE * SIZE * 3);
  const inv = 1 / (white > 0 ? white : 1);
  for (let j = 0; j < SIZE; j++) {
    const py = Math.max(0, Math.min(h - 1, y0 + (j + 0.5) / scale - 0.5));
    const yi = Math.min(h - 2, Math.floor(py));
    const fy = Math.max(0, Math.min(1, py - Math.max(0, yi)));
    const y1 = Math.max(0, yi);
    const y2 = Math.min(h - 1, y1 + 1);
    for (let i = 0; i < SIZE; i++) {
      const px = Math.max(0, Math.min(w - 1, x0 + (i + 0.5) / scale - 0.5));
      const xi = Math.min(w - 2, Math.floor(px));
      const fx = Math.max(0, Math.min(1, px - Math.max(0, xi)));
      const x1 = Math.max(0, xi);
      const x2 = Math.min(w - 1, x1 + 1);
      for (let c = 0; c < 3; c++) {
        const v = (rgb[3 * (y1 * w + x1) + c] * (1 - fx) + rgb[3 * (y1 * w + x2) + c] * fx) * (1 - fy) + (rgb[3 * (y2 * w + x1) + c] * (1 - fx) + rgb[3 * (y2 * w + x2) + c] * fx) * fy;
        out[3 * (j * SIZE + i) + c] = Math.pow(Math.max(0, Math.min(1, v * inv)), 1 / 2.2);
      }
    }
  }
  return out;
}

// The depth (focus units) that best explains how a point moved: `moves` [{ d: [dx, dy] (pixels, measured), a: [ax, ay], b: [bx, by] }] for each view, where a point at
// depth z moves a * z + b (pixels). The least-squares answer and the largest miss (pixels) it leaves, or null when the views say nothing (no movement per unit).
export function depthFromMoves(moves) {
  let num = 0;
  let den = 0;
  for (const { d, a, b = [0, 0] } of moves) {
    num += a[0] * (d[0] - b[0]) + a[1] * (d[1] - b[1]);
    den += a[0] * a[0] + a[1] * a[1];
  }
  if (!(den > 1e-9)) return null;
  const z = num / den;
  const miss = Math.max(...moves.map(({ d, a, b = [0, 0] }) => Math.hypot(d[0] - a[0] * z - b[0], d[1] - a[1] * z - b[1])));
  return { z, miss };
}
