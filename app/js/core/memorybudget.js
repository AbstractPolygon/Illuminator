// The memory limits chosen in Settings > Memory (the desktop app): how much RAM and video memory (VRAM) the app may plan to use. Heavy steps that can be sized (a full sensor
// render, a 16-bit export, an upscaling model) look here before they allocate and say what to lower instead of running the computer out of memory. The page and the worker
// each hold their own copy (the page sends its to the worker). No limits set: nothing is refused.
import { tr } from '../i18n.js';

const GB = 1024 ** 3;
let limits = { ram: Infinity, vram: Infinity };

export function setMemoryLimits({ ramBytes, vramBytes } = {}) {
  limits = { ram: ramBytes > 0 ? ramBytes : Infinity, vram: vramBytes > 0 ? vramBytes : Infinity };
}

export const memoryLimits = () => ({ ...limits });

// kind: 'ram' or 'vram'.
export const fitsMemory = (kind, bytes) => bytes <= limits[kind];

const gb = (bytes) => tr('value_gb', { value: (bytes / GB).toFixed(bytes < 10 * GB ? 1 : 0) });

// The message for a step that does not fit (without a limit set, it is more than the computer can be asked for).
export function memoryProblem(kind, bytes, what, hint) {
  const name = kind === 'ram' ? 'memory' : tr('video_memory');
  const limit = Number.isFinite(limits[kind]) ? tr('the_limit_in_settings_memory_is', { gb: gb(limits[kind]) }) : tr('that_is_more_than_it_can');
  return tr('what_needs_about_gb_of_name', { what, gb: gb(bytes), name, limit, hint });
}

// Rough sizes of the steps that matter (bytes).
// a full sensor render: about six float RGBA pictures of its size on the card, and the raw data and views already there
export const superResVram = (w, h) => w * h * 16 * 6 + 0.5 * GB;
// a full sensor render made on the processor (no graphics card, or the engine's all in focus picture): the float RGB picture, the ray accumulator, the filled copy and the color pass
export const superResRam = (w, h) => w * h * 44 + 0.25 * GB;
// a 16-bit picture saved: the 16-bit RGB values, the enlarged copy, and the PNG's raw rows
export const exportRam = (w, h, k = 1) => w * h * 6 + w * k * h * k * (6 + 6) + 64 * 1024 ** 2;
// the graphics card's part of enlarging a 16-bit picture to W x H: the passes' float pictures (32-bit floats, or 16-bit where that does not fit) and the 8-bit target
export const enlargeVram = (W, H, f32) => W * H * ((f32 ? 16 : 8) * 2 + 4);
// a model's result: its pixels (16-bit RGB) times the scale squared
export const modelRam = (w, h, scale) => w * h * scale * scale * 6 * 2 + w * h * 6;
