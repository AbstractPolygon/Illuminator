// local adjustments: moved out of main.js. initLocalAdjustments() runs where the section used to, with what it uses from the rest of the page.
import { parseMasks, MAX_MASKS, MAX_STROKES, MAX_STROKE_POINTS, MAX_SUBJECT_POINTS, defaultMask } from '../core/local.js';
import { subjectModelState, downloadSubjectModel } from '../core/subjectmodel.js';
import { tr } from '../i18n.js';
import { sceneMove, insideFrom } from '../core/retouch.js';

export function initLocalAdjustments({ $, applySettingsSoon, scheduleSave, state, clearSelection, saveAnimation, renderTimeline, showMenu, confirmInMenu, editName, canRender, showSliderValue, updateKeyButtons, autoKey, canvas, engine, sourceFraction, stillDepth, showError, retouchTool, progressFor = null, hideProgress = () => {}, openSeq = null }) {
  // Masks (core/local.js) kept as JSON in a hidden field, so they are saved
  // with the photo's edits like every other control. The editor shows the
  // selected mask.
  const MASK_NAMES = { radial: tr('radial'), linear: tr('gradient'), depth: tr('depth'), brush: tr('brush'), subject: tr('subject') };
  const SHAPE_SLIDERS = {
    radial: { x: ['mr-x', 100], y: ['mr-y', 100], w: ['mr-w', 100], h: ['mr-h', 100], feather: ['mr-feather', 100] },
    linear: { x: ['ml-x', 100], y: ['ml-y', 100], angle: ['ml-angle', 1], width: ['ml-width', 100] },
    depth: { near: ['md-near', 100], far: ['md-far', 100], feather: ['md-feather', 100] },
    brush: { size: ['mb-size', 100], feather: ['mb-feather', 100], tol: ['mb-tol', 100] },
    subject: { grow: ['ms-grow', 100], soft: ['ms-soft', 100], tol: ['ms-tol', 100] },
  };
  const FX_SLIDERS = { exposure: 'mx-exposure', contrast: 'mx-contrast', saturation: 'mx-saturation', temperature: 'mx-temperature', tint: 'mx-tint', haze: 'mx-haze', blur: 'mx-blur', pixelate: 'mx-pixelate', sketch: 'mx-sketch', denoise: 'mx-denoise', depthFill: 'mx-depthFill', depthSmooth: 'mx-depthSmooth', depthSet: 'mx-depthSet', depth: 'mx-depth', replace: 'mx-replace' };

  function getMasks() {
    return parseMasks($('local-masks').value);
  }

  function setMasks(masks, { final = true } = {}) {
    $('local-masks').value = JSON.stringify(masks);
    applySettingsSoon();
    if (final) scheduleSave();
  }

  // A mask's name: the one given to it (or its living filter's), else its
  // kind and number.
  function maskLabel(m, i) {
    if (m.name) return m.name;
    const same = getMasks().slice(0, i + 1).filter((x) => x.kind === m.kind).length;
    return `${MASK_NAMES[m.kind]} ${same}`;
  }

  const PENCIL_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>';
  const TRASH_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

  function deleteMask(i) {
    const list = getMasks();
    if (!list[i]) return;
    // Its animation goes with it.
    const prefix = `mask:${list[i].id}:`;
    let keyed = false;
    for (const k of Object.keys(state.anim.tracks)) {
      if (!k.startsWith(prefix)) continue;
      keyed = keyed || state.anim.tracks[k].length > 0;
      delete state.anim.tracks[k];
    }
    list.splice(i, 1);
    if (state.maskSel >= i) state.maskSel = Math.max(list.length ? 0 : -1, state.maskSel - 1);
    if (!list.length) $('mask-show').checked = false;
    setMasks(list);
    renderMasks();
    clearSelection();
    if (keyed) saveAnimation();
    else renderTimeline();
  }

  // Asks before deleting mask i, in a small menu by `anchor`.
  function askDeleteMask(i, anchor) {
    const m = getMasks()[i];
    if (!m) return;
    showMenu(anchor, []);
    confirmInMenu(tr('delete_masklabel_its_effect_is_removed', { maskLabel: maskLabel(m, i) }), tr('delete_2'), () => deleteMask(i));
  }

  function renderMasks() {
    const masks = getMasks();
    if (state.maskSel >= masks.length) state.maskSel = masks.length - 1;
    $('mask-list').replaceChildren(...masks.map((m, i) => {
      const li = document.createElement('li');
      li.className = i === state.maskSel ? 'current' : '';
      if (!m.on) li.classList.add('off');
      const name = Object.assign(document.createElement('button'), { type: 'button', className: 'mask-name', textContent: maskLabel(m, i) });
      name.onclick = () => {
        state.maskSel = i;
        renderMasks();
        applySettingsSoon();
      };
      name.title = tr('double_click_to_rename');
      const rename = () => editName(li, maskLabel(m, i), (text) => {
        if (text) {
          const list = getMasks();
          if (list[i]) list[i].name = text;
          setMasks(list);
        }
        renderMasks();
        renderTimeline();
      }, tr('mask_name'));
      name.ondblclick = rename;
      const edit = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-only mask-rename', title: tr('rename') });
      edit.innerHTML = PENCIL_ICON;
      edit.setAttribute('aria-label', tr('rename_masklabel', { maskLabel: maskLabel(m, i) }));
      edit.onclick = (e) => {
        e.stopPropagation();
        rename();
      };
      const del = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-only mask-del', title: tr('delete_mask') });
      del.innerHTML = TRASH_ICON;
      del.setAttribute('aria-label', tr('delete_masklabel', { maskLabel: maskLabel(m, i) }));
      del.onclick = (e) => {
        e.stopPropagation();
        askDeleteMask(i, del);
      };
      li.append(name, edit, del);
      return li;
    }));
    // Masks belong to a photo: none can be added until one is open.
    for (const kind of Object.keys(MASK_NAMES)) $(`mask-add-${kind}`).disabled = masks.length >= MAX_MASKS || !canRender();
    $('mask-filter').disabled = masks.length >= MAX_MASKS || !canRender();
    $('mask-brushes').disabled = masks.length >= MAX_MASKS || !canRender();
    const m = masks[state.maskSel];
    $('mask-editor').hidden = !m;
    // Painting belongs to the selected brush mask, clicking to the selected subject mask.
    if (state.maskPaint && (!m || m.kind !== 'brush')) setPaint(null);
    if (state.subjectClick && (!m || m.kind !== 'subject')) setSubjectClick(null);
    if (!m) {
      $('mask-show').checked = false;
      return;
    }
    for (const kind of Object.keys(SHAPE_SLIDERS)) $(`mask-shape-${kind}`).hidden = kind !== m.kind;
    for (const [key, [id, k]] of Object.entries(SHAPE_SLIDERS[m.kind])) $(id).value = Math.round(m[key] * k);
    for (const [key, id] of Object.entries(FX_SLIDERS)) $(id).value = Math.round(m.fx[key] * 100);
    $('mx-depthTo').value = Math.round((m.depthTo || 0) * 100);
    $('mx-bg').value = m.bg;
    $('mx-bgPicture').checked = !!m.bgPicture;
    $('mx-bgBlur').value = Math.round((m.bgBlur || 0) * 100);
    showBackdrop();
    $('mask-on').checked = m.on;
    // Disabled: only Enabled (and Delete) show.
    $('mask-editor').classList.toggle('off', !m.on);
    $('mask-invert').checked = m.invert;
    $('mx-strength').value = Math.round((m.strength ?? 1) * 100);
    $('mask-follow').checked = !!m.follow;
    $('mb-limit').checked = !!m.limit;
    $('ms-limit').checked = !!m.limit;
    if (m.kind === 'subject') syncSubject(m);
    $('mb-undo').disabled = $('mb-clear').disabled = m.kind !== 'brush' || !m.strokes.length;
    syncPaintButtons();
    for (const input of document.querySelectorAll('.local-panel input[type=range]')) showSliderValue(input);
    updateKeyButtons();
  }

  // Editor controls -> the selected mask.
  function maskFromEditor(final) {
    const masks = getMasks();
    const m = masks[state.maskSel];
    if (!m) return;
    for (const [key, [id, k]] of Object.entries(SHAPE_SLIDERS[m.kind])) m[key] = +$(id).value / k;
    for (const [key, id] of Object.entries(FX_SLIDERS)) m.fx[key] = +$(id).value / 100;
    m.depthTo = +$('mx-depthTo').value / 100;
    m.bg = $('mx-bg').value;
    m.bgPicture = $('mx-bgPicture').checked;
    m.bgBlur = +$('mx-bgBlur').value / 100;
    // Turned off: its keyframes leave the editor, so nothing hidden stays selected.
    if (m.on && !$('mask-on').checked) clearSelection();
    m.on = $('mask-on').checked;
    if (!m.on && $('mask-show').checked) $('mask-show').checked = false;
    m.invert = $('mask-invert').checked;
    if (m.kind === 'brush') m.limit = $('mb-limit').checked;
    if (m.kind === 'subject') m.limit = $('ms-limit').checked;
    m.strength = +$('mx-strength').value / 100;
    // Following the focus from where it is now.
    const follow = $('mask-follow').checked;
    if (follow && !m.follow) m.anchor = +$('focus').value;
    m.follow = follow;
    setMasks(masks, { final });
    if (final) {
      renderMasks();
      autoKey();
      renderTimeline();
    }
  }

  for (const kind of Object.keys(MASK_NAMES)) {
    $(`mask-add-${kind}`).onclick = () => {
      const masks = getMasks();
      if (masks.length >= MAX_MASKS || !canRender()) return;
      const m = defaultMask(kind);
      masks.push(m);
      state.maskSel = masks.length - 1;
      $('mask-show').checked = true;
      setMasks(masks);
      renderMasks();
      // (a subject mask finds the photo's subject at once)
      if (kind === 'subject') findSubject(m.id);
    };
  }

  // ---------------------------------------------------------------- subject masks
  // The subject a subject mask asks for, found in the worker (worker.js subjectCover; the subject model downloaded here first when it is needed), and where it is: its
  // depth, so it sticks to the scene, from the middle viewpoint it was found in.
  let finding = 0;
  async function findSubject(id) {
    const m = getMasks().find((x) => x.id === id);
    if (!m || !state.info) return;
    const my = ++finding;
    const gen = openSeq ? openSeq.current() : 0;
    const progress = progressFor ? progressFor(gen) : () => {};
    const stale = () => my !== finding || (openSeq && openSeq.superseded(gen));
    $('ms-status').textContent = tr('finding');
    try {
      if (m.source !== 'points' && (await subjectModelState()) !== 'ready') {
        await downloadSubjectModel(undefined, (p) => progress(tr('downloading_the_subject_model'), p));
      }
      if (stale()) return;
      const res = await engine.request('subjectCover', { mask: m }, { onProgress: progress });
      if (stale()) return;
      hideProgress();
      const list = getMasks();
      const now = list.find((x) => x.id === id);
      if (!now) return;
      Object.assign(now, { depth: Number.isFinite(res && res.depth) ? res.depth : stillDepth(), u0: 0, v0: 0, focus0: 0 });
      setMasks(list);
      const empty = !(res && res.cover > 0.001);
      $('ms-status').textContent = empty ? (now.source === 'points' && now.points.length ? '' : tr('no_subject_was_found_try_clicking')) : tr('subject_covers_percent', { percent: Math.round(res.cover * 100) });
    } catch (err) {
      if (stale()) return;
      hideProgress();
      $('ms-status').textContent = '';
      showError(err, tr('the_subject_could_not_be_found', { message: '' }).replace(/:\s*$/, ''));
    }
  }

  function syncSubject(m) {
    $('ms-undo').disabled = $('ms-clear').disabled = m.source !== 'points' || !m.points.length;
    for (const [id, mode] of [['ms-add', 1], ['ms-remove', 0]]) {
      $(id).classList.toggle('active', state.subjectClick === mode);
      $(id).setAttribute('aria-pressed', String(state.subjectClick === mode));
    }
    $('ms-auto').classList.toggle('active', m.source !== 'points');
  }

  // 1 (add) | 0 (remove) | null: what a click on the picture does to the selected subject mask.
  state.subjectClick = null;
  function setSubjectClick(mode) {
    const m = getMasks()[state.maskSel];
    state.subjectClick = mode != null && m && m.kind === 'subject' && state.info && state.mode === 'camera' ? mode : null;
    if (state.subjectClick != null) {
      setPaint(null);
      retouchTool(null);
      canvas.style.cursor = 'crosshair';
      $('mask-show').checked = true;
      applySettingsSoon();
    } else if (!state.retouchTool && !state.maskPaint) canvas.style.cursor = '';
    if (m && m.kind === 'subject') syncSubject(m);
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.subjectClick != null) setSubjectClick(null);
  });
  $('ms-add').onclick = () => setSubjectClick(state.subjectClick === 1 ? null : 1);
  $('ms-remove').onclick = () => setSubjectClick(state.subjectClick === 0 ? null : 0);
  // (the clicks of a subject found for you start from it: the first click to add picks what was clicked instead)
  $('ms-auto').onclick = () => {
    const list = getMasks();
    const m = list[state.maskSel];
    if (!m || m.kind !== 'subject') return;
    Object.assign(m, { source: 'auto', points: [] });
    setMasks(list);
    renderMasks();
    findSubject(m.id);
  };
  const editPoints = (change) => {
    const list = getMasks();
    const m = list[state.maskSel];
    if (!m || m.kind !== 'subject') return;
    change(m);
    m.source = 'points';
    setMasks(list);
    renderMasks();
    findSubject(m.id);
  };
  $('ms-undo').onclick = () => editPoints((m) => m.points.pop());
  $('ms-clear').onclick = () => editPoints((m) => {
    m.points = [];
  });
  window.addEventListener('pointerdown', (event) => {
    if (state.subjectClick == null || event.target !== canvas || event.button !== 0) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const [fx, fy] = sourceFraction(event);
    // (a click at another viewpoint is moved back to the middle one, where the subject is found, by the depth of what was clicked)
    const label = event.altKey ? 1 - state.subjectClick : state.subjectClick;
    const at = [Math.min(1, Math.max(0, fx)), Math.min(1, Math.max(0, fy))];
    (async () => {
      const depth = state.camera.u || state.camera.v ? await depthAt(at[0], at[1]) : 0;
      const [dx, dy] = sceneMove(viewAnchor(), depth, { u0: 0, v0: 0, focus0: 0 });
      editPoints((m) => {
        if (m.source !== 'points') m.points = [];
        if (m.points.length >= MAX_SUBJECT_POINTS) m.points.shift();
        m.points.push([Math.min(1, Math.max(0, at[0] - dx)), Math.min(1, Math.max(0, at[1] - dy)), label]);
      });
    })();
  }, true);

  // ---------------------------------------------------------------- brush masks
  // Adjustment brushes: a brush mask with its effect already set (the Brushes menu).
  const BRUSHES = {
    soften: { name: tr('soften_skin'), fx: { denoise: 0.5, blur: 0.12, contrast: -0.15 } },
    noise: { name: tr('reduce_noise'), fx: { denoise: 0.6 } },
    teeth: { name: tr('whiten_teeth'), fx: { saturation: -0.5, exposure: 0.25 } },
    iris: { name: tr('iris_pop'), fx: { contrast: 0.3, saturation: 0.3, exposure: 0.2 } },
    dodge: { name: tr('dodge'), fx: { exposure: 0.4 } },
    burn: { name: tr('burn'), fx: { exposure: -0.4 } },
    // (refine brushes: the depth under the paint moved, so the blur treats it as nearer or farther, core/depthedit.js)
    nearer: { name: tr('depth_nearer'), fx: { depth: -0.5 } },
    farther: { name: tr('depth_farther'), fx: { depth: 0.5 } },
    // (depth fixes: the depth under the paint made again from around it, for glass and thin wires the measurement got wrong, or evened out)
    fix: { name: tr('depth_fix'), fx: { depthFill: 1 } },
    even: { name: tr('depth_smooth'), fx: { depthSmooth: 0.6 } },
  };

  const srcW = () => (state.info && state.info.width) || canvas.width;
  const srcH = () => (state.info && state.info.height) || canvas.height;
  const selectedBrush = () => {
    const m = getMasks()[state.maskSel];
    return m && m.kind === 'brush' ? m : null;
  };

  // 'paint' | 'erase' | null: what a press on the picture does.
  state.maskPaint = null;
  function setPaint(mode) {
    state.maskPaint = mode && selectedBrush() && state.info && state.mode === 'camera' ? mode : null;
    if (state.maskPaint) retouchTool(null);
    else if (!state.retouchTool) canvas.style.cursor = '';
    if (state.maskPaint) canvas.style.cursor = 'crosshair';
    if (state.maskPaint) {
      $('mask-show').checked = true;
      applySettingsSoon();
    }
    syncPaintButtons();
  }
  function syncPaintButtons() {
    for (const [id, mode] of [['mb-paint', 'paint'], ['mb-erase', 'erase']]) {
      $(id).classList.toggle('active', state.maskPaint === mode);
      $(id).setAttribute('aria-pressed', String(state.maskPaint === mode));
    }
  }
  document.addEventListener('retouch-tool', () => setPaint(null));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.maskPaint) setPaint(null);
  });
  $('mb-paint').onclick = () => setPaint(state.maskPaint === 'paint' ? null : 'paint');
  $('mb-erase').onclick = () => setPaint(state.maskPaint === 'erase' ? null : 'erase');
  $('mb-undo').onclick = () => {
    const list = getMasks();
    const m = list[state.maskSel];
    if (!m || m.kind !== 'brush' || !m.strokes.length) return;
    m.strokes.pop();
    setMasks(list);
    renderMasks();
  };
  $('mb-clear').onclick = () => {
    const list = getMasks();
    const m = list[state.maskSel];
    if (!m || m.kind !== 'brush') return;
    m.strokes = [];
    setMasks(list);
    renderMasks();
  };

  // The depth map at a point of the picture (focus units), or the current focus when it cannot be read.
  async function depthAt(fx, fy) {
    try {
      const res = await engine.request('focusAt', { x: fx * srcW(), y: fy * srcH(), u: state.camera.u, v: state.camera.v, depth: true });
      if (res && typeof res.alpha === 'number') return res.alpha;
    } catch {
      // (no depth yet)
    }
    return +$('focus').value || 0;
  }

  // The picture on show's viewpoint and the depth that stays still in it, with how the photo's scene moves (worker.js sceneMoveScale).
  const viewAnchor = () => {
    const m = (state.info && state.info.sceneMove) || {};
    const box = m.viewBox || 0;
    const hold = (q) => Math.max(-box, Math.min(box, q));
    const edges = state.viewEdges && state.info && state.viewEdges.photoId === state.info.photoId ? state.viewEdges : null;
    return { ...m, u: state.camera.u || 0, v: state.camera.v || 0, focus: stillDepth(), clamp: box > 0 ? (u, v) => [hold(u), hold(v)] : null, inside: insideFrom(edges) };
  };

  // The stroke being painted, kept in the mask as it grows so that the picture shows it.
  let stroke = null;
  window.addEventListener('pointerdown', (event) => {
    if (!state.maskPaint || event.target !== canvas || event.button !== 0) return;
    const m = selectedBrush();
    if (!m) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    if (m.strokes.length >= MAX_STROKES) {
      showError(new Error(tr('a_brush_mask_can_have_max', { MAX_STROKES })), tr('too_many_strokes'));
      return;
    }
    const [fx, fy] = sourceFraction(event);
    const first = [Math.min(1, Math.max(0, fx)), Math.min(1, Math.max(0, fy))];
    const firstStroke = !m.strokes.length;
    // A stroke is a dab; its width and softness are the mask's
    stroke = { id: m.id, pointer: event.pointerId, firstStroke, data: { erase: state.maskPaint === 'erase', size: m.size, feather: m.feather, points: [first, [first[0] + 1e-4, first[1]]] } };
    canvas.setPointerCapture(event.pointerId);
    commitStroke({ final: false });
  }, true);
  function commitStroke({ final }) {
    const list = getMasks();
    const i = list.findIndex((x) => x.id === stroke.id);
    if (i < 0) return;
    const m = list[i];
    const kept = m.strokes.slice(0, stroke.base ?? m.strokes.length);
    stroke.base = kept.length;
    // A later stroke painted at another viewpoint or focus: its points moved back to where the mask is anchored (the first stroke's view, anchorBrush), so it stays where it was painted.
    const [dx, dy] = stroke.firstStroke ? [0, 0] : sceneMove(viewAnchor(), m.depth, m);
    m.strokes = [...kept, dx || dy ? { ...stroke.data, points: stroke.data.points.map(([x, y]) => [x - dx, y - dy]) } : stroke.data];
    m.aspect = srcW() / srcH();
    setMasks(list, { final });
    if (final) renderMasks();
  }
  window.addEventListener('pointermove', (event) => {
    if (!stroke) return;
    const [fx, fy] = sourceFraction(event);
    const pts = stroke.data.points;
    const last = pts[pts.length - 1];
    const x = Math.min(1, Math.max(0, fx));
    const y = Math.min(1, Math.max(0, fy));
    // a point once the pointer has moved a fifth of the brush
    if (Math.hypot((x - last[0]) * srcW(), (y - last[1]) * srcH()) < 0.2 * stroke.data.size * Math.max(srcW(), srcH())) return;
    if (pts.length >= MAX_STROKE_POINTS) return;
    pts.push([x, y]);
    commitStroke({ final: false });
  }, true);
  window.addEventListener('pointerup', () => {
    if (!stroke) return;
    const done = stroke;
    commitStroke({ final: true });
    stroke = null;
    if (done.firstStroke) anchorBrush(done.id, done.data.points[0]);
  }, true);

  // The scene's depth where the first stroke began, and the viewpoint and focus it was painted at: the mask is stuck to the scene there (core/local.js).
  async function anchorBrush(id, [fx, fy]) {
    const u0 = state.camera.u || 0;
    const v0 = state.camera.v || 0;
    const focus0 = stillDepth();
    const depth = await depthAt(fx, fy);
    const list = getMasks();
    const m = list.find((x) => x.id === id);
    if (!m) return;
    Object.assign(m, { depth, u0, v0, focus0 });
    setMasks(list);
  }

  // Presets and the add button.
  function addBrush(preset = null) {
    const masks = getMasks();
    if (masks.length >= MAX_MASKS || !canRender()) return;
    const m = defaultMask('brush');
    m.aspect = srcW() / srcH();
    if (preset) {
      m.name = preset.name;
      Object.assign(m.fx, preset.fx);
    }
    masks.push(m);
    state.maskSel = masks.length - 1;
    setMasks(masks);
    renderMasks();
    setPaint('paint');
  }
  $('mask-add-brush').onclick = () => addBrush();
  $('mask-brushes').onchange = () => {
    const preset = BRUSHES[$('mask-brushes').value];
    $('mask-brushes').value = '';
    if (preset) addBrush(preset);
  };

  for (const input of document.querySelectorAll('.local-panel input[type=range]')) {
    input.addEventListener('input', () => {
      showSliderValue(input);
      maskFromEditor(false);
    });
    input.addEventListener('change', () => maskFromEditor(true));
    input.addEventListener('dblclick', () => {
      input.value = input.dataset.default;
      showSliderValue(input);
      maskFromEditor(true);
    });
  }
  for (const id of ['mask-on', 'mask-invert', 'mask-follow', 'ms-limit', 'mx-bgPicture', 'mx-bg']) $(id).addEventListener('change', () => maskFromEditor(true));
  $('mx-bg').addEventListener('input', () => maskFromEditor(false));

  // ---------------------------------------------------------------- backdrop
  // The picture a mask's Replace can put behind: one per photo, kept with its edits (#local-backdrop: { name, width, height, url }, a JPEG at most BACKDROP_SIZE on its
  // longer side), sent to the worker when it changes (as the LUT is: it is large).
  const BACKDROP_SIZE = 2048;
  function savedBackdrop() {
    try {
      const b = JSON.parse($('local-backdrop').value || 'null');
      return b && typeof b.url === 'string' && b.url.startsWith('data:image/') ? b : null;
    } catch {
      return null;
    }
  }
  function showBackdrop() {
    const b = savedBackdrop();
    $('mask-backdrop-name').textContent = b ? tr('backdrop_name', { name: b.name || '', width: b.width, height: b.height }) : tr('no_backdrop_picture');
    $('mask-backdrop-remove').disabled = !b;
    $('mx-bgPicture').disabled = !b;
  }
  let backdropSent = null;
  async function sendBackdrop() {
    const text = $('local-backdrop').value;
    if (text === backdropSent) return;
    const b = savedBackdrop();
    // (a picture the worker cannot read is not sent again)
    backdropSent = text;
    await engine.request('setBackdrop', { url: b ? b.url : null });
  }
  $('mask-backdrop-choose').onclick = () => $('mask-backdrop-file').click();
  $('mask-backdrop-file').onchange = async () => {
    const file = $('mask-backdrop-file').files[0];
    $('mask-backdrop-file').value = '';
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, BACKDROP_SIZE / Math.max(bitmap.width, bitmap.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bitmap.width * scale));
      c.height = Math.max(1, Math.round(bitmap.height * scale));
      c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
      bitmap.close();
      $('local-backdrop').value = JSON.stringify({ name: file.name, width: c.width, height: c.height, url: c.toDataURL('image/jpeg', 0.9) });
    } catch (err) {
      showError(err, tr('the_picture_could_not_be_read', { message: '' }).replace(/:\s*$/, ''));
      return;
    }
    // (the selected mask puts it behind)
    const list = getMasks();
    const m = list[state.maskSel];
    if (m) {
      m.bgPicture = true;
      if (!(m.fx.replace > 0)) m.fx.replace = 1;
      setMasks(list);
    }
    renderMasks();
    scheduleSave();
    applySettingsSoon();
  };
  $('mask-backdrop-remove').onclick = () => {
    $('local-backdrop').value = '';
    const list = getMasks();
    for (const m of list) m.bgPicture = false;
    setMasks(list);
    renderMasks();
    scheduleSave();
    applySettingsSoon();
  };
  // A subject mask: everything but the subject replaced.
  $('ms-replace').onclick = () => {
    const list = getMasks();
    const m = list[state.maskSel];
    if (!m || m.kind !== 'subject') return;
    m.invert = true;
    if (!(m.fx.replace > 0)) m.fx.replace = 1;
    m.bgPicture = !!savedBackdrop();
    $('mask-show').checked = false;
    setMasks(list);
    renderMasks();
  };
  $('mask-show').addEventListener('change', () => applySettingsSoon());
  $('mask-delete').onclick = () => askDeleteMask(state.maskSel, $('mask-delete'));

  // The selected depth mask's range set from outside (picking on the picture, the depth ruler, the focus): near and far in depth units. Returns false when no depth mask is selected.
  function setDepthRange(near, far, { final = true } = {}) {
    const m = getMasks()[state.maskSel];
    if (!m || m.kind !== 'depth') return false;
    const [lo, hi] = near <= far ? [near, far] : [far, near];
    $('md-near').value = Math.round(Math.max(-1.6, Math.min(1.6, lo)) * 100);
    $('md-far').value = Math.round(Math.max(-1.6, Math.min(1.6, hi)) * 100);
    showSliderValue($('md-near'));
    showSliderValue($('md-far'));
    maskFromEditor(final);
    return true;
  }

  // Centered on `depth`, keeping the width (at least 0.2).
  function pickDepthRange(depth) {
    const m = getMasks()[state.maskSel];
    if (!m || m.kind !== 'depth') return false;
    const half = Math.max(0.1, (m.far - m.near) / 2);
    return setDepthRange(depth - half, depth + half);
  }

  // The selected mask's target depth (Set to depth) from outside (picking on the picture). Returns false when no mask is selected.
  function setDepthTarget(depth) {
    const m = getMasks()[state.maskSel];
    if (!m || !Number.isFinite(depth)) return false;
    $('mx-depthTo').value = Math.round(Math.max(-1.6, Math.min(1.6, depth)) * 100);
    // (picking a target with Set at 0 means it is wanted: Set goes to full)
    if (!(+$('mx-depthSet').value > 0)) $('mx-depthSet').value = 100;
    showSliderValue($('mx-depthTo'));
    showSliderValue($('mx-depthSet'));
    maskFromEditor(true);
    return true;
  }

  const selectedDepthMask = () => {
    const m = getMasks()[state.maskSel];
    return m && m.kind === 'depth' ? m : null;
  };

  renderMasks();

  function localSettings() {
    return { masks: $('local-masks').value, show: $('mask-show').checked ? state.maskSel : -1 };
  }
  return { getMasks, setMasks, maskLabel, TRASH_ICON, renderMasks, localSettings, setDepthRange, pickDepthRange, selectedDepthMask, setDepthTarget, sendBackdrop };
}
