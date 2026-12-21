// Keys that choose a slider in the side panel and move it, as Lightroom's Develop keys do, so a controller that sends keys (a TourBox through TourBox Console, a
// Stream Deck, a macro keypad) can edit without the mouse:
//   , and .               the previous or next slider (of the panels that are open)
//   [ and ]               move the chosen slider down or up; with Shift in bigger steps
//   \                     reset it (as a double-click does)
//   Shift + , and Shift + .   open the previous or next panel and choose its first slider
// The chosen slider is the one last clicked, dragged or chosen with a key; it is marked in the panel and stays chosen while you work on the picture. Its moves count as
// one change (one undo step) once the keys stop for a moment, like a drag that is let go.

// A knob turned slowly moves a slider a 200th of its length a click, quickly (Shift) a 20th; never less than the slider's step.
const SMALL = 200;
const BIG = 20;
// After this long with no move, the moves are one change (the slider's `change`, as when a drag is let go).
const SETTLE_MS = 350;

// The amounts one key press moves a slider from min to max with the given step (a number; anything else, 'any', means no step).
export function sliderSteps(min, max, step) {
  const range = max - min;
  const base = Number.isFinite(step) && step > 0 ? step : range / 1000;
  const snap = (v) => Math.max(base, Math.round(v / base) * base);
  return { base, small: snap(range / SMALL), big: snap(range / BIG) };
}

// The value after moving by `by`, on the slider's grid (min + whole steps) and within min to max.
export function steppedValue(value, min, max, base, by) {
  let v = min + Math.round((value + by - min) / base) * base;
  v = Math.min(max, Math.max(min, v));
  return Number(v.toPrecision(12));
}

// The item `dir` (1 or -1) places from `current` in `list`, wrapping around; with no current, the first (or, going back, the last).
export function neighbor(list, current, dir) {
  if (!list.length) return null;
  const i = list.indexOf(current);
  if (i < 0) return dir > 0 ? list[0] : list[list.length - 1];
  return list[(i + dir + list.length) % list.length];
}

const isRange = (el) => el instanceof HTMLInputElement && el.type === 'range';
// On the screen and usable: not in a closed panel (whose contents can still have a box), not hidden, not inert (the panel with no photo open).
const shown = (el) => !el.closest('details:not([open]) > :not(summary), [inert]') && (el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : el.getClientRects().length > 0);

export function initSliderKeys({ root, typing }) {
  let chosen = null;
  let pending = null;
  let timer = 0;
  const mark = (el) => el.closest('label, .row') || el.parentElement;
  const sliders = (within = root) => [...within.querySelectorAll('input[type=range]')].filter((el) => !el.matches(':disabled') && shown(el));
  const usable = () => (chosen && root.contains(chosen) && !chosen.matches(':disabled') && shown(chosen) ? chosen : null);

  function choose(el, show = true) {
    if (chosen !== el) {
      if (chosen) mark(chosen).classList.remove('slider-chosen');
      chosen = el;
      mark(el).classList.add('slider-chosen');
    }
    if (show) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest' });
    }
  }
  const touched = (e) => {
    if (isRange(e.target) && root.contains(e.target)) choose(e.target, false);
  };
  root.addEventListener('pointerdown', touched, true);
  root.addEventListener('focusin', touched);

  function settle() {
    clearTimeout(timer);
    timer = 0;
    const el = pending;
    pending = null;
    if (el) el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function move(dir, big) {
    const el = usable();
    if (!el) {
      const first = sliders()[0];
      if (first) choose(first);
      return;
    }
    // A slider an animation left between its steps gets its step back (as when it is grabbed).
    if (el.dataset.step) {
      el.step = el.dataset.step;
      delete el.dataset.step;
    }
    const min = +el.min || 0;
    const max = el.max === '' ? 100 : +el.max;
    const s = sliderSteps(min, max, +el.step);
    const v = steppedValue(+el.value, min, max, s.base, dir * (big ? s.big : s.small));
    if (v === +el.value) return;
    if (pending && pending !== el) settle();
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    pending = el;
    clearTimeout(timer);
    timer = setTimeout(settle, SETTLE_MS);
    if (document.activeElement !== el) choose(el);
  }

  function step(dir) {
    const next = neighbor(sliders(), usable(), dir);
    if (next) {
      settle();
      choose(next);
    }
  }

  // Opens the next panel that has a slider to use (closing again one it opened that has none, such as Retouch before a tool is picked).
  let lastPanel = null;
  function panel(dir) {
    const panels = [...root.querySelectorAll(':scope > details.panel')].filter((p) => shown(p) && p.querySelector('input[type=range]'));
    const here = usable();
    let at = (here && here.closest('details.panel')) || (lastPanel && panels.includes(lastPanel) ? lastPanel : null);
    for (let n = 0; n < panels.length; n++) {
      const next = neighbor(panels, at, dir);
      const wasOpen = next.open;
      next.open = true;
      let first = sliders(next)[0];
      // A panel whose sliders are all in its sections (Process, Optics): the first section with one is opened.
      for (const sub of next.querySelectorAll('details.subpanel')) {
        if (first) break;
        if (sub.open || !shown(sub)) continue;
        sub.open = true;
        first = sliders(sub)[0];
        if (!first) sub.open = false;
      }
      if (first) {
        settle();
        lastPanel = next;
        choose(first);
        next.querySelector('summary').scrollIntoView({ block: 'nearest' });
        first.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (!wasOpen) next.open = false;
      at = next;
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const t = document.activeElement;
    if (typing(t) || (t && t.matches('select, textarea'))) return;
    let act = null;
    if (e.code === 'BracketRight') act = () => move(1, e.shiftKey);
    else if (e.code === 'BracketLeft') act = () => move(-1, e.shiftKey);
    else if (e.code === 'Period') act = () => (e.shiftKey ? panel(1) : step(1));
    else if (e.code === 'Comma') act = () => (e.shiftKey ? panel(-1) : step(-1));
    else if (e.code === 'Backslash' && !e.shiftKey) {
      act = () => {
        const el = usable();
        if (!el) return;
        settle();
        const was = el.value;
        el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        // Saved (and recorded by Auto key) like a slider that was let go.
        if (el.value !== was) el.dispatchEvent(new Event('change', { bubbles: true }));
      };
    }
    if (!act) return;
    e.preventDefault();
    act();
  });
}
