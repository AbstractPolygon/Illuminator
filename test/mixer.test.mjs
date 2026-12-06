// Process > Color Mixer (app/js/core/mixer.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mixerParams, mixerWeights, applyMixer, MIXER_COLORS } from '../app/js/core/mixer.js';
import { makeLook, applyLook } from '../app/js/core/color.js';

const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const only = (color, part, v) => mixerParams({ [color]: { [part]: v } });

test('the weights of any hue add up to 1 and go to its two neighbors', () => {
  for (let h = 0; h < 360; h += 3.7) {
    const w = mixerWeights(h);
    assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-12, `hue ${h}`);
    assert.ok(w.filter((x) => x > 0).length <= 2);
  }
  assert.equal(mixerWeights(120)[3], 1);
  assert.equal(mixerWeights(360)[0], 1);
});

test('every slider at 0 is no mixer', () => {
  assert.equal(mixerParams(null), null);
  assert.equal(mixerParams({}), null);
  assert.equal(mixerParams(Object.fromEntries(MIXER_COLORS.map((c) => [c, { hue: 0, sat: 0, lum: 0 }]))), null);
});

test('grays are left alone', () => {
  const m = mixerParams(Object.fromEntries(MIXER_COLORS.map((c) => [c, { hue: 1, sat: 1, lum: 1 }])));
  assert.deepEqual(applyMixer(0.4, 0.4, 0.4, m), [0.4, 0.4, 0.4]);
  assert.deepEqual(applyMixer(0, 0, 0, m), [0, 0, 0]);
});

test('saturation, luminance and hue each change their color only', () => {
  const red = [0.6, 0.1, 0.1];
  const blue = [0.1, 0.15, 0.6];
  // saturation -100 takes red out, leaving its luminance
  const gray = applyMixer(...red, only('red', 'sat', -1));
  assert.ok(Math.abs(gray[0] - gray[1]) < 1e-9 && Math.abs(luma(gray) - luma(red)) < 1e-9);
  assert.deepEqual(applyMixer(...blue, only('red', 'sat', -1)), blue);
  // luminance +100 brightens red by 1.25 stops
  const bright = applyMixer(...red, only('red', 'lum', 1));
  assert.ok(Math.abs(bright[0] / red[0] - 2 ** 1.25) < 1e-9);
  // hue + turns red toward orange, keeping its luminance
  const turned = applyMixer(...red, only('red', 'hue', 1));
  assert.ok(turned[1] > turned[2]);
  assert.ok(Math.abs(luma(turned) - luma(red)) < 1e-9);
});

test('the look applies the mixer', () => {
  const base = { saturation: 1, tone: {}, color: {} };
  assert.equal(makeLook(base), null);
  const look = makeLook({ ...base, mixer: { red: { sat: -1 } } });
  assert.ok(look && look.mixer);
  const px = [0.5, 0.1, 0.1];
  applyLook(px, look);
  assert.ok(Math.abs(px[0] - px[1]) < 1e-9);
});
