// Render Settings > Quality > Resolution: the picture's size against its usual one (0.1 to 2, a slider), and the standard sizes that set it.
//
// The worker says how a photo's size follows the Resolution (info.sizeRule: the size at 1 before rounding, and the largest Resolution the photo takes): a raw photo's picture is
// the sensor over the lens spacing times the Resolution, rounded up (core/render.js samplerExtent); a processed photo's is its picture reduced, never enlarged.

export const RESOLUTION_MIN = 0.1;
export const RESOLUTION_MAX = 2;

// The standard sizes, through the crop: a photo size sets the picture's long side, a video size its short side.
export const RESOLUTION_PRESETS = [
  { id: 'social', group: 'photo', side: 'long', px: 1080, key: 'size_social_media' },
  { id: 'web', group: 'photo', side: 'long', px: 2048, key: 'size_web' },
  { id: 'print-4x6', group: 'photo', side: 'long', px: 1800, key: 'size_print_4x6' },
  { id: 'print-5x7', group: 'photo', side: 'long', px: 2100, key: 'size_print_5x7' },
  { id: 'print-8x10', group: 'photo', side: 'long', px: 3000, key: 'size_print_8x10' },
  { id: '720p', group: 'video', side: 'short', px: 720, name: () => '720p' },
  { id: '1080p', group: 'video', side: 'short', px: 1080, name: () => '1080p (Full HD)' },
  { id: '1440p', group: 'video', side: 'short', px: 1440, name: () => '1440p' },
  { id: '2160p', group: 'video', side: 'short', px: 2160, name: () => '4K (2160p)' },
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

const sideOf = (size, side) => (typeof side === 'function' ? side(size) : side === 'width' ? size[0] : side === 'height' ? size[1] : side === 'short' ? Math.min(size[0], size[1]) : Math.max(size[0], size[1]));

// The Resolution nearest a side of `px` pixels (`side`: width, height, short or long; as shown), held between the smallest and largest the photo takes; null when the photo does not say its size.
export function sizeResolution(info, side, px, shown = (w, h) => [w, h]) {
  const at = (k) => {
    const made = resolutionSize(info, k);
    return made ? sideOf(shown(made[0], made[1]), side) : 0;
  };
  const one = at(1);
  if (!one || !(px > 0)) return null;
  const max = resolutionMax(info);
  const clamp = (k) => Math.min(max, Math.max(RESOLUTION_MIN, k));
  let k = clamp(px / one);
  // (the sizes are rounded: a few steps bring the side to the pixel)
  for (let i = 0; i < 4; i++) {
    const s = at(k);
    if (s === px || !s) break;
    k = clamp(k * (px / s));
  }
  return k;
}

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

// Photo > Size: how much a saved photo is enlarged.
export const PHOTO_UPSCALES = [1, 1.5, 2, 3, 4];

// The Resolution and Photo > Size enlargement that give a side of `px` pixels: no enlarging when the Resolution reaches it, else the smallest
// enlargement that does (so the most is rendered); null when none does.
export function sizePlan(info, side, px, shown = (w, h) => [w, h], ups = PHOTO_UPSCALES) {
  for (const up of ups) {
    const k = sizeResolution(info, side, px / up, shown);
    if (k == null) return null;
    const made = resolutionSize(info, k);
    if (Math.abs(sideOf(shown(made[0], made[1]), side) * up - px) <= Math.max(1, up)) return { k, up };
  }
  return null;
}

// What a standard size sets: a photo size, the Resolution and Photo > Size (null when the photo cannot make it); a video size, Video > Size
// (`video`: a 16:9 frame, 9:16 for a portrait picture, the largest centered part of the picture with that shape, enlarged or reduced to it) and the
// Resolution nearest that part's size, so the frames have as much detail as the photo gives.
export function presetPlan(info, preset, shown = (w, h) => [w, h]) {
  if (preset.group === 'photo') return sizePlan(info, preset.side, preset.px, shown);
  const one = resolutionSize(info, 1);
  if (!one) return null;
  const [w1, h1] = shown(one[0], one[1]);
  const long = Math.round((preset.px * 16) / 9);
  const [W, H] = w1 >= h1 ? [long, preset.px] : [preset.px, long];
  // (the part's width: the picture's, or less where the picture is wider than the frame)
  const k = sizeResolution(info, (s) => Math.min(s[0], (s[1] * W) / H), W, shown);
  return k == null ? null : { k, video: `${W}x${H}` };
}

// The standard size the settings give (Resolution `k`, Photo > Size `up`, Video > Size `video`), or null. `prefer`: the id chosen last, kept when it
// gives the same as another (720p and Social media on a portrait crop).
export function presetAt(info, k, shown = (w, h) => [w, h], { prefer = null, up = 1, video = null } = {}) {
  const made = resolutionSize(info, k);
  if (!made) return null;
  const size = shown(made[0], made[1]);
  const fits = (p) => {
    const plan = presetPlan(info, p, shown);
    if (!plan) return false;
    if (p.group === 'video') return video === plan.video && Math.abs(k - plan.k) < 1e-3;
    return up === plan.up && Math.abs(sideOf(size, p.side) * up - p.px) <= Math.max(1, up);
  };
  const kept = prefer && RESOLUTION_PRESETS.find((p) => p.id === prefer);
  return (kept && fits(kept) ? kept : RESOLUTION_PRESETS.find(fits)) || null;
}
