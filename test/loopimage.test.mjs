import test from 'node:test';
import assert from 'node:assert/strict';
import { medianCut, mapToPalette, gifLzw, loopTiming, openGifWriter, openWebpWriter, webpImageChunks, webpAnimation } from '../app/js/core/loopimage.js';
import { VIDEO_FORMATS, VIDEO_CODECS, videoType, chooseVideoType } from '../app/js/core/video-format.js';

// A GIF reader for the tests: the frames as { x, y, w, h, delay, disposal, palette, indexes }, the screen's size, its global palette and the loop count.
function readGif(bytes) {
  let at = 0;
  const u8 = () => bytes[at++];
  const u16 = () => bytes[at++] | (bytes[at++] << 8);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 6)), 'GIF89a');
  at = 6;
  const width = u16();
  const height = u16();
  const packed = u8();
  at += 2;
  const table = (bits) => bytes.slice(at, (at += 3 << bits));
  const global = packed & 0x80 ? table((packed & 7) + 1) : null;
  const frames = [];
  let loops = null;
  let gce = null;
  for (;;) {
    const b = u8();
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = u8();
      const blocks = [];
      for (let n = u8(); n; n = u8()) blocks.push(bytes.slice(at, (at += n)));
      if (label === 0xf9) gce = { disposal: (blocks[0][0] >> 2) & 7, delay: blocks[0][1] | (blocks[0][2] << 8) };
      if (label === 0xff && String.fromCharCode(...blocks[0]) === 'NETSCAPE2.0') loops = blocks[1][1] | (blocks[1][2] << 8);
      continue;
    }
    assert.equal(b, 0x2c);
    const x = u16();
    const y = u16();
    const w = u16();
    const h = u16();
    const p = u8();
    const palette = p & 0x80 ? table((p & 7) + 1) : global;
    const min = u8();
    const data = [];
    for (let n = u8(); n; n = u8()) data.push(...bytes.subarray(at, (at += n)));
    frames.push({ x, y, w, h, ...gce, palette, local: !!(p & 0x80), indexes: lzwDecode(new Uint8Array(data), min, w * h) });
    gce = null;
  }
  return { width, height, global, loops, frames };
}
function lzwDecode(data, min, count) {
  const clear = 1 << min;
  const eoi = clear + 1;
  let size = min + 1;
  let dict = [];
  const reset = () => {
    dict = Array.from({ length: clear + 2 }, (_, i) => [i]);
    size = min + 1;
  };
  reset();
  const out = [];
  let bits = 0;
  let nbits = 0;
  let at = 0;
  let prev = null;
  for (;;) {
    while (nbits < size && at < data.length) {
      bits |= data[at++] << nbits;
      nbits += 8;
    }
    if (nbits < size) break;
    const code = bits & ((1 << size) - 1);
    bits >>>= size;
    nbits -= size;
    if (code === clear) {
      reset();
      prev = null;
      continue;
    }
    if (code === eoi) break;
    let entry;
    if (code < dict.length) entry = dict[code];
    else if (code === dict.length && prev) entry = [...prev, prev[0]];
    else throw new Error(`bad code ${code}`);
    out.push(...entry);
    if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
    if (dict.length === 1 << size && size < 12) size++;
    prev = entry;
  }
  assert.equal(out.length, count);
  return out;
}

test('GIF LZW: indexes come back exactly, past a full code table', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 255;
  for (const n of [1, 2, 300, 20000]) {
    const idx = new Uint8Array(n).map((_, i) => (i % 97 < 40 ? 3 : rand()));
    const packed = gifLzw(idx);
    assert.equal(packed[0], 8);
    const data = [];
    for (let at = 1, k = packed[at]; k; at += k + 1, k = packed[at]) data.push(...packed.subarray(at + 1, at + 1 + k));
    assert.deepEqual(lzwDecode(new Uint8Array(data), 8, n), [...idx]);
  }
});

