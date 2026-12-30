// Subject masks (core/local.js: a found subject's coverage, its edge moved and softened, sticking to the scene), the guided-filter edge for clicked subjects
// (core/subjectmodel.js refineEdges) and Replace (core/local.js applySpatial: a new background put behind without a fringe of the old one).
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultMask, parseMasks, resolveMasks, maskWeight, packMasks, applySpatial, hasSpatial, activeMasks, setSubjectBase, clearSubjectBases, subjectSourceKey, hexLinear, backgroundLevels, backgroundAt, knownBackground } from '../app/js/core/local.js';
import { refineEdges } from '../app/js/core/subjectmodel.js';

const N = 64;
// A subject: the left half of the picture.
function leftHalf() {
  const data = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N / 2; x++) data[y * N + x] = 255;
  return { n: N, data };
}

test('a subject mask covers what was found, nothing before it is found, and parses back', () => {
  clearSubjectBases();
  const m = { ...defaultMask('subject'), fx: { ...defaultMask('subject').fx, exposure: 1 } };
  let [r] = resolveMasks([m]);
  assert.equal(maskWeight(r, 0.25, 0.5, 1, null), 0);
  // (not found yet: nothing, inverted or not)
  [r] = resolveMasks([{ ...m, invert: true }]);
  assert.equal(maskWeight(r, 0.25, 0.5, 1, null), 0);
  setSubjectBase(subjectSourceKey(m), leftHalf());
  [r] = resolveMasks([m]);
  assert.ok(maskWeight(r, 0.2, 0.5, 1, null) > 0.95);
  assert.ok(maskWeight(r, 0.8, 0.5, 1, null) < 0.05);
  [r] = resolveMasks([{ ...m, invert: true }]);
  assert.ok(maskWeight(r, 0.8, 0.5, 1, null) > 0.95);
  assert.equal(packMasks([r]).kinds[0], 3);
  const back = parseMasks(JSON.stringify([{ ...m, source: 'points', points: [[0.2, 0.3, 1], [2, -1, 0], ['x', 1]] }]))[0];
  assert.equal(back.source, 'points');
  assert.deepEqual(back.points, [[0.2, 0.3, 1], [1, 0, 0]]);
  // (another question is another subject)
  assert.notEqual(subjectSourceKey(back), subjectSourceKey(m));
});

test('Shift edge moves the subject\'s edge out and in', () => {
  clearSubjectBases();
  const m = { ...defaultMask('subject'), fx: { ...defaultMask('subject').fx, exposure: 1 } };
  setSubjectBase(subjectSourceKey(m), leftHalf());
  const at = (grow) => maskWeight(resolveMasks([{ ...m, grow }])[0], 0.52, 0.5, 1, null);
  assert.ok(at(0.6) > at(0) + 0.3, `${at(0.6)} > ${at(0)}`);
  const inside = (grow) => maskWeight(resolveMasks([{ ...m, grow }])[0], 0.48, 0.5, 1, null);
  assert.ok(inside(-0.6) < inside(0) - 0.3);
});

test('a subject sticks to the scene when the viewpoint moves', () => {
  clearSubjectBases();
  const m = { ...defaultMask('subject'), depth: 1, fx: { ...defaultMask('subject').fx, exposure: 1 } };
  setSubjectBase(subjectSourceKey(m), leftHalf());
  const [moved] = resolveMasks([m], { anchor: { u: 5, v: 0, focus: 0, k: 0.01 } });
  assert.ok(Math.abs(moved.dx - 0.05) < 1e-9);
  assert.ok(maskWeight(moved, 0.53, 0.5, 1, null) > 0.9);
});

test('the edge of a coarse selection is drawn along the picture\'s', () => {
  // a bright square on dark; the coarse answer is a blurry blob a few pixels off
  const w = 96;
  const h = 96;
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x >= 30 && x < 66 && y >= 30 && y < 66) rgb.fill(0.8, 3 * (y * w + x), 3 * (y * w + x) + 3);
  const n = 96;
  const cover = new Float32Array(n * n);
  // (the right place, but a soft, wide edge)
  const inside = (x, y) => Math.min(x - 30, 65 - x, y - 30, 65 - y);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) cover[y * n + x] = Math.min(1, Math.max(0, 0.5 + inside(x, y) / 10));
  const out = refineEdges(cover, rgb, w, h, n, { r: 4 });
  // the step at the picture's edge (x 29 to 30, row 48) is sharp, where the coarse one rose a tenth a pixel
  const step = (out[48 * n + 30] - out[48 * n + 29]) / 255;
  assert.ok(step > 0.35, `step ${step}`);
  assert.ok(out[48 * n + 48] > 250 && out[48 * n + 5] < 5);
});

