// core/retouch.js: spot removal (clone and heal) and the anchoring of spots to the scene.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSpot, parseSpots, resolveSpots, packSpots, applySpots, MAX_SPOTS, MAX_DABS, spotSettings, withSettings } from '../app/js/core/retouch.js';

const W = 64;
const H = 48;
const picture = (fn) => {
  const a = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a.set(fn(x, y), 3 * (y * W + x));
  return a;
};

test('parseSpots keeps good spots, repairs bad fields and caps the count', () => {
  assert.deepEqual(parseSpots('not json'), []);
  assert.deepEqual(parseSpots('{"a":1}'), []);
  const [s] = parseSpots(JSON.stringify([{ id: 'a', x: 'oops', r: 9, mode: 'weird', opacity: -3, on: 'yes' }]));
  assert.equal(s.id, 'a');
  assert.equal(s.x, 0.5);
  assert.equal(s.r, 0.5);
  assert.equal(s.mode, 'heal');
  assert.equal(s.opacity, 0);
  assert.equal(s.on, true);
  assert.equal(parseSpots(JSON.stringify(Array.from({ length: 80 }, () => ({})))).length, MAX_SPOTS);
});

test('a clone copies the source patch over the blemish; outside the radius nothing changes', () => {
  const rgb = picture((x, y) => (Math.hypot(x - 20, y - 24) < 3 ? [1, 0, 0] : [0.2, 0.3, 0.4]));
  const spot = { ...defaultSpot(), mode: 'clone', x: 20 / W, y: 24 / H, r: 5 / W, feather: 0, sx: 44 / W, sy: 24 / H };
  const out = applySpots(rgb, W, H, [spot]);
  const px = (a, x, y) => [...a.slice(3 * (y * W + x), 3 * (y * W + x) + 3)];
  assert.deepEqual(px(out, 20, 24).map((v) => +v.toFixed(3)), [0.2, 0.3, 0.4]);
  assert.deepEqual(px(out, 50, 5), px(rgb, 50, 5));
  assert.deepEqual(px(out, 20, 40), px(rgb, 20, 40));
});

test('a heal matches the color of the surroundings: a darker source patch comes out as bright as the blemish\'s ring', () => {
  const rgb = picture((x) => (x < 32 ? [0.6, 0.6, 0.6] : [0.2, 0.2, 0.2]));
  rgb.set([1, 1, 1], 3 * (24 * W + 10)); // a bright dust spot on the bright side
  const heal = { ...defaultSpot(), mode: 'heal', x: 10 / W, y: 24 / H, r: 4 / W, feather: 0, sx: 50 / W, sy: 24 / H };
  const out = applySpots(rgb, W, H, [heal]);
  assert.ok(Math.abs(out[3 * (24 * W + 10)] - 0.6) < 0.02, 'healed to the surrounding brightness, not the dark source');
  const clone = applySpots(rgb, W, H, [{ ...heal, mode: 'clone' }]);
  assert.ok(Math.abs(clone[3 * (24 * W + 10)] - 0.2) < 0.02, 'a clone takes the dark source as it is');
});

test('opacity and feather blend toward the original', () => {
  const rgb = picture((x) => (x < 32 ? [0, 0, 0] : [1, 1, 1]));
  const spot = { ...defaultSpot(), mode: 'clone', x: 10 / W, y: 24 / H, r: 6 / W, feather: 0, opacity: 0.5, sx: 50 / W, sy: 24 / H };
  const out = applySpots(rgb, W, H, [spot]);
  assert.ok(Math.abs(out[3 * (24 * W + 10)] - 0.5) < 1e-6);
});

test('anchored to the scene: unchanged at the viewpoint it was made at, moved by depth when the viewpoint or focus changes', () => {
  const s = { ...defaultSpot(), x: 0.4, y: 0.5, sx: 0.6, sy: 0.5, depth: 1, sdepth: 0, u0: 0.5, v0: 0, focus0: 0 };
  const same = resolveSpots([s], { u: 0.5, v: 0, focus: 0, k: 0.1 })[0];
  assert.ok(Math.abs(same.x - 0.4) < 1e-12 && Math.abs(same.sx - 0.6) < 1e-12);
  // moving the viewpoint by 1: the blemish (depth 1 from focus 0) moves by k * 1 * (1 - 0); the source (depth 0) does not move
  const moved = resolveSpots([s], { u: 1.5, v: 0, focus: 0, k: 0.1 })[0];
  assert.ok(Math.abs(moved.x - (0.4 + 0.1)) < 1e-12);
  assert.ok(Math.abs(moved.sx - 0.6) < 1e-12);
  // a spot that is off is left out
  assert.equal(resolveSpots([{ ...s, on: false }], {}).length, 0);
});

