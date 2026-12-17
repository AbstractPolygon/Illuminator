// Fill with model (core/fillmodel.js): the mask grown around each area, the model's inputs (the picture as planar RGB, as it is; mask 0 = fill) and the picture put back
// together (only the filled area changes). The model itself was checked in the browser with the vendored runtime: mask 0 marks the area to paint, and a 704 x 480 picture
// comes back the same size with the area painted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { growMask, fillInputs, fillOutput, hasHoles, FILL_MODEL, FILL_MODELS, LAMA_MODEL, lamaCrops, lamaInputs, fillWithLama, hideNearSide, borderPads, mirrorPad, cropPad, MIRROR_MIN, MIGAN_MAX, FILL_TILE, FILL_CONTEXT, fillInParts, fillReduced, FillCancelled, isFillCancelled, fillArea, rectCovers, fillPicture } from '../app/js/core/fillmodel.js';

test('the fill model is pinned to one revision, with its size and hash', () => {
  assert.match(FILL_MODEL.url, /^https:\/\/huggingface\.co\/andraniksargsyan\/migan\/resolve\/[0-9a-f]{40}\/migan_pipeline_v2\.onnx$/);
  assert.equal(FILL_MODEL.size, 28079181);
  assert.match(FILL_MODEL.sha256, /^[0-9a-f]{64}$/);
});

test('the mask grows by the given number of pixels', () => {
  const w = 7;
  const h = 5;
  const holes = new Uint8Array(w * h);
  holes[2 * w + 3] = 1;
  const g = growMask(holes, w, h, 1);
  const on = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y * w + x]) on.push(`${x},${y}`);
  assert.deepEqual(on, ['2,1', '3,1', '4,1', '2,2', '3,2', '4,2', '2,3', '3,3', '4,3']);
  assert.equal(growMask(holes, w, h, 0), holes);
  assert.equal(hasHoles(holes), true);
  assert.equal(hasHoles(new Uint8Array(4)), false);
  assert.equal(hasHoles(null), false);
});

test('inputs: the picture as planar RGB, as it is, and the mask, 0 to fill and 255 to keep; output: only the area changes', () => {
  const w = 3;
  const h = 2;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([10 + i, 20 + i, 30 + i, 255], i * 4);
  const holes = Uint8Array.from([0, 1, 0, 0, 0, 1]);
  const { image, mask } = fillInputs(rgba, holes, w, h);
  assert.deepEqual(Array.from(mask), [255, 0, 255, 255, 255, 0]);
  assert.deepEqual(Array.from(image.subarray(0, 6)), [10, 11, 12, 13, 14, 15]);
  assert.deepEqual(Array.from(image.subarray(6, 12)), [20, 21, 22, 23, 24, 25]);
  const n = w * h;
  const result = new Uint8Array(3 * n).fill(99);
  const out = fillOutput(rgba, result, holes, w, h);
  assert.deepEqual(Array.from(out.subarray(4, 8)), [99, 99, 99, 255]);
  assert.deepEqual(Array.from(out.subarray(0, 4)), [10, 20, 30, 255]);
  assert.deepEqual(Array.from(out.subarray(20, 24)), [99, 99, 99, 255]);
});

test('LaMa is pinned to one revision, with its size and hash', () => {
  assert.match(LAMA_MODEL.url, /^https:\/\/huggingface\.co\/Carve\/LaMa-ONNX\/resolve\/[0-9a-f]{40}\/lama_fp32\.onnx$/);
  assert.equal(LAMA_MODEL.size, 208044816);
  assert.match(LAMA_MODEL.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(FILL_MODELS.map((m) => m.id), ['migan', 'lama']);
});

test('LaMa crops: each area with context around it, overlapping ones merged, inside the picture', () => {
  const w = 400;
  const h = 300;
  const mask = new Uint8Array(w * h);
  const box = (x0, y0, x1, y1) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * w + x] = 1;
  };
  box(10, 10, 20, 20);
  box(300, 200, 340, 260);
  const crops = lamaCrops(mask, w, h);
  assert.equal(crops.length, 2);
  for (const c of crops) {
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= w && c.y + c.h <= h);
  }
  // (each crop holds its area with at least 48 pixels around it where the picture has room)
  const a = crops.find((c) => c.x < 100);
  assert.ok(a.x === 0 && a.y === 0 && a.w >= 20 + 48 && a.h >= 20 + 48);
  const b = crops.find((c) => c.x >= 100);
  assert.ok(b.x <= 300 - 48 && b.y <= 200 && b.x + b.w >= 340 + 48 && b.y + b.h === h);
  // (two areas close together: one crop)
  box(30, 10, 40, 20);
  assert.equal(lamaCrops(mask, w, h).length, 2);
});

