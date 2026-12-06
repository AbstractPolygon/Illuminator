// Process > Color Mixer on the graphics card (gpu/renderer.js applyMixer) against the processor (core/mixer.js), in a headless browser. Skipped where Playwright or its browser is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './helpers/playwright.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');
const types = { '.js': 'text/javascript', '.html': 'text/html' };

test('the mixer on the graphics card matches the processor', async (t) => {
  const browser = await launchBrowser(t);
  if (!browser) return;
  const server = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    if (u === '/t.html') {
      r.writeHead(200, { 'content-type': 'text/html' });
      return r.end('<!doctype html><meta charset=utf8>');
    }
    fs.readFile(path.join(root, u), (e, d) => {
      r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(u)] || 'application/octet-stream' });
      r.end(e ? undefined : d);
    });
  }).listen(0);
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(240000);
    await page.goto(`http://localhost:${server.address().port}/t.html`);
    const res = await page.evaluate(async () => {
      const { GpuRenderer } = await import('/js/gpu/renderer.js');
      const { makeLook, applyLook } = await import('/js/core/color.js');
      const canvas = new OffscreenCanvas(1, 1);
      const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, premultipliedAlpha: false });
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
      const gpu = new GpuRenderer(gl);
      // every hue across, from gray (top) to full color (bottom)
      const w = 360;
      const h = 8;
      const rgba = new Float32Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const s = y / (h - 1);
          const hh = x / 60;
          const f = (n) => { const k = (n + hh) % 6; return 0.5 - 0.5 * s * Math.max(0, Math.min(k, 4 - k, 1)); };
          rgba.set([f(5), f(3), f(1), 1], (y * w + x) * 4);
        }
      }
      const src = gpu.texture(w, h, gl.RGBA32F);
      gl.bindTexture(gl.TEXTURE_2D, src);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, rgba);
      const mixer = { red: { hue: 0.8, sat: -0.5 }, yellow: { lum: -0.7 }, aqua: { hue: -1, sat: 0.6 }, blue: { lum: 0.9 }, magenta: { sat: -1 } };
      const look = makeLook({ saturation: 1, tone: {}, color: {}, mixer });
      const px16 = gpu.presentBits16(src, w, h, { matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], exposure: 1, look });
      const plain = gpu.presentBits16(src, w, h, { matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], exposure: 1, look: null });
      // back to linear (the output is sRGB): the plain picture is the input, and the mixed one the processor's result
      const lin = (v) => { v /= 65535; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      let worst = 0;
      let plainWorst = 0;
      let changed = 0;
      for (let i = 0; i < w * h; i++) {
        const p = [rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2]];
        for (let c = 0; c < 3; c++) plainWorst = Math.max(plainWorst, Math.abs(lin(plain[3 * i + c]) - p[c]));
        applyLook(p, look);
        for (let c = 0; c < 3; c++) {
          const v = Math.min(1, Math.max(0, p[c]));
          worst = Math.max(worst, Math.abs(lin(px16[3 * i + c]) - v));
          if (Math.abs(v - rgba[4 * i + c]) > 0.01) changed++;
        }
      }
      // gray row untouched
      let grayDiff = 0;
      for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) grayDiff = Math.max(grayDiff, Math.abs(px16[3 * x + c] - plain[3 * x + c]));
      return { worst, plainWorst, changed, grayDiff, err: gl.getError() };
    });
    if (!res) return t.skip('No float render targets');
    console.log(JSON.stringify(res));
    assert.equal(res.err, 0);
    assert.ok(res.grayDiff <= 257, `gray changed by ${res.grayDiff}`);
    assert.ok(res.changed > 500, `only ${res.changed} pixels changed`);
    assert.ok(res.plainWorst < 0.002, `the plain picture is not the input (${res.plainWorst})`);
    assert.ok(res.worst < 0.004, `the graphics card differs from the processor by ${res.worst}`);
  } finally {
    await browser.close();
    server.close();
  }
});
