// A viewpoint past the lens edge on the CPU (core/viewextend.js; the GPU's EXTEND matches it, and the whole path was checked on a real photo: a view rendered at half the
// opening and moved on to the edge is about twice as close to the real edge view as the half view itself). Here, on a synthetic scene of known depth.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withExtension, reachProfile, reachToward, uncoveredMask, markNearSide, depthRange, cellEdge, CROSSTALK, smoothMask, medianFilter } from '../app/js/core/viewextend.js';

// A scene: a background with a gradient at depth 0 and a square nearer, at depth -1 (near is the smaller depth), seen from viewpoint u (k = 1 pixel per unit of depth per unit of u).
function scene(w, h, u, k = 1) {
  const rgb = new Float32Array(w * h * 3);
  const depth = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      rgb[i * 3] = x / w;
      rgb[i * 3 + 1] = y / h;
      // the square, in the center view's coordinates 20..30, shows moved by its depth times u
      const sx = x + 1 * k * u;
      const inSquare = sx >= 20 && sx < 30 && y >= 20 && y < 30;
      rgb[i * 3 + 2] = inSquare ? 1 : 0;
      // (the depth map is the center view's)
      depth[i] = x >= 20 && x < 30 && y >= 20 && y < 30 ? -1 : 0;
    }
  }
  return { rgb, depth };
}

test('a view moved on by the depth puts a near object where a real view farther out would', () => {
  const w = 50;
  const h = 50;
  const edge = scene(w, h, 3);
  const far = scene(w, h, 8);
  const out = withExtension(edge.rgb, w, h, edge.depth, w, h, [3, 0], [8, 0], 0, 1);
  // (the square: 20..30 in the center view, 17..27 from viewpoint 3, 12..22 from 8)
  // The square's blue: where the real view at 8 has it.
  let wrong = 0;
  for (let i = 0; i < w * h; i++) if (Math.abs(out[i * 3 + 2] - far.rgb[i * 3 + 2]) > 0.5) wrong++;
  // (the edge pixels of the uncovered strip may differ by one column)
  assert.ok(wrong <= 20, `pixels with the square wrong: ${wrong}`);
  // The background (depth 0) stays put.
  assert.ok(Math.abs(out[(5 * w + 5) * 3] - 5 / w) < 1e-6);
});

test('the reference depth stays still, and no move past the edge changes nothing', () => {
  const w = 40;
  const h = 40;
  const s = scene(w, h, 2);
  const same = withExtension(s.rgb, w, h, s.depth, w, h, [2, 0], [2, 0], 0, 1);
  // (the same picture, but for the strip the square uncovers in this view next to its border: the depth map is the center view's, so there the background beside it is
  // stretched one or two pixels)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const border = y >= 20 && y < 30 && x >= 26 && x < 30;
      if (!border) assert.ok(Math.abs(same[i] - s.rgb[i]) < 1e-6 && Math.abs(same[i + 2] - s.rgb[i + 2]) < 1e-6, `${x},${y}`);
    }
  }
  // With the square's depth as the reference, the square stays still: it is taken from the edge picture at its center-view place (20..30), and the background moves.
  const out = withExtension(s.rgb, w, h, s.depth, w, h, [2, 0], [6, 0], -1, 1);
  for (const x of [20, 24, 27]) assert.equal(out[(25 * w + x) * 3 + 2], 1, `square still at ${x}`);
  // The background (depth 0, one unit farther than the reference) comes from 4 pixels to the left: red x / w.
  assert.ok(Math.abs(out[(5 * w + 10) * 3] - 6 / w) < 1e-6);
});

test('reach: as far as the lens images stay bright enough in each direction, less a margin, never short of the aperture radius', () => {
  const bins = 17;
  const rMax = 7;
  const gain = new Float32Array(bins * bins * 3);
  // Bright (half as bright as the center, gain 2) out to radius 5 to the right, 3 elsewhere; dark (gain 0) beyond.
  for (let bv = 0; bv < bins; bv++) {
    for (let bu = 0; bu < bins; bu++) {
      const x = ((bu + 0.5) / bins) * 2 * rMax - rMax;
      const y = ((bv + 0.5) / bins) * 2 * rMax - rMax;
      const lim = x > 0 && Math.abs(y) < 1 ? 5 : 3;
      for (let c = 0; c < 3; c++) gain[(bv * bins + bu) * 3 + c] = Math.hypot(x, y) < lim ? 2 : 0;
    }
  }
  const p = reachProfile({ bins, rMax, gain }, 2, 0);
  const right = reachToward(p, 1, 0);
  const up = reachToward(p, 0, 1);
  assert.ok(right > 4 && right < 5, `right ${right}`);
  assert.ok(up > 2 && up < 3, `up ${up}`);
  // A dimmer lens edge than the level counts as too dark; the floor is the base radius.
  const dim = reachProfile({ bins, rMax, gain: gain.map((g) => (g ? 4 : 0)) }, 2, 0);
  assert.equal(reachToward(dim, 1, 0), 2);
});

