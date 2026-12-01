// Uncompressed video (ui/export.js exportVideo, File format MOV): every frame's pixels as they are, in a QuickTime movie that editing programs and players read.
//   rgb     'raw ' 24-bit RGB: the frames exactly, 3 bytes a pixel
//   yuv422  '2vuy' 8-bit 4:2:2 Y'CbCr (Cb Y0 Cr Y1 for each two pixels), BT.709 video range: the usual "uncompressed 8-bit" of editing programs, 2 bytes a pixel
// Both are tagged BT.709 (primaries, curve and matrix) like the compressed videos (core/videoencode.js). The movie: ftyp, mdat (64-bit size, the frames one after
// another), moov (one video track, every frame one sample of the same size, 64-bit chunk offsets, so files past 4 GB work).
import { VIDEO_COLOR } from './videoencode.js';

export const MOV_CODECS = {
  rgb: { fourcc: 'raw ', name: 'Uncompressed RGB 8-bit', bytesPerPixel: 3 },
  yuv422: { fourcc: '2vuy', name: 'Uncompressed YUV 4:2:2 8-bit', bytesPerPixel: 2 },
};

// One frame's bytes: RGBA (w x h, w even) in the codec's layout.
export function movFrame(codec, rgba, w, h) {
  const n = w * h;
  if (codec === 'rgb') {
    const out = new Uint8Array(n * 3);
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      out[j] = rgba[4 * i];
      out[j + 1] = rgba[4 * i + 1];
      out[j + 2] = rgba[4 * i + 2];
    }
    return out;
  }
  // (BT.709 video range, as rgbaToI420 in videoencode.js; each Cb and Cr the average of the pair's)
  const KR = 0.2126;
  const KB = 0.0722;
  const KG = 1 - KR - KB;
  const out = new Uint8Array(n * 2);
  for (let i = 0, j = 0; i < n; i += 2, j += 4) {
    const k = 4 * i;
    const r0 = rgba[k];
    const g0 = rgba[k + 1];
    const b0 = rgba[k + 2];
    const r1 = rgba[k + 4];
    const g1 = rgba[k + 5];
    const b1 = rgba[k + 6];
    const l0 = KR * r0 + KG * g0 + KB * b0;
    const l1 = KR * r1 + KG * g1 + KB * b1;
    const cb = ((b0 - l0) + (b1 - l1)) / (2 * 2 * (1 - KB));
    const cr = ((r0 - l0) + (r1 - l1)) / (2 * 2 * (1 - KR));
    out[j] = Math.min(255, Math.max(0, Math.round(128 + (224 / 255) * cb)));
    out[j + 1] = Math.round(16 + (219 / 255) * l0);
    out[j + 2] = Math.min(255, Math.max(0, Math.round(128 + (224 / 255) * cr)));
    out[j + 3] = Math.round(16 + (219 / 255) * l1);
  }
  return out;
}

// The movie's time units for a frame rate: { timescale, delta } (a frame lasts delta / timescale seconds). Whole rates in 1/90000 s; 23.976, 29.97 and 59.94
// (24000/1001 and the like) in 1/1001 of a frame.
export function movTiming(fps) {
  const delta = Math.round(90000 / fps);
  if (Math.abs(90000 / delta - fps) < 1e-6 * fps) return { timescale: 90000, delta };
  return { timescale: Math.round(fps * 1001), delta: 1001 };
}

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const u16 = (v) => [(v >>> 8) & 255, v & 255];
const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u64 = (v) => [...u32(Math.floor(v / 2 ** 32)), ...u32(v % 2 ** 32)];
function box(type, ...parts) {
  const body = parts.flat();
  return [...u32(8 + body.length), ...ascii(type), ...body];
}
const MATRIX = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];
// (QuickTime's codes for BT.709 primaries, curve and matrix)
const NCLC = { bt709: 1 };