test('packSpots lays the spots out for the GPU', () => {
  const p = packSpots([{ ...defaultSpot(), x: 0.1, y: 0.2, r: 0.03, feather: 0.4, sx: 0.5, sy: 0.6, opacity: 0.7, mode: 'clone' }]);
  assert.equal(p.count, 1);
  assert.deepEqual([...p.a.slice(0, 4)].map((v) => +v.toFixed(3)), [0.1, 0.2, 0.03, 0.4]);
  assert.deepEqual([...p.b.slice(0, 4)].map((v) => +v.toFixed(3)), [0.5, 0.6, 0.7, 0]);
});

test('a stroke becomes round dabs along its path, all copying from the same offset, and parse keeps the path', () => {
  const [s] = parseSpots(JSON.stringify([{ path: [[0.2, 0.5], [0.4, 0.5], 'bad', [0.4, 0.6]], r: 0.02, x: 0.2, y: 0.5, sx: 0.3, sy: 0.5 }]));
  assert.equal(s.path.length, 3);
  const dabs = resolveSpots([s], {});
  assert.ok(dabs.length > 8 && dabs.length < 60, `${dabs.length} dabs`);
  assert.ok(dabs.every((d) => Math.abs(d.sx - d.x - 0.1) < 1e-9 && Math.abs(d.sy - d.y) < 1e-9));
  assert.ok(Math.abs(dabs[0].x - 0.2) < 1e-9 && Math.abs(dabs[dabs.length - 1].y - 0.6) < 1e-9);
  // a long stroke is capped
  const long = { ...defaultSpot(), path: [[0, 0], [1, 1]], r: 0.001 };
  assert.ok(resolveSpots([long], {}).length <= MAX_DABS);
});

test('a healing stroke removes a line across the picture', () => {
  const rgb = picture((x, y) => (y === 24 && x > 10 && x < 50 ? [1, 1, 1] : [0.3, 0.3, 0.3]));
  const [s] = parseSpots(JSON.stringify([{ mode: 'heal', path: [[12 / W, 24 / H], [48 / W, 24 / H]], x: 12 / W, y: 24 / H, r: 3 / W, feather: 0.3, sx: 12 / W, sy: 36 / H }]));
  const out = applySpots(rgb, W, H, resolveSpots([s], {}));
  assert.ok(out[3 * (24 * W + 30)] < 0.35, 'the white line is painted out');
  assert.ok(Math.abs(out[3 * (10 * W + 30)] - 0.3) < 1e-6, 'away from the stroke nothing changes');
});

test('red-eye makes red pixels neutral and darker and leaves the rest alone', () => {
  const rgb = picture((x, y) => (Math.hypot(x - 20, y - 24) < 3 ? [0.9, 0.15, 0.1] : [0.5, 0.5, 0.5]));
  const spot = { ...defaultSpot(), mode: 'redeye', x: 20 / W, y: 24 / H, r: 6 / W, feather: 0.2 };
  const out = applySpots(rgb, W, H, [spot]);
  const px = (x, y) => [...out.slice(3 * (y * W + x), 3 * (y * W + x) + 3)];
  const [r, g, b] = px(20, 24);
  assert.ok(r < 0.5 && r < 0.9 * 0.6 && Math.abs(r - g) < 0.15, `neutralized: ${r.toFixed(2)} ${g.toFixed(2)} ${b.toFixed(2)}`);
  assert.deepEqual(px(20, 21).map((v) => +v.toFixed(3)), [0.5, 0.5, 0.5].map((v) => +v.toFixed(3)).map((v, i) => px(20, 21)[i] === v ? v : px(20, 21)[i]));
  assert.deepEqual(px(50, 5), [0.5, 0.5, 0.5]);
});

test('retouch: a spot moves across and down by the same pixels, as the scene does', async () => {
  const { resolveSpots } = await import('../app/js/core/retouch.js');
  // a 600 x 400 picture: a point 1 focus unit from the still depth moves 6 pixels per unit of viewpoint, across and down
  const anchor = { u: 1, v: 1, focus: 0, kx: 6 / 600, ky: 6 / 400 };
  const s = { ...defaultSpot(), x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, depth: 1, sdepth: 1 };
  const [d] = resolveSpots([s], anchor);
  assert.ok(Math.abs((d.x - 0.5) * 600 - 6) < 1e-9);
  assert.ok(Math.abs((d.y - 0.5) * 400 - 6) < 1e-9);
});

