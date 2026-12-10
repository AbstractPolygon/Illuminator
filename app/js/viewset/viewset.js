// Light fields stored as a set of pictures, one per viewpoint: the research data sets (the HCI and Konstanz 4D light field benchmark, Stanford's light field archive, MIT's
// and Disney's sets and the many others that keep a light field as a grid or a row of pictures named by their place). Such a set is imported as one photo: its views,
// the true disparity and the camera's settings that come with them, packed into one file (a tar beginning with a list of the views, "lightfield.json", saved as
// NAME.lfviews), which the worker opens (./viewsetopen.js; ./viewsetdepth.js measures the depth when the set has none).
//
// Views are found by their names, a rule per data set:
//   HCI       input_Cam000.png ... input_Cam080.png (9 x 9, row by row), with gt_disp_lowres.pfm (the true disparity) and parameters.cfg
//   Stanford  out_RR_CC_Y_X_.png (row, column, and the camera's place in millimeters)
//   grid      any NAME_RR_CC.png (or NAMEr3_c4.png), when the rows and columns found make a whole grid of at least 3 x 3
//   sequence  NAME001.png, NAME002.png, ...: only in a zip, or beside a .pfm or a parameters.cfg (a folder of a camera's photos is numbered too); a square number of
//             them is a square grid, any other a single row
import { readPfm, hciParams } from './pfm.js';
import { ordinaryPhotoId } from '../core/photoid.js';

export const VIEWSET_EXTENSION = 'lfviews';
export const VIEWSET_FILE = /\.lfviews$/i;
export const VIEWSET_FORMAT = 'illuminator-views';
const MANIFEST = 'lightfield.json';
export const VIEW_IMAGE = /\.(png|jpe?g|bmp|webp)$/i;
// The other files a set brings: its disparity and its settings (picked or dropped with the views, they go with them).
export const VIEWSET_COMPANION = /(\.pfm|^parameters\.cfg)$/i;
const MIN_VIEWS = 9;

const stemOf = (name) => name.replace(/\.[^.]+$/, '');
const extOf = (name) => (/\.([^.]+)$/.exec(name) || [, 'png'])[1].toLowerCase();

// A complete grid: every row from the first to the last and every column likewise, one view each. Returns [rows, cols, row0, col0] or null.
function wholeGrid(cells) {
  const rows = [...new Set(cells.map((c) => c.row))].sort((a, b) => a - b);
  const cols = [...new Set(cells.map((c) => c.col))].sort((a, b) => a - b);
  if (rows[rows.length - 1] - rows[0] + 1 !== rows.length || cols[cols.length - 1] - cols[0] + 1 !== cols.length) return null;
  if (cells.length !== rows.length * cols.length) return null;
  if (new Set(cells.map((c) => `${c.row},${c.col}`)).size !== cells.length) return null;
  return [rows.length, cols.length, rows[0], cols[0]];
}

// A run of numbered pictures as a grid: a square number of them a square, else a row (`across`: the views across, when known).
function sequenceGrid(list, across = null) {
  const n = list.length;
  const side = Math.round(Math.sqrt(n));
  const cols = across && n % across === 0 ? across : side * side === n ? side : n;
  return list.map((f, i) => ({ ...f, row: Math.floor(i / cols), col: i % cols }));
}

