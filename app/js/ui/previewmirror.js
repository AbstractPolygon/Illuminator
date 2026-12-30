// A second rendering worker for quick previews.
//
// The engine runs on one thread, so while it renders something long (a full sensor picture, Detail recovery, a preview's frames) a newer quick preview, made while the time slider
// or playhead is dragged, waits for it. This keeps a second engine (worker) with the same photo and settings, only while Animation is enabled; quick previews go to it whenever the
// main engine is busy, and to the main engine otherwise (which has the depth and kept pictures already). It is a mirror: every request that changes what the worker holds (opening
// the photo, settings, the LUT, the backdrop, the subject model, calibrations, memory limits) is repeated on it, in order, and the main engine stays the one the page works with.
//
// It also renders the preview's frames of a raw photo when Animation > Preview > Resolution is below Full: the mirror is then set to that share of the Resolution (`setScale`),
// so the frames are made small instead of made at the full size and reduced. While it is scaled, quick previews of the live picture go to the main engine.
import { Engine } from '../engine.js';

// The requests that change what a worker holds.
const MIRRORED = new Set(['open', 'prepare', 'setCalibrations', 'memoryLimits', 'setGrid', 'settings', 'setLut', 'setBackdrop', 'setSubjectModel', 'measurePhotoDepth']);
// What keeps the main engine busy for a long time (a quick request is marked `quick` and does not count).
const HEAVY = new Set(['superRes', 'superResPreview', 'lytroEdof', 'refocusFrames', 'frames', 'open', 'prepare', 'depthMap', 'depthHistogram', 'measurePhotoDepth']);

export class PreviewMirror {
  constructor(primary, { onLog = () => {} } = {}) {
    this.primary = primary;
    this.log = onLog;
    this.engine = null;
    this.wanted = false;
    this.ready = false;
    this.queued = 0;
    this.chain = Promise.resolve();
    this.last = new Map(); // the latest arguments of each mirrored request, to repeat them on a fresh worker
    this.openBlob = null;
    this.openRest = null;
    this.generation = 0;
    this.scale = 1;
    const original = primary.request.bind(primary);
    primary.request = (type, args = {}, opts) => {
      if (MIRRORED.has(type)) this.observe(type, args);
      const promise = original(type, args, opts);
      if (type === 'open') promise.then(() => this.begin(), () => {});
      return promise;
    };
  }

  // Whether the mirror should exist (Animation enabled and a photo open).
  want(on) {
    this.wanted = !!on;
    if (!this.wanted) this.stop();
    else if (this.hasOpen && !this.engine) this.begin();
  }

  stop() {
    this.generation++;
    this.ready = false;
    this.opening = false;
    this.queued = 0;
    this.chain = Promise.resolve();
    const e = this.engine;
    this.engine = null;
    if (e && e.worker) {
      try { e.worker.terminate(); } catch { /* already gone */ }
      e.worker = null;
    }
  }

  // A mirrored request was made on the main engine: keep what is needed to repeat it, and repeat it now when the mirror runs.
  observe(type, args) {
    if (type === 'open') {
      this.stop();
      const { bytes, ...rest } = args;
      // (the bytes are transferred to the main worker: keep a copy as a Blob, which the browser stores economically)
      this.openBlob = bytes ? new Blob([bytes]) : null;
      this.openRest = { ...copy(rest) };
      this.hasOpen = !!bytes || !!args.synthetic;
      return;
    }
    const cloned = copy(args);
    this.last.set(type, cloned);
    if (this.engine) this.enqueue(type, this.scaled(type, cloned), this.generation);
  }

  // A mirrored request's arguments for the mirror: the settings at its share of the Resolution.
  scaled(type, args) {
    if (type !== 'settings' || this.scale === 1 || !args || !args.settings) return args;
    // (a floor, so the light field's sampler is never only a few pixels wide; the page reduces such frames further)
    return { ...args, settings: { ...args.settings, detail: Math.max(0.05, (+args.settings.detail || 1) * this.scale) } };
  }

  // Sets the mirror to `scale` of the Resolution (1: the same as the main engine). The settings are sent again when it changes.
  setScale(scale) {
    const k = scale > 0 && scale < 1 ? scale : 1;
    if (k === this.scale) return;
    this.scale = k;
    if (this.engine && this.last.has('settings')) this.enqueue('settings', this.scaled('settings', copy(this.last.get('settings'))), this.generation);
  }

