// core/blemishes.js: blemish removal finds small dark or red spots on even surroundings, not edges, texture or bright spots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findBlemishes, nearSource, blemishThresholds } from '../app/js/core/blemishes.js';

// A skin-toned picture with a little noise, then `paint(x, y)` -> [r, g, b] or null.
function picture(w, h, paint = () => null, seed = 7) {
  const data = new Uint8ClampedArray(4 * w * h);
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const n = 4 * rand();
      const c = paint(x, y) || [214, 168, 140];
      data[i] = c[0] + n;
      data[i + 1] = c[1] + n;
      data[i + 2] = c[2] + n;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}
const dot = (cx, cy, r, color) => (x, y) => (Math.hypot(x - cx, y - cy) <= r ? color : null);

test('finds dark and red spots of different sizes', () => {
  const spots = [[40, 40, 2, [150, 105, 90]], [120, 60, 4, [170, 120, 100]], [80, 130, 3, [225, 120, 110]]];
  const img = picture(200, 180, (x, y) => spots.map(([cx, cy, r, c]) => dot(cx, cy, r, c)(x, y)).find(Boolean) || null);
  const found = findBlemishes(img, { maxRadius: 8 });
  assert.equal(found.length, 3);
  for (const [cx, cy, r] of spots) {
    const f = found.find((b) => Math.hypot(b.x - cx, b.y - cy) <= r + 2);
    assert.ok(f, `the spot at ${cx}, ${cy}`);
    assert.ok(f.r >= r, 'the heal spot covers it');
  }
});

test('leaves edges, larger things and bright spots alone', () => {
  // a dark half, a dark square larger than the largest blemish, a bright catchlight, stripes
  const img = picture(220, 160, (x, y) => {
    if (x > 170) return [90, 70, 60];
    if (x > 20 && x < 70 && y > 20 && y < 70) return [120, 90, 80];
    if (Math.hypot(x - 100, y - 110) < 3) return [255, 255, 255];
    if (y > 135 && x % 6 < 3) return [160, 120, 100];
    return null;
  });
  assert.deepEqual(findBlemishes(img, { maxRadius: 8 }), []);
});

test('sensitivity decides how faint a spot can be, and limit and avoid are kept', () => {
  const faint = picture(120, 120, dot(60, 60, 3, [200, 156, 128]));
  assert.equal(findBlemishes(faint, { sensitivity: 0 }).length, 0);
  assert.equal(findBlemishes(faint, { sensitivity: 1 }).length, 1);
  assert.ok(blemishThresholds(1).contrast < blemishThresholds(0).contrast);
  const many = picture(300, 100, (x, y) => (Math.hypot(((x - 15) % 30) - 0, y - 50) <= 2 && x > 10 ? [140, 100, 85] : null));
  assert.equal(findBlemishes(many, { limit: 4 }).length, 4);
  assert.equal(findBlemishes(picture(120, 120, dot(60, 60, 3, [140, 100, 85])), { avoid: [{ x: 60, y: 60, r: 5 }] }).length, 0);
});

test('the source is close by, on even skin, not on the blemish or another one', () => {
  const img = picture(160, 160, (x, y) => dot(80, 80, 3, [150, 105, 90])(x, y) || dot(92, 80, 3, [150, 105, 90])(x, y));
  const s = nearSource(img, 80, 80, 5);
  assert.ok(s);
  const d = Math.hypot(s.x - 80, s.y - 80);
  assert.ok(d >= 12 && d <= 31);
  assert.ok(Math.hypot(s.x - 92, s.y - 80) > 6, 'not on the other blemish');
});