// The light field sets among one folder's files ([{ name, file }]): { sets: [{ label, kind, views: [{ name, file, row, col, x?, y? }], disparity, params }], used: Set of
// the files they take }. `loose`: numbered pictures count as a set without a .pfm or settings beside them (a zip, which holds one set). `folder`: the folder's name,
// a set's name when it has one.
export function findViewSets(files, { loose = false, folder = '' } = {}) {
  const pictures = files.filter((f) => VIEW_IMAGE.test(f.name) && !f.name.startsWith('.'));
  const pfms = files.filter((f) => /\.pfm$/i.test(f.name));
  const params = files.find((f) => /^parameters\.cfg$/i.test(f.name)) || null;
  // (the true disparity at the views' size first; the 4 times larger one, or a depth in meters, only when nothing else is there)
  const disparity = pfms.find((f) => /disp.*low/i.test(f.name)) || pfms.find((f) => /disp/i.test(f.name) && !/high/i.test(f.name)) || pfms.find((f) => /disp/i.test(f.name)) || null;
  const used = new Set();
  const sets = [];
  const take = (kind, views, label) => {
    const grid = wholeGrid(views);
    if (!grid || views.length < MIN_VIEWS) return false;
    const [, , row0, col0] = grid;
    views = views.map((v) => ({ ...v, row: v.row - row0, col: v.col - col0 })).sort((a, b) => a.row - b.row || a.col - b.col);
    for (const v of views) used.add(v.file);
    // (the disparity and the settings go with the first set found: a folder holds one data set)
    const first = !sets.length;
    if (first && disparity) used.add(disparity.file);
    if (first && params) used.add(params.file);
    sets.push({ label: folder || label, kind, views, disparity: first ? disparity : null, params: first ? params : null });
    return true;
  };
  const free = () => pictures.filter((f) => !used.has(f.file));

  // HCI: input_Cam000 ... (row by row)
  const hci = free().map((f) => ({ f, m: /^input_cam(\d+)$/i.exec(stemOf(f.name)) })).filter((x) => x.m).sort((a, b) => +a.m[1] - +b.m[1]);
  if (hci.length >= MIN_VIEWS && hci.every((x, i) => +x.m[1] === +hci[0].m[1] + i)) take('hci', sequenceGrid(hci.map((x) => ({ name: x.f.name, file: x.f.file }))), 'input_Cam');

  // Stanford: out_RR_CC_Y_X_
  const stanford = free().map((f) => ({ f, m: /^out_(\d+)_(\d+)_(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?)_?$/i.exec(stemOf(f.name)) })).filter((x) => x.m);
  if (stanford.length) take('stanford', stanford.map(({ f, m }) => ({ name: f.name, file: f.file, row: +m[1], col: +m[2], y: +m[3], x: +m[4] })), 'out');

  // NAME_RR_CC (or NAMEr3_c4), by name
  const byPrefix = new Map();
  for (const f of free()) {
    const m = /^(.*?)(?:r|row)?(\d{1,3})[_\-x ,](?:c|col)?(\d{1,3})$/i.exec(stemOf(f.name));
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (!byPrefix.has(key)) byPrefix.set(key, { label: m[1], cells: [] });
    byPrefix.get(key).cells.push({ name: f.name, file: f.file, row: +m[2], col: +m[3] });
  }
  for (const { label, cells } of byPrefix.values()) {
    const grid = wholeGrid(cells);
    if (grid && grid[1] >= 3) take('grid', cells, label.replace(/[_\-. ]+$/, '') || stemOf(cells[0].name));
  }

  // NAME001, NAME002, ...
  if (loose || disparity || params) {
    const runs = new Map();
    for (const f of free()) {
      const m = /^(.*?)(\d+)$/.exec(stemOf(f.name));
      if (!m) continue;
      const key = m[1].toLowerCase();
      if (!runs.has(key)) runs.set(key, { label: m[1], list: [] });
      runs.get(key).list.push({ name: f.name, file: f.file, n: +m[2] });
    }
    for (const { label, list } of runs.values()) {
      list.sort((a, b) => a.n - b.n);
      if (list.length < MIN_VIEWS || !list.every((x, i) => x.n === list[0].n + i)) continue;
      take('sequence', sequenceGrid(list.map(({ name, file }) => ({ name, file }))), label.replace(/[_\-. ]+$/, '') || stemOf(list[0].name));
    }
  }
  return { sets, used };
}

// ---------------------------------------------------------------- packing

const enc = new TextEncoder();

function tarHeader(name, size) {
  const h = new Uint8Array(512);
  const put = (at, s) => h.set(enc.encode(s), at);
  put(0, name.slice(0, 99));
  put(100, '0000644\0');
  put(108, '0000000\0');
  put(116, '0000000\0');
  put(124, `${size.toString(8).padStart(11, '0')}\0`);
  put(136, '00000000000\0');
  put(148, '        ');
  h[156] = 48;
  put(257, 'ustar\0');
  put(263, '00');
  let sum = 0;
  for (const b of h) sum += b;
  put(148, `${sum.toString(8).padStart(6, '0')}\0 `);
  return h;
}

