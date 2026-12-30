// The subject models (core/subjectmodel.js): the choice between them, their inputs, and the rewrite of BiRefNet's taken-apart deformable convolutions (core/onnxrewrite.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SUBJECT_MODELS, ISNET, BIREFNET, SIZE, subjectInput, subjectModelChoice, setSubjectModelChoice, activeSubjectModel } from '../app/js/core/subjectmodel.js';
import { rewriteBiRefNet } from '../app/js/core/onnxrewrite.js';
import { PreviewMirror } from '../app/js/ui/previewmirror.js';

const near = (a, b, e = 1e-5) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

// A small protocol buffer writer: enough of ONNX for a test model.
const varint = (v) => (v > 127 ? [(v % 128) + 128, ...varint(Math.floor(v / 128))] : [v]);
const bytes = (no, b) => [...varint(no * 8 + 2), ...varint(b.length), ...b];
const str = (no, s) => bytes(no, [...new TextEncoder().encode(s)]);
const int = (no, v) => [...varint(no * 8), ...varint(v)];
const ints = (name, list) => bytes(5, [...str(1, name), ...list.flatMap((v) => int(8, v)), ...int(20, 7)]);
const node = (op, name, input, output, attributes = []) => bytes(1, [...input.flatMap((i) => str(1, i)), ...output.flatMap((o) => str(2, o)), ...str(3, name), ...str(4, op), ...attributes.flat()]);
const tensor = (name, dims, data) => [...dims.flatMap((d) => int(1, d)), ...int(2, 1), ...str(8, name), ...bytes(9, [...new Uint8Array(Float32Array.from(data).buffer)])];
const value = (no, name, dims) => bytes(no, [...str(1, name), ...bytes(2, bytes(1, [...int(1, 1), ...bytes(2, dims.flatMap((d) => bytes(1, int(1, d))))]))]);
const G = '/squeeze/atrous_conv/';
// (offsets of dx right and none down; `weight` 3 x 3; in place of the hundred steps, two that a runtime could not run)
const model = (weight, dx, { drop = '' } = {}) => {
  const conv = [ints('kernel_shape', [3, 3]), ints('pads', [1, 1, 1, 1]), ints('strides', [1, 1])];
  const nodes = {
    pre: node('Identity', '/pre/Identity', ['x'], ['a']),
    offset: node('Conv', `${G}offset_conv/Conv`, ['a', 'm.offset_conv.weight', 'm.offset_conv.bias'], ['off'], conv),
    modulator: node('Conv', `${G}modulator_conv/Conv`, ['a', 'm.modulator_conv.weight'], ['mod'], conv),
    sigmoid: node('Sigmoid', `${G}Sigmoid`, ['mod'], ['sig']),
    two: node('Constant', `${G}Constant`, [], ['two'], [bytes(5, [...str(1, 'value'), ...bytes(5, tensor('', [1], [2])), ...int(20, 4)])]),
    mul: node('Mul', `${G}Mul`, ['two', 'sig'], ['mask']),
    gather: node('NoSuchOperator', `${G}Gather`, ['a', 'off', 'mask'], ['g']),
    last: node('NoSuchOperator', `${G}Last`, ['g', 'm.regular_conv.weight'], ['b']),
    post: node('Identity', '/post/Identity', ['b'], ['y']),
  };
  const zeros = (n) => new Array(n).fill(0);
  const graph = [
    ...Object.entries(nodes).filter(([k]) => k !== drop).flatMap(([, n]) => n),
    ...str(2, 'test'),
    ...bytes(5, tensor('m.offset_conv.weight', [18, 1, 3, 3], zeros(162))),
    ...bytes(5, tensor('m.offset_conv.bias', [18], [...new Array(18)].map((_, i) => (i % 2 ? dx : 0)))),
    ...bytes(5, tensor('m.modulator_conv.weight', [9, 1, 3, 3], zeros(81))),
    ...bytes(5, tensor('m.regular_conv.weight', [1, 1, 3, 3], weight)),
    ...value(11, 'x', [1, 1, 6, 6]),
    ...value(12, 'y', [1, 1, 6, 6]),
    ...value(13, 'g', [1, 1, 6, 6]),
  ];
  return Uint8Array.from([...int(1, 8), ...bytes(7, graph), ...bytes(8, int(2, 17))]);
};

