// Faces and their 468 landmarks, with MediaPipe Face Detection and Face Mesh (Google, Apache License 2.0), run with ONNX Runtime Web (vendored in app/vendor/ort).
// The two models are small (about 3 MB) and come with the app, in vendor/mediapipe-face. Blemish removal (core/blemishes.js) uses the landmarks to leave the eyes,
// brows, lips and nostrils alone.

import { loadOrt } from './ortload.js';
import { fetchBig } from './bigfile.js';

const BASE = new URL('../../vendor/mediapipe-face/', import.meta.url).href;
const DET = 256; // the detector's square input
const MESH = 192; // the landmark model's square input

// The landmarks around each part of a face (MediaPipe's face mesh numbering).
export const FACE_PARTS = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  lips: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  rightEye: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  leftEye: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
  rightBrow: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  leftBrow: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
  nostrils: [219, 64, 98, 240, 75, 60, 99, 97, 2, 326, 328, 290, 305, 460, 327, 294, 439, 438, 457, 274, 1, 44, 237, 218],
};
// How far around each part spots are left alone, in face widths (the eyes' lashes and lids, the brows' stray hairs).
const MARGIN = { rightEye: 0.05, leftEye: 0.05, rightBrow: 0.03, leftBrow: 0.03, lips: 0.015, nostrils: 0.01 };

// The smallest convex polygon around points ([[x, y], ...]), counterclockwise.
export function convexHull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p[i]) <= 0) upper.pop();
    upper.push(p[i]);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// The distance from (x, y) to a polygon's edge, 0 inside it.
export function polygonDistance(poly, x, y) {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    const dx = bx - ax;
    const dy = by - ay;
    const t = dx || dy ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return inside ? 0 : best;
}

// Where the neck and shoulders are, below the face: from the jaw down to about 2.5 face heights below the chin, widening to about twice the face's width each way
// (in the face's frame, so a tilted head tilts it too). It is generous: blemish removal searches only skin in it, so clothes and the background stay out.
const BODY = [[-0.35, 0.35], [-0.6, 0.9], [-1.6, 1.3], [-1.9, 2.5], [1.9, 2.5], [1.6, 1.3], [0.6, 0.9], [0.35, 0.35]];
function bodyRegion(points, width) {
  const [cx, cy] = points[152]; // the chin
  const [tx, ty] = points[10]; // the top of the forehead
  const height = Math.hypot(tx - cx, ty - cy) || 1;
  const down = [(cx - tx) / height, (cy - ty) / height];
  const right = [-down[1], down[0]];
  const jaw = [58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288].map((i) => points[i]);
  return convexHull([...jaw, ...BODY.map(([a, b]) => [cx + a * width * right[0] + b * height * down[0], cy + a * width * right[1] + b * height * down[1]])]);
}

// The parts of a face, from its landmarks ([[x, y], ...] in the picture's pixels): { oval, width, parts: [{ name, poly, margin }] (margin in pixels), body } (the neck and
// shoulders below it).
export function faceRegions(points) {
  const width = Math.hypot(points[454][0] - points[234][0], points[454][1] - points[234][1]);
  const parts = Object.entries(MARGIN).map(([name, m]) => ({ name, poly: convexHull(FACE_PARTS[name].map((i) => points[i])), margin: m * width }));
  return { oval: FACE_PARTS.oval.map((i) => points[i]), width, parts, body: bodyRegion(points, width) };
}

// The detector's anchors: a 16 x 16 grid with 2 per cell, then an 8 x 8 grid with 6 per cell (centers, in 0..1).
let anchors = null;
function detectorAnchors() {
  if (anchors) return anchors;
  anchors = new Float32Array(896 * 2);
  let n = 0;
  for (const [grid, per] of [[16, 2], [8, 6]]) {
    for (let y = 0; y < grid; y++) {
      for (let x = 0; x < grid; x++) {
        for (let k = 0; k < per; k++) {
          anchors[n++] = (x + 0.5) / grid;
          anchors[n++] = (y + 0.5) / grid;
        }
      }
    }
  }
  return anchors;
}

