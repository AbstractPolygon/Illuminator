// The subject model: ISNet (Dichotomous Image Segmentation, Qin et al.; Apache License 2.0), its general-use weights, which find the main subject of a picture with its
// fine edges (hair, thin things). Local Adjustments' subject masks use it (core/local.js, worker.js subjectCover). One file (about 176 MB), downloaded when a subject is first
// selected (or in Settings > Models) and kept in the browser's cache; run with ONNX Runtime Web, on the graphics card where there is one.
//
// The model sees a SIZE x SIZE square (the picture squeezed into it) and gives each of its pixels how much it belongs to the subject, 0..1.
import { loadOrt } from './ortload.js';
import { modelStore } from './modelstore.js';
import { aiUpscaleAvailable } from './aiupscale.js';
import { nthSmallest } from './typed.js';
import { tr } from '../i18n.js';
import { boxBlur } from './helpers.js';

const REVISION = '440dea96dd4a3b06bbbf5abec3e26569dd7ec49f';
const BASE = `https://huggingface.co/imgly/isnet-general-onnx/resolve/${REVISION}/`;
export const SUBJECT_MODEL = {
  id: 'isnet',
  name: 'ISNet',
  get note() { return tr('dis_qin_et_al_apache_2_0'); },
  files: [{ name: 'onnx/model.onnx', size: 176149806, sha256: 'cc2c9f5c1751b9737cb81e708ff0c5e9542c2205daed22418a4fd2ab5d4c481a' }],
  get size() { return this.files.reduce((n, f) => n + f.size, 0); },
};
export const SUBJECT_MODELS = [SUBJECT_MODEL];
export const SIZE = 1024;

const store = modelStore('illuminator-models-v1');
const urlOf = (f) => BASE + f.name;

// 'none' (not downloaded), 'ready', or 'stale' (a file with another hash is kept).
export async function subjectModelState() {
  const states = await Promise.all(SUBJECT_MODEL.files.map((f) => store.state(urlOf(f), f.sha256)));
  if (states.every((s) => s === 'ready')) return 'ready';
  return states.includes('stale') ? 'stale' : 'none';
}

export async function downloadSubjectModel(_m = SUBJECT_MODEL, onProgress = () => {}) {
  const total = SUBJECT_MODEL.size;
  let before = 0;
  for (const f of SUBJECT_MODEL.files) {
    await store.download(urlOf(f), [urlOf(f)], { ...f, name: SUBJECT_MODEL.name }, (p) => onProgress((before + p * f.size) / total));
    before += f.size;
  }
}

export async function removeSubjectModel() {
  await releaseSubjectModel();
  for (const f of SUBJECT_MODEL.files) await store.remove(urlOf(f));
}

