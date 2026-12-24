// The engine's cost volume (core/enginedepth.js engineCostVolume), the largest step of the CPU path's engine depth, made by a few helper workers (js/costworker.js) that take
// bands of rows each. The pixels are independent, so the bands together are exactly the volume one worker makes. Each helper gets a copy of the nine views.
import { startHelpers, stopHelpers, tellAll, shareOut } from './workerpool.js';

// How many helpers: none for few cores or a small job, at most 3, fewer when copies of the views would take too much memory (256 MB in all).
export function costHelperCount(cores, pixels) {
  if (!(cores >= 3) || pixels < 20000) return 0;
  const perHelper = 9 * pixels * 3 * 4;
  return Math.max(0, Math.min(3, cores - 1, Math.floor((256 * 1024 * 1024) / Math.max(1, perHelper))));
}

// The volume for `views`, `labels` (layout ((y * w + x) * L + l)), or null if the helpers could not do it.
export async function pooledCostVolume(views, w, h, labels, count, onProgress = () => {}) {
  let workers = [];
  try {
    workers = startHelpers('./costworker.js', count);
    await tellAll(workers, { type: 'init', views, w, h, labels }, 'ready');
    const L = labels.length;
    const out = new Float32Array(w * h * L);
    // bands of about 8 rows: the helpers take the next one when they are done, so a slow band does not hold the rest up
    const band = Math.max(1, Math.min(16, Math.ceil(h / (count * 8))));
    const total = Math.ceil(h / band);
    let done = 0;
    await shareOut(workers, total, (wk, i) => wk.postMessage({ type: 'rows', y0: i * band, y1: Math.min(h, (i + 1) * band) }), (d) => {
      out.set(d.volume, d.y0 * w * L);
      onProgress(++done / total);
    });
    return out;
  } catch {
    return null;
  } finally {
    stopHelpers(workers);
  }
}
