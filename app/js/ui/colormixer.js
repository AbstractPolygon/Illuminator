// Process > Color Mixer (core/mixer.js): Hue, Saturation and Luminance buttons choose which eight sliders show (all 24 are kept and saved), and Reset puts them all at 0.
import { MIXER_COLORS } from '../core/mixer.js';
import { MIXER_PARTS } from '../settingsmap.js';

export function initColorMixer({ $, applySettingsSoon, scheduleSave, showSliderValue }) {
  const panel = $('mixer-panel');
  const show = (part) => {
    for (const b of panel.querySelectorAll('.mixer-mode')) b.setAttribute('aria-pressed', String(b.dataset.part === part));
    for (const g of panel.querySelectorAll('.mixer-sliders')) g.hidden = g.dataset.part !== part;
  };
  for (const b of panel.querySelectorAll('.mixer-mode')) b.addEventListener('click', () => show(b.dataset.part));
  $('mixer-reset').onclick = () => {
    for (const c of MIXER_COLORS) {
      for (const p of MIXER_PARTS) {
        const el = $(`mix-${c}-${p}`);
        el.value = 0;
        showSliderValue(el);
      }
    }
    applySettingsSoon();
    scheduleSave();
  };
  return { show };
}
