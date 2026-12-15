// Looping pictures (ui/export.js exportVideo, File format GIF or WebP): the animation as an animated GIF or WebP that plays over and over, written by the app.
//   GIF   256 colors: a palette made from the first frame (median cut) and kept for the frames after it, so still parts do not flicker; a frame whose colors it
//         no longer fits gets a palette of its own. Dithered (an ordered pattern) or not. Each frame stores only the rectangle that changed, and a frame like the
//         one before it only lengthens that one. Delays are in hundredths of a second (rounded so the whole plays at the frame rate); above 50 frames a second
//         frames are skipped, since players slow down shorter delays.
//   WebP  each frame compressed by the browser's WebP encoder (canvas, at Constant quality) and put in an animated WebP (RIFF: VP8X, ANIM, ANMF), with the
//         changed rectangle only, as above. Offered where the browser writes WebP (not Safari).
import { tr } from '../i18n.js';

// --- GIF ---

// A palette of up to `colors` entries for RGBA pixels (median cut over a 5-bit-a-channel histogram): Uint8Array of 3 bytes an entry.
export function medianCut(rgba, colors = 256) {
  const count = new Uint32Array(32768);
  const sum = new Float64Array(32768 * 3);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    count[k]++;
    sum[3 * k] += r;
    sum[3 * k + 1] += g;
    sum[3 * k + 2] += b;
  }
  const bins = [];
  for (let k = 0; k < 32768; k++) if (count[k]) bins.push(k);
  const chan = (k, c) => (k >> (10 - 5 * c)) & 31;
  // (a box: a run of `bins`, its pixel count and its widest channel's range)
  const measure = (list) => {
    let n = 0;
    const lo = [31, 31, 31];
    const hi = [0, 0, 0];
    for (const k of list) {
      n += count[k];
      for (let c = 0; c < 3; c++) {
        const v = chan(k, c);
        if (v < lo[c]) lo[c] = v;
        if (v > hi[c]) hi[c] = v;
      }
    }
    const range = hi.map((h, c) => h - lo[c]);
    const axis = range.indexOf(Math.max(...range));
    return { list, n, axis, range: range[axis] };
  };
  const boxes = [measure(bins)];
  while (boxes.length < colors) {
    // (the box worth splitting most: many pixels over a wide range)
    let best = -1;
    let score = 0;
    for (let i = 0; i < boxes.length; i++) {
      const s = boxes[i].range > 0 ? boxes[i].n * boxes[i].range : 0;
      if (s > score) {
        score = s;
        best = i;
      }
    }
    if (best < 0) break;
    const { list, n, axis } = boxes[best];
    list.sort((a, b) => chan(a, axis) - chan(b, axis));
    let acc = 0;
    let cut = 1;
    for (let i = 0; i < list.length - 1; i++) {
      acc += count[list[i]];
      cut = i + 1;
      if (acc >= n / 2) break;
    }
    boxes.splice(best, 1, measure(list.slice(0, cut)), measure(list.slice(cut)));
  }
  const out = new Uint8Array(Math.max(1, boxes.length) * 3);
  boxes.forEach(({ list }, i) => {
    let n = 0;
    const s = [0, 0, 0];
    for (const k of list) {
      n += count[k];
      for (let c = 0; c < 3; c++) s[c] += sum[3 * k + c];
    }
    for (let c = 0; c < 3; c++) out[3 * i + c] = n ? Math.round(s[c] / n) : 0;
  });
  return out;
}

// The nearest palette entry to a color, remembered for each 6-bit-a-channel color.
function nearestOf(palette) {
  const n = palette.length / 3;
  const memo = new Int16Array(262144).fill(-1);
  return (r, g, b) => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    const known = memo[key];
    if (known >= 0) return known;
    // (measured from the middle of the 6-bit cell)
    const R = (r & ~3) + 2;
    const G = (g & ~3) + 2;
    const B = (b & ~3) + 2;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dr = palette[3 * i] - R;
      const dg = palette[3 * i + 1] - G;
      const db = palette[3 * i + 2] - B;
      const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    memo[key] = best;
    return best;
  };
}

// How far a palette is from a picture's colors (the mean squared difference, without dithering, over every 7th pixel).
export function paletteError(rgba, palette, nearest = nearestOf(palette)) {
  let e = 0;
  let n = 0;
  for (let i = 0; i < rgba.length; i += 28) {
    const p = 3 * nearest(rgba[i], rgba[i + 1], rgba[i + 2]);
    e += (rgba[i] - palette[p]) ** 2 + (rgba[i + 1] - palette[p + 1]) ** 2 + (rgba[i + 2] - palette[p + 2]) ** 2;
    n++;
  }
  return n ? e / n : 0;
}

