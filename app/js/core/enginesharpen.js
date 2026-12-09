// The sharpening model (Details > Sharpening) as a step of the render engine: on the picture before the blur from the depth map (Camera > Depth), the lens effects,
// detail and the color pass, so it sharpens what the photo shows and not the blur put on it; at the size the picture is made (Render Settings > Quality > Size); and
// only inside the crop (with a margin of the picture around it, which the model sees but which is not kept).
//
// The picture here is linear light (the color pass comes later): it is scaled so its brightest part is near 1, put into sRGB's curve (what the models were trained
// on), sharpened, and the model's change taken back to linear light and added, by Sharpening strength. Clipped highlights (above the white) are left as they are.

import { aiSharpen } from './aiupscale.js';
import { SHARPEN_MODELS, readModel } from './upscalemodels.js';

// (context the model sees around the crop, in pixels)
const MARGIN = 32;

const toCurve = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
let fromCurveTable = null;
// sRGB's curve undone, for 16-bit values (a table: the picture has millions of pixels)
function fromCurve16() {
  if (!fromCurveTable) {
    fromCurveTable = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) {
      const c = i / 65535;
      fromCurveTable[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
  }
  return fromCurveTable;
}

// The settings as the page sends them ({ id, amount, rect: [x0, y0, x1, y1] fractions of the picture, or null for all of it }), with their model; null when none.
export function sharpenSettings(s) {
  if (!s || !(s.amount > 0)) return null;
  const model = SHARPEN_MODELS.find((m) => m.id === s.id);
  return model ? { model, amount: Math.min(1, s.amount), rect: Array.isArray(s.rect) && s.rect.length === 4 ? s.rect : null } : null;
}

// A key for what a sharpened picture depends on besides the picture itself.
export const sharpenKey = (s) => (s ? JSON.stringify([s.model.id, Math.round(s.amount * 1000), s.rect && s.rect.map((v) => Math.round(v * 10000))]) : '');

// The pixel box the model works on: the crop with a margin, inside the picture; and the crop itself (what is kept).
export function sharpenBox(rect, w, h) {
  const [fx0, fy0, fx1, fy1] = rect || [0, 0, 1, 1];
  const kx0 = Math.max(0, Math.min(w, Math.floor(fx0 * w)));
  const ky0 = Math.max(0, Math.min(h, Math.floor(fy0 * h)));
  const kx1 = Math.max(kx0, Math.min(w, Math.ceil(fx1 * w)));
  const ky1 = Math.max(ky0, Math.min(h, Math.ceil(fy1 * h)));
  const x0 = Math.max(0, kx0 - MARGIN);
  const y0 = Math.max(0, ky0 - MARGIN);
  const x1 = Math.min(w, kx1 + MARGIN);
  const y1 = Math.min(h, ky1 + MARGIN);
  return { x0, y0, x1, y1, keep: { x0: kx0, y0: ky0, x1: kx1, y1: ky1 } };
}

// The white the picture is scaled by: a high percentile of its brightest channel in the box (so a few hot pixels do not darken the rest), at least `floor`.
function whiteOf(rgb, w, box, floor) {
  const hist = new Uint32Array(1024);
  let n = 0;
  let top = 0;
  for (let y = box.y0; y < box.y1; y += 2) {
    for (let x = box.x0; x < box.x1; x += 2) {
      const i = 3 * (y * w + x);
      const m = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
      if (m > top) top = m;
      n++;
      hist[Math.min(1023, Math.max(0, Math.floor((m / 4) * 1023)))]++;
    }
  }
  let seen = 0;
  for (let b = 1023; b >= 0; b--) {
    seen += hist[b];
    if (seen > n * 0.002) return Math.max(floor, Math.min(top, ((b + 1) / 1023) * 4));
  }
  return Math.max(floor, top);
}

// `rgb`: linear RGB (Float32Array, w * h * 3). Returns a sharpened copy, or `rgb` itself when the crop is empty. `white`: the picture's white when it is known
// (an ordinary photo: 1); otherwise it is measured. Throws where the model cannot run.
export async function sharpenLinear(rgb, w, h, settings, { white = 0, onProgress = () => {} } = {}) {
  const box = sharpenBox(settings.rect, w, h);
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const k = box.keep;
  if (k.x1 <= k.x0 || k.y1 <= k.y0) return rgb;
  const W = white > 0 ? white : whiteOf(rgb, w, box, 1e-4);
  const enc = new Uint16Array(bw * bh * 3);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const s = 3 * ((box.y0 + y) * w + box.x0 + x);
      const d = 3 * (y * bw + x);
      for (let c = 0; c < 3; c++) {
        const v = rgb[s + c] / W;
        enc[d + c] = v <= 0 ? 0 : v >= 1 ? 65535 : Math.round(toCurve(v) * 65535);
      }
    }
  }
  const { model, amount } = settings;
  const sharp = await aiSharpen(model, () => readModel(model), enc, bw, bh, 1, onProgress);
  const lin = fromCurve16();
  const out = new Float32Array(rgb);
  for (let y = k.y0; y < k.y1; y++) {
    for (let x = k.x0; x < k.x1; x++) {
      const s = 3 * (y * w + x);
      const d = 3 * ((y - box.y0) * bw + (x - box.x0));
      // (a pixel at or above the white, in any channel, kept: its real value is not what the model saw; faded in just below)
      const top = Math.max(rgb[s], rgb[s + 1], rgb[s + 2]) / W;
      const t = amount * Math.max(0, Math.min(1, (1 - top) / 0.02));
      if (!(t > 0)) continue;
      for (let c = 0; c < 3; c++) out[s + c] = rgb[s + c] + t * W * (lin[sharp[d + c]] - lin[enc[d + c]]);
    }
  }
  return out;
}

// A quick fingerprint of a picture's values, so a sharpened picture is used again only for the picture it was made from.
export function pictureKey(values) {
  const words = new Uint32Array(values.buffer, values.byteOffset, values.byteLength >> 2);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < words.length; i++) {
    a = Math.imul(a ^ words[i], 0x01000193);
    b = Math.imul(b + words[i], 0x85ebca6b) ^ (b >>> 13);
  }
  return `${words.length}:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
