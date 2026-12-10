// Light fields kept as sets of views (app/js/viewset/: viewset.js, viewsetdepth.js, pfm.js): the data sets' names, a set packed into one file and read back, the
// disparity and settings files, zips of views, and the depth, which must come out the same whichever way a set's rows and columns run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findViewSets, packViewSet, isViewSet, readViewSet, viewSetExtras, middleView, thinViews, viewOffsets } from '../app/js/viewset/viewset.js';
import { readPfm, hciParams } from '../app/js/viewset/pfm.js';
import { viewSetDepth } from '../app/js/viewset/viewsetdepth.js';
import { readZip } from '../app/js/library/archive.js';
import { groupPhotos } from '../app/js/library/scan.js';
import { EXTRA } from '../app/js/extra.js';

const fileOf = (name, text = name) => new File([new TextEncoder().encode(text)], name);
const named = (names) => names.map((name) => ({ name, file: fileOf(name) }));
const pad = (n, w = 2) => String(n).padStart(w, '0');

test('the HCI benchmark: input_Cam000..080 as a 9 x 9 grid, with its disparity and settings', () => {
  const names = Array.from({ length: 81 }, (_, i) => `input_Cam${pad(i, 3)}.png`);
  const { sets, used } = findViewSets(named([...names, 'gt_disp_highres.pfm', 'gt_disp_lowres.pfm', 'gt_depth_lowres.pfm', 'parameters.cfg', 'stratified.txt']), { folder: 'boxes' });
  assert.equal(sets.length, 1);
  const [set] = sets;
  assert.equal(set.kind, 'hci');
  assert.equal(set.label, 'boxes');
  assert.equal(set.views.length, 81);
  assert.deepEqual([set.views[10].row, set.views[10].col], [1, 1]);
  assert.equal(set.disparity.name, 'gt_disp_lowres.pfm');
  assert.equal(set.params.name, 'parameters.cfg');
  assert.equal(used.size, 83);
});

test("Stanford's archive: out_RR_CC_Y_X_ with the cameras' places", () => {
  const names = [];
  for (let r = 0; r < 17; r++) for (let c = 0; c < 17; c++) names.push(`out_${pad(r)}_${pad(c)}_${(-800 + r * 100.5).toFixed(6)}_${(1000 - c * 120.2).toFixed(6)}_.png`);
  const { sets } = findViewSets(named(names));
  assert.equal(sets.length, 1);
  assert.equal(sets[0].kind, 'stanford');
  assert.equal(sets[0].views.length, 289);
  // (the places, in steps of their usual spacing from the middle view; u grows with the column, v with the row)
  const views = sets[0].views;
  const off = viewOffsets(views, middleView(views));
  const at = (r, c) => off[views.findIndex((v) => v.row === r && v.col === c)];
  assert.deepEqual(at(8, 8), { u: 0, v: 0 });
  assert.ok(Math.abs(at(8, 9).u - 1) < 1e-9 && Math.abs(at(9, 8).v - 1) < 1e-9);
  assert.ok(Math.abs(at(0, 16).u - 8) < 1e-9 && Math.abs(at(0, 16).v + 8) < 1e-9);
});

test('a grid by row and column names; a camera folder of numbered photos is not a light field', () => {
  const grid = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 7; c++) grid.push(`lf_${r}_${c}.jpg`);
  const found = findViewSets(named(grid));
  assert.equal(found.sets.length, 1);
  assert.equal(found.sets[0].kind, 'grid');
  assert.equal(found.sets[0].label, 'lf');
  assert.equal(found.sets[0].views.length, 35);
  // (a gap in the grid: no set)
  assert.equal(findViewSets(named(grid.slice(1))).sets.length, 0);
  const camera = Array.from({ length: 81 }, (_, i) => `IMG_${pad(i + 1, 4)}.JPG`);
  assert.equal(findViewSets(named(camera)).sets.length, 0);
  // (a date and time in the names is no grid)
  assert.equal(findViewSets(named(Array.from({ length: 12 }, (_, i) => `IMG_20240101_1200${pad(i)}.jpg`))).sets.length, 0);
  // (numbered pictures beside a disparity, or in a zip, are: a square number is a square grid, any other one row)
  const seq = findViewSets(named([...camera, 'disparity.pfm']));
  assert.equal(seq.sets.length, 1);
  assert.equal(Math.max(...seq.sets[0].views.map((v) => v.row)), 8);
  const row = findViewSets(named(Array.from({ length: 100 }, (_, i) => `${pad(i, 4)}.jpg`).slice(0, 51)), { loose: true });
  assert.equal(row.sets.length, 1);
  assert.equal(Math.max(...row.sets[0].views.map((v) => v.row)), 0);
});

