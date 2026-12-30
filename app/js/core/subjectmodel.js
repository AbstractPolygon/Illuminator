// The subject models: they find the main subject of a picture with its fine edges (hair, thin things), for Local Adjustments' subject masks (core/local.js, worker.js
// subjectCover). ISNet (Dichotomous Image Segmentation, Qin et al.; Apache License 2.0) is the light one, downloaded when a subject is first selected. BiRefNet lite (Zheng
// et al.; MIT) is optional, in Settings > Models: cleaner edges, more memory and time. Both are kept in the browser's cache and run with ONNX Runtime Web, on the graphics
// card where there is one.
//
// A model sees a SIZE x SIZE square (the picture squeezed into it) and says of each of its pixels how much it belongs to the subject. It runs in a worker of its own
// (js/subjectworker.js), shut down when it has not been used for a while: a browser's memory for a model is only given back that way, and one that runs out of it takes
// nothing else along.
import { loadOrt } from './ortload.js';
import { modelStore, fetchBytes, isModelFile } from './modelstore.js';
import { aiUpscaleAvailable } from './aiupscale.js';
import { rewriteBiRefNet } from './onnxrewrite.js';
import { startHelpers, stopHelpers } from '../workerpool.js';
import { nthSmallest } from './typed.js';
import { tr } from '../i18n.js';
import { boxBlur } from './helpers.js';

export const ISNET = {
  id: 'isnet',
  name: 'ISNet',
  get note() { return tr('dis_qin_et_al_apache_2_0'); },
  url: 'https://huggingface.co/imgly/isnet-general-onnx/resolve/440dea96dd4a3b06bbbf5abec3e26569dd7ec49f/onnx/model.onnx',
  size: 176149806,
  sha256: 'cc2c9f5c1751b9737cb81e708ff0c5e9542c2205daed22418a4fd2ab5d4c481a',
  mean: [0.5, 0.5, 0.5],
  std: [1, 1, 1],
};
export const BIREFNET = {
  id: 'birefnet-lite',
  name: 'BiRefNet lite',
  get note() { return tr('zheng_et_al_mit'); },
  url: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model.onnx',
  size: 224005088,
  sha256: '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333',
  // (kept as rewritten: core/onnxrewrite.js)
  kept: '?rewrite=1',
  prepare: (bytes) => rewriteBiRefNet(bytes).bytes,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
  // (its answer is before the sigmoid)
  logits: true,
};
export const SUBJECT_MODELS = [ISNET, BIREFNET];
export const SIZE = 1024;

const store = modelStore('illuminator-models-v1');
const keyOf = (m) => m.url + (m.kept || '');

// 'none' (not downloaded), 'ready', or 'stale' (a file with another hash is kept).
export const subjectModelState = (m) => store.state(keyOf(m), m.sha256);

export async function downloadSubjectModel(m = ISNET, onProgress = () => {}) {
  if (!m.prepare) return void (await store.download(keyOf(m), [m.url], m, onProgress));
  const bytes = await fetchBytes(m.url, m, onProgress);
  if (!(await isModelFile(bytes, m))) throw new Error(tr('name_did_not_download_correctly_try', { name: m.name }));
  await store.keep(keyOf(m), m.prepare(bytes), m.sha256);
}

export async function removeSubjectModel(m) {
  if (subjectModelChoice() === m.id) setSubjectModelChoice('');
  await store.remove(keyOf(m));
}

// The model Select subject uses: the one chosen in Settings > Subject model when it is downloaded, else the first downloaded (BiRefNet lite before ISNet), or null. The
// choice is the browser's (the page keeps it and tells the workers: worker.js setSubjectModel).
const CHOICE_KEY = 'illuminator.subjectModel';
let told = null;
export function subjectModelChoice() {
  if (told !== null) return told;
  try {
    return localStorage.getItem(CHOICE_KEY) || '';
  } catch {
    return '';
  }
}
export function setSubjectModelChoice(id) {
  told = id || '';
  try {
    localStorage.setItem(CHOICE_KEY, told);
  } catch {
    // (a worker, or kept for this visit only)
  }
}
export async function activeSubjectModel() {
  const ready = [];
  for (const m of [BIREFNET, ISNET]) if ((await subjectModelState(m)) === 'ready') ready.push(m);
  return ready.find((m) => m.id === subjectModelChoice()) || ready[0] || null;
}