test('loop timing: delays keep the frame rate, frames skipped past what players show', () => {
  const at30 = loopTiming(30, 100, 2);
  assert.equal(at30.step, 1);
  const d = Array.from({ length: 30 }, (_, j) => at30.delay(j));
  assert.equal(d.reduce((a, b) => a + b), 100);
  assert.ok(d.every((v) => v === 3 || v === 4));
  // (60 frames a second: GIF players stretch 1/100 s delays, so every other frame, 2/100 s each)
  const at60 = loopTiming(60, 100, 2);
  assert.equal(at60.step, 2);
  assert.equal(at60.delay(0) + at60.delay(1) + at60.delay(2), 10);
  assert.equal(loopTiming(60, 1000, 1).step, 1);
});

test('median cut: a picture with few colors keeps them exactly', () => {
  const colors = [[255, 0, 0], [0, 128, 255], [20, 20, 20], [250, 250, 250]];
  const rgba = new Uint8Array(400 * 4);
  for (let i = 0; i < 400; i++) rgba.set([...colors[i % 4], 255], 4 * i);
  const pal = medianCut(rgba, 256);
  const got = [];
  for (let i = 0; i < pal.length; i += 3) got.push([...pal.subarray(i, i + 3)].join());
  assert.deepEqual(got.sort(), colors.map((c) => c.join()).sort());
  assert.ok(medianCut(rgba, 2).length === 6);
});

test('ordered dither: pixels that do not change map the same, whatever changes elsewhere', () => {
  const w = 64;
  const h = 32;
  const a = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) a.set([(i % w) * 4, (i / w) * 8, 90, 255], 4 * i);
  const b = a.slice();
  for (let i = 0; i < 200; i++) b.set([255, 255, 0, 255], 4 * i);
  const pal = medianCut(a, 16);
  const ia = mapToPalette(a, w, h, pal, true);
  const ib = mapToPalette(b, w, h, pal, true);
  for (let i = 200; i < w * h; i++) assert.equal(ia[i], ib[i]);
  // (and dithering mixes neighbors: a smooth ramp uses more entries than the nearest color alone)
  assert.ok(new Set(ia).size >= new Set(mapToPalette(a, w, h, pal, false)).size);
});

function scene(w, h, t) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      a.set([(x * 255) / w, (y * 255) / h, 128, 255], i);
      if ((x - 10 - 4 * t) ** 2 + (y - 20) ** 2 < 30) a.set([250, 200, 20, 255], i);
    }
  }
  return a;
}

test('animated GIF: loops for ever, only the changed part stored, a repeated frame lengthens the last', async () => {
  const W = 80;
  const H = 40;
  const g = openGifWriter({ width: W, height: H, fps: 25, dither: false });
  const src = [0, 1, 2, 3, 3, 3].map((t) => scene(W, H, t));
  for (const f of src) {
    await g.ready();
    g.add(f);
  }
  const blob = await g.finish();
  assert.equal(blob.type, 'image/gif');
  const gif = readGif(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(gif.width, W);
  assert.equal(gif.height, H);
  assert.equal(gif.loops, 0);
  assert.equal(gif.frames.length, 4);
  assert.deepEqual(gif.frames.map((f) => f.delay), [4, 4, 4, 12]);
  assert.deepEqual(gif.frames[0], { ...gif.frames[0], x: 0, y: 0, w: W, h: H, disposal: 1 });
  // (the later frames: just around the moving disc)
  for (const f of gif.frames.slice(1)) assert.ok(f.w < 20 && f.h < 15, `${f.w} x ${f.h}`);
  // Painted one over another, every frame is the picture to within its palette.
  const screen = new Uint8Array(W * H * 3);
  gif.frames.forEach((f, k) => {
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const c = f.indexes[y * f.w + x];
        screen.set(f.palette.subarray(3 * c, 3 * c + 3), 3 * ((f.y + y) * W + f.x + x));
      }
    }
    const want = src[k];
    let err = 0;
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) err += Math.abs(screen[3 * i + c] - want[4 * i + c]);
    assert.ok(err / (W * H * 3) < 4, `frame ${k}: ${err / (W * H * 3)}`);
  });
});