test('the old background is estimated from the pixels that are wholly background', () => {
  const w = 32;
  const h = 32;
  const src = new Float32Array(w * h * 3);
  const known = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const bg = x >= 16;
      src.set(bg ? [0.1, 0.6, 0.1] : [0.9, 0.2, 0.2], 3 * i);
      known[i] = bg ? 1 : 0;
    }
  }
  const levels = backgroundLevels(src, known, w, h);
  const B = backgroundAt(levels, 0.25, 0.5);
  assert.ok(Math.abs(B[1] - 0.6) < 0.02 && Math.abs(B[0] - 0.1) < 0.02, B.join());
  // (where it is known, it is the pixel itself)
  const own = backgroundAt(levels, (20 + 0.5) / w, (5 + 0.5) / h);
  assert.ok(Math.abs(own[1] - 0.6) < 1e-6);
  assert.equal(knownBackground(1), 1);
  assert.equal(knownBackground(0.8), 0);
});

test('Replace puts the new background behind, without the old one\'s fringe', () => {
  clearSubjectBases();
  const w = 64;
  const h = 64;
  // subject (red) on the left, background (green) on the right, a soft edge between: c = (1 - a) F + a B
  const F = [0.8, 0.1, 0.1];
  const Bg = [0.1, 0.7, 0.1];
  const cover = new Uint8Array(N * N);
  const src = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = Math.min(1, Math.max(0, (x - 28) / 8)); // the background's share
      cover[y * N + x] = Math.round(255 * (1 - a));
      for (let c = 0; c < 3; c++) src[3 * (y * w + x) + c] = (1 - a) * F[c] + a * Bg[c];
    }
  }
  const m = { ...defaultMask('subject'), invert: true, bg: '#0000ff', fx: { ...defaultMask('subject').fx, replace: 1 } };
  setSubjectBase(subjectSourceKey(m), { n: N, data: cover });
  const masks = resolveMasks([m]);
  assert.ok(hasSpatial(masks) && activeMasks(masks).length === 1);
  const out = applySpatial(src, w, h, { masks, w, h });
  const blue = hexLinear('#0000ff');
  const px = (x, y) => Array.from(out.subarray(3 * (y * w + x), 3 * (y * w + x) + 3));
  // wholly background: the new color
  px(60, 30).forEach((v, c) => assert.ok(Math.abs(v - blue[c]) < 1e-3, `${px(60, 30)}`));
  // wholly subject: as it was
  px(5, 30).forEach((v, c) => assert.ok(Math.abs(v - F[c]) < 1e-3));
  // the soft edge: the subject's share kept, the old green taken out, the blue put in
  const x = 32;
  const a = (x - 28) / 8;
  const k = 1 - Math.round(255 * (1 - a)) / 255;
  px(x, 30).forEach((v, c) => assert.ok(Math.abs(v - ((1 - a) * F[c] + k * blue[c] + (a - k) * Bg[c])) < 0.03, `${px(x, 30)}`));
  // the color goes through toScene (the inverse of the colors applied after)
  const half = applySpatial(src, w, h, { masks, w, h, toScene: [0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5] });
  assert.ok(Math.abs(half[3 * (30 * w + 60) + 2] - blue[2] * 0.5) < 1e-3);
});

test('Replace with the backdrop picture: it covers the picture and keeps its shape', () => {
  clearSubjectBases();
  const w = 40;
  const h = 20;
  const src = new Float32Array(w * h * 3).fill(0.5);
  // a 10 x 10 backdrop: left half black, right half white
  const bd = { w: 10, h: 10, data: new Float32Array(300), serial: 't' };
  for (let y = 0; y < 10; y++) for (let x = 5; x < 10; x++) bd.data.fill(1, 3 * (y * 10 + x), 3 * (y * 10 + x) + 3);
  const m = { ...defaultMask('radial'), x: 0.5, y: 0.5, w: 5, h: 5, feather: 0, bgPicture: true, fx: { ...defaultMask('radial').fx, replace: 1 } };
  const masks = resolveMasks([m]);
  const out = applySpatial(src, w, h, { masks, w, h, backdrop: bd });
  // (the backdrop is wider-cut: its middle half shows, so the picture's left quarter is black and its right quarter white)
  assert.ok(out[3 * (10 * w + 2)] < 0.05);
  assert.ok(out[3 * (10 * w + 37)] > 0.95);
});

test('a saved mask with a broken backdrop color falls back', () => {
  const [m] = parseMasks(JSON.stringify([{ ...defaultMask('radial'), bg: 'red', bgBlur: 4 }]));
  assert.equal(m.bg, '#808080');
  assert.equal(m.bgBlur, 1);
});

test('a subject is made whole inside, its small holes filled, its outline left soft', async () => {
  const { solidify } = await import('../app/js/core/subjectmodel.js');
  const n = 100;
  const data = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // an unsure subject (0.8) on the lower half, a hole of 0.2 in it, a soft strand above
      if (y >= 50) data[y * n + x] = 204;
      if (y >= 70 && y < 74 && x >= 40 && x < 44) data[y * n + x] = 51;
      if (y >= 20 && y < 50 && x === 10) data[y * n + x] = 90;
    }
  }
  const out = solidify(data, n);
  assert.ok(out[80 * n + 50] > 250, `inside ${out[80 * n + 50]}`);
  assert.ok(out[71 * n + 41] > 250, `hole ${out[71 * n + 41]}`);
  assert.equal(out[30 * n + 10], 90);
  assert.equal(out[30 * n + 50], 0);
  // (at the outline the model's value)
  assert.equal(out[50 * n + 50], 204);
});
