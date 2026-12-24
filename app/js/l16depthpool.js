// Helper workers (js/l16depthworker.js) that make the depth steps of a Light L16 photo's depth side by side (core/l16depth.js measureDepthPooled): each step is
// an independent pass over the camera pictures, so they are shared out, and the depth is the same as when one worker makes them in turn. Each helper gets a
// copy of the reduced camera pictures (about 16 MB); they are shut down when the depth is done.
import { tr } from './i18n.js';
import { startHelpers, stopHelpers, shareOut } from './workerpool.js';

// How many helpers for this many processor cores: none with fewer than 3, otherwise one less than the cores, at most 6.
export function l16DepthHelperCount(cores) {
  return cores >= 3 ? Math.min(6, cores - 1) : 0;
}

// Starts `count` helpers. Returns { run(job, steps, onSlice), close() }, or null when they cannot be made.
export function createL16DepthPool(count) {
  if (!(count > 0) || typeof Worker === 'undefined') return null;
  let workers;
  try {
    workers = startHelpers('./l16depthworker.js', count);
  } catch {
    return null;
  }
  return {
    // Makes depth steps 0 .. steps - 1 of `job`, calling onSlice(zi, slice) as each comes back.
    run(job, steps, onSlice) {
      return shareOut(workers, steps, (w, zi) => w.postMessage({ type: 'step', zi }), (d) => onSlice(d.zi, d.slice), {
        first: { message: { type: 'load', job }, ready: 'loaded' },
        failText: () => tr('a_depth_helper_failed'),
      });
    },
    close: () => stopHelpers(workers),
  };
}