test('the library takes a picked set as one photo; another picture is a photo where the app opens pictures', () => {
  const names = Array.from({ length: 81 }, (_, i) => `input_Cam${pad(i, 3)}.png`);
  const entries = [...names, 'gt_disp_lowres.pfm', 'parameters.cfg', 'holiday.jpg'].map((n) => ({ path: `sets/boxes/${n}`, file: fileOf(n) }));
  const photos = groupPhotos(entries);
  assert.deepEqual(photos.map((p) => p.name).sort(), EXTRA ? ['boxes.lfviews', 'holiday.jpg'] : ['boxes.lfviews']);
});

test('a set packed into one file reads back with its views, disparity and settings', async () => {
  const names = Array.from({ length: 9 }, (_, i) => `input_Cam${pad(i, 3)}.png`);
  const pfm = new Uint8Array([...new TextEncoder().encode('Pf\n2 1\n-1.0\n'), ...new Uint8Array(new Float32Array([1.5, -0.5]).buffer)]);
  const cfg = '[meta]\ndisp_min = -1.5\ndisp_max = 2.25\n[extrinsics]\nnum_cams_x = 3\nnum_cams_y = 3\n';
  const files = [...named(names), { name: 'gt_disp_lowres.pfm', file: new File([pfm], 'gt_disp_lowres.pfm') }, { name: 'parameters.cfg', file: fileOf('parameters.cfg', cfg) }];
  const { sets } = findViewSets(files, { folder: 'tiny' });
  const packed = packViewSet(sets[0]);
  assert.equal(packed.name, 'tiny.lfviews');
  const bytes = new Uint8Array(await packed.arrayBuffer());
  assert.ok(isViewSet(bytes));
  const { manifest, entries } = readViewSet(bytes);
  assert.equal(manifest.views.length, 9);
  assert.deepEqual([manifest.rows, manifest.cols], [3, 3]);
  assert.equal(new TextDecoder().decode(entries.get(manifest.views[4].entry)), 'input_Cam004.png');
  const { disparity, params } = viewSetExtras(manifest, entries);
  assert.deepEqual([...disparity.data], [1.5, -0.5]);
  assert.deepEqual(params, { dispMin: -1.5, dispMax: 2.25, camsX: 3, camsY: 3 });
  assert.equal(middleView(manifest.views), 4);
  // (the same bytes from parts that are not Blobs, as the desktop app's files are)
  const like = (f) => ({ name: f.name, size: f.size, slice: (a, b) => f.slice(a, b), arrayBuffer: () => f.arrayBuffer() });
  const again = packViewSet({ ...sets[0], views: sets[0].views.map((v) => ({ ...v, file: like(v.file) })), disparity: { ...sets[0].disparity, file: like(sets[0].disparity.file) }, params: { ...sets[0].params, file: like(sets[0].params.file) } });
  assert.ok(!(again instanceof Blob));
  assert.deepEqual(new Uint8Array(await again.arrayBuffer()), bytes);
  assert.deepEqual(new Uint8Array(await again.slice(500, 2000).arrayBuffer()), bytes.slice(500, 2000));
});

test('PFM: one and three channels, either byte order, bottom row first', () => {
  const head = (kind, w, h, scale) => new TextEncoder().encode(`${kind}\n${w} ${h}\n${scale}\n`);
  const le = new Uint8Array(new Float32Array([1, 2, 3, 4, 5, 6]).buffer);
  const one = readPfm(new Uint8Array([...head('Pf', 3, 2, -1), ...le]));
  assert.deepEqual([one.width, one.height, one.channels], [3, 2, 1]);
  assert.deepEqual([...one.data], [4, 5, 6, 1, 2, 3]);
  const be = new Uint8Array(8);
  new DataView(be.buffer).setFloat32(0, 7.5, false);
  new DataView(be.buffer).setFloat32(4, -2, false);
  assert.deepEqual([...readPfm(new Uint8Array([...head('Pf', 2, 1, 1), ...be])).data], [7.5, -2]);
  assert.equal(readPfm(new Uint8Array([...head('PF', 1, 1, -1), ...le.slice(0, 12)])).channels, 3);
  assert.equal(readPfm(new TextEncoder().encode('P6\n1 1\n255\n')), null);
  assert.deepEqual(hciParams('[meta]\n'), { dispMin: null, dispMax: null, camsX: null, camsY: null });
});

