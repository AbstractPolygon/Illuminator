// Render Settings > Quality > Resolution (app/js/core/resolution.js): sizes at any Resolution and the standard sizes, through a crop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolutionSize, presetResolution, presetPlan, presetAt, sizePlan, RESOLUTION_PRESETS } from '../app/js/core/resolution.js';
import { viewSizes, RESOLUTIONS } from '../app/js/core/render.js';

// an ILLUM-like raw photo: 7728 x 5368 sensor, lens spacing 13.9 px
const cam = { width: 7728, height: 5368 };
const grid = { rowStep: 13.9 };
const raw = { sizes: viewSizes(grid, cam, RESOLUTIONS), sizeRule: { base: [cam.width / grid.rowStep, cam.height / grid.rowStep], max: 2 } };
const picture = { processed: { kind: 'picture' }, sizes: { 1: [4000, 3000] }, sizeRule: { base: [4000, 3000], max: 1 } };
const preset = (id) => RESOLUTION_PRESETS.find((p) => p.id === id);

test('the rule gives the listed sizes, and any Resolution between them', () => {
  for (const k of RESOLUTIONS) assert.deepEqual(resolutionSize({ sizeRule: raw.sizeRule }, k), raw.sizes[k], `${k}`);
  assert.deepEqual(viewSizes(grid, cam, [1.3])[1.3], resolutionSize(raw, 1.3));
  assert.deepEqual(resolutionSize(picture, 1.5), [4000, 3000]);
  assert.deepEqual(resolutionSize(picture, 0.5), [2000, 1500]);
});

test('a standard size sets the side it names, through the crop', () => {
  const plan = presetPlan(picture, preset('1080p'));
  assert.equal(plan.video, '1080');
  assert.deepEqual(resolutionSize(picture, plan.k), [1440, 1080]);
  assert.equal(presetAt(picture, plan.k, undefined, { video: '1080' }).id, '1080p');
  assert.equal(presetAt(picture, plan.k, undefined, { video: 'rendered' }), null);
  // a square crop of the middle: the long side is the crop's
  const square = (w, h) => [Math.round(Math.min(w, h)), Math.round(Math.min(w, h))];
  const web = presetPlan(picture, preset('web'), square);
  assert.equal(web.up, 1);
  assert.deepEqual(square(...resolutionSize(picture, web.k)), [2048, 2048]);
  assert.equal(presetAt(picture, web.k, square).id, 'web');
  // the raw photo (556 x 387 at 100%): 720p at about 186%, 1080p past 200%
  const r = presetResolution(raw, preset('720p'));
  assert.ok(r > 1 && r <= 2);
  assert.equal(Math.min(...resolutionSize(raw, r)), 720);
  assert.equal(presetResolution(raw, preset('1080p')), null);
});

test('a size the Resolution does not reach is enlarged by Photo size, or set by Video size', () => {
  // the raw photo's long side is at most 1112: Web (2048) takes 2x, an 8x10 print (3000) 3x
  const web = presetPlan(raw, preset('web'));
  assert.equal(web.up, 2);
  assert.ok(Math.abs(Math.max(...resolutionSize(raw, web.k)) * 2 - 2048) <= 2);
  assert.equal(presetAt(raw, web.k, undefined, { up: 2 }).id, 'web');
  assert.equal(presetAt(raw, web.k, undefined, { up: 1 }), null);
  assert.equal(presetPlan(raw, preset('print-8x10')).up, 3);
  // 4K: Video size 2160 and the most Resolution the photo takes
  const uhd = presetPlan(raw, preset('2160p'));
  assert.deepEqual(uhd, { k: 2, video: '2160' });
  // a picture past 4x its size cannot be made
  const small = { processed: { kind: 'picture' }, sizes: { 1: [400, 300] }, sizeRule: { base: [400, 300], max: 1 } };
  assert.equal(presetPlan(small, preset('print-8x10')), null);
  // Custom: a width typed in
  const w = sizePlan(raw, 'width', 1500);
  assert.equal(w.up, 1.5);
  assert.ok(Math.abs(resolutionSize(raw, w.k)[0] * 1.5 - 1500) <= 1.5);
});

test('other Resolutions are Custom', () => {
  const hd = { processed: { kind: 'picture' }, sizes: { 1: [1920, 1080] }, sizeRule: { base: [1920, 1080], max: 1 } };
  assert.equal(presetAt(hd, 1, undefined, { video: '1080' }).id, '1080p');
  assert.equal(presetAt(picture, 0.6), null);
});
