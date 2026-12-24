// A few helper workers (js/viewworker.js) that render the CPU path's views side by side. Without a graphics card each of the 29 views takes the sensor's lenses a moment, so
// they are shared out: the same views, made the same way, in a third of the time or less. Each helper gets its own copy of the photo's data (about a sensor's worth), so a
// few are used, not all the computer's cores, and they are shut down when the views are done. Any problem (no nested workers, no memory) leaves the views to the caller.
import { startHelpers, stopHelpers, tellAll, shareOut } from './workerpool.js';

// How many helpers to use for a photo: none for a small job, at most 3, and fewer on a computer with few cores.
export function helperCount(cores, viewCount, rawBytes) {
  if (!(cores >= 3) || viewCount < 6) return 0;
  const byMemory = Math.floor((256 * 1024 * 1024) / Math.max(1, rawBytes * 2)); // about 2 raw copies' worth per helper (raw and sampler), 256 MB in all
  return Math.max(0, Math.min(3, cores - 1, byMemory));
}

// Renders `jobs` ({ u, v, scale? }, `scale` set for a 16 bit view) with `count` helpers. `photo`: { raw, cam, dev, sampler, centerMeans }. `onView(index, { rgb, trust })` is
// called as each is done; `stillWanted()` says whether to go on. Resolves when all are done, or with false if something failed or it was given up.
export async function renderViews(photo, jobs, count, { onView, stillWanted = () => true } = {}) {
  let workers = [];
  try {
    workers = startHelpers('./viewworker.js', count);
    await tellAll(workers, { type: 'init', ...photo }, 'ready');
    let done = 0;
    await shareOut(workers, jobs.length, (w, index) => w.postMessage({ type: 'view', index, ...jobs[index] }), (d) => {
      onView(d.index, d);
      done++;
    }, { stop: () => !stillWanted() });
    return done === jobs.length;
  } catch {
    return false;
  } finally {
    stopHelpers(workers);
  }
}