// The 8 x 8 ordered dither pattern (Bayer), 0 to 63.
const BAYER = (() => {
  const m = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let bit = 0; bit < 3; bit++) {
        const a = (x >> bit) & 1;
        const b = (y >> bit) & 1;
        v |= ((a ^ b) << (2 * (2 - bit) + 1)) | (b << (2 * (2 - bit)));
      }
      m[y * 8 + x] = v;
    }
  }
  return m;
})();

// RGBA pixels (w x h) as palette indexes, dithered or the nearest color. The dither is ordered (a fixed pattern by place, `spread` levels wide), not
// diffused: a pixel that does not change maps the same in every frame, so still parts neither shimmer nor have to be stored again.
export function mapToPalette(rgba, w, h, palette, dither, nearest = nearestOf(palette), spread = 24) {
  const out = new Uint8Array(w * h);
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!dither) {
        out[i] = nearest(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2]);
        continue;
      }
      const d = ((BAYER[((y & 7) << 3) | (x & 7)] + 0.5) / 64 - 0.5) * spread;
      out[i] = nearest(clamp(rgba[4 * i] + d), clamp(rgba[4 * i + 1] + d), clamp(rgba[4 * i + 2] + d));
    }
  }
  return out;
}

// A growing byte buffer.
class Bytes {
  constructor(size = 1 << 16) {
    this.buf = new Uint8Array(size);
    this.n = 0;
  }
  room(k) {
    if (this.n + k <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.n + k) size *= 2;
    const b = new Uint8Array(size);
    b.set(this.buf.subarray(0, this.n));
    this.buf = b;
  }
  byte(v) {
    this.room(1);
    this.buf[this.n++] = v;
  }
  bytes(list) {
    this.room(list.length);
    this.buf.set(list, this.n);
    this.n += list.length;
  }
  u16(v) {
    this.byte(v & 255);
    this.byte((v >> 8) & 255);
  }
  done() {
    return this.buf.slice(0, this.n);
  }
}

// (GIF's code table, kept between frames: each frame's codes are told apart by a generation number)
const lzw = { codes: null, stamp: null, gen: 0 };

// GIF's LZW compression of palette indexes (8 bits each), in the 255-byte sub-blocks GIF stores them in, ending with the empty one.
export function gifLzw(indices, minCodeSize = 8) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  // (the table: the code of each (prefix code, next index), valid for the current generation; a clear starts a new one)
  if (!lzw.codes) {
    lzw.codes = new Int16Array(4096 << 8);
    lzw.stamp = new Uint16Array(4096 << 8);
  }
  const { codes, stamp } = lzw;
  const newGeneration = () => {
    if (++lzw.gen === 65536) {
      stamp.fill(0);
      lzw.gen = 1;
    }
    return lzw.gen;
  };
  let gen = newGeneration();
  let size = minCodeSize + 1;
  let next = eoi + 1;
  const data = new Bytes(Math.max(1024, indices.length >> 1));
  let bits = 0;
  let nbits = 0;
  const emit = (code) => {
    bits |= code << nbits;
    nbits += size;
    while (nbits >= 8) {
      data.byte(bits & 255);
      bits >>>= 8;
      nbits -= 8;
    }
  };
  emit(clear);
  let prefix = indices.length ? indices[0] : 0;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    if (stamp[key] === gen) {
      prefix = codes[key];
      continue;
    }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      gen = newGeneration();
      size = minCodeSize + 1;
      next = eoi + 1;
    } else {
      if (next >= 1 << size) size++;
      codes[key] = next++;
      stamp[key] = gen;
    }
    prefix = k;
  }
  if (indices.length) emit(prefix);
  emit(eoi);
  if (nbits > 0) data.byte(bits & 255);
  const raw = data.done();
  const out = new Bytes(raw.length + Math.ceil(raw.length / 255) + 2);
  out.byte(minCodeSize);
  for (let i = 0; i < raw.length; i += 255) {
    const piece = raw.subarray(i, i + 255);
    out.byte(piece.length);
    out.bytes(piece);
  }
  out.byte(0);
  return out.done();
}

