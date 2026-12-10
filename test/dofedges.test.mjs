// The depth blur at the edge of an object on the processor (core/dof.js), as on the graphics card (dofedges-gpu.test.mjs): an out-of-focus object in front spreads past its
// outline over what is behind it (half its color at the edge, fading over its blur radius), and a sharp subject's color does not spread into the blurred background beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDepthOfField } from '../app/js/core/dof.js';

const W = 240;
const H = 40;
const E = 120;
// The red share along the middle row, x from the edge, of a picture red on the left and blue on the right, at those depths (20 pixels of blur a unit).
function profile(left, right, opt = {}) {
  const rgb = new Float32Array(W * H * 3);
  const depth = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      rgb.set(x < E ? [0.8, 0, 0] : [0, 0, 0.8], 3 * i);
      depth[i] = x < E ? left : right;
    }
  }
  const out = applyDepthOfField(rgb, W, H, depth, W, H, 0, 20, 1, { shape: 'circle', ...opt });
  return (x) => out[3 * ((H / 2) * W + E + x)] / 0.8;
}
const share = (d, r) => (d >= r ? 0 : (Math.acos(d / r) - (d / r) * Math.sqrt(1 - (d / r) ** 2)) / Math.PI);

test('an out of focus object in front spreads past its outline over a sharp background', () => {
  const at = profile(-1, 0);
  for (const x of [-10, -5, -2, -1]) assert.ok(Math.abs(at(x) - (1 - share(-x - 0.5, 20))) < 0.05, `object side ${x}: ${at(x)}`);
  for (const x of [0, 1, 2, 5, 10]) assert.ok(Math.abs(at(x) - share(x + 0.5, 20)) < 0.05, `background side ${x}: ${at(x)}`);
  assert.ok(at(25) < 0.01 && at(-25) > 0.98);
  // the same with the Natural (Gaussian) ball: it spreads past the edge too
  const soft = profile(-1, 0, { shape: 'smooth' });
  assert.ok(soft(0) > 0.35 && soft(5) > 0.2, `natural: ${soft(0)}, ${soft(5)}`);
});

test("a sharp subject's color does not spread into the blurred background beside it", () => {
  const at = profile(0, 1);
  assert.ok(Math.abs(at(-1) - 1) < 1e-6);
  for (const x of [0, 1, 2, 5, 10]) assert.ok(at(x) < 0.02, `background ${x}: ${at(x)}`);
});

test('an object behind the focus spreads over a farther background by its own blur', () => {
  const at = profile(0.5, 1);
  assert.ok(at(0) > 0.3 && at(0) < 0.6, `edge: ${at(0)}`);
  assert.ok(at(15) < 0.02, `past the nearer blur: ${at(15)}`);
});
