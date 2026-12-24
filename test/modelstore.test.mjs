// core/modelstore.js: downloading, checking and keeping optional model files, with a stand-in for the browser's cache and fetch.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { modelStore, fetchBytes, isModelFile } from '../app/js/core/modelstore.js';
import { sha256Hex, sha1Hex, toHex } from '../app/js/core/hash.js';

const realFetch = globalThis.fetch;
let served;
let caches;

beforeEach(() => {
  served = new Map();
  caches = new Map();
  globalThis.caches = {
    async open(name) {
      if (!caches.has(name)) caches.set(name, new Map());
      const entries = caches.get(name);
      return {
        async match(key) {
          const e = entries.get(key);
          return e ? new Response(e.bytes, { headers: e.headers }) : undefined;
        },
        async put(key, res) {
          entries.set(key, { bytes: new Uint8Array(await res.arrayBuffer()), headers: Object.fromEntries(res.headers) });
        },
        async delete(key) {
          return entries.delete(key);
        },
      };
    },
  };
  globalThis.fetch = async (url) => {
    const bytes = served.get(url);
    if (!bytes) return new Response('missing', { status: 404 });
    // (in two pieces, so progress is called more than once)
    const half = bytes.length >> 1;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, half));
        c.enqueue(bytes.slice(half));
        c.close();
      },
    });
    return new Response(body, { headers: { 'content-length': String(bytes.length) } });
  };
});

afterEach(() => {
  delete globalThis.caches;
  globalThis.fetch = realFetch;
});

const FILE = new TextEncoder().encode('a model file, 32 bytes long ....');
const modelOf = async (bytes, extra = {}) => ({ name: 'Test model', size: bytes.length, sha256: await sha256Hex(bytes), ...extra });

test('hash: SHA-256 and SHA-1 as hex', async () => {
  const abc = new TextEncoder().encode('abc');
  assert.equal(await sha256Hex(abc), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await sha1Hex(abc), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(toHex(new Uint8Array([0, 15, 255]).buffer), '000fff');
});

test('fetchBytes: the whole file, with progress up to 1', async () => {
  served.set('https://example.test/m.onnx', FILE);
  const seen = [];
  const bytes = await fetchBytes('https://example.test/m.onnx', { name: 'M', size: FILE.length }, (p) => seen.push(p));
  assert.deepEqual(bytes, FILE);
  assert.ok(seen.length >= 2);
  assert.equal(seen.at(-1), 1);
  await assert.rejects(fetchBytes('https://example.test/none.onnx', { name: 'M' }), /M/);
});

test('isModelFile: size and hash must both match', async () => {
  const model = await modelOf(FILE);
  assert.equal(await isModelFile(FILE, model), true);
  assert.equal(await isModelFile(FILE.slice(1), model), false);
  assert.equal(await isModelFile(FILE, { ...model, sha256: '0'.repeat(64) }), false);
});

test('modelStore: download, state, read and remove', async () => {
  const store = modelStore('test-models');
  const model = await modelOf(FILE);
  const key = 'https://example.test/key.onnx';
  assert.equal(await store.state(key, model.sha256), 'none');
  assert.equal(await store.read(key, model.sha256), null);
  // the first address fails, the second gives the file
  served.set('https://mirror.test/m.onnx', FILE);
  await store.download(key, ['https://example.test/m.onnx', 'https://mirror.test/m.onnx'], model);
  assert.equal(await store.state(key, model.sha256), 'ready');
  assert.deepEqual(await store.read(key, model.sha256), FILE);
  // a newer file named by the manifest: what is kept is out of date, and is not read as the new one
  assert.equal(await store.state(key, '1'.repeat(64)), 'stale');
  assert.equal(await store.read(key, '1'.repeat(64)), null);
  assert.deepEqual(await store.read(key, null), FILE);
  await store.remove(key);
  assert.equal(await store.state(key, model.sha256), 'none');
});

test('modelStore: a wrong file is not kept', async () => {
  const store = modelStore('test-models');
  const model = await modelOf(FILE);
  served.set('https://example.test/m.onnx', new TextEncoder().encode('something else entirely, 32 by.'));
  await assert.rejects(store.download('k', ['https://example.test/m.onnx'], model));
  assert.equal(await store.state('k', model.sha256), 'none');
});

test('modelStore: without a cache, nothing can be kept', async () => {
  delete globalThis.caches;
  const store = modelStore('test-models');
  const model = await modelOf(FILE);
  served.set('https://example.test/m.onnx', FILE);
  assert.equal(await store.state('k', model.sha256), 'none');
  assert.equal(await store.read('k', model.sha256), null);
  await assert.rejects(store.download('k', ['https://example.test/m.onnx'], model));
});