// The bytes before the frames (ftyp and the mdat header: the frames start right after them) and the moov after them, for `count` frames of `codec`.
export function movParts(codec, width, height, fps, count) {
  const c = MOV_CODECS[codec];
  const frameBytes = width * height * c.bytesPerPixel;
  const ftyp = box('ftyp', ascii('qt  '), u32(0x20050300), ascii('qt  '));
  const mdatHeader = [...u32(1), ...ascii('mdat'), ...u64(16 + frameBytes * count)];
  const first = ftyp.length + mdatHeader.length;
  const { timescale, delta } = movTiming(fps);
  const duration = delta * count;
  const name = c.name.slice(0, 31);
  const nameField = [name.length, ...ascii(name), ...new Array(31 - name.length).fill(0)];
  const color = VIDEO_COLOR;
  const entry = box(c.fourcc,
    new Array(6).fill(0), u16(1), // reserved, data reference 1
    u16(0), u16(0), ascii('appl'), u32(0), u32(1024), // version, revision, vendor, temporal and spatial quality (lossless)
    u16(width), u16(height), u32(72 << 16), u32(72 << 16), u32(0), u16(1), nameField, u16(24), u16(0xffff),
    box('colr', ascii('nclc'), u16(NCLC[color.primaries]), u16(NCLC[color.transfer]), u16(NCLC[color.matrix])),
    box('fiel', [1, 0]),
    box('pasp', u32(1), u32(1)));
  const offsets = [];
  for (let i = 0; i < count; i++) offsets.push(...u64(first + i * frameBytes));
  const stbl = box('stbl',
    box('stsd', u32(0), u32(1), entry),
    box('stts', u32(0), u32(1), u32(count), u32(delta)),
    box('stsc', u32(0), u32(1), u32(1), u32(1), u32(1)),
    box('stsz', u32(0), u32(frameBytes), u32(count)),
    box('co64', u32(0), u32(count), offsets));
  const pascal = (s) => [s.length, ...ascii(s)];
  const minf = box('minf',
    box('vmhd', u32(1), u16(0x40), u16(0x8000), u16(0x8000), u16(0x8000)),
    box('hdlr', u32(0), ascii('dhlr'), ascii('alis'), u32(0), u32(0), u32(0), pascal('DataHandler')),
    box('dinf', box('dref', u32(0), u32(1), box('alis', u32(1)))),
    stbl);
  const mdia = box('mdia',
    box('mdhd', u32(0), u32(0), u32(0), u32(timescale), u32(duration), u16(0), u16(0)),
    box('hdlr', u32(0), ascii('mhlr'), ascii('vide'), u32(0), u32(0), u32(0), pascal('VideoHandler')),
    minf);
  const tkhd = box('tkhd', u32(3), u32(0), u32(0), u32(1), u32(0), u32(duration), u32(0), u32(0), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16));
  const mvhd = box('mvhd', u32(0), u32(0), u32(0), u32(timescale), u32(duration), u32(0x10000), u16(0x100), new Array(10).fill(0), MATRIX, u32(0), u32(0), u32(0), u32(0), u32(0), u32(0), u32(2));
  const moov = box('moov', mvhd, box('trak', tkhd, mdia));
  return { head: new Uint8Array([...ftyp, ...mdatHeader]), moov: new Uint8Array(moov), frameBytes };
}

// A writer with the interface of openVideoEncoder's (core/videoencode.js): `add(rgba)` keeps the next frame (as a Blob, so a long video does not have to fit in
// memory at once where the browser keeps big Blobs on disk), `finish()` resolves the movie as a Blob.
export function openMovWriter({ codec, width, height, fps }) {
  if (!MOV_CODECS[codec]) return null;
  let frames = [];
  return {
    codec,
    type: 'video/quicktime',
    async ready() {},
    add(rgba) {
      frames.push(new Blob([movFrame(codec, rgba, width, height)]));
    },
    async finish() {
      const { head, moov } = movParts(codec, width, height, fps, frames.length);
      const blob = new Blob([head, ...frames, moov], { type: 'video/quicktime' });
      frames = [];
      return blob;
    },
    close() {
      frames = [];
    },
  };
}
