import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAnimation, emptyAnimation, setKey, valueAt, sample, frameCount, cubicBezier, FPS, MASK_SHAPE } from '../app/js/core/keyframes.js';
import { MASK_KINDS, defaultMask } from '../app/js/core/local.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('cubic bezier matches its end points and a linear curve', () => {
  const lin = cubicBezier(0, 0, 1, 1);
  near(lin(0.3), 0.3, 1e-4);
  const ease = cubicBezier(0.42, 0, 0.58, 1);
  near(ease(0.5), 0.5, 1e-4);
  assert.ok(ease(0.2) < 0.2);
  // Overshoot.
  const back = cubicBezier(0.3, 0, 0.6, 1.5);
  assert.ok([0.7, 0.8, 0.9].some((x) => back(x) > 1));
});

test('tracks interpolate on their own, each with its own curve', () => {
  const a = emptyAnimation();
  setKey(a, 'focus', 0, 0);
  setKey(a, 'focus', 2, 1);
  a.tracks.focus[0].ease = { type: 'linear', bezier: [0, 0, 1, 1] };
  setKey(a, 'aperture', 1, 2);
  setKey(a, 'aperture', 3, 8);
  near(valueAt(a, 'focus', 1), 0.5);
  near(valueAt(a, 'aperture', 0), 2); // before its first key
  near(valueAt(a, 'aperture', 2), 4, 1e-3); // halfway in stops: f/2 -> f/8 passes f/4
  assert.equal(valueAt(a, 'zoom', 1), undefined);
  a.tracks.focus[0].ease = { type: 'hold', bezier: [0, 0, 1, 1] };
  near(valueAt(a, 'focus', 1.9), 0);
  setKey(a, 'focus', 2, 0.7); // replaces the key at 2 s
  assert.equal(a.tracks.focus.length, 2);
  near(valueAt(a, 'focus', 2), 0.7);
});

test('animations parse safely and sample every frame', () => {
  const a = parseAnimation(JSON.stringify({ length: 2, tracks: { view: [{ t: 0, v: [1, 2] }, { t: 1, v: 'bad' }], zoom: [{ t: 1, v: 2 }] } }));
  assert.equal(a.tracks.view.length, 1);
  assert.equal(frameCount(a), 2 * FPS + 1);
  const s = sample(a);
  assert.deepEqual(s[0].view, [1, 2]);
  assert.equal(s[0].zoom, 2);
  assert.deepEqual(parseAnimation('nonsense').tracks.focus, []);
});

test('auto curves carry speed through keyframes without overshooting', () => {
  const a = emptyAnimation();
  setKey(a, 'focus', 0, 0);
  setKey(a, 'focus', 1, 1);
  setKey(a, 'focus', 2, 2);
  setKey(a, 'focus', 3, 2);
  assert.equal(a.tracks.focus[0].ease.type, 'auto');
  // Steady motion through the middle key: no stop there.
  const before = valueAt(a, 'focus', 0.95);
  const after = valueAt(a, 'focus', 1.05);
  assert.ok(after - before > 0.07, `${before} ${after}`);
  near(valueAt(a, 'focus', 1), 1);
  // Flat at the plateau, never above it.
  for (let t = 1; t <= 3; t += 0.05) assert.ok(valueAt(a, 'focus', t) <= 2 + 1e-9);
  // Starts from rest.
  assert.ok(valueAt(a, 'focus', 0.05) < 0.05);
  // Views move per component.
  setKey(a, 'view', 0, [0, 0]);
  setKey(a, 'view', 1, [1, -1]);
  const v = valueAt(a, 'view', 0.5);
  near(v[0], 0.5);
  near(v[1], -0.5);
});

test('a segment as Bezier handles draws the same curve', async () => {
  const { segmentBezier } = await import('../app/js/core/keyframes.js');
  const a = emptyAnimation();
  setKey(a, 'focus', 0, 0);
  setKey(a, 'focus', 1, 1);
  setKey(a, 'focus', 3, 1.5);
  const b = segmentBezier(a, 'focus', 1);
  const auto = valueAt(a, 'focus', 2);
  a.tracks.focus[1].ease = { type: 'custom', bezier: b };
  near(valueAt(a, 'focus', 2), auto, 1e-3);
  a.tracks.focus[1].ease = { type: 'hold', bezier: b };
  assert.equal(segmentBezier(a, 'focus', 1), null);
});