test('LaMa inputs and output: the crop scaled to 512, the area black and marked 1, only the area changes back', async () => {
  const w = 256;
  const h = 128;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[4 * i] = i % w;
    rgba[4 * i + 1] = 100;
    rgba[4 * i + 2] = 200;
    rgba[4 * i + 3] = 255;
  }
  const mask = new Uint8Array(w * h);
  for (let y = 50; y < 70; y++) for (let x = 100; x < 140; x++) mask[y * w + x] = 1;
  const [crop] = lamaCrops(mask, w, h);
  const { image, mask: m, k } = lamaInputs(rgba, mask, w, crop);
  assert.equal(k, 512 / Math.max(crop.w, crop.h));
  const S = 512;
  // (a kept pixel: the picture's value, 0..1; a pixel in the area: black, marked 1)
  const u = Math.round((10 - crop.x + 0.5) * k);
  const v = Math.round((10 - crop.y + 0.5) * k);
  assert.equal(m[v * S + u], 0);
  assert.ok(Math.abs(image[S * S + v * S + u] - 100 / 255) < 1e-6);
  const uh = Math.round((120 - crop.x + 0.5) * k);
  const vh = Math.round((60 - crop.y + 0.5) * k);
  assert.equal(m[vh * S + uh], 1);
  assert.equal(image[vh * S + uh], 0);
  // (a model that paints everything 7, 8, 9: only the area takes it)
  const out = await fillWithLama(rgba, mask, w, h, async () => {
    const r = new Float32Array(3 * S * S);
    r.fill(7, 0, S * S);
    r.fill(8, S * S, 2 * S * S);
    r.fill(9, 2 * S * S);
    return r;
  });
  assert.deepEqual([...out.slice(4 * (60 * w + 120), 4 * (60 * w + 120) + 4)], [7, 8, 9, 255]);
  assert.deepEqual([...out.slice(4 * (10 * w + 10), 4 * (10 * w + 10) + 4)], [10, 100, 200, 255]);
});

test('depth-aware filling: the near object beside an area is shown to the model as the background across the area, and kept as it is', async () => {
  // One row: more of the object (10) | near object (200, marked 2) | area to fill (50, the quick fill) | background (30)
  const w = 10;
  const h = 1;
  const holes = Uint8Array.from([0, 0, 0, 2, 2, 2, 1, 1, 1, 0]);
  const fill = Uint8Array.from(holes, (v) => (v === 1 ? 1 : 0));
  const rgba = new Uint8ClampedArray(4 * w);
  for (let x = 0; x < w; x++) rgba.set([x < 3 ? 10 : x < 6 ? 200 : x < 9 ? 50 : 30, 0, 0, 255], 4 * x);
  const hide = hideNearSide(rgba, fill, holes, w, h);
  assert.deepEqual(Array.from(hide.mask), [0, 0, 0, 0, 0, 0, 1, 1, 1, 0], 'only the area is painted; the object is seen, as background');
  assert.deepEqual([3, 4, 5].map((x) => hide.rgba[4 * x]), [30, 30, 30], 'the object takes the color of the background across the area, not of more of itself');
  assert.equal(hide.rgba[0], 10);
  // (an object no background reaches across an area stays hidden under the mask)
  const edge = Uint8Array.from([0, 0, 0, 2, 2, 2, 1, 1, 1, 1]);
  assert.deepEqual(Array.from(hideNearSide(rgba, Uint8Array.from(edge, (v) => (v === 1 ? 1 : 0)), edge, w, h).mask), [0, 0, 0, 1, 1, 1, 1, 1, 1, 1]);
  // Without anything marked 2 there is nothing to hide.
  assert.equal(hideNearSide(rgba, fill, fill, w, h), null);
  // LaMa writes back only the area: the object is not painted over.
  const out = await fillWithLama(hide.rgba, hide.mask, w, h, async () => new Float32Array(3 * 512 * 512).fill(99), fill);
  assert.deepEqual(Array.from({ length: w }, (_, x) => out[4 * x]), [10, 10, 10, 30, 30, 30, 99, 99, 99, 30]);
});

