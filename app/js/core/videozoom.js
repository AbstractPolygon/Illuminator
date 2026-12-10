// Where a video frame is enlarged (zoomed in by the animation, or smaller than the video): the part of the frame the video shows, and how that part, once enlarged by an
// upscaling model, is put into the video's frame (ui/export.js modelFrame).
//
// The plain path draws frame pixel p through the frame's geometry (matrix m: x' = m0 x + m2 y + m4, y' = m1 x + m3 y + m5), at scale k, cuts `cut` ({ x, y, w, h }) out of
// that and scales the cut to the video's W x H. The layout here gives the same mapping for the part, enlarged s times.

// How much the video enlarges the frame's pixels (above 1: enlarged).
export function frameEnlargement(m, k, cut, W, H) {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * k * Math.sqrt((W / cut.w) * (H / cut.h));
}

// The part of an imgW x imgH frame the video shows (with `margin` pixels around it, for the model's edges), as { x0, y0, w, h }; null when it is too small to enlarge.
export function shownPart(m, k, cut, W, H, imgW, imgH, margin = 8) {
  const kx = W / cut.w;
  const ky = H / cut.h;
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return null;
  const back = (vx, vy) => {
    const ux = (vx / kx + cut.x) / k - m[4];
    const uy = (vy / ky + cut.y) / k - m[5];
    return [(m[3] * ux - m[2] * uy) / det, (-m[1] * ux + m[0] * uy) / det];
  };
  const corners = [back(0, 0), back(W, 0), back(0, H), back(W, H)];
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[0]))) - margin);
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[1]))) - margin);
  const x1 = Math.min(imgW, Math.ceil(Math.max(...corners.map((p) => p[0]))) + margin);
  const y1 = Math.min(imgH, Math.ceil(Math.max(...corners.map((p) => p[1]))) + margin);
  return x1 - x0 >= 8 && y1 - y0 >= 8 ? { x0, y0, w: x1 - x0, h: y1 - y0 } : null;
}

// The canvas transform (a, b, c, d, e, f) that draws the part, enlarged s times (its pixel q is frame pixel part.x0 + q / s), where the plain path draws it in the video.
export function partTransform(m, k, cut, W, H, part, s) {
  const kx = W / cut.w;
  const ky = H / cut.h;
  return [
    (kx * k * m[0]) / s,
    (ky * k * m[1]) / s,
    (kx * k * m[2]) / s,
    (ky * k * m[3]) / s,
    kx * (k * (m[0] * part.x0 + m[2] * part.y0 + m[4]) - cut.x),
    ky * (k * (m[1] * part.x0 + m[3] * part.y0 + m[5]) - cut.y),
  ];
}