test('an old pan track becomes Pan X and Pan Y', () => {
  const a = parseAnimation(JSON.stringify({ length: 2, tracks: { pan: [{ t: 0, v: [0.5, -0.25] }, { t: 1, v: [0, 1] }] } }));
  assert.deepEqual(a.tracks.panX.map((k) => k.v), [0.5, 0]);
  assert.deepEqual(a.tracks.panY.map((k) => k.v), [-0.25, 1]);
  near(valueAt(a, 'panY', 1), 1);
});

test('aperture and zoom keys that are not positive are dropped, so values stay finite', () => {
  const anim = parseAnimation(JSON.stringify({ length: 2, tracks: { aperture: [{ t: 0, v: 0 }, { t: 1, v: 4 }] } }));
  assert.equal(anim.tracks.aperture.length, 1);
  assert.ok(Number.isFinite(valueAt(anim, 'aperture', 0.5)));
});

test('copy and paste keyframes: from the playhead on with their spacing, values and curves, on tracks the animation has, within it, replacing a key at the same frame', async () => {
  const { copyKeys, pasteKeys, emptyAnimation, setKey } = await import('../app/js/core/keyframes.js');
  const anim = emptyAnimation();
  anim.length = 4;
  setKey(anim, 'focus', 1, 0.2, 24);
  setKey(anim, 'focus', 2, 0.8, 24);
  setKey(anim, 'aperture', 1.5, 3, 24);
  anim.tracks.focus[1].ease = { type: 'easeIn' };
  const clip = copyKeys([{ k: 'focus', key: anim.tracks.focus[0] }, { k: 'focus', key: anim.tracks.focus[1] }, { k: 'aperture', key: anim.tracks.aperture[0] }]);
  assert.deepEqual(clip.map((c) => [c.k, c.dt, c.v]), [['focus', 0, 0.2], ['focus', 1, 0.8], ['aperture', 0.5, 3]]);
  // pasted at 2.51 s (to the frame), the aperture track left out
  const pasted = pasteKeys(anim, clip, 2.51, { fps: 24, has: (k) => k === 'focus' });
  assert.deepEqual(pasted.map((p) => [p.k, +p.key.t.toFixed(4)]), [['focus', +(60 / 24).toFixed(4)], ['focus', +(84 / 24).toFixed(4)]]);
  assert.deepEqual(anim.tracks.focus.map((k) => k.v), [0.2, 0.8, 0.2, 0.8]);
  assert.equal(anim.tracks.focus[3].ease.type, 'easeIn', 'the curve comes along');
  assert.equal(anim.tracks.aperture.length, 1);
  // past the end: left out; at a key's frame: replaces it
  assert.equal(pasteKeys(anim, clip, 3.6, { fps: 24 }).length, 1);
  pasteKeys(anim, [{ k: 'focus', dt: 0, v: -1, ease: { type: 'linear' } }], 1, { fps: 24 });
  assert.equal(anim.tracks.focus.filter((k) => Math.abs(k.t - 1) < 1e-6).length, 1);
  assert.equal(anim.tracks.focus[0].v, -1);
  // the clipboard is a copy: changing a pasted key leaves it alone
  anim.tracks.focus[0].ease.type = 'easeOut';
  assert.equal(clip[0].ease.type !== 'easeOut', true);
});

test('every kind of mask has its list of shape tracks, each a setting the mask has', () => {
  assert.deepEqual(Object.keys(MASK_SHAPE).sort(), [...MASK_KINDS].sort());
  for (const kind of MASK_KINDS) for (const a of MASK_SHAPE[kind]) assert.equal(typeof defaultMask(kind)[a], 'number', `${kind}: ${a}`);
});
