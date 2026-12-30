// A mask's Replace on the graphics card (gpu/renderer.js LOCAL_SPATIAL with its mipmapped background estimate) puts what core/local.js applySpatial puts on the processor:
// a color, or the backdrop picture, with the old background taken out at a soft edge. Skipped where Playwright or its browser is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './helpers/playwright.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');

test('Replace agrees between the graphics card and the processor', async (t) => {
  const browser = await launchBrowser(t);
  if (!browser) return;
  const server = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    if (u === '/t.html') {
      r.writeHead(200, { 'content-type': 'text/html' });
      return r.end('<!doctype html><meta charset=utf8>');
    }
    fs.readFile(path.join(root, u), (e, d) => {
      r.writeHead(e ? 404 : 200, { 'content-type': 'text/javascript' });
      r.end(e ? undefined : d);
    });
  }).listen(0);
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(300000);
    await page.goto(`http://localhost:${server.address().port}/t.html`);
    const res = await page.evaluate(async () => {
      const { GpuRenderer } = await import('/js/gpu/renderer.js');
      const L = await import('/js/core/local.js');
      const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { antialias: false, depth: false, stencil: false, premultipliedAlpha: false });
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
      const g = new GpuRenderer(gl);
      const W = 160;
      const H = 100;
      const N = 128;
      // a red subject on the left, a green background, a soft edge between
      const rgb = new Float32Array(W * H * 3);
      const cover = new Uint8Array(N * N);
      const share = (u) => Math.min(1, Math.max(0, (u - 0.45) / 0.1));
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const a = share((x + 0.5) / W);
        rgb.set([0.8 * (1 - a) + 0.1 * a, 0.1 * (1 - a) + 0.7 * a, 0.1], 3 * (y * W + x));
      }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) cover[y * N + x] = Math.round(255 * (1 - share((x + 0.5) / N)));
      const backdrop = { w: 20, h: 20, data: new Float32Array(1200), serial: 'bd' };
      for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) backdrop.data.set([x / 19, 0.2, y / 19], 3 * (y * 20 + x));
      const out = { errors: [] };
      for (const picture of [false, true]) {
        L.clearSubjectBases();
        const m = { ...L.defaultMask('subject'), invert: true, bg: '#2040c0', bgPicture: picture, fx: { ...L.defaultMask('subject').fx, replace: 1 } };
        L.setSubjectBase(L.subjectSourceKey(m), { n: N, data: cover });
        const masks = L.resolveMasks([m]);
        const toScene = [0.9, 0.05, 0, 0, 1.1, 0, 0, 0.1, 0.8];
        const cpu = L.applySpatial(rgb, W, H, { masks, w: W, h: H, toScene, backdrop });
        const tex = g.localSpatial(g.uploadRGB(rgb, W, H), W, H, { ...L.packMasks(masks), toScene, backdrop });
        const [r, gg, b] = g.readChannels(tex, W, H, 3);
        out.errors.push(gl.getError());
        let worst = 0;
        let sum = 0;
        for (let i = 0; i < W * H; i++) {
          const d = Math.max(Math.abs(r[i] - cpu[3 * i]), Math.abs(gg[i] - cpu[3 * i + 1]), Math.abs(b[i] - cpu[3 * i + 2]));
          worst = Math.max(worst, d);
          sum += d;
        }
        out[picture ? 'picture' : 'color'] = { worst, mean: sum / (W * H), far: [r[50 * W + 150], gg[50 * W + 150], b[50 * W + 150]], cpuFar: Array.from(cpu.subarray(3 * (50 * W + 150), 3 * (50 * W + 150) + 3)) };
      }
      return out;
    });
    if (!res) return t.skip('No float render targets');
    assert.ok(res.errors.every((e) => e === 0), `GL errors ${res.errors}`);
    for (const k of ['color', 'picture']) {
      // (half floats and the mipmaps' own filter: close, not to the bit)
      assert.ok(res[k].mean < 0.01, `${k}: ${JSON.stringify(res[k])}`);
      assert.ok(res[k].worst < 0.08, `${k}: ${JSON.stringify(res[k])}`);
    }
  } finally {
    await browser.close();
    server.close();
  }
});