// Save Image at 16 bits with Fill with model: only the pixels the model paints change (made 16-bit from its 8-bit colors); the rest keeps every level.
test('fillBits16 changes only the painted pixels and keeps 16-bit levels elsewhere', async () => {
  const { fillBits16, paintedArea } = await import('../app/js/core/fillmodel.js');
  const w = 24;
  const h = 6;
  const rgb = new Uint16Array(w * h * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = 1000 + i * 7; // levels an 8-bit picture cannot hold
  const holes = new Uint8Array(w * h);
  holes[2 * w + 4] = 1; // one pixel no view saw
  for (let y = 0; y < h; y++) for (let x = 6; x < 16; x++) holes[y * w + x] = 2; // a near object beside it, kept as it is
  let seen = null;
  const fill = async (img, mask) => {
    seen = { w: img.width, h: img.height, first: img.data[0], alpha: img.data[3], mask };
    const out = new Uint8ClampedArray(img.data);
    for (let i = 0; i < w * h; i++) out[4 * i] = 200; // the "model" paints everything red-ish; only the painted area may be taken
    return { data: out, width: img.width, height: img.height };
  };
  const out = await fillBits16(rgb, w, h, holes, { fill });
  assert.equal(seen.w, w);
  assert.equal(seen.h, h);
  assert.equal(seen.first, Math.round(1000 / 257));
  assert.equal(seen.alpha, 255);
  const painted = paintedArea(holes, w, h, 2);
  assert.equal(painted[2 * w + 6], 0, 'the near object is not painted');
  // (a splinter of it, a pixel inside the painted area, is painted over)
  const splinter = Uint8Array.from(holes);
  splinter[3 * w + 3] = 2;
  splinter[3 * w + 4] = 1;
  assert.equal(paintedArea(splinter, w, h, 2)[3 * w + 3], 1);
  assert.equal(painted[2 * w + 4], 1);
  for (let i = 0; i < w * h; i++) {
    if (painted[i]) assert.equal(out[3 * i], 200 * 257);
    else for (let c = 0; c < 3; c++) assert.equal(out[3 * i + c], rgb[3 * i + c]);
  }
  // nothing to fill: the same array back, and no model run
  seen = null;
  assert.equal(await fillBits16(rgb, w, h, new Uint8Array(w * h), { fill }), rgb);
  assert.equal(seen, null);
});

test('MI-GAN at the picture\'s edge: the sides an area touches are mirrored outward, the area with them, and cropped back exactly', () => {
  const w = 6;
  const h = 4;
  // (a strip two pixels deep along the left side, and a spot in the middle that touches no side)
  const holes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) holes[y * w] = holes[y * w + 1] = 1;
  holes[1 * w + 4] = 1;
  const pads = borderPads(holes, w, h);
  assert.deepEqual(pads, { left: w, right: 0, top: 0, bottom: 0 }, 'only the left side, by three times the strip (at least MIRROR_MIN, at most the width)');
  assert.ok(MIRROR_MIN >= 3 * 2);
  assert.deepEqual(borderPads(new Uint8Array(w * h), w, h), { left: 0, right: 0, top: 0, bottom: 0 });
  // (a strip along the top, two deep, beside the left one: the top too, not the bottom)
  const both = new Uint8Array(40 * 30);
  for (let y = 0; y < 30; y++) both[y * 40] = both[y * 40 + 1] = 1;
  for (let x = 0; x < 40; x++) both[x] = both[40 + x] = both[80 + x] = 1;
  assert.deepEqual(borderPads(both, 40, 30), { left: MIRROR_MIN, right: 0, top: 30, bottom: 0 }, 'a column or row the area crosses whole does not count; at most the picture size');
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([i, 100 + i, 200, 255], 4 * i);
  const big = mirrorPad(rgba, holes, w, h, pads);
  assert.equal(big.w, 2 * w);
  assert.equal(big.h, h);
  for (let y = 0; y < h; y++) {
    for (let k = 0; k < w; k++) {
      // (the pixel k to the left of the edge is the one k to the right of it, mirrored, and so is the area)
      assert.equal(big.rgba[4 * (y * big.w + w - 1 - k)], rgba[4 * (y * w + k)]);
      assert.equal(big.holes[y * big.w + w - 1 - k], holes[y * w + k]);
    }
  }
  // (the strip is now inside: two deep on each side of the old edge)
  assert.equal(big.holes[w - 2] + big.holes[w - 1] + big.holes[w] + big.holes[w + 1], 4);
  assert.deepEqual(cropPad(big.rgba, big.w, w, h, pads), rgba);
});

