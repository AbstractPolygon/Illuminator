// The parts every JPEG decoder here shares (core/jpeggray.js, and the full decoders of other builds): the zigzag order, Huffman tables, reading the entropy coded
// bits, and the 8 x 8 inverse DCT.
import { tr } from '../i18n.js';

// The zigzag order: ZIGZAG[k] is the place in the 8 x 8 block (row major) of the k-th coefficient in the file.
export const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

// The inverse DCT cosines: C[x][u] = c(u) / 2 * cos((2x + 1) u pi / 16)
export const COS = (() => {
  const c = new Float64Array(64);
  for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) c[x * 8 + u] = ((u === 0 ? Math.SQRT1_2 : 1) / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  return c;
})();

// A Huffman table from a DHT segment's 16 counts and its symbols: for each code length, the first code, the index of its first symbol, and how many there are.
export function buildHuffman(counts, symbols) {
  const first = new Int32Array(17);
  const index = new Int32Array(17);
  const count = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    first[len] = code;
    index[len] = k;
    count[len] = counts[len - 1];
    code = (code + counts[len - 1]) << 1;
    k += counts[len - 1];
  }
  return { first, index, count, symbols: Uint8Array.from(symbols) };
}

// A value of `n` bits read as the JPEG signed form.
export const extend = (v, n) => (n === 0 ? 0 : v < 1 << (n - 1) ? v - (1 << n) + 1 : v);

// Reads the entropy coded data in bytes[start, end): bits MSB first, 0xFF 0x00 is a 0xFF, and a marker ends the data (zeros are read past it). `damaged()` makes the
// error for a code no table has.
export function bitReader(bytes, start, end, damaged = () => new Error(tr('the_jpeg_picture_is_damaged'))) {
  const r = {
    p: start,
    buf: 0,
    count: 0,
    marked: false,
    bit() {
      if (r.count === 0) {
        if (r.p >= end || r.marked) r.buf = 0;
        else {
          const b = bytes[r.p++];
          if (b === 0xff) {
            const nb = bytes[r.p];
            if (nb === 0) r.p++;
            else {
              r.marked = true;
              r.p--;
              r.buf = 0;
              r.count = 7;
              return 0;
            }
          }
          r.buf = b;
        }
        r.count = 8;
      }
      r.count--;
      return (r.buf >> r.count) & 1;
    },
    receive(n) {
      let v = 0;
      for (let i = 0; i < n; i++) v = (v << 1) | r.bit();
      return v;
    },
    symbol(t) {
      let code = 0;
      for (let len = 1; len <= 16; len++) {
        code = (code << 1) | r.bit();
        const off = code - t.first[len];
        if (off >= 0 && off < t.count[len]) return t.symbols[t.index[len] + off];
      }
      throw damaged();
    },
    // (to the restart marker after the data, and past it)
    resync() {
      r.count = 0;
      r.marked = false;
      while (r.p + 1 < end && !(bytes[r.p] === 0xff && bytes[r.p + 1] >= 0xd0 && bytes[r.p + 1] <= 0xd7)) r.p++;
      r.p += 2;
    },
    // (past the entropy coded data: to the next marker that is not a restart)
    finish() {
      if (r.marked) return r.p;
      while (r.p + 1 < end && !(bytes[r.p] === 0xff && bytes[r.p + 1] !== 0 && !(bytes[r.p + 1] >= 0xd0 && bytes[r.p + 1] <= 0xd7))) r.p++;
      return r.p;
    },
  };
  return r;
}

// The inverse DCT of one dequantized block (`block`, row major; `tmp` 64 values of scratch), level shifted by `shift`, rounded and clamped to 0..max, into
// out[base + y * stride + x].
export function idctBlock(block, tmp, out, base, stride, shift, max) {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let u = 0; u < 8; u++) sum += COS[x * 8 + u] * block[y * 8 + u];
      tmp[y * 8 + x] = sum;
    }
  }
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 8; y++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) sum += COS[y * 8 + v] * tmp[v * 8 + x];
      const val = Math.round(sum + shift);
      out[base + y * stride + x] = val < 0 ? 0 : val > max ? max : val;
    }
  }
}