// A file made of parts (Uint8Arrays and file-likes: a File or the desktop app's NativeFile, anything with size, slice(a, b).arrayBuffer() and arrayBuffer()), read only
// when asked: a Blob where every part is one (the browser keeps it as references), else an object with the same calls.
function joinedFile(name, parts) {
  if (typeof Blob !== 'undefined' && parts.every((p) => p instanceof Uint8Array || p instanceof Blob)) {
    return typeof File !== 'undefined' ? new File(parts, name) : Object.assign(new Blob(parts), { name });
  }
  const sizes = parts.map((p) => (p instanceof Uint8Array ? p.length : p.size));
  const size = sizes.reduce((a, b) => a + b, 0);
  const read = async (from, to) => {
    const out = new Uint8Array(Math.max(0, to - from));
    let at = 0;
    for (let i = 0; i < parts.length; i++) {
      const a = Math.max(from, at);
      const b = Math.min(to, at + sizes[i]);
      if (b > a) {
        const p = parts[i];
        const bytes = p instanceof Uint8Array ? p.subarray(a - at, b - at) : new Uint8Array(await p.slice(a - at, b - at).arrayBuffer());
        out.set(bytes, a - from);
      }
      at += sizes[i];
    }
    return out.buffer;
  };
  return {
    name,
    size,
    arrayBuffer: () => read(0, size),
    slice: (a = 0, b = size) => ({ arrayBuffer: () => read(Math.max(0, a), Math.min(size, b)) }),
  };
}

// One set as one file, NAME.lfviews: the list of its views first, then each view, its disparity and its settings, each under a short name of its own (the list keeps
// the names they had).
export function packViewSet(set) {
  const views = set.views.map((v, i) => ({ entry: `v${String(i).padStart(4, '0')}.${extOf(v.name)}`, name: v.name, row: v.row, col: v.col, ...(v.x !== undefined ? { x: v.x, y: v.y } : {}) }));
  const manifest = { format: VIEWSET_FORMAT, version: 1, kind: set.kind, name: set.label, rows: Math.max(...set.views.map((v) => v.row)) + 1, cols: Math.max(...set.views.map((v) => v.col)) + 1, views };
  const files = set.views.map((v, i) => ({ entry: views[i].entry, file: v.file }));
  if (set.disparity) {
    manifest.disparity = { entry: 'disparity.pfm', name: set.disparity.name };
    files.push({ entry: 'disparity.pfm', file: set.disparity.file });
  }
  if (set.params) {
    manifest.params = { entry: 'parameters.cfg', name: set.params.name };
    files.push({ entry: 'parameters.cfg', file: set.params.file });
  }
  const parts = [];
  const add = (entry, data, size) => {
    parts.push(tarHeader(entry, size), data);
    if (size % 512) parts.push(new Uint8Array(512 - (size % 512)));
  };
  const json = enc.encode(JSON.stringify(manifest));
  add(MANIFEST, json, json.length);
  for (const f of files) add(f.entry, f.file, f.file.size);
  parts.push(new Uint8Array(1024));
  const name = `${String(set.label || 'Light field').replace(/[\\/:*?"<>|]+/g, '_')}.${VIEWSET_EXTENSION}`;
  return joinedFile(name, parts);
}

// ---------------------------------------------------------------- reading

const dec = new TextDecoder();
const field = (bytes, from, to) => {
  const s = dec.decode(bytes.subarray(from, to));
  const nul = s.indexOf('\0');
  return nul < 0 ? s : s.slice(0, nul);
};

// True for a packed set (a tar whose first entry is its list of views).
export function isViewSet(bytes) {
  return !!bytes && bytes.length >= 1024 && field(bytes, 257, 262) === 'ustar' && field(bytes, 0, 100) === MANIFEST;
}