test('MI-GAN on a large picture: filled a tile at a time with the picture around it, and only the painted pixels change', async () => {
  if (typeof globalThis.ImageData === 'undefined') {
    globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  }
  // A picture larger than MIGAN_MAX, gray, with a 40-pixel strip unseen on the right: the fill gets tiles no larger than a tile and its context, and paints them red.
  const w = 2600;
  const h = 1800;
  assert.ok(w * h > MIGAN_MAX);
  const rgba = new Uint8ClampedArray(w * h * 4).fill(128);
  const holes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = w - 40; x < w; x++) holes[y * w + x] = 1;
  const seen = [];
  const out = await fillInParts(rgba, holes, w, h, 2, async (img, ph) => {
    seen.push([img.width, img.height]);
    assert.equal(ph.length, img.width * img.height);
    const d = new Uint8ClampedArray(img.data);
    for (let i = 0; i < ph.length; i++) if (ph[i]) d.set([255, 0, 0, 255], 4 * i);
    return new ImageData(d, img.width, img.height);
  });
  // (only the tiles down the right side, each at most a tile and its context)
  assert.equal(seen.length, Math.ceil(h / FILL_TILE));
  assert.ok(seen.every(([a, b]) => a <= FILL_TILE + 2 * FILL_CONTEXT && b <= FILL_TILE + 2 * FILL_CONTEXT));
  const at = (x, y) => [...out.subarray(4 * (y * w + x), 4 * (y * w + x) + 3)];
  assert.deepEqual(at(w - 20, 900), [255, 0, 0]);
  assert.deepEqual(at(w - 20, FILL_TILE), [255, 0, 0]);
  assert.deepEqual(at(w - 100, 900), [128, 128, 128]);
  assert.deepEqual(at(10, 10), [128, 128, 128]);
});

test('MI-GAN on a large picture, quick (the live picture, the preview frames): one run on a picture made to fit, only the painted pixels change', async () => {
  if (typeof globalThis.ImageData === 'undefined') {
    globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  }
  // A 200% Resolution ILLUM picture with a strip unseen on the left: one model run, on a picture no larger than MIGAN_MAX, the strip painted red, the rest as it was.
  const w = 4044;
  const h = 2808;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(128);
  const holes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < 200; x++) holes[y * w + x] = 1;
  // (the unseen strip holds garbage, which must not leak into the small picture's colors)
  for (let y = 0; y < h; y++) for (let x = 0; x < 200; x++) rgba.set([0, 255, 0, 255], 4 * (y * w + x));
  const runs = [];
  const out = await fillReduced(rgba, holes, w, h, 2, async (img, ph) => {
    runs.push([img.width, img.height]);
    const d = new Uint8ClampedArray(img.data);
    for (let i = 0; i < ph.length; i++) {
      if (ph[i]) d.set([255, 0, 0, 255], 4 * i);
      else assert.deepEqual([...d.subarray(4 * i, 4 * i + 3)], [128, 128, 128]);
    }
    return new ImageData(d, img.width, img.height);
  });
  assert.equal(runs.length, 1);
  assert.ok(runs[0][0] * runs[0][1] <= MIGAN_MAX);
  const at = (x, y) => [...out.subarray(4 * (y * w + x), 4 * (y * w + x) + 3)];
  assert.deepEqual(at(50, 1400), [255, 0, 0]);
  assert.deepEqual(at(10, 10), [255, 0, 0]);
  assert.deepEqual(at(400, 1400), [128, 128, 128]);
  assert.deepEqual(at(w - 1, h - 1), [128, 128, 128]);
});

