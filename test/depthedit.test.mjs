// Depth editing (app/js/core/depthedit.js): the depth under a mask filled from around it, smoothed, set to a depth, or moved nearer or farther.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEPTH_PUSH, depthEditMasks, depthEditKey, depthOffsets, editedDepth, pushPullFill, wholeDepthChange } from '../app/js/core/depthedit.js';
import { defaultMask } from '../app/js/core/local.js';
import { ProcessedPicture } from '../app/js/core/processed.js';

const radial = (depth, extra = {}, fx = {}) => ({ ...defaultMask('radial'), x: 0.5, y: 0.5, w: 0.25, h: 0.25, feather: 0.01, ...extra, fx: { ...defaultMask('radial').fx, depth, ...fx } });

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

test('a processed photo: the blur, focus click, depth view and viewpoint read the edited depth', () => {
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
  // (the viewpoint moves by the edited depth too: a point at lambda l moves by -l)
  assert.equal(pp.extension().neg[0], -5);
  pp.setDepthEdit(null);
  assert.equal(pp.depthGrid(), pp.depth);
});

// A w x h ramp (depth growing left to right) with a band of wrong depths down the middle, as glass or a wire gives.
function ramp(w, h, { wrong = 0, band = [0.4, 0.6] } = {}) {
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = (x + 0.5) / w;
    d[y * w + x] = nx * 2 - 1 + (nx > band[0] && nx < band[1] ? wrong : 0);
  }
  return d;
}

test('push-pull fill: known values stay, unknown ones come from around them, smoothly', () => {
  const w = 33;
  const h = 17;
  const truth = ramp(w, h);
  const known = Float32Array.from(truth, (_, i) => ((i % w) > 12 && (i % w) < 20 ? 0 : 1));
  const values = Float32Array.from(truth, (v, i) => (known[i] ? v : 99));
  const out = pushPullFill(values, known, w, h);
  for (let i = 0; i < w * h; i++) if (known[i]) assert.ok(Math.abs(out[i] - truth[i]) < 1e-6);
  // (inside the hole: between the depths at its sides, and growing left to right)
  const row = 8 * w;
  for (let x = 13; x < 20; x++) {
    assert.ok(out[row + x] > truth[row + 12] - 0.05 && out[row + x] < truth[row + 20] + 0.05, `${x}: ${out[row + x]}`);
    if (x > 13) assert.ok(out[row + x] >= out[row + x - 1] - 1e-3);
  }
  // (nothing known: zeros, not NaN)
  assert.deepEqual([...pushPullFill(new Float32Array(4), new Float32Array(4), 2, 2)], [0, 0, 0, 0]);
});

test('Fill rebuilds a wrong band of depth from the depth around it', () => {
  const w = 60;
  const h = 30;
  const depth = ramp(w, h, { wrong: 1.2 });
  const truth = ramp(w, h);
  // (a brush-like mask over the band: a radial mask tall and as wide as the band)
  const m = radial(0, { w: 0.12, h: 0.9, feather: 0.05 }, { depthFill: 1 });
  const out = editedDepth([m], depth, w, h);
  const row = 15 * w;
  for (let x = 27; x < 33; x++) assert.ok(Math.abs(out[row + x] - truth[row + x]) < 0.12, `${x}: ${out[row + x]} vs ${truth[row + x]}`);
  // (outside the mask the depth is as it was)
  assert.equal(out[row + 2], depth[row + 2]);
});

test('Smooth evens out the depth under the mask; Set takes it to the target depth', () => {
  const w = 40;
  const h = 40;
  const depth = new Float32Array(w * h);
  for (let i = 0; i < depth.length; i++) depth[i] = (i * 7919) % 13 === 0 ? 0.8 : 0;
  const spread = (a) => {
    let s = 0;
    for (let y = 15; y < 25; y++) for (let x = 15; x < 25; x++) s += Math.abs(a[y * w + x] - 0.8 * (1 / 13));
    return s;
  };
  const smooth = editedDepth([radial(0, {}, { depthSmooth: 1 })], depth, w, h);
  assert.ok(spread(smooth) < 0.5 * spread(depth));
  const set = editedDepth([radial(0, {}, { depthSet: 1 }), { ...radial(0, {}, { depthSet: 0 }), on: false }].map((m) => ({ ...m, depthTo: -0.7 })), depth, w, h);
  assert.ok(Math.abs(set[20 * w + 20] - -0.7) < 1e-6);
  assert.equal(set[0], depth[0]);
  // (half the amount: half way there; Move adds on top)
  const half = editedDepth([{ ...radial(0.5, {}, { depthSet: 0.5 }), depthTo: -0.7 }], new Float32Array(w * h), w, h);
  assert.ok(Math.abs(half[20 * w + 20] - (-0.35 + 0.5 * DEPTH_PUSH)) < 1e-6);
  // (the target is part of the key: a new one makes the depth again)
  assert.notEqual(depthEditKey([{ ...radial(0, {}, { depthSet: 1 }), depthTo: 0.2 }]), depthEditKey([{ ...radial(0, {}, { depthSet: 1 }), depthTo: 0.3 }]));
});

test('a tile whose masks look around (Fill) takes the change worked out on the whole picture', () => {
  const W = 60;
  const H = 30;
  const depth = ramp(W, H, { wrong: 1.2 });
  const masks = [radial(0, { w: 0.12, h: 0.9, feather: 0.05 }, { depthFill: 1 })];
  const whole = wholeDepthChange(masks, depth, W, H);
  const full = editedDepth(masks, depth, W, H);
  // (a tile at twice the resolution, its depth read from the whole one)
  const frame = { x: 40, y: 10, width: 2 * W, height: 2 * H };
  const tw = 40;
  const th = 20;
  const tile = new Float32Array(tw * th);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) tile[y * tw + x] = depth[Math.floor((y + 10) / 2) * W + Math.floor((x + 40) / 2)];
  const out = editedDepth(masks, tile, tw, th, { frame, whole });
  // (at the middle of the band the tile's depth is the whole picture's fill)
  const y = 10;
  const x = 20;
  assert.ok(Math.abs(out[y * tw + x] - full[Math.floor((y + 10) / 2) * W + Math.floor((x + 40) / 2)]) < 0.1);
  // (masks that only Move need no whole picture)
  assert.equal(wholeDepthChange([radial(0.5)], depth, W, H), null);
});
