import test from 'node:test';
import assert from 'node:assert/strict';
import { ProcessedPicture } from '../app/js/core/processed.js';

// a w x h picture with a depth map half its size: the pictures of a Light L16 photo at several sizes
function level(w, h, scale) {
  const data = new Uint8ClampedArray(w * h * 4).fill(128);
  const dw = 8;
  const dh = 6;
  const lambda = new Float32Array(dw * dh);
  for (let i = 0; i < lambda.length; i++) lambda[i] = ((i % dw) - 4) / scale;
  return new ProcessedPicture({ kind: 'single', source: 'l16', images: [{ width: w, height: h, data }], depth: { width: dw, height: dh, lambda }, pitchRatio: { x: 1, y: 1 } });
}

test('processed levels: the smallest picture that is wide enough is chosen, and the full size one when none is', () => {
  const levels = [level(64, 48, 1), level(32, 24, 2), level(16, 12, 4)];
  levels[0].levels = levels;
  const top = levels[0];
  assert.equal(top.levelFor(10).width, 16);
  assert.equal(top.levelFor(16).width, 16);
  assert.equal(top.levelFor(17).width, 32);
  assert.equal(top.levelFor(33).width, 64);
  assert.equal(top.levelFor(5000).width, 64);
  assert.equal(top.levelFor(0).width, 64);
  assert.equal(top.levelFor(undefined).width, 64);
  // a photo without levels is its own level
  const single = level(10, 8, 1);
  assert.equal(single.levelFor(3), single);
});

test('processed levels: the depth smoothing reaches every level', () => {
  const levels = [level(64, 48, 1), level(32, 24, 2), level(16, 12, 4)];
  levels[0].levels = levels;
  levels[0].setSmoothing(0.5);
  for (const l of levels) assert.equal(l.smoothing, 0.5);
});

test('processed levels: a view of a smaller level is the same picture, moved by the depth scaled to its size', () => {
  const levels = [level(64, 48, 1), level(32, 24, 2)];
  levels[0].levels = levels;
  const a = levels[0].render({ u: 0.3, v: 0, alpha: 0, blur: 0 });
  const b = levels[1].render({ u: 0.3, v: 0, alpha: 0, blur: 0 });
  assert.equal(a.length, 64 * 48 * 3);
  assert.equal(b.length, 32 * 24 * 3);
});

test('reducePicture: each pixel is the average of the area it covers, partly covered pixels weighed by how much', async () => {
  const { reducePicture } = await import('../app/js/core/processed.js');
  // 4 x 1, values 0, 40, 80, 120 (gray, opaque), to 3 x 1: each output pixel covers 4/3 of a pixel
  const src = new Uint8ClampedArray([0, 40, 80, 120].flatMap((v) => [v, v, v, 255]));
  const out = reducePicture(src, 4, 1, 3, 1);
  assert.deepEqual([out[0], out[4], out[8]], [10, 60, 110]);
  assert.equal(out[3], 255);
  // 2 x 2 to 1 x 1: the mean
  const sq = new Uint8ClampedArray([10, 20, 30, 40].flatMap((v) => [v, 0, 0, 255]));
  assert.equal(reducePicture(sq, 2, 2, 1, 1)[0], 25);
});

test('scaledTo: a reduced copy at the Resolution, a kept level of that size where there is one, the picture itself at 1 or more', () => {
  const levels = [level(64, 48, 1), level(32, 24, 2)];
  levels[0].levels = levels;
  const top = levels[0];
  assert.equal(top.scaledTo(1), top);
  assert.equal(top.scaledTo(2), top);
  assert.equal(top.scaledTo(0.5), levels[1]);
  const q = top.scaledTo(0.75);
  assert.deepEqual([q.width, q.height], [48, 36]);
  assert.deepEqual(top.scaledSize(0.75), [48, 36]);
  assert.deepEqual(top.scaledSize(0.5), [32, 24]);
  assert.equal(q.images[0].data.length, 48 * 36 * 4);
  // the same depth and focus range, a shift per lambda in its pixels, and kept while nothing changes
  assert.equal(q.depth, top.depth);
  assert.deepEqual(q.lambdaRange, top.lambdaRange);
  assert.equal(q.pxPerLambda, top.pxPerLambda * 0.75);
  assert.equal(top.scaledTo(0.75), q);
  // smoothing the depth makes the copy again with the new depth
  top.setSmoothing(0.5);
  const again = top.scaledTo(0.75);
  assert.notEqual(again, q);
  assert.equal(again.depth, top.depth);
  assert.equal(again.images[0].data, q.images[0].data);
});

test('scaledTo: a view of the reduced copy is the full view made smaller', () => {
  // a left-to-right ramp with a depth that moves it: the reduced copy's view, moved by the same viewpoint, matches the full one reduced
  const w = 64;
  const h = 8;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([x * 4, x * 4, x * 4, 255], 4 * (y * w + x));
  const lambda = new Float32Array(16).fill(2);
  const pp = new ProcessedPicture({ kind: 'warp', source: 'lfp', images: [{ width: w, height: h, data }], depth: { width: 4, height: 4, lambda }, pitchRatio: { x: 1, y: 1 } });
  const full = pp.render({ u: 3, v: 0 });
  const half = pp.scaledTo(0.5).render({ u: 3, v: 0 });
  // (the middle of the picture: away from the edges, which are clamped)
  for (let x = 8; x < 24; x++) {
    const expect = (full[3 * (2 * w + 2 * x)] + full[3 * (2 * w + 2 * x + 1)]) / 2;
    assert.ok(Math.abs(half[3 * (w / 2 + x)] - expect) < 0.02, `x ${x}: ${half[3 * (w / 2 + x)]} against ${expect}`);
  }
});