test('a fill a tile at a time stops between tiles once it is no longer wanted', async () => {
  if (typeof globalThis.ImageData === 'undefined') {
    globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  }
  const w = 2600;
  const h = 1800;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(128);
  const holes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = w - 40; x < w; x++) holes[y * w + x] = 1;
  let runs = 0;
  let stop = false;
  const fill = async (img) => {
    runs++;
    if (runs === 1) stop = true; // (Play pressed while the first tile was painted)
    return img;
  };
  await assert.rejects(fillInParts(rgba, holes, w, h, 2, fill, () => stop), (err) => isFillCancelled(err) && err instanceof FillCancelled);
  assert.equal(runs, 1);
});

// Edge fade: the painted area's colors meet the background at its edge and fade back to the model's over the width; the near object's side is left as it is.
test('edge fade: the fill meets the background at its edge, fading to the model\'s colors inside', async () => {
  const { fadeEdges } = await import('../app/js/core/fillmodel.js');
  const w = 60;
  const h = 20;
  const n = w * h;
  const original = new Uint8ClampedArray(4 * n);
  const filled = new Uint8ClampedArray(4 * n);
  const painted = new Uint8Array(n);
  const holes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = i % w;
    painted[i] = x >= 10 && x < 40 ? 1 : 0;
    holes[i] = painted[i] ? 1 : 0;
    for (let c = 0; c < 3; c++) {
      original[4 * i + c] = x < 10 ? 20 : 156;
      filled[4 * i + c] = painted[i] ? 140 : original[4 * i + c];
    }
  }
  fadeEdges(filled, original, painted, holes, w, h, 10);
  const row = (x) => filled[4 * (10 * w + x)];
  assert.ok(row(39) >= 154, 'at the background edge, the background\'s color');
  assert.equal(row(25), 140, 'past the width, the model\'s');
  assert.ok(row(35) > 140 && row(35) < 156, 'between, a fade');
  assert.equal(row(5), 20, 'the picture around is not changed');
  // (width 0: nothing changes)
  const before = new Uint8ClampedArray(filled);
  fadeEdges(filled, original, painted, holes, w, h, 0);
  assert.deepEqual(filled, before);
});

// Fill with model only inside the crop: the crop's pixels with FILL_CONTEXT around them, inside the picture; a wider crop is not covered by a fill made for a narrower one.
test('fill inside the crop: the area it fills, and which crops a fill covers', async () => {
  assert.deepEqual(fillArea([0, 0, 1, 1], 1000, 800), { x: 0, y: 0, w: 1000, h: 800 });
  assert.deepEqual(fillArea([0.25, 0.5, 0.75, 0.75], 1000, 800), { x: 250 - FILL_CONTEXT, y: 400 - FILL_CONTEXT, w: 500 + 2 * FILL_CONTEXT, h: 200 + 2 * FILL_CONTEXT });
  assert.equal(rectCovers(null, [0.1, 0.1, 0.9, 0.9]), true);
  assert.equal(rectCovers([0.1, 0.1, 0.9, 0.9], null), false);
  assert.equal(rectCovers([0.1, 0.1, 0.9, 0.9], [0.2, 0.2, 0.8, 0.9]), true);
  assert.equal(rectCovers([0.1, 0.1, 0.9, 0.9], [0.05, 0.2, 0.8, 0.9]), false);
  if (typeof globalThis.ImageData === 'undefined') {
    globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  }
  // (the unseen area only outside the crop and its context: nothing to fill, the picture as it was, no model run)
  const w = 1000;
  const h = 800;
  const img = new ImageData(new Uint8ClampedArray(w * h * 4).fill(90), w, h);
  const holes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < 20; x++) holes[y * w + x] = 1;
  const out = await fillPicture(img, holes, { rect: [0.4, 0.1, 0.9, 0.9], model: FILL_MODEL });
  assert.equal(out, img);
  // (an unseen area inside the crop is filled: here stopped before the model, which shows it got that far)
  await assert.rejects(fillPicture(img, holes, { rect: [0.1, 0.1, 0.9, 0.9], model: FILL_MODEL, cancelled: () => true }), (err) => isFillCancelled(err));
});
