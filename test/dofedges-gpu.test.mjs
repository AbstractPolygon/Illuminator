// The depth blur at the edge of an object (DOF_GATHER): an out-of-focus object in front spreads past its outline over what is behind it, as a lens shows it (half its
// color right at the edge, fading out over its blur radius on both sides), and a sharp subject keeps its outline over a blurred background, which does not take its
// color. Skipped where Playwright or its browser is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './helpers/playwright.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');

// The edge's profile along the middle row: x from the edge, and the share of the left side's color (the red channel; the right side is blue).
async function edgeProfiles(page, cases) {
  return page.evaluate(async (cases) => {
    const { GpuRenderer } = await import('/js/gpu/renderer.js');
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { antialias: false, depth: false, stencil: false, premultipliedAlpha: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
    const g = new GpuRenderer(gl);
    const W = 240;
    const H = 120;
    const E = 120;
    return cases.map(({ left, right, opt }) => {
      const src = g.texture(W, H, gl.RGBA32F);
      gl.bindTexture(gl.TEXTURE_2D, src);
      const rgba = new Float32Array(W * H * 4);
      const depth = new Float32Array(W * H);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          rgba.set(x < E ? [0.8, 0, 0, 1] : [0, 0, 0.8, 1], 4 * i);
          depth[i] = x < E ? left : right;
        }
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, rgba);
      g.setDepth(depth, W, H);
      g.depthRange = [Math.min(left, right), Math.max(left, right)];
      const out = g.depthOfField(src, W, H, { focus: 0, strength: 20, shape: 'circle', ...opt });
      const [r] = g.readChannels(out, W, H, 3);
      const row = H / 2;
      const at = (dx) => r[row * W + E + dx] / 0.8;
      const xs = [-30, -20, -15, -10, -5, -2, -1, 0, 1, 2, 5, 10, 15, 20, 30];
      return Object.fromEntries(xs.map((x) => [x, Math.round(at(x) * 1000) / 1000]));
    });
  }, cases);
}

test('the depth blur at an object edge', async (t) => {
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
    // left red, right blue; the left's blur radius and the right's (negative: in front of the focus), 20 pixels a unit of depth
    const [front, behind, small, layered] = await edgeProfiles(page, [
      { left: -1, right: 0, opt: {} },
      { left: 0, right: 1, opt: {} },
      { left: -0.1, right: 0, opt: {} },
      { left: 0.5, right: 1, opt: {} },
    ]);
    if (!front) return t.skip('no WebGL2 float targets');
    // A disc of radius r covers this share of a pixel d from the edge (the circle's segment past the edge): what a lens shows of an object's blur past its outline.
    const share = (d, r) => (d >= r ? 0 : (Math.acos(d / r) - (d / r) * Math.sqrt(1 - (d / r) ** 2)) / Math.PI);
    // The blurred object in front spreads past its outline over the sharp background, and the background shows past its blurred outline: half and half at the edge,
    // as the lens's segment says on both sides (the pixel centers are half a pixel from the edge).
    for (const x of [-10, -5, -2, -1]) assert.ok(Math.abs(front[x] - (1 - share(-x - 0.5, 20))) < 0.05, `object side ${x}: ${front[x]}`);
    for (const x of [0, 1, 2, 5, 10]) assert.ok(Math.abs(front[x] - share(x + 0.5, 20)) < 0.05, `background side ${x}: ${front[x]}`);
    assert.ok(front[20] < 0.01 && front[-20] > 0.98, 'and only within its blur');
    // the same for a small blur (2 pixels)
    for (const x of [-2, -1, 0, 1]) assert.ok(Math.abs(small[x] - (x < 0 ? 1 - share(-x - 0.5, 2) : share(x + 0.5, 2))) < 0.06, `small blur ${x}: ${small[x]}`);
    // A sharp subject keeps its outline, and the blurred background beside it does not take its color.
    assert.ok(Math.abs(behind[-1] - 1) < 1e-3);
    for (const x of [0, 1, 2, 5]) assert.ok(behind[x] < 0.05, `background beside a sharp subject ${x}: ${behind[x]}`);
    // An object behind the focus (radius 10) spreads over a farther background (radius 20) by its own blur.
    assert.ok(layered[0] > 0.3 && layered[0] < 0.6, `layered edge: ${layered[0]}`);
    assert.ok(layered[15] < 0.02, `layered, past the nearer blur: ${layered[15]}`);
  } finally {
    server.close();
    await browser.close();
  }
});
