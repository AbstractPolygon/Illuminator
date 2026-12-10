// Opening a light field kept as a set of views (./viewset.js, NAME.lfviews) in the worker: its views decoded (as many as memory allows), and the photo the camera
// controls drive: the view nearest the viewpoint, moved the rest of the way by the depth, with the blur drawn from the depth (core/processed.js, a set of perspective
// views with a depth). The depth is the set's own true disparity when it brings one, else measured from the views (./viewsetdepth.js).
import { readViewSet, viewSetExtras, middleView, thinViews, viewOffsets } from './viewset.js';
import { viewSetDepth } from './viewsetdepth.js';
import { ordinaryPhotoId } from '../core/photoid.js';
import { reducePicture } from '../core/processed.js';
import { memoryLimits } from '../core/memorybudget.js';
import { tr } from '../i18n.js';

// A view larger than this many pixels is made smaller (Disney's sets are 21 megapixels a view, a hundred views); and the views kept take at most this much memory.
const VIEW_PIXELS = 9e6;
const VIEWS_BUDGET = 640 * 2 ** 20;

// A view's picture (RGBA, the top row first), read by the browser (PNG, JPEG, BMP, WebP: ./viewset.js VIEW_IMAGE).
async function browserPicture(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image', colorSpaceConversion: 'default', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const img = g.getImageData(0, 0, c.width, c.height);
  return { width: img.width, height: img.height, data: new Uint8Array(img.data.buffer) };
}

async function decodeView(entries, view) {
  const bytes = entries.get(view.entry);
  if (!bytes) throw new Error(tr('the_view_name_is_missing', { name: view.name }));
  let picture = null;
  try {
    picture = await browserPicture(bytes);
  } catch (err) {
    console.warn(`The view ${view.name} could not be read`, err);
  }
  if (!picture) throw new Error(tr('the_view_name_could_not_be', { name: view.name }));
  return picture;
}

const fitTo = (p, w, h) => (p.width === w && p.height === h ? p : { width: w, height: h, data: reducePicture(p.data, p.width, p.height, w, h) });

// The photo a packed set makes (as core/decode.js returns one): the middle view as its picture, the views kept with their places, and what the set brings.
export async function decodeViewSet(bytes, onProgress, hash) {
  const { manifest, entries } = readViewSet(bytes);
  onProgress(tr('decoding_images'), 0);
  let views = manifest.views.map((v) => ({ ...v }));
  const offsets = viewOffsets(views, middleView(views));
  views.forEach((v, i) => Object.assign(v, offsets[i]));
  const first = await decodeView(entries, views[middleView(views)]);
  const k = Math.min(1, Math.sqrt(VIEW_PIXELS / (first.width * first.height)));
  const w = Math.max(1, Math.round(first.width * k));
  const h = Math.max(1, Math.round(first.height * k));
  const ram = memoryLimits().ram;
  const budget = Math.min(VIEWS_BUDGET, Number.isFinite(ram) ? ram / 4 : Infinity);
  const total = views.length;
  views = thinViews(views, Math.max(1, Math.floor(budget / (w * h * 4))));
  const mid = middleView(views);
  const kept = [];
  for (let i = 0; i < views.length; i++) {
    onProgress(tr('decoding_images'), i / views.length);
    const picture = i === mid ? first : await decodeView(entries, views[i]);
    // (a view of another size than the middle one is left out: the set's views are all alike)
    if (Math.abs(picture.width / picture.height - first.width / first.height) > 0.01) continue;
    kept.push({ picture: fitTo(picture, w, h), u: views[i].u, v: views[i].v, middle: i === mid });
  }
  const ref = kept.findIndex((v) => v.middle);
  const { disparity, params } = viewSetExtras(manifest, entries);
  // (the disparity is in pixels of the views' size: smaller views move less)
  const scaled = disparity && k < 1 ? { ...disparity, data: disparity.data.map((x) => x * k) } : disparity;
  const range = params && params.dispMin !== null && params.dispMax !== null ? [params.dispMin * k, params.dispMax * k] : null;
  const photo = { picture: kept[ref].picture, camera: null, kind: 'views', views: kept, ref, disparity: scaled, range, total, name: manifest.name || null };
  return { metadata: null, privateMetadata: null, geometryRef: null, stacks: [], frameDepth: null, photoId: ordinaryPhotoId(bytes, bytes.length, hash), thumbnails: [], recipe: null, readSection: async () => null, rayWarpBytes: null, geometryBytes: null, cam: null, raw: null, photo };
}

// The photo a set of views makes (worker.js buildProcessed): `deps`, the worker's parts it uses.
export function buildViewSetProcessed(lf, onProgress, { ProcessedPicture, halvePicture, post, APERTURE_RADIUS }) {
  const p = lf.photo;
  if (p.total > p.views.length && !p.told) {
    p.told = true;
    post({ type: 'notice', message: tr('this_light_field_has_total_views', { total: p.total, kept: p.views.length }) });
  }
  // The depth, once: the set's own or measured; the views' places turned to match the way the set's rows and columns run.
  if (p.depth === undefined) {
    try {
      const d = viewSetDepth(p.views, p.ref, { disparity: p.disparity, range: p.range, onProgress: (x) => onProgress(tr('measuring_depth'), x) });
      for (const v of p.views) {
        if (d.flipV) v.v = -v.v;
        if (d.flip) {
          v.u = -v.u;
          v.v = -v.v;
        }
      }
      p.depth = { width: d.width, height: d.height, lambda: d.lambda };
    } catch (e) {
      console.warn('The depth of this light field could not be measured', e);
      p.depth = null;
    }
  }
  // (the view farthest from the middle one at the edge of the aperture: a point at lambda moves lambda pixels per step, so `step` of aperture is one grid step)
  const extent = Math.max(1, ...p.views.map((v) => Math.hypot(v.u, v.v)));
  const step = APERTURE_RADIUS / extent;
  const order = [p.ref, ...p.views.map((_, i) => i).filter((i) => i !== p.ref)];
  let pictures = order.map((i) => p.views[i].picture);
  let lambda = p.depth ? p.depth.lambda : null;
  const levels = [];
  for (let n = 0; n < 3; n++) {
    const images = pictures.map((pic, j) => ({ width: pic.width, height: pic.height, data: pic.data, u: p.views[order[j]].u * step, v: p.views[order[j]].v * step }));
    levels.push(new ProcessedPicture({ kind: 'perspective', source: 'views', images, depth: p.depth ? { width: p.depth.width, height: p.depth.height, lambda } : null, pitchRatio: { x: step, y: step } }));
    if (pictures[0].width < 1200) break;
    // (the smaller copies for the quick views: every view while that is little, else the middle one alone, moved by the depth)
    const bytes = pictures.length * pictures[0].width * pictures[0].height;
    pictures = (bytes <= 160 * 2 ** 20 ? pictures : pictures.slice(0, 1)).map((pic) => halvePicture(pic));
    if (lambda) lambda = lambda.map((x) => x / 2);
  }
  levels[0].levels = levels;
  return levels[0];
}
