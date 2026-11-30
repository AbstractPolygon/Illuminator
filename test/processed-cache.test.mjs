import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeProcessed, decodeProcessed, PROCESSED_FILE } from '../app/js/core/processed-cache.js';

const buf = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.length);

test('the processed version of a photo survives writing and reading', () => {
  const alpha = Float32Array.from({ length: 12 }, (_, i) => i * 0.25 - 1);
  const back = decodeProcessed(buf(encodeProcessed({ key: '{"app":"0.5.38"}', w: 4, h: 3, alpha, focusOffset: 0.375 })));
  assert.equal(back.key, '{"app":"0.5.38"}');
  assert.deepEqual([back.w, back.h], [4, 3]);
  assert.deepEqual([...back.alpha], [...alpha]);
  assert.equal(back.focusOffset, 0.375);
  assert.equal(PROCESSED_FILE, 'processed.illuminator.bin');
});

test('a missing focus offset stays missing', () => {
  const back = decodeProcessed(buf(encodeProcessed({ key: 'k', w: 2, h: 2, alpha: new Float32Array(4) })));
  assert.equal(back.focusOffset, undefined);
});

test('damaged or foreign files are not used', () => {
  assert.equal(decodeProcessed(null), null);
  assert.equal(decodeProcessed(new ArrayBuffer(4)), null);
  assert.equal(decodeProcessed(buf(new Uint8Array(40))), null);
  const good = encodeProcessed({ key: 'k', w: 4, h: 4, alpha: new Float32Array(16) });
  assert.equal(decodeProcessed(buf(good.subarray(0, good.length - 8))), null, 'cut short');
});

test('what opening worked out is kept, with or without the depth', () => {
  const open = { key: 'o', scale: [0.5, 0.6, 0.7], wb: { gains: [1.2, 1, 1.3], rel: [1, 1, 1], cct: 5000 } };
  const only = decodeProcessed(buf(encodeProcessed({ key: 'k', w: 0, h: 0, alpha: new Float32Array(0), open })));
  assert.deepEqual(only.open, open);
  assert.equal(only.alpha.length, 0);
  const both = decodeProcessed(buf(encodeProcessed({ key: 'k', w: 2, h: 2, alpha: Float32Array.of(1, 2, 3, 4), focusOffset: 0.5, open })));
  assert.deepEqual(both.open, open);
  assert.deepEqual([...both.alpha], [1, 2, 3, 4]);
  assert.equal(decodeProcessed(buf(encodeProcessed({ key: 'k', w: 0, h: 0, alpha: new Float32Array(0) }))), null, 'nothing kept');
});

test('the depths of other depth methods are kept beside the main one', () => {
  const extra = [
    { key: '{"style":"classic"}', w: 2, h: 2, alpha: Float32Array.of(1, 2, 3, 4), confidence: Float32Array.of(0.1, 0.2, 0.3, 0.4), range: [0.5, 2.5], flat: false },
    { key: '{"style":"other"}', w: 3, h: 1, alpha: Float32Array.of(5, 6, 7), confidence: Float32Array.of(1, 1, 0), flat: true },
  ];
  const back = decodeProcessed(buf(encodeProcessed({ key: 'k', w: 2, h: 1, alpha: Float32Array.of(9, 8), open: { key: 'o' }, extra })));
  assert.deepEqual([...back.alpha], [9, 8]);
  assert.equal(back.extra.length, 2);
  assert.equal(back.extra[0].key, extra[0].key);
  assert.deepEqual([...back.extra[0].alpha], [1, 2, 3, 4]);
  assert.deepEqual([...back.extra[0].confidence].map((v) => +v.toFixed(2)), [0.1, 0.2, 0.3, 0.4]);
  assert.deepEqual(back.extra[0].range, [0.5, 2.5]);
  assert.equal(back.extra[1].flat, true);
  assert.deepEqual([...back.extra[1].alpha], [5, 6, 7]);
  const none = decodeProcessed(buf(encodeProcessed({ key: 'k', w: 1, h: 1, alpha: Float32Array.of(1) })));
  assert.deepEqual(none.extra, []);
  const bad = encodeProcessed({ key: 'k', w: 2, h: 1, alpha: Float32Array.of(9, 8), extra });
  const cut = decodeProcessed(buf(bad.subarray(0, bad.length - 4)));
  assert.deepEqual([...cut.alpha], [9, 8], 'the main depth survives a cut file');
  assert.equal(cut.extra.length, 1, 'only the complete extra depths are used');
});

