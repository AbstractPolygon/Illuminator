// core/facemesh.js: the face models that come with the app, the detector's decoding, and the face parts blemish removal leaves alone (core/blemishes.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { convexHull, polygonDistance, decodeDetections, faceRegions, FACE_PARTS } from '../app/js/core/facemesh.js';
import { findBlemishes, faceSkin, isSkin } from '../app/js/core/blemishes.js';

const DIR = new URL('../app/vendor/mediapipe-face/', import.meta.url);

test('the model files are the ones the README names', () => {
  const readme = fs.readFileSync(new URL('README.md', DIR), 'utf8');
  const rows = [...readme.matchAll(/\| `([^`]+)` \| (\d+) \| `([0-9a-f]{64})` \|/g)];
  assert.equal(rows.length, 4);
  for (const [, name, size, sha] of rows) {
    const data = fs.readFileSync(new URL(name, DIR));
    assert.equal(data.length, +size, name);
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), sha, name);
  }
  assert.match(fs.readFileSync(new URL('LICENSE', DIR), 'utf8'), /Apache License\s+Version 2\.0/);
});

test('the models run with ONNX Runtime Web; a plain picture has no face', async () => {
  const ort = await import('../app/vendor/ort/ort.webgpu.min.mjs');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL('../app/vendor/ort/', import.meta.url).pathname;
  const open = (name) =>
    ort.InferenceSession.create(fs.readFileSync(new URL(`${name}.onnx`, DIR)), { executionProviders: ['wasm'], externalData: [{ path: `${name}.data`, data: fs.readFileSync(new URL(`${name}.data`, DIR)) }] });
  const det = await open('face_detector');
  const out = await det.run({ image: new ort.Tensor('float32', new Float32Array(3 * 256 * 256).fill(0.5), [1, 3, 256, 256]) });
  assert.deepEqual(out.box_coords_1.dims, [1, 512, 16]);
  assert.deepEqual(out.box_coords_2.dims, [1, 384, 16]);
  const coords = new Float32Array(896 * 16);
  coords.set(out.box_coords_1.data);
  coords.set(out.box_coords_2.data, 512 * 16);
  const scores = new Float32Array(896);
  scores.set(out.box_scores_1.data);
  scores.set(out.box_scores_2.data, 512);
  assert.equal(decodeDetections(coords, scores).length, 0);
  const mesh = await open('face_landmark_detector');
  const res = await mesh.run({ image: new ort.Tensor('float32', new Float32Array(3 * 192 * 192).fill(0.5), [1, 3, 192, 192]) });
  assert.deepEqual(res.landmarks.dims, [1, 468, 3]);
});

test('the detector output is decoded around its anchors, overlapping finds once', () => {
  const coords = new Float32Array(896 * 16);
  const scores = new Float32Array(896).fill(-20);
  // anchor 0 is the first cell of the 16 x 16 grid (center 1/32, 1/32); anchor 512 the first of the 8 x 8 grid (1/16, 1/16)
  scores[0] = 3;
  coords.set([8, 16, 64, 64, -10, 0, 10, 0], 0);
  scores[1] = 2; // the same face, found again
  coords.set([8, 16, 60, 60], 16);
  scores[512] = 1;
  coords.set([128, 128, 32, 32], 512 * 16);
  const faces = decodeDetections(coords, scores);
  assert.equal(faces.length, 2);
  assert.ok(Math.abs(faces[0].cx - (1 / 32 + 8 / 256)) < 1e-6 && Math.abs(faces[0].cy - (1 / 32 + 16 / 256)) < 1e-6);
  assert.ok(Math.abs(faces[0].w - 0.25) < 1e-6);
  assert.ok(faces[0].eyes[0][0] < faces[0].eyes[1][0]);
  assert.ok(faces[0].score > 0.95);
  assert.ok(Math.abs(faces[1].cx - (1 / 16 + 0.5)) < 1e-6);
});

test('hulls and distances', () => {
  const hull = convexHull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [3, 7]]);
  assert.equal(hull.length, 4);
  assert.equal(polygonDistance(hull, 5, 5), 0);
  assert.equal(polygonDistance(hull, 13, 5), 3);
  assert.ok(Math.abs(polygonDistance(hull, 13, 14) - 5) < 1e-9);
});

// A synthetic set of 468 landmarks: a face of `size` centered at (cx, cy), each part a small ring at its place.
function landmarks(cx, cy, size) {
  const points = Array.from({ length: 468 }, () => [cx, cy]);
  const place = { lips: [0, 0.3, 0.12], rightEye: [-0.2, -0.1, 0.06], leftEye: [0.2, -0.1, 0.06], rightBrow: [-0.2, -0.22, 0.07], leftBrow: [0.2, -0.22, 0.07], nostrils: [0, 0.12, 0.06] };
  for (const [name, [dx, dy, r]] of Object.entries(place)) {
    FACE_PARTS[name].forEach((i, k, all) => {
      const a = (2 * Math.PI * k) / all.length;
      points[i] = [cx + (dx + r * Math.cos(a)) * size, cy + (dy + 0.5 * r * Math.sin(a)) * size];
    });
  }
  FACE_PARTS.oval.forEach((i, k, all) => {
    const a = (2 * Math.PI * k) / all.length;
    points[i] = [cx + 0.45 * size * Math.sin(a), cy - 0.55 * size * Math.cos(a)];
  });
  points[234] = [cx - 0.45 * size, cy];
  points[454] = [cx + 0.45 * size, cy];
  return points;
}

// A picture of `color` with a little noise and dots ([x, y, r, color]).
function picture(w, h, color, dots) {
  const data = new Uint8ClampedArray(4 * w * h);
  let s = 3;
  const rand = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const d = dots.find(([dx, dy, r]) => Math.hypot(x - dx, y - dy) <= r);
      const c = d ? d[3] : color;
      const n = 4 * rand();
      data[i] = c[0] + n;
      data[i + 1] = c[1] + n;
      data[i + 2] = c[2] + n;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

test('a face found: only its skin is searched, and its features are left alone', () => {
  const face = faceRegions(landmarks(150, 150, 200));
  assert.deepEqual(face.parts.map((p) => p.name).sort(), ['leftBrow', 'leftEye', 'lips', 'nostrils', 'rightBrow', 'rightEye']);
  assert.ok(Math.abs(face.width - 180) < 1e-6);
  const nostril = FACE_PARTS.nostrils.map((i) => landmarks(150, 150, 200)[i]);
  const nx = nostril.reduce((s, p) => s + p[0], 0) / nostril.length;
  const ny = nostril.reduce((s, p) => s + p[1], 0) / nostril.length;
  const dark = [150, 105, 90];
  // on the cheek, on the nostrils, and outside the face (its shoulder)
  const img = picture(300, 300, [214, 168, 140], [[100, 175, 3, dark], [nx, ny, 3, dark], [280, 285, 3, dark]]);
  const near = (list, x, y) => list.some((b) => Math.hypot(b.x - x, b.y - y) < 4);
  const without = findBlemishes(img, { maxRadius: 8 });
  assert.ok(near(without, 100, 175) && near(without, nx, ny) && near(without, 280, 285), 'without the face, all three');
  const found = findBlemishes(img, { maxRadius: 8, faces: [face] });
  assert.ok(near(found, 100, 175), 'the cheek');
  assert.ok(!near(found, nx, ny), 'not the nostrils');
  assert.ok(!near(found, 280, 285), 'not outside the face');
});

test('the skin is learned from the face: blue-lit skin counts, hair and clothes do not', () => {
  const face = faceRegions(landmarks(150, 150, 200));
  const blue = [120, 130, 200];
  assert.equal(isSkin(...blue), false);
  const img = picture(300, 300, blue, [[100, 175, 3, [80, 90, 160]]]);
  const skin = faceSkin(img, [face]);
  assert.ok(skin(...blue) && skin(60, 65, 100), 'the same skin, lit or in shade');
  assert.ok(!skin(214, 168, 140) && !skin(240, 240, 240) && !skin(20, 18, 16), 'not other colors, white or black');
  assert.equal(findBlemishes(img, { maxRadius: 8 }).length, 0, 'without the face it is not skin');
  assert.equal(findBlemishes(img, { maxRadius: 8, faces: [face] }).length, 1);
});

test('Neck and shoulders: the skin below a face is searched only when asked', () => {
  const points = landmarks(150, 90, 120);
  const face = faceRegions(points);
  assert.equal(polygonDistance(face.body, 150, 220), 0, 'the neck, below the chin');
  assert.ok(polygonDistance(face.body, 150, 20) > 0, 'not above the face');
  const img = picture(300, 300, [214, 168, 140], [[150, 220, 3, [150, 105, 90]], [100, 80, 3, [150, 105, 90]]]);
  const near = (list, x, y) => list.some((b) => Math.hypot(b.x - x, b.y - y) < 4);
  const faceOnly = findBlemishes(img, { maxRadius: 8, faces: [face] });
  assert.ok(near(faceOnly, 100, 80) && !near(faceOnly, 150, 220));
  const withBody = findBlemishes(img, { maxRadius: 8, faces: [face], body: true });
  assert.ok(near(withBody, 100, 80) && near(withBody, 150, 220));
});
