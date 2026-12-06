// Process > Color Mixer: the hue, saturation and luminance of eight color ranges, on linear RGB after the rest of the look (core/color.js applyLook; gpu/renderer.js
// mirrors it). Each range is centered on a hue; a pixel between two centers takes from both, with weights that add up to 1 and ease in and out (smoothstep), so the
// sliders blend into each other without edges. Grays and near-grays are left alone: the change fades in over the first 15% of saturation, where a hue means little.
//   hue: turns the color's hue, up to 30 degrees either way (keeping its luminance)
//   saturation: -100 takes the color out (gray), +100 doubles it
//   luminance: darkens or brightens the color, up to 1.25 stops either way

export const MIXER_COLORS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
// The hue (degrees, as in HSV) each range is centered on.
export const MIXER_CENTERS = [0, 30, 60, 120, 180, 240, 270, 300];
export const MIXER_HUE_DEGREES = 30;
export const MIXER_LUM_STOPS = 1.25;
// (the saturation below which a pixel is too gray for its hue to count, and is changed less)
export const MIXER_GRAY = 0.15;

// The mixer's settings ({ red: { hue, sat, lum }, ... }, each -1..1) as what applyMixer uses, or null when every slider is at 0.
export function mixerParams(mixer) {
  if (!mixer) return null;
  const hue = new Float64Array(8);
  const sat = new Float64Array(8);
  const lum = new Float64Array(8);
  let any = false;
  MIXER_COLORS.forEach((c, i) => {
    const m = mixer[c] || {};
    hue[i] = (+m.hue || 0) * MIXER_HUE_DEGREES;
    sat[i] = +m.sat || 0;
    lum[i] = (+m.lum || 0) * MIXER_LUM_STOPS;
    if (hue[i] || sat[i] || lum[i]) any = true;
  });
  return any ? { hue, sat, lum } : null;
}

// How much each range takes of the hue `h` (0..360): two neighboring ranges, adding up to 1. Into `out` (8 numbers).
export function mixerWeights(h, out = new Float64Array(8)) {
  out.fill(0);
  h = ((h % 360) + 360) % 360;
  let i = 7;
  while (i > 0 && h < MIXER_CENTERS[i]) i--;
  const j = (i + 1) % 8;
  const span = (j === 0 ? 360 : MIXER_CENTERS[j]) - MIXER_CENTERS[i];
  const t = (h - MIXER_CENTERS[i]) / span;
  const s = t * t * (3 - 2 * t);
  out[i] = 1 - s;
  out[j] = s;
  return out;
}

// RGB of hue `h` (degrees), saturation `s` and value `v` (HSV).
function fromHsv(h, s, v) {
  h = (((h % 360) + 360) % 360) / 60;
  const f = (n) => {
    const k = (n + h) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

function hueOf(r, g, b, mx, d) {
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

const W = new Float64Array(8);

// One linear RGB pixel through the mixer `m` (mixerParams): [r, g, b].
export function applyMixer(r, g, b, m) {
  const mx = Math.max(r, g, b);
  const d = mx - Math.min(r, g, b);
  if (!(d > 1e-6 && mx > 1e-6)) return [r, g, b];
  const s = d / mx;
  const h = hueOf(r, g, b, mx, d);
  const t = Math.min(1, s / MIXER_GRAY);
  const k = t * t * (3 - 2 * t);
  mixerWeights(h, W);
  let dh = 0;
  let ds = 0;
  let dl = 0;
  for (let i = 0; i < 8; i++) {
    if (!W[i]) continue;
    dh += W[i] * m.hue[i];
    ds += W[i] * m.sat[i];
    dl += W[i] * m.lum[i];
  }
  const l0 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (dh) {
    // the same saturation and value at the turned hue, brought back to the luminance it had
    [r, g, b] = fromHsv(h + dh * k, s, mx);
    const l1 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (l1 > 1e-9) {
      r *= l0 / l1;
      g *= l0 / l1;
      b *= l0 / l1;
    }
  }
  if (ds) {
    const f = Math.max(0, 1 + ds * k);
    r = l0 + (r - l0) * f;
    g = l0 + (g - l0) * f;
    b = l0 + (b - l0) * f;
  }
  if (dl) {
    const gain = Math.pow(2, dl * k);
    r *= gain;
    g *= gain;
    b *= gain;
  }
  return [r, g, b];
}
