// core/mat3.js (3 x 3 matrices) and core/binfile.js (the binary cache files' layout).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invert3, invert3Flat, mul3, mul3Flat, apply3, apply3Flat, transpose3Flat } from '../app/js/core/mat3.js';
import { startBinFile, readBinFile } from '../app/js/core/binfile.js';

const close = (a, b) => a.flat().forEach((v, i) => assert.ok(Math.abs(v - b.flat()[i]) < 1e-12, `${v} vs ${b.flat()[i]}`));

test('mat3: a matrix times its inverse is the identity, nested and flat', () => {
  const M = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.072175], [0.0193339, 0.119192, 0.9503041]];
  close(mul3(M, invert3(M)), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  close(mul3Flat(M.flat(), invert3Flat(M.flat())), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual(invert3Flat(M.flat()), invert3(M).flat());
});

test('mat3: no inverse for a singular matrix', () => {
  assert.equal(invert3Flat([1, 2, 3, 2, 4, 6, 0, 0, 1]), null);
  assert.equal(invert3([[0, 0, 0], [0, 1, 0], [0, 0, 1]]), null);
});

test('mat3: products, a matrix applied to a vector, and the transpose', () => {
  const a = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const b = [9, 8, 7, 6, 5, 4, 3, 2, 1];
  assert.deepEqual(mul3Flat(a, b), [30, 24, 18, 84, 69, 54, 138, 114, 90]);
  assert.deepEqual(mul3([[1, 2, 3], [4, 5, 6], [7, 8, 9]], [[9, 8, 7], [6, 5, 4], [3, 2, 1]]).flat(), [30, 24, 18, 84, 69, 54, 138, 114, 90]);
  assert.deepEqual(apply3Flat(a, [1, 0, -1]), [-2, -2, -2]);
  assert.deepEqual(apply3([[1, 2, 3], [4, 5, 6], [7, 8, 9]], [1, 0, -1]), [-2, -2, -2]);
  assert.deepEqual(transpose3Flat(a), [1, 4, 7, 2, 5, 8, 3, 6, 9]);
});

test('binfile: the header and the data come back, aligned to 4 bytes', () => {
  const data = Float32Array.from([1.5, -2, 3.25]);
  const file = startBinFile(0x54534554, 2, { key: 'abc', n: 3 }, data.length * 4);
  file.put(data);
  assert.equal(file.at, file.out.length);
  const read = readBinFile(file.out.buffer, 0x54534554, 2);
  assert.deepEqual(read.header, { key: 'abc', n: 3 });
  assert.equal(read.at % 4, 0);
  assert.deepEqual(new Float32Array(file.out.buffer.slice(read.at)), data);
  // another kind of file, another version, too short, or a broken header
  assert.equal(readBinFile(file.out.buffer, 0x11111111, 2), null);
  assert.equal(readBinFile(file.out.buffer, 0x54534554, 3), null);
  assert.equal(readBinFile(new ArrayBuffer(8), 0x54534554, 2), null);
  const broken = file.out.slice();
  broken[12] = 0x7b + 1;
  assert.equal(readBinFile(broken.buffer, 0x54534554, 2), null);
});
