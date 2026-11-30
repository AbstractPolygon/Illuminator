// 3D color lookup tables (.cube, as made by DaVinci Resolve, Premiere and
// most LUT packs). A LUT maps display (sRGB) colors to new ones and is the
// last step of the look; gpu/renderer.js mirrors sampleLut.
//
// lut: { title, size, min: [r, g, b], max: [r, g, b], data } where data
// holds size^3 RGB triples, red changing fastest, then green, then blue.
import { tr } from '../i18n.js';

export const MAX_LUT_SIZE = 65;

// Three finite numbers each, with the maximum above the minimum on every channel. A short DOMAIN_MAX ("DOMAIN_MAX 2 2") used to pass because only the entries present were
// checked, and sampleLut then divided by an undefined maximum and returned NaN.
function validDomain(min, max) {
  return Array.isArray(min) && Array.isArray(max) && min.length === 3 && max.length === 3 && min.every(Number.isFinite) && max.every(Number.isFinite) && max.every((v, i) => v > min[i]);
}

export function parseCube(text) {
  let title = '';
  let size = 0;
  let min = [0, 0, 0];
  let max = [1, 1, 1];
  const values = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [key, ...rest] = line.split(/\s+/);
    if (key === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '');
    else if (key === 'LUT_3D_SIZE') size = parseInt(rest[0], 10);
    else if (key === 'LUT_1D_SIZE') throw new Error(tr('only_3d_luts_are_supported_this'));
    else if (key === 'DOMAIN_MIN') min = rest.slice(0, 3).map(Number);
    else if (key === 'DOMAIN_MAX') max = rest.slice(0, 3).map(Number);
    else if (/^[-+.\d]/.test(key)) {
      const row = [key, ...rest].slice(0, 3).map(Number);
      if (row.length === 3 && row.every(Number.isFinite)) values.push(...row);
    }
  }
  if (!(size >= 2 && size <= MAX_LUT_SIZE)) throw new Error(tr('not_a_3d_lut_this_app', { value: size || tr('missing'), MAX_LUT_SIZE }));
  if (values.length !== size ** 3 * 3) throw new Error(tr('the_lut_should_have_value_entries', { value: size ** 3, value2: values.length / 3 }));
  if (!validDomain(min, max)) throw new Error(tr('the_lut_has_an_invalid_domain'));
  return { title, size, min, max, data: Float32Array.from(values) };
}

// The LUT's color for (r, g, b), trilinear between the nearest entries.
// `out` (length 3) receives it.
export function sampleLut(lut, r, g, b, out) {
  const { size, data, min, max } = lut;
  const n = size - 1;
  const at = (v, c) => {
    const t = Math.min(1, Math.max(0, (v - min[c]) / (max[c] - min[c]))) * n;
    const i = Math.min(n - 1, Math.floor(t));
    return [i, t - i];
  };
  const [ri, rf] = at(r, 0);
  const [gi, gf] = at(g, 1);
  const [bi, bf] = at(b, 2);
  for (let c = 0; c < 3; c++) {
    const v = (x, y, z) => data[3 * (x + size * (y + size * z)) + c];
    const c00 = v(ri, gi, bi) * (1 - rf) + v(ri + 1, gi, bi) * rf;
    const c10 = v(ri, gi + 1, bi) * (1 - rf) + v(ri + 1, gi + 1, bi) * rf;
    const c01 = v(ri, gi, bi + 1) * (1 - rf) + v(ri + 1, gi, bi + 1) * rf;
    const c11 = v(ri, gi + 1, bi + 1) * (1 - rf) + v(ri + 1, gi + 1, bi + 1) * rf;
    out[c] = (c00 * (1 - gf) + c10 * gf) * (1 - bf) + (c01 * (1 - gf) + c11 * gf) * bf;
  }
  return out;
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text) {
  const s = atob(text);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

// For the edits file: the entries as 16-bit steps between their lowest and
// highest value, in base64 (about a quarter of the .cube's size).
export function encodeLut(lut, name = '') {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of lut.data) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!(hi > lo)) hi = lo + 1;
  const q = new Uint16Array(lut.data.length);
  for (let i = 0; i < q.length; i++) q[i] = Math.round(((lut.data[i] - lo) / (hi - lo)) * 65535);
  return { name: name || lut.title || 'LUT', size: lut.size, min: lut.min, max: lut.max, lo, hi, data: toBase64(new Uint8Array(q.buffer)) };
}

// Returns the LUT, or null for anything unusable (not an object, bad base64, a size outside 2..MAX_LUT_SIZE, a wrong data length, non-finite lo/hi or domain, a NaN entry):
// the caller drops the saved data then, so decodeLut never throws for bad input.
export function decodeLut(saved) {
  if (!saved || typeof saved.data !== 'string' || !Number.isInteger(saved.size) || saved.size < 2 || saved.size > MAX_LUT_SIZE) return null;
  const { lo, hi } = saved;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const min = saved.min || [0, 0, 0];
  const max = saved.max || [1, 1, 1];
  if (!validDomain(min, max)) return null;
  let bytes;
  try {
    bytes = fromBase64(saved.data);
  } catch {
    return null;
  }
  const q = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
  if (q.length !== saved.size ** 3 * 3) return null;
  const data = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) data[i] = lo + (q[i] / 65535) * (hi - lo);
  if (!data.every(Number.isFinite)) return null;
  return { title: saved.name, size: saved.size, min, max, data };
}