// The model's input from a linear RGB picture (w x h, 3 floats a pixel): squeezed into the square (bilinear, or the mean of the pixels under each where the picture is
// much bigger), its white the picture's brightest 0.5%, display encoded, less the mean the model was trained with over its spread, channels first.
export function subjectInput(rgb, w, h, model = ISNET) {
  const n = w * h;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) luma[i] = 0.2126 * rgb[3 * i] + 0.7152 * rgb[3 * i + 1] + 0.0722 * rgb[3 * i + 2];
  const white = Math.max(1e-4, nthSmallest(luma, Math.floor(n * 0.995)));
  const S = SIZE;
  const out = new Float32Array(3 * S * S);
  const encode = (v, c) => (Math.min(1, Math.max(0, v / white)) ** (1 / 2.2) - model.mean[c]) / model.std[c];
  const kx = w / S;
  const ky = h / S;
  const reduce = Math.max(kx, ky) >= 1.5;
  for (let y = 0; y < S; y++) {
    const sy = Math.min(h - 1, Math.max(0, (y + 0.5) * ky - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(h - 1, y0 + 1);
    const ay = sy - y0;
    const ya = Math.min(h - 1, Math.floor(y * ky));
    const yb = Math.max(ya + 1, Math.min(h, Math.ceil((y + 1) * ky)));
    for (let x = 0; x < S; x++) {
      if (reduce) {
        const xa = Math.min(w - 1, Math.floor(x * kx));
        const xb = Math.max(xa + 1, Math.min(w, Math.ceil((x + 1) * kx)));
        const sum = [0, 0, 0];
        for (let yy = ya; yy < yb; yy++) for (let xx = xa; xx < xb; xx++) for (let c = 0; c < 3; c++) sum[c] += rgb[3 * (yy * w + xx) + c];
        for (let c = 0; c < 3; c++) out[c * S * S + y * S + x] = encode(sum[c] / ((yb - ya) * (xb - xa)), c);
        continue;
      }
      const sx = Math.min(w - 1, Math.max(0, (x + 0.5) * kx - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(w - 1, x0 + 1);
      const ax = sx - x0;
      for (let c = 0; c < 3; c++) {
        const g = (xx, yy) => rgb[3 * (yy * w + xx) + c];
        out[c * S * S + y * S + x] = encode((g(x0, y0) * (1 - ax) + g(x1, y0) * ax) * (1 - ay) + (g(x0, y1) * (1 - ax) + g(x1, y1) * ax) * ay, c);
      }
    }
  }
  return out;
}

// In js/subjectworker.js: the model `id` on an input (subjectInput): its SIZE x SIZE answer, 0..1. On the graphics card where there is one, else (or where that fails) on
// the processor.
let open = null; // { id, ort, s, gpu }
async function session(model, gpu) {
  if (open && open.id === model.id && open.gpu === gpu) return open;
  if (open) await open.s.release().catch(() => {});
  open = null;
  const ort = await loadOrt();
  const bytes = await store.read(keyOf(model), model.sha256);
  if (!bytes) throw new Error(tr('name_is_not_downloaded_settings_models', { name: model.name }));
  open = { id: model.id, gpu, ort, s: await ort.InferenceSession.create(bytes, { executionProviders: [gpu ? 'webgpu' : 'wasm'] }) };
  return open;
}
export async function runSubjectModel(id, input) {
  const model = SUBJECT_MODELS.find((m) => m.id === id);
  const run = async (gpu) => {
    const { ort, s } = await session(model, gpu);
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
    const t = out[s.outputNames[0]];
    const data = Float32Array.from(typeof t.getData === 'function' ? await t.getData() : t.data);
    if (model.logits) for (let i = 0; i < data.length; i++) data[i] = 1 / (1 + Math.exp(-data[i]));
    if (!data.every(Number.isFinite)) throw new Error('not a number');
    return data;
  };
  if (await aiUpscaleAvailable()) {
    try {
      return await run(true);
    } catch (err) {
      console.warn(`${model.name} on the graphics card: ${err && err.message ? err.message : err}`);
      // (on the processor below)
    }
  }
  return run(false);
}

// The worker the models run in, shut down after IDLE_MS without a search.
const IDLE_MS = 30000;
let helper = null;
let idle = 0;
export function releaseSubjectModel() {
  clearTimeout(idle);
  if (helper) stopHelpers([helper]);
  helper = null;
}
function ask(message, transfer) {
  clearTimeout(idle);
  helper ||= startHelpers('./subjectworker.js', 1)[0];
  const w = helper;
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => (e.data.type === 'subject' ? resolve(e.data.data) : reject(new Error(e.data.message)));
    w.onerror = (e) => reject(new Error((e && e.message) || tr('helper_failed')));
    w.postMessage(message, transfer);
  }).then((data) => {
    idle = setTimeout(releaseSubjectModel, IDLE_MS);
    return data;
  }, (err) => {
    releaseSubjectModel();
    throw err;
  });
}

// The subject of a linear RGB picture (w x h), found with `model`: how much each pixel of an n x n square over it (rows top to bottom) belongs to it, 0..255. The model's
// square is the same picture squeezed, so it is read back bilinearly. One search at a time.
let last = Promise.resolve();
export function findSubject(rgb, w, h, { model = ISNET, n = SIZE, onProgress = () => {} } = {}) {
  const search = last.catch(() => {}).then(async () => {
    onProgress(tr('finding_the_subject'), 0);
    const input = subjectInput(rgb, w, h, model);
    const data = await ask({ type: 'find', id: model.id, input }, [input.buffer]);
    onProgress(tr('finding_the_subject'), 1);
    return solidify(resampleCover(data, SIZE, n), n);
  });
  last = search;
  return search;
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