// The faces the detector found, from its outputs (box coordinates [896 x 16] and scores [896], before the sigmoid): [{ score, cx, cy, w, h, eyes: [[x, y], [x, y]] }]
// in 0..1 of its square input, the strongest first, overlapping finds removed.
export function decodeDetections(coords, scores, minScore = 0.6) {
  const A = detectorAnchors();
  const found = [];
  for (let i = 0; i < 896; i++) {
    const score = 1 / (1 + Math.exp(-Math.max(-80, Math.min(80, scores[i]))));
    if (score < minScore) continue;
    const c = (k) => coords[16 * i + k] / DET;
    const ax = A[2 * i];
    const ay = A[2 * i + 1];
    found.push({ score, cx: c(0) + ax, cy: c(1) + ay, w: c(2), h: c(3), eyes: [[c(4) + ax, c(5) + ay], [c(6) + ax, c(7) + ay]] });
  }
  found.sort((a, b) => b.score - a.score);
  const faces = [];
  for (const f of found) {
    if (faces.some((k) => Math.abs(k.cx - f.cx) < (k.w + f.w) / 4 && Math.abs(k.cy - f.cy) < (k.h + f.h) / 4)) continue;
    faces.push(f);
  }
  return faces;
}

// A square of `size` x `size` from an RGBA picture through an affine map (output pixel (u, v) -> picture point (a u + b v + c, d u + e v + f)), as the planar
// 0..1 RGB a model takes. Each output pixel averages n x n samples, so a large reduction does not alias.
function sampleAffine(img, size, [a, b, c, d, e, f]) {
  const { width: w, height: h, data } = img;
  const out = new Float32Array(3 * size * size);
  const n = Math.max(1, Math.min(6, Math.ceil(Math.hypot(a, d))));
  const plane = size * size;
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const uu = u + (sx + 0.5) / n;
          const vv = v + (sy + 0.5) / n;
          const x = Math.floor(a * uu + b * vv + c);
          const y = Math.floor(d * uu + e * vv + f);
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const i = 4 * (y * w + x);
          r += data[i];
          g += data[i + 1];
          bl += data[i + 2];
        }
      }
      const k = v * size + u;
      const s = 1 / (255 * n * n);
      out[k] = r * s;
      out[plane + k] = g * s;
      out[2 * plane + k] = bl * s;
    }
  }
  return out;
}

let sessions = null;
async function loadSessions() {
  if (!sessions) {
    sessions = (async () => {
      const ort = await loadOrt();
      const open = async (name) => {
        const [model, weights] = await Promise.all([fetchBig(`${BASE}${name}.onnx`), fetchBig(`${BASE}${name}.data`)]);
        return ort.InferenceSession.create(model, { executionProviders: ['wasm'], externalData: [{ path: `${name}.data`, data: weights }] });
      };
      return { ort, detector: await open('face_detector'), mesh: await open('face_landmark_detector') };
    })().catch((e) => {
      sessions = null;
      throw e;
    });
  }
  return sessions;
}

// The faces in a picture (ImageData): [{ score, points: [[x, y], ...468] }] in its pixels. A face too small for the detector (under about a tenth of the picture's
// longer side) is not found.
export async function findFaces(img, { max = 8 } = {}) {
  const { ort, detector, mesh } = await loadSessions();
  const S = Math.max(img.width, img.height);
  const ox = (S - img.width) / 2;
  const oy = (S - img.height) / 2;
  const k = S / DET;
  const input = sampleAffine(img, DET, [k, 0, -ox, 0, k, -oy]);
  const out = await detector.run({ image: new ort.Tensor('float32', input, [1, 3, DET, DET]) });
  const coords = new Float32Array(896 * 16);
  coords.set(out.box_coords_1.data, 0);
  coords.set(out.box_coords_2.data, 512 * 16);
  const scores = new Float32Array(896);
  scores.set(out.box_scores_1.data, 0);
  scores.set(out.box_scores_2.data, 512);
  const faces = [];
  for (const d of decodeDetections(coords, scores).slice(0, max)) {
    // the square around the face, 1.5 times the box, turned so the eyes are level
    const [[x0, y0], [x1, y1]] = d.eyes;
    const theta = Math.atan2(y1 - y0, x1 - x0);
    const q = (d.w * S * 1.5) / MESH;
    const cos = Math.cos(theta) * q;
    const sin = Math.sin(theta) * q;
    const cx = d.cx * S - ox;
    const cy = d.cy * S - oy;
    const map = [cos, -sin, cx - (cos - sin) * (MESH / 2), sin, cos, cy - (sin + cos) * (MESH / 2)];
    const crop = sampleAffine(img, MESH, map);
    const res = await mesh.run({ image: new ort.Tensor('float32', crop, [1, 3, MESH, MESH]) });
    if (res.scores.data[0] < 0.5) continue;
    const L = res.landmarks.data;
    const points = [];
    for (let i = 0; i < 468; i++) {
      const u = L[3 * i] * MESH;
      const v = L[3 * i + 1] * MESH;
      points.push([map[0] * u + map[1] * v + map[2], map[3] * u + map[4] * v + map[5]]);
    }
    faces.push({ score: d.score, points });
  }
  return faces;
}