let loading = null;
function session() {
  loading ??= (async () => {
    const ort = await loadOrt();
    const bytes = await store.read(urlOf(SUBJECT_MODEL.files[0]), SUBJECT_MODEL.files[0].sha256);
    if (!bytes) throw Object.assign(new Error(tr('name_is_not_downloaded_settings_models', { name: SUBJECT_MODEL.name })), { code: 'not-downloaded' });
    if (await aiUpscaleAvailable()) {
      try {
        return { ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'] }) };
      } catch {
        // (on the processor below)
      }
    }
    return { ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] }) };
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

// Frees the model's session; the next use loads it again.
export async function releaseSubjectModel() {
  const pending = loading;
  loading = null;
  try {
    const { s } = await pending;
    if (typeof s?.release === 'function') await s.release();
  } catch {
    // nothing to release
  }
}

// The model's input from a linear RGB picture (w x h, 3 floats a pixel): squeezed into the square (bilinear), its white the picture's brightest 0.5%, display encoded,
// less one half (as the model was trained), channels first.
export function subjectInput(rgb, w, h) {
  const n = w * h;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) luma[i] = 0.2126 * rgb[3 * i] + 0.7152 * rgb[3 * i + 1] + 0.0722 * rgb[3 * i + 2];
  const white = Math.max(1e-4, nthSmallest(luma, Math.floor(n * 0.995)));
  const S = SIZE;
  const out = new Float32Array(3 * S * S);
  for (let y = 0; y < S; y++) {
    const sy = Math.min(h - 1, Math.max(0, ((y + 0.5) / S) * h - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(h - 1, y0 + 1);
    const ay = sy - y0;
    for (let x = 0; x < S; x++) {
      const sx = Math.min(w - 1, Math.max(0, ((x + 0.5) / S) * w - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(w - 1, x0 + 1);
      const ax = sx - x0;
      for (let c = 0; c < 3; c++) {
        const g = (xx, yy) => rgb[3 * (yy * w + xx) + c];
        const v = (g(x0, y0) * (1 - ax) + g(x1, y0) * ax) * (1 - ay) + (g(x0, y1) * (1 - ax) + g(x1, y1) * ax) * ay;
        out[c * S * S + y * S + x] = Math.min(1, Math.max(0, v / white)) ** (1 / 2.2) - 0.5;
      }
    }
  }
  return out;
}

// The subject of a linear RGB picture (w x h): how much each pixel of an n x n square over it (rows top to bottom) belongs to it, 0..255. The model's square is the same
// picture squeezed, so it is read back bilinearly.
export async function findSubject(rgb, w, h, { n = SIZE, onProgress = () => {} } = {}) {
  onProgress(tr('finding_the_subject'), 0);
  const { ort, s } = await session();
  const input = new ort.Tensor('float32', subjectInput(rgb, w, h), [1, 3, SIZE, SIZE]);
  const out = await s.run({ [s.inputNames[0]]: input });
  const t = out[s.outputNames[0]];
  const data = typeof t.getData === 'function' ? await t.getData() : t.data;
  onProgress(tr('finding_the_subject'), 1);
  return solidify(resampleCover(data, SIZE, n), n);
}

// A square of values 0..1 (S x S) as an n x n one of 0..255 (bilinear).
export function resampleCover(data, S, n) {
  const out = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) {
    const sy = Math.min(S - 1, Math.max(0, ((y + 0.5) / n) * S - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(S - 1, y0 + 1);
    const ay = sy - y0;
    for (let x = 0; x < n; x++) {
      const sx = Math.min(S - 1, Math.max(0, ((x + 0.5) / n) * S - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(S - 1, x0 + 1);
      const ax = sx - x0;
      const v = (data[y0 * S + x0] * (1 - ax) + data[y0 * S + x1] * ax) * (1 - ay) + (data[y1 * S + x0] * (1 - ax) + data[y1 * S + x1] * ax) * ay;
      out[y * n + x] = Math.round(255 * Math.min(1, Math.max(0, v)));
    }
  }
  return out;
}

// A coverage `cover` (n x n square over the picture, 0..1) with its edge drawn along the picture's own (linear RGB `rgb`, w x h): a guided filter (He et al.) on the
// picture's brightness, display encoded, which makes the coverage a local linear function of it, so a soft edge from a coarse answer follows the outline in the picture.
// `r`: the window's radius in pixels of the square; `eps`: how much the picture's variation counts (lower follows it closer). Returns 0..255.
export function refineEdges(cover, rgb, w, h, n, { r = 6, eps = 2e-3 } = {}) {
  const I = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const sy = Math.min(h - 1, Math.floor(((y + 0.5) / n) * h));
    for (let x = 0; x < n; x++) {
      const k = 3 * (sy * w + Math.min(w - 1, Math.floor(((x + 0.5) / n) * w)));
      I[y * n + x] = Math.max(0, 0.2126 * rgb[k] + 0.7152 * rgb[k + 1] + 0.0722 * rgb[k + 2]) ** (1 / 2.2);
    }
  }
  // (the picture's white at 1, as the model saw it)
  let top = 0;
  for (let i = 0; i < I.length; i++) top = Math.max(top, I[i]);
  if (top > 0) for (let i = 0; i < I.length; i++) I[i] /= top;
  const mean = (a) => boxMean(a, n, r);
  const mI = mean(I);
  const mp = mean(cover);
  const Ip = new Float32Array(n * n);
  const II = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    Ip[i] = I[i] * cover[i];
    II[i] = I[i] * I[i];
  }
  const mIp = mean(Ip);
  const mII = mean(II);
  const a = new Float32Array(n * n);
  const b = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const varI = mII[i] - mI[i] * mI[i];
    a[i] = (mIp[i] - mI[i] * mp[i]) / (varI + eps);
    b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = mean(a);
  const mb = mean(b);
  const out = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) out[i] = Math.round(255 * Math.min(1, Math.max(0, ma[i] * I[i] + mb[i])));
  return out;
}

// The mean over a (2r + 1) square around each pixel of an n x n square, the edges counting only what is inside (summed-area table).
function boxMean(src, n, r) {
  const W = n + 1;
  const sat = new Float64Array(W * W);
  for (let y = 0; y < n; y++) {
    let row = 0;
    for (let x = 0; x < n; x++) {
      row += src[y * n + x];
      sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + row;
    }
  }
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(n, y + r + 1);
    for (let x = 0; x < n; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(n, x + r + 1);
      out[y * n + x] = (sat[y1 * W + x1] - sat[y0 * W + x1] - sat[y1 * W + x0] + sat[y0 * W + x0]) / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

// A coverage (n x n, 0..255) made whole inside: the model can be unsure of a subject the color of its background (a gray sweater on gray), and a fifth of a new background
// would show through it. Wherever the subject (more than half covered) reaches `reach` of the picture's size all around, it is wholly covered; small holes in it (less
// than `holes` of the picture: a dark button) are filled. Near the outline the model's soft values stay, so hair and fine edges keep theirs.
export function solidify(data, n, { reach = 0.015, holes = 0.003 } = {}) {
  const r = Math.max(1, Math.round(reach * n));
  const M = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) M[i] = data[i] > 127 ? 1 : 0;
  // the holes: parts of the background that do not reach the picture's edge, small ones filled
  const seen = new Uint8Array(n * n);
  const stack = new Int32Array(n * n);
  for (let start = 0; start < n * n; start++) {
    if (M[start] || seen[start]) continue;
    let top = 0;
    let size = 0;
    let edge = false;
    stack[top++] = start;
    seen[start] = 1;
    const part = [];
    while (top) {
      const i = stack[--top];
      part.push(i);
      size++;
      const x = i % n;
      const y = (i - x) / n;
      if (x === 0 || y === 0 || x === n - 1 || y === n - 1) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, y > 0 ? i - n : -1, y < n - 1 ? i + n : -1]) {
        if (j >= 0 && !M[j] && !seen[j]) {
          seen[j] = 1;
          stack[top++] = j;
        }
      }
    }
    if (!edge && size < holes * n * n) for (const i of part) M[i] = 1;
  }
  // wholly inside: every pixel within r is the subject (the picture's edge does not count against it)
  const W = n + 1;
  const sat = new Int32Array(W * W);
  for (let y = 0; y < n; y++) {
    let row = 0;
    for (let x = 0; x < n; x++) {
      row += M[y * n + x];
      sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + row;
    }
  }
  const inside = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(n, y + r + 1);
    for (let x = 0; x < n; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(n, x + r + 1);
      inside[y * n + x] = sat[y1 * W + x1] - sat[y0 * W + x1] - sat[y1 * W + x0] + sat[y0 * W + x0] === (y1 - y0) * (x1 - x0) ? 1 : 0;
    }
  }
  const soft = boxBlur(inside, n, n, Math.max(1, r >> 1), { passes: 2 });
  const out = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) out[i] = Math.max(data[i], Math.round(255 * Math.min(1, soft[i])));
  return out;
}