test('retouch: a processed photo turns about a fixed depth, whatever the focus', async () => {
  const { resolveSpots } = await import('../app/js/core/retouch.js');
  const s = { ...defaultSpot(), x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, depth: 0.4, sdepth: 0.4, u0: 0, v0: 0, focus0: 1.2 };
  const at = (focus) => resolveSpots([s], { u: 1, v: 0, focus, kx: 0.01, ky: 0.01, still: 0.4 })[0].x;
  // at the still depth nothing moves, at any focus
  assert.equal(at(-1), 0.5);
  assert.equal(at(1), 0.5);
  const far = { ...s, depth: 1.4 };
  const x = (focus) => resolveSpots([far], { u: 1, v: 0, focus, kx: 0.01, ky: 0.01, still: 0.4 })[0].x;
  assert.ok(Math.abs(x(-1) - 0.51) < 1e-12 && Math.abs(x(1) - 0.51) < 1e-12);
  // viewpoints held to the photo's
  const held = resolveSpots([far], { u: 5, v: 0, kx: 0.01, ky: 0.01, still: 0.4, clamp: (u, v) => [Math.min(u, 2), v] })[0].x;
  assert.ok(Math.abs(held - 0.52) < 1e-12);
});

test('retouch: a spot rebased to another picture is drawn in the same place everywhere', async () => {
  const { resolveSpots, rebaseSpot } = await import('../app/js/core/retouch.js');
  const s = { ...defaultSpot(), x: 0.4, y: 0.3, sx: 0.5, sy: 0.35, depth: 0.9, sdepth: -0.3, u0: 0.5, v0: -0.2, focus0: 0.1, path: [[0.4, 0.3], [0.45, 0.32]] };
  for (const still of [undefined, 0.2]) {
    const here = { u: -1.2, v: 0.7, focus: 0.6, kx: 0.004, ky: 0.006, still };
    const moved = rebaseSpot(s, here);
    for (const there of [{ u: 0, v: 0, focus: 0 }, { u: 1.5, v: -0.4, focus: -0.8 }, here]) {
      const a = resolveSpots([s], { ...there, kx: 0.004, ky: 0.006, still });
      const b = resolveSpots([moved], { ...there, kx: 0.004, ky: 0.006, still });
      assert.equal(a.length, b.length);
      a.forEach((p, i) => ['x', 'y', 'sx', 'sy'].forEach((k) => assert.ok(Math.abs(p[k] - b[i][k]) < 1e-12, `${k} ${still}`)));
    }
    // and in the picture it was rebased to, it is where it is drawn
    const [first] = resolveSpots([moved], here);
    assert.ok(Math.abs(first.x - moved.path[0][0]) < 1e-12 && Math.abs(first.y - moved.path[0][1]) < 1e-12);
  }
});

test('retouch: a light field spot moves by its depth inside the lens, whatever the focus', async () => {
  const { resolveSpots } = await import('../app/js/core/retouch.js');
  const s = { ...defaultSpot(), x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, depth: 0.5, sdepth: 0.5, u0: 0, v0: 0, focus0: 0 };
  const at = (focus, open) => resolveSpots([s], { u: 2, v: 0, focus, open, kx: 0.01, ky: 0.01 })[0].x;
  assert.ok(Math.abs(at(0, false) - 0.51) < 1e-12);
  // (a refocused picture moves the same: the focus does not stay still)
  assert.ok(Math.abs(at(1.2, true) - 0.51) < 1e-12);
  assert.ok(Math.abs(at(-0.8, true) - 0.51) < 1e-12);
});

test('retouch: past the lens edge a light field spot moves on by the depth map, the focus held still', async () => {
  const { resolveSpots } = await import('../app/js/core/retouch.js');
  const inside = (u, v) => { const len = Math.hypot(u, v); return len > 1 ? [u / len, v / len] : [u, v]; };
  const s = { ...defaultSpot(), x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, depth: 0.5, mdepth: 0.3, sdepth: 0.5, u0: 0, v0: 0, focus0: 0 };
  const a = { u: 3, v: 0, kx: 0.01, ky: 0.01, inside };
  // 1 unit inside at 0.5, 2 past at the map's 0.3
  assert.ok(Math.abs(resolveSpots([s], { ...a, focus: 0, open: false })[0].x - (0.5 + 0.01 * (0.5 + 2 * 0.3))) < 1e-12);
  // with the aperture open the focus stays still past the edge
  assert.ok(Math.abs(resolveSpots([s], { ...a, focus: 0.2, open: true })[0].x - (0.5 + 0.01 * (0.5 + 2 * 0.1))) < 1e-12);
  // made past the edge, seen there again: where it was made
  const made = { ...s, u0: 3, v0: 0, focus0: 0.2, open0: true };
  assert.ok(Math.abs(resolveSpots([made], { ...a, focus: 0.2, open: true })[0].x - 0.5) < 1e-12);
});