test('reach: a lens bright to its edge still stops CROSSTALK pixels inside its cell, closer toward a neighbor than toward a corner', () => {
  const bins = 29;
  const rMax = 7;
  // (as bright as the center everywhere: only the cell limits the reach)
  const gain = new Float32Array(bins * bins * 3).fill(1);
  const p = reachProfile({ bins, rMax, gain }, 2, 0);
  const toNeighbor = reachToward(p, 1, 0);
  const toCorner = reachToward(p, Math.cos(Math.PI / 6), Math.sin(Math.PI / 6));
  assert.ok(Math.abs(toNeighbor - (rMax - CROSSTALK)) < 1e-6, `toward a neighbor ${toNeighbor}`);
  assert.ok(Math.abs(toCorner - (rMax / Math.cos(Math.PI / 6) - CROSSTALK)) < 1e-6, `toward a corner ${toCorner}`);
  // (the neighbors every 60 degrees; turned with the grid in the sensor, not in the views' frame)
  assert.ok(Math.abs(cellEdge(rMax, Math.PI / 3) - rMax) < 1e-9);
  assert.ok(Math.abs(reachToward(reachProfile({ bins, rMax, gain }, 2, 0.3), 1, 0) - toNeighbor) < 1e-6);
  // (never under the base radius)
  assert.equal(reachToward(reachProfile({ bins, rMax, gain }, 6, 0), 1, 0), 6);
});

test('the uncovered mask: background no view saw beside a near object, and the scene brought in at the border', () => {
  const w = 50;
  const h = 50;
  const edge = scene(w, h, 3);
  const mask = uncoveredMask(w, h, edge.depth, w, h, [3, 0], [8, 0], 0, 1, depthRange(edge.depth));
  // The square goes from 17..27 (viewpoint 3) to 12..22 (viewpoint 8): 22..27 on its rows was behind it in every view.
  const row = (y) => Array.from({ length: w }, (_, x) => mask[y * w + x]);
  const r = row(25);
  for (let x = 23; x < 27; x++) assert.equal(r[x], 1, `uncovered at ${x}`);
  for (const x of [5, 15, 35, 45]) assert.equal(r[x], 0, `seen at ${x}`);
  // Away from the square nothing is uncovered (the background does not move: its depth is the reference).
  assert.equal(row(5).reduce((a, b) => a + b, 0), 0);
  // Moving the background (reference at the square's depth): the far side of the picture brings in what was outside it.
  const moved = uncoveredMask(w, h, edge.depth, w, h, [3, 0], [8, 0], -1, 1, depthRange(edge.depth));
  assert.equal(moved[5 * w + 0], 1, 'left border brought in');
  assert.equal(moved[5 * w + 25], 0);
});

test('a soft edge in the depth (as real depth maps have) is found where the move stretches it, and its near side is marked', () => {
  // The background (depth 0) to the left, a near wall (depth -1) to the right, the depth going from one to the other over 8 pixels (x 20..28): the edge view at -3, the
  // view at -8 (the wall moves right, 3 pixels in the edge view, 8 here): the slope opens a gap of 5 pixels, spread over the soft edge (output x 20..36), with no jump
  // the search can see.
  const w = 50;
  const h = 20;
  const depth = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) depth[y * w + x] = -Math.min(1, Math.max(0, (x - 20) / 8));
  const args = [depth, w, h, [-3, 0], [-8, 0], 0, 1, depthRange(depth)];
  const mask = uncoveredMask(w, h, ...args);
  const row = Array.from({ length: w }, (_, x) => mask[10 * w + x]);
  const set = row.reduce((a, b) => a + b, 0);
  assert.ok(set >= 3, `stretched pixels: ${row.join('')}`);
  // (only on the slope: not on the flat parts, and nothing at the border, which brings in nothing here)
  for (let x = 0; x < w; x++) if (row[x]) assert.ok(x >= 19 && x <= 37, `stretched at ${x}: ${row.join('')}`);
  // The near wall beside it, to the right, is marked 2; the background to the left is not.
  const marked = markNearSide(mask, w, h, ...args, 6);
  const r = Array.from({ length: w }, (_, x) => marked[10 * w + x]);
  const last = row.lastIndexOf(1);
  const first = row.indexOf(1);
  assert.equal(r[last + 1], 2, r.join(''));
  assert.ok(r.slice(0, first).every((v) => v === 0), r.join(''));
  // A gentle slope (the same depth change over 40 pixels) is the move's real geometry, not a gap: nothing is found.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) depth[y * w + x] = -Math.min(1, Math.max(0, (x - 5) / 40));
  assert.equal(uncoveredMask(w, h, ...args).reduce((a, b) => a + b, 0), 0);
});

