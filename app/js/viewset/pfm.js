// Readers for the files that come with light field data sets beside their views: PFM pictures (the true disparity of the HCI and Konstanz 4D light field benchmark)
// and the HCI benchmark's parameters.cfg (its camera's settings and the disparity range).

// A PFM picture: { width, height, channels, data: Float32Array (width x height x channels, top row first) }, or null when the bytes are not one. "Pf" is one channel,
// "PF" three; the scale's sign gives the byte order (negative: little-endian); rows are stored bottom row first.
export function readPfm(bytes) {
  if (!bytes || bytes.length < 8 || bytes[0] !== 0x50 || (bytes[1] !== 0x66 && bytes[1] !== 0x46)) return null;
  const channels = bytes[1] === 0x46 ? 3 : 1;
  // (three lines of text: the kind, the size, the scale; each ends at a line break, or the size and scale may share whitespace)
  let at = 2;
  const words = [];
  while (words.length < 3 && at < Math.min(bytes.length, 256)) {
    while (at < bytes.length && /\s/.test(String.fromCharCode(bytes[at]))) at++;
    let w = '';
    while (at < bytes.length && !/\s/.test(String.fromCharCode(bytes[at]))) w += String.fromCharCode(bytes[at++]);
    if (w) words.push(w);
  }
  // (exactly one whitespace byte after the scale, then the data)
  at++;
  const [width, height, scale] = words.map(Number);
  if (!(width > 0 && height > 0 && Number.isFinite(scale) && scale !== 0)) return null;
  const n = width * height * channels;
  if (bytes.length - at < n * 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, n * 4);
  const little = scale < 0;
  const data = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * channels;
    const dst = y * width * channels;
    for (let i = 0; i < width * channels; i++) data[dst + i] = view.getFloat32((src + i) * 4, little);
  }
  return { width, height, channels, data };
}

// The HCI benchmark's parameters.cfg (an INI file): the numbers it holds, by section and key ({ meta: { disp_min: -1.5, ... }, ... }).
export function readIni(text) {
  const out = {};
  let section = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim();
    if (!line) continue;
    const s = /^\[(.+)\]$/.exec(line);
    if (s) {
      section = s[1].trim().toLowerCase();
      continue;
    }
    const kv = /^([^=]+)=(.*)$/.exec(line);
    if (!kv) continue;
    const value = kv[2].trim();
    (out[section] ||= {})[kv[1].trim().toLowerCase()] = value !== '' && Number.isFinite(+value) ? +value : value;
  }
  return out;
}

// What the app uses of the HCI settings: the disparity range (pixels per view step) and the number of views across and down, each null when the file does not say.
export function hciParams(text) {
  const ini = readIni(text);
  const meta = ini.meta || {};
  const ext = ini.extrinsics || {};
  const num = (v) => (Number.isFinite(v) ? v : null);
  return {
    dispMin: num(meta.disp_min),
    dispMax: num(meta.disp_max),
    camsX: num(ext.num_cams_x ?? meta.num_cams_x),
    camsY: num(ext.num_cams_y ?? meta.num_cams_y),
  };
}