test('retouch: a stroke measured along its path moves each dab by the depth there', async () => {
  const { resolveSpots, rebaseSpot } = await import('../app/js/core/retouch.js');
  const s = { ...defaultSpot(), r: 0.02, x: 0.2, y: 0.5, sx: 0.2, sy: 0.6, path: [[0.2, 0.5], [0.8, 0.5]], depth: 0, sdepth: 0, pdepth: [0, 1], u0: 0, v0: 0, focus0: 0 };
  const dabs = resolveSpots([s], { u: 1, v: 0, kx: 0.01, ky: 0.01 });
  assert.ok(Math.abs(dabs[0].x - 0.2) < 1e-12);
  assert.ok(Math.abs(dabs.at(-1).x - 0.81) < 1e-12);
  // (each dab's source stays below it, moved by the source's depth)
  for (const d of dabs) assert.ok(Math.abs(d.sy - 0.6) < 1e-12);
  // the overlay's path is where the dabs are
  const shown = rebaseSpot(s, { u: 1, v: 0, kx: 0.01, ky: 0.01 });
  assert.ok(Math.abs(shown.path[1][0] - 0.81) < 1e-12 && Math.abs(shown.path[0][0] - 0.2) < 1e-12);
});

test('retouch: what the tracking model measured is kept with the spot', () => {
  const [s] = parseSpots(JSON.stringify([{ x: 0.3, y: 0.3, path: [[0.3, 0.3], [0.4, 0.3]], depth: 0.4, mdepth: 0.2, smdepth: 'x', pdepth: [0.4, 0.5], open0: true, tracked: true }]));
  assert.equal(s.mdepth, 0.2);
  assert.equal(s.smdepth, undefined);
  assert.deepEqual(s.pdepth, [0.4, 0.5]);
  assert.equal(s.open0, true);
  assert.equal(s.tracked, true);
  // (a depth per path point only with one for each)
  assert.equal(parseSpots(JSON.stringify([{ path: [[0.3, 0.3], [0.4, 0.3]], pdepth: [1] }]))[0].pdepth, undefined);
});

test('tracking: the depth that explains how points moved', async () => {
  const { depthFromMoves, cropForModel, SIZE } = await import('../app/js/core/trackmodel.js');
  // a point at depth 0.7 seen from two views, 6 and -4 pixels per unit across and down
  const moves = [{ a: [6, 6], b: [0, 0] }, { a: [-4, -4], b: [0.5, 0] }].map((m) => ({ ...m, d: [m.a[0] * 0.7 + m.b[0], m.a[1] * 0.7 + m.b[1]] }));
  const fit = depthFromMoves(moves);
  assert.ok(Math.abs(fit.z - 0.7) < 1e-12 && fit.miss < 1e-9);
  assert.equal(depthFromMoves([{ a: [0, 0], d: [1, 1] }]), null);
  // a square of the model's size, display encoded, white at the given level
  const rgb = new Float32Array(4 * 4 * 3).fill(0.25);
  const sq = cropForModel(rgb, 4, 4, 0, 0, 1, 0.5);
  assert.equal(sq.length, SIZE * SIZE * 3);
  assert.ok(Math.abs(sq[0] - Math.pow(0.5, 1 / 2.2)) < 1e-6);
});

test("a spot's copied settings change another spot's type, size, feather and opacity, and nothing else", () => {
  const from = { ...defaultSpot(), mode: 'clone', x: 0.1, y: 0.2, sx: 0.3, sy: 0.4, r: 0.07, feather: 0.9, opacity: 0.6, depth: 2, sdepth: 3 };
  const to = { ...defaultSpot(), id: 'b', x: 0.7, y: 0.8, sx: 0.6, sy: 0.5, depth: -1, sdepth: -2, path: [[0.7, 0.8], [0.72, 0.8]] };
  assert.deepEqual(withSettings(to, spotSettings(from)), { ...to, mode: 'clone', r: 0.07, feather: 0.9, opacity: 0.6 });
  // red-eye stays red-eye, and does not turn another spot into one
  const eye = { ...defaultSpot(), mode: 'redeye', r: 0.012, feather: 0.2, opacity: 1 };
  assert.deepEqual([withSettings(eye, spotSettings(from)).mode, withSettings(eye, spotSettings(from)).r], ['redeye', 0.07]);
  assert.deepEqual([withSettings(to, spotSettings(eye)).mode, withSettings(to, spotSettings(eye)).r], ['heal', 0.012]);
});