test('depth-aware filling: the near object beside an uncovered area is marked 2, the background beside it is not', () => {
  const w = 50;
  const h = 50;
  const edge = scene(w, h, 3);
  const args = [edge.depth, w, h, [3, 0], [8, 0], 0, 1, depthRange(edge.depth)];
  const mask = uncoveredMask(w, h, ...args);
  const marked = markNearSide(mask, w, h, ...args, 6);
  const row = (y) => Array.from({ length: w }, (_, x) => marked[y * w + x]);
  const r = row(25);
  // The square is at 12..22 in this view and the area beside it from 22: its last 6 pixels (the radius) are marked, the background past the area is not.
  for (let x = 16; x < 22; x++) assert.equal(r[x], 2, `near side at ${x}`);
  for (const x of [5, 14, 31, 35, 45]) assert.equal(r[x], 0, `context at ${x}`);
  for (let x = 0; x < w * h; x++) if (mask[x]) assert.equal(marked[x], 1, 'the area itself stays 1');
  assert.equal(row(5).reduce((a, b) => a + b, 0), 0);
  // An area brought in at the border has no near side: nothing is marked.
  const moved = [edge.depth, w, h, [3, 0], [8, 0], -1, 1, depthRange(edge.depth)];
  const border = uncoveredMask(w, h, ...moved);
  assert.ok(!markNearSide(border, w, h, ...moved, 6).slice(0, 5 * w).some((v) => v === 2));
});

test('smoothMask drops cracks, fills narrow gaps and keeps a thick area\'s inside', () => {
  const w = 40;
  const h = 30;
  const m = new Uint8Array(w * h);
  for (let y = 5; y < 25; y++) for (let x = 20; x < 32; x++) m[y * w + x] = 2; // (a band 12 wide)
  for (let y = 0; y < h; y++) m[y * w + 8] = 1; // (a crack 1 wide)
  for (let y = 0; y < h; y++) m[y * w + 12] = m[y * w + 13] = 1; // (a crack 2 wide)
  for (let y = 5; y < 25; y++) m[y * w + 25] = 0; // (a gap 1 wide in the band)
  const o = smoothMask(m, w, h, 3);
  for (let y = 0; y < h; y++) assert.equal(o[y * w + 8] + o[y * w + 12] + o[y * w + 13], 0);
  for (let y = 9; y < 21; y++) for (let x = 22; x < 30; x++) assert.equal(o[y * w + x], x === 25 ? 1 : 2, `${x},${y}`);
  assert.equal(o[15 * w + 35], 0);
  assert.equal(smoothMask(m, w, h, 0), m);
});

test('medianFilter takes out small wrong patches and keeps the edge of a big area', () => {
  const w = 60;
  const h = 40;
  const d = new Float32Array(w * h).fill(-50);
  for (let y = 10; y < 34; y++) for (let x = 30; x < 56; x++) d[y * w + x] = 40; // (a near area)
  for (let y = 5; y < 8; y++) for (let x = 6; x < 9; x++) d[y * w + x] = -200; // (a small wrong patch, 3 x 3)
  d[20 * w + 12] = 150; // (one wrong pixel)
  const m = medianFilter(d, w, h, 4);
  const near = (a, b) => Math.abs(a - b) < 0.5;
  for (const [x, y] of [[7, 6], [12, 20], [3, 3]]) assert.ok(near(m[y * w + x], -50), `${x},${y}: ${m[y * w + x]}`);
  // (the edge of the near area stays where it was: inside near, outside far)
  for (let y = 14; y < 30; y++) {
    assert.ok(near(m[y * w + 30], 40) && near(m[y * w + 29], -50), `edge at row ${y}`);
  }
  assert.ok(near(m[20 * w + 45], 40));
  // (nothing to filter: a copy)
  assert.deepEqual(medianFilter(d, w, h, 0), d);
  assert.deepEqual(medianFilter(new Float32Array(12).fill(3), 4, 3, 2), new Float32Array(12).fill(3));
});