test('too many views for memory: every other row and column from the middle one', () => {
  const views = [];
  for (let r = 0; r < 17; r++) for (let c = 0; c < 17; c++) views.push({ row: r, col: c });
  const kept = thinViews(views, 100);
  assert.equal(kept.length, 81);
  assert.ok(kept.some((v) => v.row === 8 && v.col === 8));
  assert.ok(kept.every((v) => v.row % 2 === 0 && v.col % 2 === 0));
  assert.equal(thinViews(views, 1000).length, 289);
});

// A small light field: a textured background at lambda -1 and a square in front at lambda +2 (a point at lambda shows at x - lambda * u), seen from 5 x 5 places.
// `cols`, `rows`: -1 when the set runs the other way.
function synthetic(cols = 1, rows = 1, n = 5) {
  // (the depth measure needs more than a postage stamp: at 120 x 90 its smoothing takes over)
  const W = 160;
  const H = 120;
  const tex = (x, y, seed) => {
    const s = Math.sin(Math.floor(x / 2) * 12.9898 + Math.floor(y / 2) * 78.233 + seed) * 43758.5453;
    return s - Math.floor(s);
  };
  const view = (u, v) => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const fx = x + 2 * u;
        const fy = y + 2 * v;
        const val = fx >= 55 && fx < 105 && fy >= 35 && fy < 85 ? 0.2 + 0.6 * tex(fx, fy, 7) : 0.1 + 0.8 * tex(x - u + 100, y - v + 100, 3);
        data.fill(val * 255, 4 * (y * W + x), 4 * (y * W + x) + 3);
        data[4 * (y * W + x) + 3] = 255;
      }
    }
    return { width: W, height: H, data };
  };
  const c = (n - 1) / 2;
  const views = [];
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) views.push({ picture: view(cols * (k - c), rows * (r - c)), u: k - c, v: r - c });
  return { views, ref: Math.floor(views.length / 2), W, H };
}

test('the depth measured from the views: nearer is larger, whichever way the rows and columns run', () => {
  for (const [cols, rows] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const { views, ref, W, H } = synthetic(cols, rows);
    const d = viewSetDepth(views, ref);
    const at = (x, y) => d.lambda[Math.round((y * d.height) / H) * d.width + Math.round((x * d.width) / W)];
    assert.ok(Math.abs(at(80, 60) - 2) < 0.2, `front ${cols},${rows}: ${at(80, 60)}`);
    assert.ok(Math.abs(at(15, 15) + 1) < 0.2, `back ${cols},${rows}: ${at(15, 15)}`);
    // (the views' places turned to match: across when the columns run back, down when the rows do)
    assert.equal(d.flip, cols < 0, `flip ${cols},${rows}`);
    assert.equal(d.flipV, cols !== rows, `flipV ${cols},${rows}`);
  }
});

test("the set's own disparity is used with whichever sign it has", () => {
  const { views, ref, W, H } = synthetic(-1, 1);
  const truth = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) truth[y * W + x] = x >= 55 && x < 105 && y >= 35 && y < 85 ? 2 : -1;
  for (const sign of [1, -1]) {
    const d = viewSetDepth(views, ref, { disparity: { width: W, height: H, data: truth.map((x) => sign * x) } });
    assert.ok(Math.abs(d.lambda[60 * W + 80] - 2) < 1e-6 && Math.abs(d.lambda[10 * W + 10] + 1) < 1e-6);
    assert.equal(d.flip, true);
  }
});