test('animated GIF: a frame whose colors the first palette does not fit gets its own', async () => {
  const W = 32;
  const H = 16;
  const g = openGifWriter({ width: W, height: H, fps: 10 });
  const gray = new Uint8ClampedArray(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : 128));
  const colors = new Uint8ClampedArray(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : i % 4 === 0 ? (i * 7) & 255 : i % 4 === 1 ? 255 - ((i * 3) & 255) : 0));
  g.add(gray);
  g.add(colors);
  const gif = readGif(new Uint8Array(await (await g.finish()).arrayBuffer()));
  assert.equal(gif.frames[0].local, false);
  assert.equal(gif.frames[1].local, true);
});

// A stand-in still WebP: RIFF, WEBP, a VP8L chunk holding the frame's size (the writer only carries the chunk).
const fakeWebp = (rgba, w, h) => {
  const body = [0x2f, w & 255, w >> 8, h & 255, h >> 8];
  const size = body.length;
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, 4 + 8 + size + 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, size, 0, 0, 0, ...body, 0]);
};

test('animated WebP: VP8X and ANIM, frames placed on even pixels, repeated frames merged', async () => {
  const W = 80;
  const H = 40;
  const wp = openWebpWriter({ width: W, height: H, fps: 30, quality: 80, encode: async (rgba, w, h) => fakeWebp(rgba, w, h) });
  for (const t of [0, 1, 1, 2]) {
    await wp.ready();
    wp.add(scene(W, H, t));
  }
  const b = new Uint8Array(await (await wp.finish()).arrayBuffer());
  const tag = (at) => String.fromCharCode(...b.subarray(at, at + 4));
  const u32 = (at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24);
  const u24 = (at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
  assert.equal(tag(0), 'RIFF');
  assert.equal(u32(4), b.length - 8);
  assert.equal(tag(8), 'WEBP');
  assert.equal(tag(12), 'VP8X');
  assert.equal(b[20] & 0x02, 0x02);
  assert.equal(u24(24) + 1, W);
  assert.equal(u24(27) + 1, H);
  assert.equal(tag(30), 'ANIM');
  assert.equal(b[42] | (b[43] << 8), 0);
  const frames = [];
  for (let at = 44; at < b.length;) {
    assert.equal(tag(at), 'ANMF');
    const size = u32(at + 4);
    const p = at + 8;
    const f = { x: 2 * u24(p), y: 2 * u24(p + 3), w: u24(p + 6) + 1, h: u24(p + 9) + 1, ms: u24(p + 12), flags: b[p + 15] };
    assert.equal(tag(p + 16), 'VP8L');
    // (the frame's picture is the size the frame says)
    assert.deepEqual([b[p + 25] | (b[p + 26] << 8), b[p + 27] | (b[p + 28] << 8)], [f.w, f.h]);
    frames.push(f);
    at += 8 + size + (size & 1);
  }
  assert.equal(frames.length, 3);
  assert.deepEqual(frames.map((f) => f.ms), [33, 67, 33]);
  assert.deepEqual(frames[0], { x: 0, y: 0, w: W, h: H, ms: 33, flags: 2 });
  for (const f of frames.slice(1)) {
    assert.equal(f.x % 2, 0);
    assert.equal(f.y % 2, 0);
    assert.ok(f.w < 20);
  }
  assert.equal(webpImageChunks(fakeWebp(null, 3, 2)).length, 1);
  assert.equal(webpAnimation(4, 4, []).type, 'image/webp');
});

test('GIF and WebP in the File format list: GIF always, WebP where the browser writes it, never a fallback', () => {
  assert.equal(VIDEO_FORMATS.gif.ext, 'gif');
  assert.equal(videoType('gif', 'gif', () => false), 'image/gif');
  assert.equal(videoType('gif', 'gif_flat', () => false), 'image/gif');
  // (no canvas here: WebP is not offered)
  assert.equal(videoType('webp', 'webp', () => false), null);
  assert.equal(chooseVideoType('mp4', 'h264', () => false), null);
  assert.ok(VIDEO_CODECS.webp.quality);
  assert.equal(typeof VIDEO_FORMATS.gif.open, 'function');
});
