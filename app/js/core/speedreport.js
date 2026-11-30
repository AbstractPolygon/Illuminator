// The speed report (Info panel): how long each stage took on this computer,
// and what limits it. The worker times its stages (worker.js sends a
// 'timing' message when one finishes), the page keeps them here.
import { tr } from '../i18n.js';

// Stages that are timed, and the name shown for each.
export const STAGE_NAMES = {
  get open() { return tr('opening_the_photo'); },
  get depth() { return tr('measuring_depth'); },
  get settings() { return tr('applying_settings'); },
  get view() { return tr('camera_view'); },
  get frames() { return tr('animation_frames'); },
  get refocusFrames() { return tr('animation_frames'); },
  get superRes() { return tr('full_sensor_render'); },
  get superResPreview() { return tr('full_sensor_preview'); },
  get focusAt() { return tr('click_to_focus'); },
  get depthMap() { return tr('depth_map_picture'); },
  get spreadMask() { return tr('show_spread'); },
};

export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '–';
  if (ms < 10) return tr('value_ms', { value: ms.toFixed(1) });
  if (ms < 1000) return tr('value_ms', { value: Math.round(ms) });
  if (ms < 10000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : tr('floor_min_padstart_s', { minutes: Math.floor(s / 60), seconds: String(s % 60).padStart(2, '0') });
}

// Timings by stage: how many, the last, the best and the total.
export class Timings {
  constructor() {
    this.stages = new Map();
  }

  // `where`: 'graphics card' or 'processor' for stages that can be done on either, or null.
  record(stage, ms, where = null) {
    const name = STAGE_NAMES[stage];
    if (!name || !Number.isFinite(ms) || ms < 0) return;
    const s = this.stages.get(name) || { name, count: 0, last: 0, best: Infinity, total: 0, where: null };
    s.count++;
    s.last = ms;
    s.best = Math.min(s.best, ms);
    s.total += ms;
    if (where) s.where = where;
    this.stages.set(name, s);
  }

  // Stages in the order they were first timed.
  rows() {
    return [...this.stages.values()];
  }

  clear() {
    this.stages.clear();
  }
}

// What holds the speed back on this computer, as short statements, most important first.
// facts: { renderer ('GPU (name)' or 'CPU'), hardware (the graphics card is a real one), fallbacks [[step, error]], cores, memoryGB (or null) }
export function speedLimits(facts, rows = []) {
  const out = [];
  const { renderer = 'CPU', hardware = false, fallbacks = [], cores = 0, memoryGB = null } = facts;
  if (!/^GPU/.test(renderer)) {
    out.push({ level: 'warn', text: tr('no_graphics_card_is_in_use') });
  } else if (!hardware) {
    out.push({ level: 'warn', text: tr('the_graphics_is_a_software_renderer', { renderer: renderer.replace(/^GPU \(|\)$/g, '') }) });
  }
  for (const [step, error] of fallbacks) out.push({ level: 'warn', text: tr('step_stopped_on_the_graphics_card', { step, value: error ? ` (${error})` : '' }) });
  if (cores > 0 && cores <= 2) out.push({ level: 'info', text: tr('only_cores_processor_value_available_so', { cores, value: cores === 1 ? tr('core_is') : tr('cores_are') }) });
  if (memoryGB != null && memoryGB <= 4) out.push({ level: 'info', text: tr('the_browser_reports_about_memorygb_gb', { memoryGB }) });
  const slow = rows.filter((r) => r.count > 0).sort((a, b) => b.last - a.last)[0];
  if (slow && slow.last >= 2000) out.push({ level: 'info', text: tr('the_slowest_stage_so_far_is', { name: slow.name, time: formatDuration(slow.last) }) });
  if (!out.length) out.push({ level: 'ok', text: tr('nothing_found_that_holds_it_back') });
  return out;
}

// The report as plain text, to paste into a message.
export function reportText({ version = '', platform = '', facts = {}, rows = [], gpuMs = null, photo = '', benchmark = [] }) {
  const lines = [tr('illuminator_version_speed_report', { version })];
  if (platform) lines.push(tr('system_platform', { platform }));
  lines.push(`Rendering: ${facts.renderer || 'CPU'}${facts.hardware === false && /^GPU/.test(facts.renderer || '') ? ' (software)' : ''}`);
  if (facts.cores) lines.push(tr('processor_cores_cores', { cores: facts.cores }));
  if (facts.memoryGB != null) lines.push(tr('memory_reported_about_memorygb_gb', { memoryGB: facts.memoryGB }));
  if (photo) lines.push(tr('photo_photo', { photo }));
  if (gpuMs != null) lines.push(tr('graphics_time_per_camera_view_formatduration', { time: formatDuration(gpuMs) }));
  lines.push('', tr('stages_last_best_times_run'));
  if (!rows.length) lines.push(tr('none_yet'));
  for (const r of rows) lines.push(`  ${r.name}: ${formatDuration(r.last)}, ${formatDuration(r.best)}, ${r.count}×${r.where ? tr('on_the_where', { where: r.where }) : ''}`);
  lines.push('', tr('what_limits_it'));
  for (const l of speedLimits(facts, rows)) lines.push(`  - ${l.text}`);
  if (facts.depth && facts.depth.stages && facts.depth.stages.length) {
    const d = facts.depth;
    const num = (v) => (v == null ? '–' : v.toFixed(3));
    lines.push('', tr('depth_map_style_quality_quality_smoothed', { style: d.style, quality: d.quality, smoothing: d.smoothing }));
    for (const st of d.stages) lines.push(tr('stage_pixels_pixels_nonfinite_not_numbers', { stage: st.stage, pixels: st.pixels, invalid: st.nonFinite, min: num(st.min), max: num(st.max), spikes: st.spikes }));
  }
  if (benchmark.length) lines.push('', ...benchmark);
  return lines.join('\n');
}
