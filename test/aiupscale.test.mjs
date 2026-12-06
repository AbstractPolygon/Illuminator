import test from 'node:test';
import assert from 'node:assert/strict';
import { tiledUpscale } from '../app/js/core/aiupscale.js';
import { methodModel, modelMethod, UPSCALE_MODELS, sha256Hex } from '../app/js/core/upscalemodels.js';

// A stand in for a model: every pixel repeated scale x scale times (so the right answer is known).
function nearestModel(tile, scale) {
  return async (chw) => {
    const T = tile * scale;
    const out = new Float32Array(3 * T * T);
    for (let c = 0; c < 3; c++) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) out[c * T * T + y * T + x] = chw[c * tile * tile + Math.floor(y / scale) * tile + Math.floor(x / scale)];
    return out;
  };
}

test('tiles of a picture come together as the whole enlarged picture', async () => {
  for (const [w, h] of [[10, 7], [64, 40], [13, 90]]) {
    const rgb = new Uint16Array(w * h * 3);
    for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 2654435761) % 65536;
    const tile = 32;
    const out = await tiledUpscale(rgb, w, h, 4, nearestModel(tile, 4), { tile, pad: 4 });
    assert.equal(out.length, w * 4 * h * 4 * 3);
    for (let y = 0; y < h * 4; y += 3) {
      for (let x = 0; x < w * 4; x += 2) {
        for (let c = 0; c < 3; c++) assert.equal(out[3 * (y * w * 4 + x) + c], rgb[3 * (Math.floor(y / 4) * w + Math.floor(x / 4)) + c], `${w}x${h} at ${x},${y}`);
      }
    }
  }
});

test('feathered tiles come together as the whole picture, also with a sliver of a last tile', async () => {
  for (const [w, h, scale] of [[10, 7, 1], [64, 40, 1], [49, 50, 1], [26, 25, 2]]) {
    const rgb = new Uint16Array(w * h * 3);
    for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 2654435761) % 65536;
    const tile = 32;
    const out = await tiledUpscale(rgb, w, h, scale, nearestModel(tile, scale), { tile, pad: 4, feather: 4 });
    for (let y = 0; y < h * scale; y++) {
      for (let x = 0; x < w * scale; x++) {
        for (let c = 0; c < 3; c++) assert.ok(Math.abs(out[3 * (y * w * scale + x) + c] - rgb[3 * (Math.floor(y / scale) * w + Math.floor(x / scale)) + c]) <= 1, `${w}x${h} at ${x},${y}`);
      }
    }
  }
});

test('feathering fades a tile into its neighbors instead of leaving an edge', async () => {
  // a model that gives each tile its own shade: without feathering the shades meet at a hard edge; with it, they change by at most a step per pixel
  const w = 80;
  const h = 80;
  const tile = 32;
  let n = 0;
  const shades = () => async () => new Float32Array(3 * tile * tile).fill((n++ % 4) * 0.2);
  const rgb = new Uint16Array(w * h * 3);
  const largestStep = (out) => {
    let most = 0;
    for (let y = 0; y < h; y++) for (let x = 1; x < w; x++) most = Math.max(most, Math.abs(out[3 * (y * w + x)] - out[3 * (y * w + x - 1)]));
    for (let y = 1; y < h; y++) for (let x = 0; x < w; x++) most = Math.max(most, Math.abs(out[3 * (y * w + x)] - out[3 * ((y - 1) * w + x)]));
    return most;
  };
  n = 0;
  const hard = await tiledUpscale(rgb, w, h, 1, shades(), { tile, pad: 8 });
  n = 0;
  const soft = await tiledUpscale(rgb, w, h, 1, shades(), { tile, pad: 8, feather: 8 });
  assert.ok(largestStep(hard) >= 0.2 * 65535 - 1);
  assert.ok(largestStep(soft) <= (0.6 * 65535) / 16 + 2, String(largestStep(soft)));
});

test('values the model returns outside 0..1 are clipped', async () => {
  const out = await tiledUpscale(new Uint16Array(3 * 3 * 3).fill(30000), 3, 3, 2, async () => new Float32Array(3 * 16 * 16).fill(1.5).fill(-0.5, 0, 256), { tile: 8, pad: 1, onProgress: () => {} });
  assert.equal(out[0], 0);
  assert.equal(out[1], 65535);
});

test('model methods map to their models', () => {
  for (const m of UPSCALE_MODELS) assert.equal(methodModel(modelMethod(m.id)), m);
  assert.equal(methodModel('lanczos'), null);
  assert.equal(methodModel('ai:nothing'), null);
});

test('SHA-256 of bytes', async () => {
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('aiUpscale refuses a job whose working memory exceeds the cap before loading the model', async () => {
  const { aiUpscale } = await import('../app/js/core/aiupscale.js');
  let read = false;
  await assert.rejects(aiUpscale({ id: 'x', name: 'x', scale: 4 }, async () => { read = true; }, new Uint16Array(0), 3000, 3000));
  assert.equal(read, false);
});