test('a taken-apart deformable convolution becomes one the runtime runs', async () => {
  const ort = await import('../app/vendor/ort/ort.webgpu.min.mjs');
  const ORT = new URL('../app/vendor/ort/', import.meta.url);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { mjs: new URL('ort-wasm-simd-threaded.asyncify.mjs', ORT).href };
  ort.env.wasm.wasmBinary = fs.readFileSync(new URL('ort-wasm-simd-threaded.asyncify.wasm', ORT));
  const x = Float32Array.from({ length: 36 }, (_, i) => Math.sin(i * 1.7));
  const w = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const at = (r, c) => (r < 0 || c < 0 || r > 5 || c > 5 ? 0 : x[r * 6 + c]);
  for (const dx of [0, 1]) {
    const out = rewriteBiRefNet(model(w, dx));
    assert.equal(out.deforms, 1);
    const s = await ort.InferenceSession.create(out.bytes, { executionProviders: ['wasm'] });
    const { y } = await s.run({ x: new ort.Tensor('float32', x, [1, 1, 6, 6]) });
    // (the mask is 2 x sigmoid(0) = 1: a plain convolution of the picture shifted by the offset)
    for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) {
      let v = 0;
      for (let k = 0; k < 9; k++) v += w[k] * at(r + Math.floor(k / 3) - 1, c + (k % 3) - 1 + dx);
      near(y.data[r * 6 + c], v, 1e-4);
    }
  }
});

test('a model that is not the one expected is refused, not half rewritten', () => {
  assert.throws(() => rewriteBiRefNet(model([1, 1, 1, 1, 1, 1, 1, 1, 1], 0, { drop: 'sigmoid' })), /not the one expected/);
  assert.throws(() => rewriteBiRefNet(new Uint8Array([255, 255, 255, 255])), /Not an ONNX model/);
});

test("each model's input has its scale", () => {
  const rgb = new Float32Array(8 * 6 * 3).fill(0.5);
  // (an even picture is its white: 1 before the mean and spread)
  near(subjectInput(rgb, 8, 6, ISNET)[0], 0.5);
  const b = subjectInput(rgb, 8, 6, BIREFNET);
  for (let c = 0; c < 3; c++) near(b[c * SIZE * SIZE + 5], (1 - [0.485, 0.456, 0.406][c]) / [0.229, 0.224, 0.225][c]);
});

test('the models are pinned, and kept under different names', () => {
  for (const m of SUBJECT_MODELS) {
    assert.match(m.url, /\/resolve\/[0-9a-f]{40}\//, m.id);
    assert.match(m.sha256, /^[0-9a-f]{64}$/, m.id);
  }
  assert.equal(new Set(SUBJECT_MODELS.map((m) => m.id)).size, 2);
});

test('the chosen model is used when it is here, else BiRefNet lite before ISNet', async () => {
  const kept = new Map();
  const before = globalThis.caches;
  globalThis.caches = { open: async () => ({ match: async (k) => kept.get(String(k)), put: async (k, r) => kept.set(String(k), r), delete: async (k) => kept.delete(String(k)) }) };
  try {
    const have = (m) => kept.set(m.url + (m.kept || ''), new Response(new Uint8Array(1), { headers: { 'x-sha256': m.sha256 } }));
    assert.equal(await activeSubjectModel(), null);
    have(ISNET);
    setSubjectModelChoice('birefnet-lite');
    assert.equal(await activeSubjectModel(), ISNET);
    have(BIREFNET);
    assert.equal(await activeSubjectModel(), BIREFNET);
    setSubjectModelChoice('');
    assert.equal(await activeSubjectModel(), BIREFNET);
    setSubjectModelChoice('isnet');
    assert.equal(subjectModelChoice(), 'isnet');
    assert.equal(await activeSubjectModel(), ISNET);
  } finally {
    globalThis.caches = before;
    setSubjectModelChoice('');
  }
});

test('the preview worker hears of the backdrop and the chosen model; no request names its arguments as the engine does', () => {
  const sent = [];
  const mirror = new PreviewMirror({ request: async (type, args) => { sent.push([type, args]); return {}; } });
  mirror.primary.request('setBackdrop', { picture: null });
  mirror.primary.request('setSubjectModel', { model: 'isnet' });
  assert.deepEqual([...mirror.last.keys()], ['setBackdrop', 'setSubjectModel']);
  // (`id` is the engine's number for a request: an argument of that name loses the answer)
  for (const file of ['main.js', ...fs.readdirSync(new URL('../app/js/ui/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => `ui/${f}`)]) {
    const code = fs.readFileSync(new URL(`../app/js/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /engine\.request\('\w+', \{(?:[^{}]*,)? id\b/, file);
  }
});