// The rectangle where two pictures differ ({ x, y, w, h }), or null when they are the same. `same(i)`: pixel i is unchanged. `even`: x and y even (WebP).
function changed(w, h, same, even = false) {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (same(y * w + x)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  if (even) {
    x0 &= ~1;
    y0 &= ~1;
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Frames at `fps` as the delays a format keeps (`unit` per second, at least `min` units each): every `step`-th frame is kept, and each kept frame's delay
// rounded so the whole keeps time. `delay(j)`: the j-th kept frame's.
export function loopTiming(fps, unit, min) {
  const step = Math.max(1, Math.ceil((min * fps) / unit - 1e-9));
  const at = (j) => Math.round((j * step * unit) / fps);
  return { step, delay: (j) => at(j + 1) - at(j) };
}

const sizeTo = (palette) => {
  // (GIF's color tables hold 2, 4, ... 256 entries: the smallest that fits, padded)
  let bits = 1;
  while (1 << bits < palette.length / 3) bits++;
  const table = new Uint8Array(3 << bits);
  table.set(palette);
  return { bits, table };
};

// An animated GIF writer for frames of w x h at `fps`, the same interface as the video writers (ui/export.js): add(rgba), ready(), finish() (a Blob), close().
export function openGifWriter({ width, height, fps, dither = true, loops = 0 }) {
  const out = new Bytes(1 << 20);
  const timing = loopTiming(fps, 100, 2);
  let global = null;
  let globalNearest = null;
  let globalError = 0;
  // (the colors on show after the last frame, to find what the next one changes)
  const shown = new Uint8Array(width * height * 3);
  let pending = null;
  let kept = 0;
  let n = 0;
  const writePending = () => {
    if (!pending) return;
    const { rect, table, bits, data, delay } = pending;
    // Graphic control: keep the frame under the next one (disposal 1), its delay.
    out.bytes([0x21, 0xf9, 4, 1 << 2]);
    out.u16(delay);
    out.bytes([0, 0]);
    out.byte(0x2c);
    out.u16(rect.x);
    out.u16(rect.y);
    out.u16(rect.w);
    out.u16(rect.h);
    out.byte(table ? 0x80 | (bits - 1) : 0);
    if (table) out.bytes(table);
    out.bytes(data);
    pending = null;
  };
  return {
    type: 'image/gif',
    async ready() {},
    add(rgba) {
      const i = n++;
      if (i % timing.step) return;
      const delay = timing.delay(kept++);
      if (!global) {
        global = medianCut(rgba, 256);
        globalNearest = nearestOf(global);
        globalError = paletteError(rgba, global, globalNearest);
        const { bits, table } = sizeTo(global);
        out.bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
        out.u16(width);
        out.u16(height);
        out.bytes([0x80 | 0x70 | (bits - 1), 0, 0]);
        out.bytes(table);
        // (NETSCAPE2.0: play `loops` times more, 0 for ever)
        out.bytes([0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1]);
        out.u16(loops);
        out.byte(0);
      }
      // (a frame the first one's palette no longer fits: one of its own)
      let palette = global;
      let nearest = globalNearest;
      let local = null;
      if (kept > 1 && paletteError(rgba, global, globalNearest) > 1.5 * globalError + 25) {
        palette = medianCut(rgba, 256);
        nearest = nearestOf(palette);
        local = sizeTo(palette);
      }
      const idx = mapToPalette(rgba, width, height, palette, dither, nearest);
      const rect = kept === 1 ? { x: 0, y: 0, w: width, h: height } : changed(width, height, (p) => {
        const c = 3 * idx[p];
        return shown[3 * p] === palette[c] && shown[3 * p + 1] === palette[c + 1] && shown[3 * p + 2] === palette[c + 2];
      });
      if (!rect) {
        // (the same picture: the last frame stays up longer)
        if (pending) pending.delay += delay;
        return;
      }
      writePending();
      const part = new Uint8Array(rect.w * rect.h);
      for (let y = 0; y < rect.h; y++) {
        for (let x = 0; x < rect.w; x++) {
          const p = (rect.y + y) * width + rect.x + x;
          const c = idx[p];
          part[y * rect.w + x] = c;
          shown[3 * p] = palette[3 * c];
          shown[3 * p + 1] = palette[3 * c + 1];
          shown[3 * p + 2] = palette[3 * c + 2];
        }
      }
      pending = { rect, table: local && local.table, bits: local && local.bits, data: gifLzw(part, 8), delay };
    },
    async finish() {
      writePending();
      out.byte(0x3b);
      return new Blob([out.done()], { type: 'image/gif' });
    },
    close() {},
  };
}

// --- WebP ---

const fourcc = (s) => [...s].map((c) => c.charCodeAt(0));
const le24 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
const le32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
function chunk(type, payload) {
  const pad = payload.length & 1;
  const out = new Uint8Array(8 + payload.length + pad);
  out.set(fourcc(type));
  out.set(le32(payload.length), 4);
  out.set(payload, 8);
  return out;
}

// The image chunks of a still WebP file (ALPH, VP8 or VP8L, with their headers), as an animation frame carries them.
export function webpImageChunks(file) {
  const b = file instanceof Uint8Array ? file : new Uint8Array(file);
  const tag = (at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
  if (b.length < 20 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP') throw new Error(tr('this_browser_cannot_write_webp'));
  const parts = [];
  for (let at = 12; at + 8 <= b.length;) {
    const type = tag(at);
    const size = b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24);
    const end = at + 8 + size + (size & 1);
    if (type === 'ALPH' || type === 'VP8 ' || type === 'VP8L') parts.push(b.subarray(at, Math.min(end, b.length)));
    at = end;
  }
  if (!parts.length) throw new Error(tr('this_browser_cannot_write_webp'));
  return parts;
}

// An animated WebP file from frames { x, y, w, h, ms, chunks } (x and y even) on a canvas w x h, played `loops` times (0: for ever).
export function webpAnimation(width, height, frames, loops = 0) {
  const vp8x = new Uint8Array(10);
  // (flags: animation; the frames carry alpha only if the encoder wrote it)
  const alpha = frames.some((f) => f.chunks.some((c) => c[0] === 0x41 && c[1] === 0x4c && c[2] === 0x50 && c[3] === 0x48));
  vp8x[0] = 0x02 | (alpha ? 0x10 : 0);
  vp8x.set(le24(width - 1), 4);
  vp8x.set(le24(height - 1), 7);
  const anim = new Uint8Array([255, 255, 255, 255, loops & 255, (loops >> 8) & 255]);
  const parts = [chunk('VP8X', vp8x), chunk('ANIM', anim)];
  for (const f of frames) {
    const head = [...le24(f.x / 2), ...le24(f.y / 2), ...le24(f.w - 1), ...le24(f.h - 1), ...le24(Math.min(0xffffff, f.ms)), 0x02];
    const body = new Uint8Array(head.length + f.chunks.reduce((s, c) => s + c.length, 0));
    body.set(head);
    let at = head.length;
    for (const c of f.chunks) {
      body.set(c, at);
      at += c.length;
    }
    parts.push(chunk('ANMF', body));
  }
  const size = 4 + parts.reduce((s, p) => s + p.length, 0);
  return new Blob([new Uint8Array([...fourcc('RIFF'), ...le32(size), ...fourcc('WEBP')]), ...parts], { type: 'image/webp' });
}

// Whether this browser's canvas writes WebP (Safari writes PNG instead).
let webpKnown = null;
export function canWriteWebp() {
  if (webpKnown === null) {
    try {
      webpKnown = typeof document !== 'undefined' && document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp');
    } catch {
      webpKnown = false;
    }
  }
  return webpKnown;
}

// An animated WebP writer (as openGifWriter): `quality` 1 to 100. `encode(rgba, w, h, quality)` resolves a still WebP file's bytes (the browser's canvas by default).
export function openWebpWriter({ width, height, fps, quality = 80, loops = 0, encode = canvasWebp }) {
  const timing = loopTiming(fps, 1000, 1);
  const frames = [];
  let last = null;
  let work = Promise.resolve();
  let failure = null;
  let kept = 0;
  let n = 0;
  const q = Math.min(100, Math.max(1, +quality || 80)) / 100;
  return {
    type: 'image/webp',
    async ready() {
      await work;
      if (failure) throw failure;
    },
    add(rgba) {
      if (failure) throw failure;
      const i = n++;
      if (i % timing.step) return;
      const ms = timing.delay(kept++);
      const rect = last ? changed(width, height, (p) => last[4 * p] === rgba[4 * p] && last[4 * p + 1] === rgba[4 * p + 1] && last[4 * p + 2] === rgba[4 * p + 2], true) : { x: 0, y: 0, w: width, h: height };
      if (!rect) {
        // (the same picture: the last frame stays up longer)
        if (frames.length) frames[frames.length - 1].ms += ms;
        return;
      }
      last = rgba;
      let part = rgba;
      if (rect.w !== width || rect.h !== height) {
        part = new Uint8ClampedArray(rect.w * rect.h * 4);
        for (let y = 0; y < rect.h; y++) part.set(rgba.subarray(4 * ((rect.y + y) * width + rect.x), 4 * ((rect.y + y) * width + rect.x + rect.w)), 4 * y * rect.w);
      }
      const frame = { ...rect, ms, chunks: null };
      frames.push(frame);
      work = work.then(async () => {
        if (failure) return;
        try {
          frame.chunks = webpImageChunks(await encode(part, rect.w, rect.h, q));
        } catch (err) {
          failure = err;
        }
      });
    },
    async finish() {
      await work;
      if (failure) throw failure;
      return webpAnimation(width, height, frames, loops);
    },
    close() {
      failure = failure || new Error('closed');
    },
  };
}

// A still WebP of RGBA pixels by the browser's canvas.
async function canvasWebp(rgba, w, h, quality) {
  const data = new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h);
  let blob;
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d').putImageData(data, 0, 0);
    blob = await c.convertToBlob({ type: 'image/webp', quality });
  } else {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').putImageData(data, 0, 0);
    blob = await new Promise((r) => c.toBlob(r, 'image/webp', quality));
  }
  if (!blob || blob.type !== 'image/webp') throw new Error(tr('this_browser_cannot_write_webp'));
  return new Uint8Array(await blob.arrayBuffer());
}
