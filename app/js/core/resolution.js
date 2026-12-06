// Render Settings > Quality > Resolution: the picture's size against its usual one (0.1 to 2, a slider), and the standard sizes that set it.
//
// The worker says how a photo's size follows the Resolution (info.sizeRule: the size at 1 before rounding, and the largest Resolution the photo takes): a raw photo's picture is
// the sensor over the lens spacing times the Resolution, rounded up (core/render.js samplerExtent); a processed photo's is its picture reduced, never enlarged.

export const RESOLUTION_MIN = 0.1;
export const RESOLUTION_MAX = 2;

// The standard sizes, through the crop: a video size sets the picture's short side, a photo size its long side.
export const RESOLUTION_PRESETS = [
  { id: '720p', group: 'video', side: 'short', px: 720, name: () => '720p' },
  { id: '1080p', group: 'video', side: 'short', px: 1080, name: () => '1080p (Full HD)' },
  { id: '1440p', group: 'video', side: 'short', px: 1440, name: () => '1440p' },
  { id: '2160p', group: 'video', side: 'short', px: 2160, name: () => '4K (2160p)' },
  { id: 'social', group: 'photo', side: 'long', px: 1080, key: 'size_social_media' },
  { id: 'web', group: 'photo', side: 'long', px: 2048, key: 'size_web' },
  { id: 'print-4x6', group: 'photo', side: 'long', px: 1800, key: 'size_print_4x6' },
  { id: 'print-5x7', group: 'photo', side: 'long', px: 2100, key: 'size_print_5x7' },
  { id: 'print-8x10', group: 'photo', side: 'long', px: 3000, key: 'size_print_8x10' },
];

// The picture's size as made at Resolution `k`, or null when the photo does not say.
export function resolutionSize(info, k) {
  if (!info) return null;
  const listed = info.sizes && info.sizes[k];
  if (listed) return listed;
  const rule = info.sizeRule;
  if (!rule) return null;
  const s = Math.min(k, rule.max);
  if (rule.max <= 1 && s >= 1) return [Math.round(rule.base[0]), Math.round(rule.base[1])];
  return [Math.max(1, Math.ceil(rule.base[0] * s - 1e-6)), Math.max(1, Math.ceil(rule.base[1] * s - 1e-6))];
}

// The largest Resolution the photo takes.
export function resolutionMax(info) {
  return info && info.sizeRule ? info.sizeRule.max : info && info.processed ? 1 : RESOLUTION_MAX;
}

const sideOf = (size, side) => (side === 'short' ? Math.min(size[0], size[1]) : Math.max(size[0], size[1]));

// The Resolution that gives `preset` (its side, in pixels, as shown: `shown(w, h)` takes the size as made through the crop), or null when the photo is too small or too large for it.
export function presetResolution(info, preset, shown = (w, h) => [w, h]) {
  const at = (k) => {
    const made = resolutionSize(info, k);
    return made ? sideOf(shown(made[0], made[1]), preset.side) : 0;
  };
  const one = at(1);
  if (!one) return null;
  const max = resolutionMax(info);
  let k = preset.px / one;
  // (the sizes are rounded: a few steps bring the side to the pixel)
  for (let i = 0; i < 4; i++) {
    const s = at(k);
    if (s === preset.px || !s) break;
    k *= preset.px / s;
  }
  if (k < RESOLUTION_MIN - 1e-9 || k > max + 1e-9) return null;
  return Math.abs(at(k) - preset.px) <= 1 ? k : null;
}

// The standard size Resolution `k` gives, or null. `prefer`: the id chosen last, kept when it gives the same size as another (720p and Social media on a portrait crop).
export function presetAt(info, k, shown = (w, h) => [w, h], prefer = null) {
  const made = resolutionSize(info, k);
  if (!made) return null;
  const size = shown(made[0], made[1]);
  const fits = (p) => Math.abs(sideOf(size, p.side) - p.px) <= 1 && presetResolution(info, p, shown) !== null;
  const kept = prefer && RESOLUTION_PRESETS.find((p) => p.id === prefer);
  return (kept && fits(kept) ? kept : RESOLUTION_PRESETS.find(fits)) || null;
}
