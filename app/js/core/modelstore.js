// Optional model files kept in the browser's cache (the desktop app's too): downloaded with progress, checked against their size and SHA-256, and kept
// under a key with the hash they were checked against, so a model replaced by a newer file is found out of date ('stale'). Used by the depth, upscaling,
// sharpening, fill and object models (core/depthmodels.js, core/upscalemodels.js, core/fillmodel.js, core/segmodel.js).

import { sha256Hex } from './hash.js';
import { tr } from '../i18n.js';

// The bytes at `url`, calling onProgress(0..1) as they come. `model`: { name, size } (the size stands in when the server does not say how big the file is).
export async function fetchBytes(url, model, onProgress = () => {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(tr('could_not_download_name_status', { name: model.name, status: res.status }));
  const total = +res.headers.get('content-length') || model.size || 0;
  const parts = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) onProgress(Math.min(1, got / total));
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return bytes;
}

// Whether `bytes` are the model's file ({ size, sha256 }).
export async function isModelFile(bytes, model) {
  return bytes.length === model.size && (await sha256Hex(bytes)) === model.sha256;
}

// The models kept in the cache named `cacheName`. Each is kept under a key (usually its address) with the SHA-256 it was checked against.
export function modelStore(cacheName) {
  async function open() {
    try {
      return typeof caches !== 'undefined' ? await caches.open(cacheName) : null;
    } catch {
      return null;
    }
  }
  const store = {
    open,
    // 'none' (not kept), 'ready', or 'stale' (a file with another hash is kept).
    async state(key, sha256) {
      const cache = await open();
      const hit = cache && (await cache.match(key));
      if (!hit) return 'none';
      return hit.headers.get('x-sha256') === sha256 ? 'ready' : 'stale';
    },
    async remove(key) {
      const cache = await open();
      if (cache) await cache.delete(key);
    },
    // The kept bytes when they are the file with `sha256` (any kept file when sha256 is null); null otherwise.
    async read(key, sha256) {
      const cache = await open();
      const hit = cache && (await cache.match(key));
      if (!hit || (sha256 != null && hit.headers.get('x-sha256') !== sha256)) return null;
      return new Uint8Array(await hit.arrayBuffer());
    },
    async keep(key, bytes, sha256, cache = null) {
      cache ||= await open();
      if (!cache) throw new Error(tr('this_browser_cannot_keep_downloaded_models'));
      await cache.put(key, new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'x-sha256': sha256 } }));
    },
    // Downloads `model` ({ name, size, sha256 }) from the first of `urls` that gives its file, and keeps it under `key`. Throws the last failure when none does;
    // nothing is kept then.
    async download(key, urls, model, onProgress = () => {}) {
      const cache = await open();
      if (!cache) throw new Error(tr('this_browser_cannot_keep_downloaded_models'));
      let failure = null;
      for (const url of urls) {
        try {
          const bytes = await fetchBytes(url, model, onProgress);
          if (!(await isModelFile(bytes, model))) throw new Error(tr('name_did_not_download_correctly_try', { name: model.name }));
          await store.keep(key, bytes, model.sha256, cache);
          return bytes;
        } catch (err) {
          failure = err;
        }
      }
      throw failure;
    },
  };
  return store;
}
