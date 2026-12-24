// Helper workers (js/depthworker.js) that score the CPU path's trial depths side by side: each trial depth is an independent pass over the views, so they are shared out
// and the scores are the same as when one worker makes them one after the other. Each helper gets a copy of the views' detail images, so a few are used (see
// depthHelperCount), and they are shut down when the measurement is done. Any problem leaves the measurement to the caller.
import { startHelpers, stopHelpers, tellAll, shareOut } from './workerpool.js';

// How many helpers to use for `viewCount` views of `pixels` pixels: none for few cores, at most 3, and fewer when the copies would take too much memory (256 MB in all).
export function depthHelperCount(cores, viewCount, pixels) {
  if (!(cores >= 3) || viewCount < 5) return 0;
  const perHelper = (viewCount + 3) * pixels * 4; // the detail images, the level, the guide and the filter's working arrays
  return Math.max(0, Math.min(3, cores - 1, Math.floor((256 * 1024 * 1024) / Math.max(1, perHelper))));
}

// Starts `count` helpers. Returns { load(shared), run(alphas, onScore), close() } or null when they cannot be made.
export async function createDepthPool(count) {
  let workers;
  try {
    workers = startHelpers('./depthworker.js', count);
  } catch {
    return null;
  }
  return {
    // The picture the next scores are for (sent to every helper).
    async load(shared) {
      await tellAll(workers, { type: 'load', ...shared }, 'loaded');
    },
    // Scores the trial depths `ks` (indexes into `alphas`), calling onScore(k, score) as each is done.
    async run(alphas, ks, onScore) {
      await shareOut(workers, ks.length, (w, i) => w.postMessage({ type: 'score', k: ks[i], alpha: alphas[ks[i]] }), (d) => onScore(d.k, d.score));
    },
    close: () => stopHelpers(workers),
  };
}
