import test from 'node:test';
import assert from 'node:assert/strict';
import { sliderSteps, steppedValue, neighbor } from '../app/js/ui/sliderkeys.js';

test('slider keys: a press moves a 200th of the slider, Shift a 20th, never less than its step', () => {
  assert.deepEqual(sliderSteps(-100, 100, 1), { base: 1, small: 1, big: 10 });
  assert.deepEqual(sliderSteps(0, 20, 1), { base: 1, small: 1, big: 1 });
  const s = sliderSteps(0, 1, NaN); // step="any"
  assert.equal(s.base, 0.001);
  assert.ok(Math.abs(s.small - 0.005) < 1e-12 && Math.abs(s.big - 0.05) < 1e-12);
  assert.deepEqual(sliderSteps(0, 5000, 50), { base: 50, small: 50, big: 250 });
});

test('slider keys: moves stay on the slider grid and within its ends', () => {
  assert.equal(steppedValue(10, -100, 100, 1, 10), 20);
  assert.equal(steppedValue(95, -100, 100, 1, 10), 100);
  assert.equal(steppedValue(-95, -100, 100, 1, -10), -100);
  assert.equal(steppedValue(0.3, 0, 1, 0.1, 0.1), 0.4); // no 0.30000000000000004
  assert.equal(steppedValue(12.3, 0, 100, 1, 1), 13); // a value an animation left between steps snaps to the grid
});

test('slider keys: the previous or next slider wraps around', () => {
  const l = ['a', 'b', 'c'];
  assert.equal(neighbor(l, 'b', 1), 'c');
  assert.equal(neighbor(l, 'c', 1), 'a');
  assert.equal(neighbor(l, 'a', -1), 'c');
  assert.equal(neighbor(l, null, 1), 'a');
  assert.equal(neighbor(l, null, -1), 'c');
  assert.equal(neighbor([], 'a', 1), null);
});