  // The mirror for the preview's frames at `scale` of the Resolution, once it is in step (a promise; null when there is none or it is still opening the photo, and the
  // frames are made by the main engine).
  async framesEngine(scale) {
    this.setScale(scale);
    if (!this.engine || this.opening) return null;
    const generation = this.generation;
    await this.chain;
    return generation === this.generation && this.engine && this.ready && this.scale === scale ? this.engine : null;
  }

  // The scaled mirror when it is in step now (for one frame while the slider is dragged), else null.
  framesEngineNow(scale) {
    return this.engine && this.ready && this.scale < 1 && this.scale === scale ? this.engine : null;
  }

  // Stops the mirror's frames of a kind ('frames' or 'refocus').
  cancel(kind) {
    if (this.engine && this.engine.worker) this.engine.cancel(kind).catch(() => {});
  }

  // Whether the mirror is making frames.
  framesPending() {
    if (!this.engine) return false;
    for (const p of this.engine.pending.values()) if (p.type === 'frames' || p.type === 'refocusFrames') return true;
    return false;
  }

  // The open photo as the benchmark (core/benchmark.js) opens it again: its bytes, the open request's other arguments and the requests that set up a worker after
  // opening; null when no photo is open.
  photoCopy() {
    if (!this.hasOpen) return null;
    const blob = this.openBlob;
    const after = ['memoryLimits', 'setCalibrations', 'setLut', 'setBackdrop', 'setSubjectModel', 'setGrid', 'settings'].filter((t) => this.last.has(t)).map((t) => [t, copy(this.last.get(t))]);
    return { bytes: async () => (blob ? blob.arrayBuffer() : undefined), open: copy(this.openRest), after };
  }

  // Repeats a request on the mirror after the ones before it.
  enqueue(type, args, generation) {
    this.queued++;
    this.ready = false;
    this.chain = this.chain.then(async () => {
      if (generation !== this.generation || !this.engine) return;
      await this.engine.request(type, copy(args));
    }).catch((err) => {
      if (generation === this.generation) {
        this.log('Preview worker stopped', err);
        this.stop();
      }
    }).finally(() => {
      if (generation !== this.generation) return;
      this.queued--;
      if (this.queued === 0 && this.engine) this.ready = true;
    });
  }

  // Starts the mirror: a fresh worker that opens the photo and repeats the settings.
  async begin() {
    if (!this.wanted || !this.hasOpen) return;
    this.stop();
    const generation = this.generation;
    const e = new Engine();
    this.engine = e;
    this.opening = true;
    // (the open request needs the photo's bytes, read back from the Blob; requests that come meanwhile wait for it on the chain)
    this.queued = 1;
    this.chain = (async () => {
      try {
        const bytes = this.openBlob ? await this.openBlob.arrayBuffer() : undefined;
        if (generation !== this.generation) return;
        const info = await e.request('open', { ...copy(this.openRest), ...(bytes ? { bytes } : {}) }, { transfer: bytes ? [bytes] : [] });
        if (generation !== this.generation) return;
        if (info && info.hasRaw === false && !info.processed) throw new Error('no light field image');
        for (const type of ['memoryLimits', 'setCalibrations', 'setLut', 'setBackdrop', 'setSubjectModel', 'setGrid', 'settings']) {
          if (!this.last.has(type)) continue;
          if (generation !== this.generation) return;
          await e.request(type, this.scaled(type, copy(this.last.get(type))));
        }
        if (info && info.hasRaw) await e.request('prepare').catch(() => {});
      } catch (err) {
        if (generation === this.generation) {
          this.log('Preview worker stopped', err);
          this.stop();
        }
        return;
      }
      if (generation !== this.generation) return;
      this.opening = false;
      this.queued--;
      this.ready = this.queued === 0;
    })();
  }

  // Whether the main engine is working on something long.
  primaryBusy() {
    for (const p of this.primary.pending.values()) if (HEAVY.has(p.type) && !p.quick) return true;
    return false;
  }

  // The engine for a quick preview: the mirror when it is in step (at the main engine's Resolution) and the main engine is busy, else the main engine.
  quick() {
    return this.engine && this.ready && this.scale === 1 && this.primaryBusy() ? this.engine : this.primary;
  }
}

// A copy of a request's arguments (structured clone; what cannot be copied is passed as it is).
function copy(args) {
  if (args == null) return args;
  try {
    return structuredClone(args);
  } catch {
    return args;
  }
}
