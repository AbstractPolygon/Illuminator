import { tr } from '../i18n.js';
// info: moved out of main.js. initInfo() runs where the section used to, with what it uses from the rest of the page.

export function initInfo({ $, state, scheduleSpeed, updateKeyButtons, gpuTimeText, renderGridInfo, shownSize = (w, h) => [w, h] }) {

  function fmt(v, digits = 2) {
    return typeof v === 'number' ? v.toFixed(digits) : v;
  }

  // Resolution and Scale options show the picture size they give for this
  // photo, through the crop and rotation (`shownSize`: the picture's size as shown, for its size as made).
  const RESOLUTION_NAMES = { 0.1: '10%', 0.25: '25%', 0.5: '50%', 0.75: '75%', 1: tr('100_fast'), 1.5: '150%', 2: '200%' };
  const L16_SCALE_NAMES = { 1: tr('1_camera_size'), 1.5: '1.5×', 2: '2×', 2.5: '2.5×', 3: '3×', 4: '4×' };
  const SCALE_NAMES = { 2: tr('2_lens_grid'), 3: tr('3_lens_grid'), 4: tr('4_lens_grid') };
  function showResolutionSizes() {
    const label = (select, names, sizes) => {
      for (const o of select.options) {
        const made = sizes && sizes[o.value];
        const size = made && shownSize(made[0], made[1]);
        o.textContent = `${names[o.value]}${size ? tr('value_value2_px', { value: size[0], value2: size[1] }) : ''}`;
      }
    };
    label($('detail'), RESOLUTION_NAMES, state.info && state.info.sizes);
    label($('still-scale'), SCALE_NAMES, state.info && state.info.stillSizes);
    // A Light L16 photo's sizes: the camera's size (4160 x 3120) times each
    const native = state.info && state.info.processed && state.info.processed.native;
    for (const o of $('l16-resolution').options) {
      const k = +o.value;
      const size = native && shownSize(Math.round(native[0] * k), Math.round(native[1] * k));
      o.textContent = `${L16_SCALE_NAMES[o.value]}${size ? tr('value_value2_px', { value: size[0], value2: size[1] }) : ''}`;
    }
    showPhotoSizes();
  }

  // Photo > Size options show the saved photo's size: the picture as shown
  // (through crop and rotation; with Full sensor on but not yet rendered, the
  // size its still will have) times each option.
  const PHOTO_SIZE_NAMES = { 1: tr('native'), 1.5: '1.5×', 2: '2×', 3: '3×', 4: '4×' };
  function showPhotoSizes() {
    let base = state.info && state.photoBase ? [...state.photoBase] : null;
    if (base && state.fullResMode && !state.fullRes && state.info.stillSizes && state.info.sizes) {
      const still = state.info.stillSizes[$('still-scale').value];
      const view = state.info.sizes[$('detail').value];
      if (still && view) base = base.map((v) => v * (still[0] / view[0]));
    }
    for (const o of $('photo-size').options) {
      const k = +o.value;
      o.textContent = `${PHOTO_SIZE_NAMES[o.value] || `${k}×`}${base ? tr('value_value2_px', { value: Math.round(base[0] * k), value2: Math.round(base[1] * k) }) : ''}`;
    }
  }

  function renderInfo() {
    showResolutionSizes();
    scheduleSpeed();
    if (state.queueUi) state.queueUi.render();
    if (state.looks) state.looks.render();
    updateKeyButtons();
    const info = state.info;
    const rows = [];
    if (state.current) rows.push([tr('file'), state.current.name]);
    if (info.hasRaw) {
      const c = info.cam.capture || {};
      rows.push([tr('camera'), `${info.cam.make || ''} ${info.cam.model}`.trim()]);
      if (c.time) rows.push([tr('taken'), new Date(c.time).toLocaleString()]);
      if (c.exposure) rows.push([tr('shutter'), c.exposure >= 1 ? `${fmt(c.exposure, 1)} s` : `1/${Math.round(1 / c.exposure)} s`]);
      if (c.fNumber) rows.push([tr('aperture'), `f/${fmt(c.fNumber, 1)}`]);
      if (c.focalLength) rows.push([tr('focal_length'), tr('fmt_mm', { fmt: fmt(c.focalLength * 1000, 1) })]);
      if (c.iso) rows.push(['ISO', Math.round(c.iso)]);
      rows.push([tr('sensor'), tr('width_height_bits_bit', { width: info.cam.width, height: info.cam.height, bits: info.cam.bits })]);
      rows.push([tr('views'), `${info.width}×${info.height}`]);
      rows.push([tr('lens_pitch'), tr('fmt_px', { fmt: fmt(info.grid.pitch, 3) })]);
      if (info.hotPixels) rows.push([tr('hot_pixels_fixed'), info.hotPixels.toLocaleString()]);
      if (info.renderer) rows.push([tr('rendering'), info.renderer]);
      if (state.gpuMs != null) rows.push([tr('gpu_time'), gpuTimeText()]);
    } else if (info.processed) {
      const p = info.processed;
      const kinds = { warp: tr('all_in_focus_image'), single: tr('single_image'), focus: tr('focus_stack'), perspective: tr('perspective_views') };
      if (info.cam) rows.push([tr('camera'), `${info.cam.make || ''} ${info.cam.model || ''}`.trim()]);
      if (info.cam && info.cam.lensProfile) rows.push([tr('lens_profile'), `${info.cam.lensProfile}${info.cam.lensProfileOn ? '' : ' (off)'}`]);
      const c = (info.cam && info.cam.capture) || {};
      if (c.time) rows.push([tr('taken'), new Date(c.time).toLocaleString()]);
      // (a Light L16 photo: the exposure of its reference camera, and the 35 mm equivalent focal length)
      if (p.source === 'l16') {
        if (c.exposure) rows.push([tr('shutter'), c.exposure >= 1 ? `${fmt(c.exposure, 1)} s` : `1/${Math.round(1 / c.exposure)} s`]);
        if (c.focalLength) rows.push([tr('focal_length'), tr('fmt_mm_35_mm_equivalent', { fmt: fmt(c.focalLength * 1000, 0) })]);
        if (c.iso) rows.push(['ISO', c.iso]);
      }
      rows.push([tr('content'), `${kinds[p.kind] || p.kind}${p.count > 1 ? ` (${p.count})` : ''}${p.hasDepth ? tr('with_depth_map') : ''}`]);
      rows.push([tr('size'), `${info.width}×${info.height}`]);
    }
    $('info').replaceChildren(...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }));
    renderGridInfo();
  }
  return { fmt, showResolutionSizes, showPhotoSizes, renderInfo };
}
