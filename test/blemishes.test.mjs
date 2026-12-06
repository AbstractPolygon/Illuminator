// core/blemishes.js: blemish removal finds small dark, red or light (whitehead) spots on even skin, and leaves alone what real portraits showed it must:
// edges, hairs, stubble, nostrils, shine, highlights and catchlights, and things that are not skin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findBlemishes, nearSource, blemishThresholds, isSkin } from '../app/js/core/blemishes.js';

// A skin-toned picture with a little noise, then `paint(x, y)` -> [r, g, b] or null.
function picture(w, h, paint = () => null, seed = 7, skin = [214, 168, 140]) {
  const data = new Uint8ClampedArray(4 * w * h);
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const n = 4 * rand();
      const c = paint(x, y) || skin;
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

// a soft round place: `color` at the center fading into the skin by the edge (as blemishes and highlights are)
const soft = (cx, cy, r, color, skin = [214, 168, 140]) => (x, y) => {
  const t = Math.hypot(x - cx, y - cy) / r;
  if (t >= 1) return null;
  const k = t < 0.6 ? 1 : (1 - t) / 0.4;
  return skin.map((v, i) => v + (color[i] - v) * k);
};
const any = (...fs) => (x, y) => fs.map((f) => f(x, y)).find(Boolean) || null;
const near = (found, x, y, d = 6) => found.some((b) => Math.hypot(b.x - x, b.y - y) <= d);

test('a whitehead is found; shine, a catchlight and a highlight are not', () => {
  const img = picture(800, 600, any(
    soft(200, 300, 6, [238, 218, 178]), // a whitehead: cream
    dot(500, 150, 1, [255, 255, 255]), // a glint of shine
    soft(600, 400, 60, [244, 214, 190]), // the highlight on a cheekbone
    dot(400, 450, 5, [70, 50, 40]), dot(400, 450, 1.5, [255, 255, 255]), // an iris with its catchlight... alone on skin it is a dark spot
  ));
  const found = findBlemishes(img, { maxRadius: 16 });
  assert.ok(near(found, 200, 300), 'the whitehead');
  assert.ok(!near(found, 500, 150), 'not the glint');
  assert.ok(!found.some((b) => Math.hypot(b.x - 600, b.y - 400) < 50), 'not the highlight');
  assert.ok(!found.some((b) => Math.hypot(b.x - 400, b.y - 450) < 4 && b.r < 4), 'not the catchlight by itself');
});

test('a hair is left alone, at any angle', () => {
  for (const angle of [0, 0.5, 1.2, 2]) {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const hair = (x, y) => {
      const u = (x - 150) * c + (y - 150) * s;
      const v = -(x - 150) * s + (y - 150) * c;
      return Math.abs(u) < 40 && Math.abs(v) < 0.9 ? [90, 62, 52] : null;
    };
    assert.deepEqual(findBlemishes(picture(300, 300, hair), { maxRadius: 8 }), [], `angle ${angle}`);
  }
});

test('nostrils (two dark shadows side by side) are left alone, one such spot is not', () => {
  const nostril = (cx) => soft(cx, 150, 9, [80, 52, 44]);
  assert.deepEqual(findBlemishes(picture(400, 300, any(nostril(160), nostril(220))), { maxRadius: 12 }), []);
  assert.equal(findBlemishes(picture(400, 300, nostril(160)), { maxRadius: 12 }).length, 1);
});

test('a spot among stubble is left alone, the same spot on clean skin is not', () => {
  const blemish = soft(150, 150, 5, [150, 100, 85]);
  const stubble = (x, y) => (x > 60 && x < 240 && y > 80 && y < 220 && ((x * 7 + y * 13) % 11 === 0 || (x * 5 + y * 3) % 17 === 0) ? [120, 85, 70] : null);
  assert.ok(near(findBlemishes(picture(300, 300, blemish), { maxRadius: 8 }), 150, 150));
  assert.ok(!near(findBlemishes(picture(300, 300, any(blemish, stubble)), { maxRadius: 8 }), 150, 150));
});

test('skin of any tone and grading counts, other colors do not', () => {
  for (const skin of [[240, 205, 185], [214, 168, 140], [150, 100, 75], [95, 60, 45], [149, 140, 120], [70, 45, 35]]) {
    assert.ok(isSkin(...skin), `${skin} is skin`);
    const spot = skin.map((v) => v * 0.6);
    const found = findBlemishes(picture(300, 300, soft(150, 150, 5, spot, skin), 7, skin), { maxRadius: 8 });
    assert.ok(near(found, 150, 150), `a spot on ${skin}`);
  }
  for (const other of [[120, 130, 150], [128, 128, 128], [90, 140, 90], [30, 30, 30]]) {
    assert.ok(!isSkin(...other), `${other} is not skin`);
    assert.deepEqual(findBlemishes(picture(300, 300, soft(150, 150, 5, other.map((v) => v * 0.6), other), 7, other), { maxRadius: 8 }), [], `nothing on ${other}`);
  }
});
