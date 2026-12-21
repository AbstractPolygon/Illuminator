// Local Adjustments' Depth effect (app/js/core/depthedit.js): the depth under a mask moved nearer or farther for the blur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEPTH_PUSH, depthEditMasks, depthEditKey, depthOffsets, editedDepth } from '../app/js/core/depthedit.js';
import { defaultMask } from '../app/js/core/local.js';
import { ProcessedPicture } from '../app/js/core/processed.js';

const radial = (depth, extra = {}) => ({ ...defaultMask('radial'), x: 0.5, y: 0.5, w: 0.25, h: 0.25, feather: 0.01, ...extra, fx: { ...defaultMask('radial').fx, depth } });

test('only masks that are on and have a Depth effect move the depth', () => {
  const masks = [radial(0), radial(0.5, { on: false }), { ...radial(0), fx: { ...radial(0).fx, exposure: 1 } }];
  assert.deepEqual(depthEditMasks(masks), []);
  assert.equal(depthEditKey(masks), '');
  assert.equal(depthOffsets(masks, null, 8, 8), null);
  const flat = new Float32Array(64);
  assert.equal(editedDepth(masks, flat, 8, 8), flat);
  // (a color effect does not change the key: the depth is not made again for it)
  const on = radial(0.5);
  assert.equal(depthEditKey([on]), depthEditKey([{ ...on, fx: { ...on.fx, exposure: 1 } }]));
  assert.notEqual(depthEditKey([on]), depthEditKey([radial(-0.5)]));
});

test('a radial mask moves the depth inside it by its Depth times its strength, and leaves the rest', () => {
  const w = 40;
  const h = 40;
  const off = depthOffsets([radial(0.5, { strength: 0.5 })], null, w, h);
  assert.ok(Math.abs(off[20 * w + 20] - 0.25 * DEPTH_PUSH) < 1e-6);
  assert.equal(off[0], 0);
  // nearer is lower
  assert.ok(depthOffsets([radial(-1)], null, w, h)[20 * w + 20] < 0);
  const depth = new Float32Array(w * h).fill(0.3);
  const out = editedDepth([radial(1)], depth, w, h);
  assert.ok(Math.abs(out[20 * w + 20] - (0.3 + DEPTH_PUSH)) < 1e-6);
  assert.equal(out[0], depth[0]);
  assert.equal(depth[20 * w + 20], Math.fround(0.3), 'the depth given is not changed');
});

test('a tile of a bigger picture gets the part of the change that falls on it', () => {
  const W = 60;
  const H = 40;
  const masks = [radial(0.7, { feather: 0.6 })];
  const whole = depthOffsets(masks, null, W, H);
  const frame = { x: 20, y: 10, width: W, height: H };
  const tile = depthOffsets(masks, null, 25, 15, { frame });
  for (let y = 0; y < 15; y++) for (let x = 0; x < 25; x++) assert.ok(Math.abs(tile[y * 25 + x] - whole[(y + 10) * W + x + 20]) < 1e-6);
});

test('a depth mask with a Depth effect moves only the depths in its range; a processed photo is moved in its units', () => {
  const masks = [{ ...defaultMask('depth'), near: 0.4, far: 1, feather: 0.01, fx: { ...defaultMask('depth').fx, depth: -0.5 } }];
  const depth = Float32Array.from([0, 0.2, 0.7, 0.9]);
  const off = depthOffsets(masks, depth, 4, 1);
  assert.equal(off[0], 0);
  assert.equal(off[1], 0);
  assert.ok(off[2] < 0 && off[3] < 0);
  // (lambda = 10 x focus units: the masks read focus units, the change is in lambda)
  const lambda = Float32Array.from(depth, (a) => a * 10);
  const moved = editedDepth(masks, lambda, 4, 1, { scale: 10, toFocus: (l) => l / 10 });
  assert.ok(Math.abs(moved[2] - (7 + off[2] * 10)) < 1e-5);
  assert.equal(moved[0], 0);
});

test('a processed photo: the blur, focus click and depth view read the edited depth, the viewpoint does not', () => {
  const w = 16;
  const h = 16;
  const lambda = new Float32Array(w * h).fill(2);
  const pp = new ProcessedPicture({ kind: 'single', source: 'photo', images: [{ width: w, height: h, data: new Uint8ClampedArray(4 * w * h).fill(128) }], depth: { width: w, height: h, lambda }, pitchRatio: { x: 1, y: 1 } });
  pp.lambdaRange = [-10, 10];
  const before = pp.lambdaAt(8, 8);
  pp.setDepthEdit((d) => Float32Array.from(d.lambda, (l) => l + 3), 'k');
  assert.equal(pp.depthGrid().lambda[0], 5);
  assert.equal(pp.lambdaAt(8, 8), before + 3);
  assert.ok(Math.abs(pp.alphaMap()[0] - pp.toAlpha(5)) < 1e-5);
  assert.equal(pp.depth.lambda[0], 2, 'the photo depth itself is kept');
  pp.setDepthEdit(null);
  assert.equal(pp.depthGrid(), pp.depth);
});
