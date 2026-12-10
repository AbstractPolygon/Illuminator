// A zoomed video frame enlarged by an upscaling model (core/videozoom.js, ui/export.js modelFrame): the part of the frame the video shows, and where its enlarged copy goes,
// must put every frame pixel where the plain path (geometry, scale, cut, video size) puts it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { geometry } from '../app/js/core/geometry.js';
import { frameEnlargement, shownPart, partTransform } from '../app/js/core/videozoom.js';

const apply = (t, x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];

for (const [name, opts] of [
  ['zoomed in', { zoom: 2.5, shift: [0.1, -0.05] }],
  ['zoomed, turned and straightened', { zoom: 1.8, orientation: 6, angle: 4, shift: [0.05, 0.02] }],
  ['zoomed and cropped', { zoom: 2, crop: { x: 0.1, y: 0.2, w: 0.6, h: 0.5 } }],
]) {
  test(`the enlarged part lands where the plain path draws it: ${name}`, () => {
    const imgW = 1200;
    const imgH = 800;
    const g = geometry(imgW, imgH, opts);
    const m = g.matrix;
    const k = 1;
    const cut = { x: 30, y: 10, w: g.width - 60, h: g.height - 20 };
    const W = 1920;
    const H = Math.round((1920 * cut.h) / cut.w);
    const plain = (x, y) => {
      const [nx, ny] = apply(m, x, y);
      return [((k * nx - cut.x) * W) / cut.w, ((k * ny - cut.y) * H) / cut.h];
    };
    assert.ok(frameEnlargement(m, k, cut, W, H) > 1.05, 'the video enlarges this frame');
    const part = shownPart(m, k, cut, W, H, imgW, imgH);
    assert.ok(part);
    // the part holds every frame pixel that lands in the video
    for (let y = 0; y < imgH; y += 7) {
      for (let x = 0; x < imgW; x += 7) {
        const [vx, vy] = plain(x, y);
        if (vx < 0 || vy < 0 || vx > W || vy > H) continue;
        assert.ok(x >= part.x0 && y >= part.y0 && x <= part.x0 + part.w && y <= part.y0 + part.h, `pixel ${x},${y} is in the part`);
      }
    }
    // and its copy enlarged 4 times, drawn with the transform, puts each pixel where the plain path does
    const s = 4;
    const t = partTransform(m, k, cut, W, H, part, s);
    for (const [qx, qy] of [[0, 0], [17, 33], [s * part.w - 1, s * part.h - 1], [s * part.w * 0.5, s * part.h * 0.25]]) {
      const [ax, ay] = apply(t, qx, qy);
      const [bx, by] = plain(part.x0 + qx / s, part.y0 + qy / s);
      assert.ok(Math.abs(ax - bx) < 1e-6 && Math.abs(ay - by) < 1e-6, `${qx},${qy}: ${ax},${ay} vs ${bx},${by}`);
    }
  });
}

test('a frame the video does not enlarge needs no model', () => {
  const g = geometry(3840, 2160, {});
  const cut = { x: 0, y: 0, w: g.width, h: g.height };
  assert.ok(frameEnlargement(g.matrix, 1, cut, 1920, 1080) < 1);
  assert.ok(frameEnlargement(geometry(3840, 2160, { zoom: 3 }).matrix, 1, cut, 1920, 1080) > 1.05);
});