// The packed set's list and its entries' bytes: { manifest, entries: Map(name -> Uint8Array) }. Throws when it is not one.
export function readViewSet(bytes) {
  const entries = new Map();
  for (let at = 0; at + 512 <= bytes.length;) {
    const h = bytes.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const size = parseInt(field(h, 124, 136).trim() || '0', 8);
    if (!(size >= 0) || at + 512 + size > bytes.length) throw new Error('damaged light field views file');
    const type = String.fromCharCode(h[156] || 48);
    if (type === '0' || type === '7') entries.set(field(h, 0, 100), bytes.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  const list = entries.get(MANIFEST);
  const manifest = list ? JSON.parse(dec.decode(list)) : null;
  if (!manifest || manifest.format !== VIEWSET_FORMAT || !Array.isArray(manifest.views) || !manifest.views.length) throw new Error('not a light field views file');
  return { manifest, entries };
}

// The view nearest the middle of the grid (the photo's picture, and the one the depth is measured for): its index in `views`.
export function middleView(views) {
  const rows = Math.max(...views.map((v) => v.row));
  const cols = Math.max(...views.map((v) => v.col));
  let best = 0;
  let bestD = Infinity;
  views.forEach((v, i) => {
    const d = Math.hypot(v.row - rows / 2, v.col - cols / 2);
    if (d < bestD - 1e-9) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

// Which views to keep when the set is too large for memory: every `step`th row and column counted out from the middle view (the middle one always kept, and the grid's
// ends where the steps land on them), with the step the smallest that keeps at most `max` views.
export function thinViews(views, max) {
  if (views.length <= max) return views;
  const mid = views[middleView(views)];
  for (let step = 2; ; step++) {
    const kept = views.filter((v) => (v.row - mid.row) % step === 0 && (v.col - mid.col) % step === 0);
    if (kept.length <= max || step > 64) return kept;
  }
}

// The views' places as offsets from the middle view in grid steps ({ u, v } per view; u across, v down): the row and column, or for Stanford's sets the camera's
// measured place in units of its usual spacing (the gantry's steps are not all alike), turned so that u grows with the column and v with the row.
export function viewOffsets(views, mid) {
  const m = views[mid];
  const positioned = views.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y));
  if (!positioned) return views.map((v) => ({ u: v.col - m.col, v: v.row - m.row }));
  const spacing = (key, index) => {
    const steps = [];
    for (const a of views) {
      for (const b of views) {
        if (b[index] === a[index] + 1 && (index === 'col' ? b.row === a.row : b.col === a.col)) steps.push(b[key] - a[key]);
      }
    }
    steps.sort((p, q) => p - q);
    return steps.length ? steps[steps.length >> 1] : 0;
  };
  const sx = spacing('x', 'col');
  const sy = spacing('y', 'row');
  // (+ 0: no negative zero for the middle view)
  return views.map((v) => ({ u: (sx ? (v.x - m.x) / sx : v.col - m.col) + 0, v: (sy ? (v.y - m.y) / sy : v.row - m.row) + 0 }));
}

// The set's disparity and settings, read: { disparity: readPfm()'s result (one channel) or null, params: hciParams()'s or null }.
export function viewSetExtras(manifest, entries) {
  const pfm = manifest.disparity ? entries.get(manifest.disparity.entry) : null;
  let disparity = pfm ? readPfm(pfm) : null;
  if (disparity && disparity.channels !== 1) {
    const one = new Float32Array(disparity.width * disparity.height);
    for (let i = 0; i < one.length; i++) one[i] = disparity.data[i * disparity.channels];
    disparity = { ...disparity, channels: 1, data: one };
  }
  const cfg = manifest.params ? entries.get(manifest.params.entry) : null;
  return { disparity, params: cfg ? hciParams(dec.decode(cfg)) : null };
}

// What the library keeps of a packed set when it is added (as core/lfp.js readPhotoSummary): its id, and a thumbnail made from its middle view (null where the
// browser cannot read it).
const THUMB_SIZE = 320;
export async function readViewSetSummary(file, hash) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const photoId = ordinaryPhotoId(bytes, bytes.length, hash);
  let thumbnail = null;
  try {
    const { manifest, entries } = readViewSet(bytes);
    const middle = entries.get(manifest.views[middleView(manifest.views)].entry);
    if (middle && typeof OffscreenCanvas !== 'undefined') {
      const bmp = await createImageBitmap(new Blob([middle]), { imageOrientation: 'from-image' });
      const s = Math.min(1, THUMB_SIZE / Math.max(bmp.width, bmp.height));
      const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * s)), Math.max(1, Math.round(bmp.height * s)));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      thumbnail = { mime: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) };
    }
  } catch (err) {
    console.warn('No thumbnail for this light field', err);
  }
  return { photoId, thumbnail };
}
