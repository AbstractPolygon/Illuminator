// Uncompressed video (core/videomov.js): the frames' bytes, the movie's boxes and timing, and (where ffmpeg is installed) the file read back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { movFrame, movParts, movTiming, openMovWriter } from '../app/js/core/videomov.js';

// The boxes of a movie: [{ type, start, size, body }], walking into the container boxes.
function boxes(bytes, start = 0, end = bytes.length, out = []) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = start; at + 8 <= end; ) {
    let size = dv.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    let head = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(at + 8));
      head = 16;
    }
    out.push({ type, start: at, size, body: at + head });
    if (['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl'].includes(type)) boxes(bytes, at + head, at + size, out);
    at += size;
  }
  return out;
}

test('frames: RGB exactly, 4:2:2 as BT.709 video range (Cb Y0 Cr Y1)', () => {
  const rgba = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
  assert.deepEqual([...movFrame('rgb', rgba, 2, 1)], [10, 20, 30, 40, 50, 60]);
  assert.deepEqual([...movFrame('yuv422', new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]), 2, 1)], [128, 16, 128, 235]);
  const red = movFrame('yuv422', new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255]), 2, 1);
  assert.deepEqual([...red], [Math.round(128 - 112 * 0.2126 / 0.9278), Math.round(16 + 219 * 0.2126), 240, Math.round(16 + 219 * 0.2126)]);
});

test('timing: whole frame rates in 1/90000 s, NTSC rates in 1/1001 of a frame', () => {
  assert.deepEqual(movTiming(24), { timescale: 90000, delta: 3750 });
  assert.deepEqual(movTiming(30), { timescale: 90000, delta: 3000 });
  assert.deepEqual(movTiming(30000 / 1001), { timescale: 90000, delta: 3003 });
  assert.deepEqual(movTiming(24000 / 1001), { timescale: 24000, delta: 1001 });
});

test('the movie: one track, every frame a sample at its offset in the mdat, 64-bit sizes, BT.709 tags', () => {
  const { head, moov, frameBytes } = movParts('yuv422', 4, 2, 25, 3);
  assert.equal(frameBytes, 16);
  const file = new Uint8Array([...head, ...new Uint8Array(3 * frameBytes), ...moov]);
  const all = boxes(file);
  assert.deepEqual(all.filter((b) => !['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl'].includes(b.type)).map((b) => b.type).slice(0, 2), ['ftyp', 'mdat']);
  const mdat = all.find((b) => b.type === 'mdat');
  assert.equal(mdat.size, 16 + 3 * frameBytes);
  const dv = new DataView(file.buffer);
  const co64 = all.find((b) => b.type === 'co64');
  assert.equal(dv.getUint32(co64.body + 4), 3);
  assert.deepEqual([0, 1, 2].map((i) => Number(dv.getBigUint64(co64.body + 8 + 8 * i))), [0, 1, 2].map((i) => mdat.body + i * frameBytes));
  const stsz = all.find((b) => b.type === 'stsz');
  assert.deepEqual([dv.getUint32(stsz.body + 4), dv.getUint32(stsz.body + 8)], [16, 3]);
  const stts = all.find((b) => b.type === 'stts');
  assert.deepEqual([dv.getUint32(stts.body + 8), dv.getUint32(stts.body + 12)], [3, 3600]);
  const stsd = all.find((b) => b.type === 'stsd');
  assert.equal(String.fromCharCode(...file.subarray(stsd.body + 12, stsd.body + 16)), '2vuy');
  const text = String.fromCharCode(...moov);
  const colr = text.indexOf('colrnclc');
  assert.deepEqual([0, 1, 2].map((i) => (moov[colr + 8 + 2 * i] << 8) | moov[colr + 9 + 2 * i]), [1, 1, 1]);
  // past 4 GB, the mdat's size and the offsets still fit (64 bits)
  const big = movParts('rgb', 3840, 2160, 30, 200);
  assert.equal(new DataView(big.head.buffer).getBigUint64(big.head.length - 8), BigInt(16 + 3840 * 2160 * 3 * 200));
});

const ffmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

test('ffmpeg reads the movies back: RGB exactly, 4:2:2 within rounding', { skip: ffmpeg ? false : 'needs ffmpeg' }, async () => {
  const W = 32;
  const H = 18;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mov-'));
  // (pairs of equal pixels, so 4:2:2's shared color is not tested here)
  const frame = (k) => {
    const a = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a.set([((x >> 1) * 13 + k * 20) & 255, y * 13, ((x >> 1) * y + k) & 255, 255], 4 * (y * W + x));
    return a;
  };
  for (const [codec, tol] of [['rgb', 0], ['yuv422', 4]]) {
    const w = openMovWriter({ codec, width: W, height: H, fps: 24 });
    for (let k = 0; k < 4; k++) w.add(frame(k));
    const file = path.join(dir, `${codec}.mov`);
    fs.writeFileSync(file, Buffer.from(await (await w.finish()).arrayBuffer()));
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.equal(raw.length, 4 * W * H * 3, `${codec}: four frames`);
    let worst = 0;
    for (let k = 0; k < 4; k++) {
      const a = frame(k);
      for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(raw[(k * W * H + i) * 3 + c] - a[4 * i + c]));
    }
    assert.ok(worst <= tol, `${codec}: off by ${worst}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