test('zips: deflated entries are read', async () => {
  // (a zip of one deflated entry, made by hand: "hello hello hello" deflated raw)
  const data = new TextEncoder().encode('hello hello hello hello');
  const packed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const name = new TextEncoder().encode('a/b.txt');
  const local = new Uint8Array(30 + name.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(8, 8, true);
  lv.setUint32(18, packed.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, name.length, true);
  local.set(name, 30);
  const cd = new Uint8Array(46 + name.length);
  const cv = new DataView(cd.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(20, packed.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, name.length, true);
  cv.setUint32(42, 0, true);
  cd.set(name, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, cd.length, true);
  ev.setUint32(16, local.length + packed.length, true);
  const zip = new Blob([local, packed, cd, end]);
  const entries = await readZip(zip);
  const f = entries.get('a/b.txt');
  assert.equal(f.size, data.length);
  assert.equal(new TextDecoder().decode(await f.arrayBuffer()), 'hello hello hello hello');
  assert.equal(new TextDecoder().decode(await f.slice(6, 11).arrayBuffer()), 'hello');
});

test('the photo a set makes: each view at its own place, the others moved by the depth, nearer up front', async () => {
  const { buildViewSetProcessed } = await import('../app/js/viewset/viewsetopen.js');
  const { ProcessedPicture, APERTURE_RADIUS } = await import('../app/js/core/processed.js');
  // (a set whose columns run from the right: the photo turns it so the viewpoint moves the way it is dragged)
  const { views, ref, W, H } = synthetic(-1, 1);
  const lf = { photo: { picture: views[ref].picture, views: views.map((v) => ({ ...v })), ref, disparity: null, range: null, total: views.length } };
  const pp = buildViewSetProcessed(lf, () => {}, { ProcessedPicture, halvePicture: null, post: () => {}, APERTURE_RADIUS });
  assert.equal(pp.kind, 'perspective');
  assert.equal(pp.images.length, 25);
  assert.ok(pp.canDrag && pp.hasDepth);
  // (the farthest views at the edge of the aperture)
  assert.ok(Math.abs(Math.max(...pp.images.map((i) => Math.hypot(i.u, i.v))) - APERTURE_RADIUS) < 1e-9);
  const lin = (b) => (b / 255 <= 0.04045 ? b / 255 / 12.92 : ((b / 255 + 0.055) / 1.055) ** 2.4);
  const diff = (rgb, picture) => {
    let s = 0;
    for (let i = 0; i < W * H; i++) s += Math.abs(rgb[3 * i + 1] - lin(picture.data[4 * i + 1]));
    return s / (W * H);
  };
  // a real view where it was taken
  for (const img of pp.images.slice(0, 5)) assert.ok(diff(pp.base(img.u, img.v, 0), img) < 1e-6);
  // between views: the picture a camera there would see (here, a view the photo is not given)
  const step = APERTURE_RADIUS / Math.hypot(2, 2);
  const left = pp.images.find((i) => Math.abs(i.u + step) < 1e-9 && Math.abs(i.v) < 1e-9);
  // (the view one step across, rendered from the middle one alone, matches the real one well away from the square's edges)
  const one = new ProcessedPicture({ kind: 'perspective', source: 'views', images: [pp.images[0]], depth: pp.depth, pitchRatio: { x: step, y: step } });
  assert.ok(diff(one.base(left.u, left.v, 0), left) < 0.03);
  // nearer up front: the square's depth is the larger, and focusing on it leaves it sharp while the background blurs
  assert.ok(pp.lambdaAt(80, 60) > pp.lambdaAt(10, 10) + 2.5);
  const sharp = pp.render({ alpha: pp.toAlpha(pp.lambdaAt(80, 60)), blur: 1 });
  const base = pp.base(0, 0, 0);
  const at = (rgb, x, y) => rgb[3 * (y * W + x) + 1];
  let inSquare = 0;
  let behind = 0;
  for (let y = 45; y < 75; y++) for (let x = 65; x < 95; x++) inSquare += Math.abs(at(sharp, x, y) - at(base, x, y));
  for (let y = 5; y < 30; y++) for (let x = 5; x < 35; x++) behind += Math.abs(at(sharp, x, y) - at(base, x, y));
  assert.ok(inSquare / 900 < 0.02 && behind / 750 > 0.05, `${inSquare / 900} ${behind / 750}`);
});
