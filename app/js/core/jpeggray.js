// A baseline JPEG decoder for the one kind of picture the Light L16's stacked captures carry: one 8-bit gray component, 1 x 1 sampling, Huffman coded (core/lri.js decodeFrame). It reads the
// quantization and Huffman tables the file gives and the restart interval, and returns the samples. Progressive, arithmetic coded, 12-bit and color pictures are refused.
import { tr } from '../i18n.js';
import { ZIGZAG, buildHuffman, extend, bitReader, idctBlock } from './jpegbase.js';

// Decodes the JPEG in bytes[start, start + length). Returns { width, height, data: Uint8Array (row major) }.
export function decodeGrayJpeg(bytes, start = 0, length = bytes.length - start) {
  const end = start + length;
  let p = start;
  if (bytes[p] !== 0xff || bytes[p + 1] !== 0xd8) throw new Error(tr('this_is_not_a_jpeg_picture'));
  p += 2;
  const quant = [];
  const dcTables = [];
  const acTables = [];
  let width = 0;
  let height = 0;
  let restart = 0;
  let scanTables = null;
  let quantId = 0;
  while (p + 4 <= end) {
    if (bytes[p] !== 0xff) throw new Error(tr('the_jpeg_picture_is_damaged'));
    const marker = bytes[p + 1];
    if (marker === 0xff) {
      p++;
      continue;
    }
    const len = (bytes[p + 2] << 8) | bytes[p + 3];
    const seg = p + 4;
    if (marker === 0xdb) {
      let q = seg;
      while (q < p + 2 + len) {
        const pq = bytes[q] >> 4;
        const id = bytes[q] & 15;
        q++;
        const table = new Int32Array(64);
        for (let i = 0; i < 64; i++) {
          table[ZIGZAG[i]] = pq ? (bytes[q] << 8) | bytes[q + 1] : bytes[q];
          q += pq ? 2 : 1;
        }
        quant[id] = table;
      }
    } else if (marker === 0xc0) {
      if (bytes[seg] !== 8) throw new Error(tr('only_8_bit_jpeg_pictures_are'));
      height = (bytes[seg + 1] << 8) | bytes[seg + 2];
      width = (bytes[seg + 3] << 8) | bytes[seg + 4];
      if (bytes[seg + 5] !== 1) throw new Error(tr('only_gray_jpeg_pictures_are_supported'));
      if (bytes[seg + 7] !== 0x11) throw new Error(tr('only_jpeg_pictures_without_subsampling_are'));
      quantId = bytes[seg + 8];
    } else if (marker === 0xc1 || marker === 0xc2 || (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)) {
      throw new Error(tr('only_baseline_jpeg_pictures_are_supported'));
    } else if (marker === 0xc4) {
      let q = seg;
      while (q < p + 2 + len) {
        const cls = bytes[q] >> 4;
        const id = bytes[q] & 15;
        q++;
        const counts = bytes.subarray(q, q + 16);
        q += 16;
        const total = counts.reduce((a, b) => a + b, 0);
        const table = buildHuffman(counts, bytes.subarray(q, q + total));
        q += total;
        (cls ? acTables : dcTables)[id] = table;
      }
    } else if (marker === 0xdd) {
      restart = (bytes[seg] << 8) | bytes[seg + 1];
    } else if (marker === 0xda) {
      if (bytes[seg] !== 1) throw new Error(tr('only_gray_jpeg_pictures_are_supported'));
      scanTables = { dc: dcTables[bytes[seg + 2] >> 4], ac: acTables[bytes[seg + 2] & 15] };
      p = p + 2 + len;
      break;
    }
    p += 2 + len;
  }
  if (!scanTables || !width || !height) throw new Error(tr('the_jpeg_picture_has_no_scan'));
  const q = quant[quantId];
  if (!q || !scanTables.dc || !scanTables.ac) throw new Error(tr('the_jpeg_picture_is_missing_a'));

  // the entropy coded data: bits MSB first, 0xFF 0x00 is a 0xFF, a restart marker ends a segment
  const bits = bitReader(bytes, p, end);

  const bw = (width + 7) >> 3;
  const bh = (height + 7) >> 3;
  const out = new Uint8Array(bw * 8 * bh * 8);
  const stride = bw * 8;
  const block = new Float64Array(64);
  const tmp = new Float64Array(64);
  let pred = 0;
  let done = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (restart && done > 0 && done % restart === 0) {
        // skip to the restart marker and start the next segment
        bits.resync();
        pred = 0;
      }
      block.fill(0);
      const s = bits.symbol(scanTables.dc);
      pred += extend(bits.receive(s), s);
      block[0] = pred * q[0];
      for (let k = 1; k < 64; ) {
        const rs = bits.symbol(scanTables.ac);
        const r = rs >> 4;
        const sz = rs & 15;
        if (sz === 0) {
          if (r === 15) {
            k += 16;
            continue;
          }
          break;
        }
        k += r;
        if (k > 63) break;
        const z = ZIGZAG[k];
        block[z] = extend(bits.receive(sz), sz) * q[z];
        k++;
      }
      idctBlock(block, tmp, out, by * 8 * stride + bx * 8, stride, 128, 255);
      done++;
    }
  }
  if (stride === width) return { width, height, data: out.subarray(0, width * height) };
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) data.set(out.subarray(y * stride, y * stride + width), y * width);
  return { width, height, data };
}