test('the lens centers measured for a photo are kept with it and read back, with or without a depth', () => {
  const rows = 3;
  const cols = 4;
  const lens = { key: 'k1', r0: -1, c0: 2, rows, cols, dx: Float32Array.from({ length: rows * cols }, (_, i) => i * 0.01), dy: Float32Array.from({ length: rows * cols }, (_, i) => -i * 0.02) };
  // with a depth
  const withDepth = decodeProcessed(encodeProcessed({ key: 'a', w: 2, h: 2, alpha: Float32Array.from([1, 2, 3, 4]), extra: [], lens }).buffer);
  assert.deepEqual(Array.from(withDepth.alpha), [1, 2, 3, 4]);
  assert.equal(withDepth.lens.key, 'k1');
  assert.deepEqual([withDepth.lens.r0, withDepth.lens.c0, withDepth.lens.rows, withDepth.lens.cols], [-1, 2, rows, cols]);
  assert.deepEqual(Array.from(withDepth.lens.dx), Array.from(lens.dx));
  assert.deepEqual(Array.from(withDepth.lens.dy), Array.from(lens.dy));
  // before any depth was measured (the lens centers alone make a usable cache)
  const only = decodeProcessed(encodeProcessed({ key: 'a', w: 0, h: 0, alpha: new Float32Array(0), lens }).buffer);
  assert.ok(only && only.lens && only.alpha.length === 0);
  assert.deepEqual(Array.from(only.lens.dx), Array.from(lens.dx));
  // a cache without them has none
  assert.equal(decodeProcessed(encodeProcessed({ key: 'a', w: 1, h: 1, alpha: Float32Array.from([1]) }).buffer).lens, undefined);
});

test('a header with a damaged extra key or lens is rejected, not half used', () => {
  const extra = (key) => [{ key, w: 1, h: 1, alpha: Float32Array.of(1), confidence: Float32Array.of(1) }];
  const make = (key) => buf(encodeProcessed({ key: 'k', w: 1, h: 1, alpha: Float32Array.of(1), extra: extra(key) }));
  assert.ok(decodeProcessed(make('{"style":"classic"}')));
  for (const bad of ['{broken', 'null', '7', '']) assert.equal(decodeProcessed(make(bad)), null, `key ${bad}`);
  const lens = (l) => buf(encodeProcessed({ key: 'k', w: 1, h: 1, alpha: Float32Array.of(1), lens: l }));
  assert.equal(decodeProcessed(lens({ key: 5, r0: 0, c0: 0, rows: 1, cols: 1, dx: Float32Array.of(0), dy: Float32Array.of(0) })), null);
  assert.equal(decodeProcessed(lens({ key: 'a', r0: 'x', c0: 0, rows: 1, cols: 1, dx: Float32Array.of(0), dy: Float32Array.of(0) })), null);
  assert.ok(decodeProcessed(lens({ key: 'a', r0: 0, c0: 0, rows: 1, cols: 1, dx: Float32Array.of(0), dy: Float32Array.of(0) })).lens);
});

test('the depth models\' maps are kept with the photo and read back, after the lens offsets and without a depth', async () => {
  const { keptModels, modelDepthKey } = await import('../app/js/core/cachekeys.js');
  const { CACHE_REV } = await import('../app/js/core/cacherev.js');
  const state = { lf: { photoId: 'P', grid: {} }, openGrid: '{}', settings: { detail: 1 } };
  const key = modelDepthKey(state, { id: 'da2' }, 4, 3);
  const rel = Float32Array.from({ length: 12 }, (_, i) => i / 12);
  const lens = { key: 'k', r0: 0, c0: 0, rows: 2, cols: 2, dx: new Float32Array(4).fill(0.5), dy: new Float32Array(4).fill(-0.5) };
  for (const l of [null, lens]) {
    const back = decodeProcessed(encodeProcessed({ key: 'a', w: 2, h: 2, alpha: new Float32Array(4), lens: l, models: [{ key, w: 4, h: 3, rel }] }).buffer);
    assert.equal(back.models.length, 1);
    assert.deepEqual([...back.models[0].rel], [...rel]);
    if (l) assert.deepEqual([...back.lens.dx], [...lens.dx]);
    const kept = keptModels(back);
    assert.deepEqual([...kept.get(key).rel], [...rel]);
  }
  // another model, another size or another revision is another key
  assert.notEqual(key, modelDepthKey(state, { id: 'midas' }, 4, 3));
  assert.notEqual(key, modelDepthKey(state, { id: 'da2' }, 8, 6));
  // a picture a lens profile corrected is another picture: its own key, and a light field's key is as before
  const corrected = { ...state, lf: { ...state.lf, photo: { lensProfile: 'Lens X', lensProfileOn: true } } };
  assert.notEqual(key, modelDepthKey(corrected, { id: 'da2' }, 4, 3));
  assert.equal(key, modelDepthKey({ ...state, lf: { ...state.lf, photo: { lensProfile: 'Lens X', lensProfileOn: false } } }, { id: 'da2' }, 4, 3));
  assert.equal(JSON.parse(key).lens, undefined);
  assert.equal(JSON.parse(key).rev, CACHE_REV);
  assert.equal(keptModels({ models: [{ key: JSON.stringify({ rev: CACHE_REV - 1 }), w: 1, h: 1, rel: new Float32Array(1) }] }).size, 0);
  // a file from before the models has none
  assert.deepEqual(decodeProcessed(encodeProcessed({ key: 'a', w: 2, h: 2, alpha: new Float32Array(4) }).buffer).models, []);
});
