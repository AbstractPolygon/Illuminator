// settings: moved out of main.js. initSettings() runs where the section used to, with what it uses from the rest of the page.
import { native, pickFolder, openCalibrationFile, outputInit, outputMode, setOutputMode, outputChoices, outputFolderName, chooseOutputFolder, forgetOutputFolder } from '../platform.js';
import { groupPhotos } from '../library/scan.js';
import { listCalibrations, loadCalibration, removeCalibration, importCalibration } from '../core/calibration.js';
import { DEPTH_MODELS, downloadDepthModel, removeDepthModel, depthModelState, depthModelMethod } from '../core/depthmodels.js';
import { FILL_MODELS, downloadFillModel, removeFillModel, fillModelState, activeFillModel, setFillModelChoice, fillFade } from '../core/fillmodel.js';
import { aiUpscaleAvailable } from '../core/aiupscale.js';
import { UPSCALE_MODELS, modelState, downloadModel, SHARPEN_MODELS, removeModel, modelMethod, sharpenMethod } from '../core/upscalemodels.js';
import { setMemoryLimits } from '../core/memorybudget.js';
import { updateCheckOn } from './updates.js';
import { VERSION } from '../version.js';
import { tr } from '../i18n.js';
import { EXTRA } from '../extra.js';

export function initSettings({ state, $, showError, showNotice, startNoticeTimer, importPhotos, showGrid, engine, showDepthBlend, showDepthMethods, showUpscaleControls, scheduleSave, useLibrary, depthModelAdded = () => {} }) {

  // Settings window (gear at the right of the top bar).
  async function showLibraryLocation() {
    await state.libReady;
    const kind = state.lib.store.kind;
    $('library-path').classList.toggle('mono', kind === 'folder');
    $('library-choose').hidden = kind !== 'folder';
    if (kind === 'folder') {
      $('library-path').textContent = await native.libraryDir();
    } else if (kind === 'browser') {
      $('library-path').textContent = tr('this_browser_s_storage');
    } else {
      $('library-path').textContent = tr('not_available');
    }
  }

  // Import existing library: a Lytro Desktop library (or any folder of photos) into a new album, or another kind of library this build imports (app/js/extra.js
  // importLibrary), told apart by what is in the folder picked.
  async function importFolder() {
    // Lytro Desktop libraries are imported by the desktop app; the browser version imports the other kinds it can (the person picks there), else points
    // to the desktop app.
    if (!native) {
      if ($('settings-dialog').open) $('settings-dialog').close();
      if (EXTRA && EXTRA.importLibrary && (await EXTRA.importLibrary(null))) return;
      showDesktopOnly();
      return;
    }
    const picked = await pickFolder(tr('choose_an_existing_library'), { library: !!(EXTRA && EXTRA.importLibrary) }).catch((err) => {
      showError(err);
      return null;
    });
    if (!picked) return;
    if ($('settings-dialog').open) $('settings-dialog').close();
    if (picked.other) {
      await EXTRA.importLibrary(picked);
      return;
    }
    const entries = groupPhotos(picked.files);
    if (!entries.length) {
      showNotice(tr('no_lytro_photos_found_in_name', { name: picked.name }));
      startNoticeTimer();
      return;
    }
    await state.libReady;
    const albumName = picked.name.replace(/\.lytrolibrary$/i, '');
    const album = state.lib.albums.find((a) => a.name === albumName) || (await state.lib.createAlbum(albumName));
    // Photos imported before with the same names are replaced by these.
    const added = await importPhotos(entries, { album: album.id, replace: true });
    state.album = album.id;
    state.cameraView = false;
    showGrid(true);
    const withEdits = entries.filter((e) => e.sidecar).length;
    showNotice(tr('added_value_photo_value2_from_name', { value: added.length, value2: added.length === 1 ? '' : 's', name: picked.name, name2: album.name }),
      withEdits ? tr('value_lytro_desktop_edits_applied_when', { value: withEdits === 1 ? tr('one_carries') : tr('withedits_carry', { withEdits }), value2: withEdits === 1 ? tr('it_is') : tr('each_is') }) : '');
    startNoticeTimer();
  }

  $('import-folder').onclick = importFolder;

  // The browser version points to the desktop app for imports that need it.
  const LIBRARY_ONLY = { title: $('desktop-only-title').textContent, text: $('desktop-only-text').textContent };
  function showDesktopOnly(title = LIBRARY_ONLY.title, text = LIBRARY_ONLY.text) {
    $('desktop-only-title').textContent = title;
    $('desktop-only-text').textContent = text;
    $('desktop-only-hint').hidden = title !== LIBRARY_ONLY.title;
    $('desktop-only-dialog').showModal();
  }

  // ---- camera calibration

  const lensSource = () => {
    try {
      return localStorage.getItem('illuminator.lensSource') === 'measured' ? 'measured' : 'calibration';
    } catch {
      return 'calibration';
    }
  };

  // Kept calibration goes to the render worker, keyed by camera serial number.
  async function sendCalibrations() {
    await state.libReady;
    const kept = await listCalibrations(state.lib.store).catch(() => []);
    const list = [];
    for (const k of kept) list.push(await loadCalibration(state.lib.store, k.serial).catch(() => null));
    await engine.request('setCalibrations', { list: list.filter(Boolean), useWhites: lensSource() === 'calibration' });
    return kept;
  }

  async function showCalibrations() {
    const kept = await sendCalibrations();
    const ul = $('cal-list');
    ul.replaceChildren();
    for (const k of kept) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = tr('camera_serial_kept', { serial: k.serial, hot: k.hotPixels ? tr('hot_pixel_list') : '', whites: k.whites && k.whites.length ? tr('value_white_images', { value: k.whites.length }) : '' });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'link';
      del.textContent = tr('remove');
      del.onclick = async () => {
        await removeCalibration(state.lib.store, k.serial);
        $('cal-note').textContent = tr('removed_the_calibration_for_camera_serial', { serial: k.serial });
        showCalibrations();
      };
      li.append(name, del);
      ul.append(li);
    }
    if (!kept.length) $('cal-note').textContent ||= tr('no_camera_calibration_added_yet');
  }

  async function addCalibration(source) {
    if (!source) return;
    await state.libReady;
    $('cal-note').textContent = tr('reading_calibration_data');
    try {
      const info = await importCalibration(source, state.lib.store, {
        onProgress: (p, name) => { $('cal-note').textContent = tr('reading_name_2', { name }); },
        // The white images are measured in the render worker.
        measure: (bytes, meta) => engine.request('measureWhite', { bytes: bytes.buffer, meta }, { transfer: [bytes.buffer] }),
      });
      $('cal-note').textContent = tr('added_camera_serial_saved_files_kept', { serial: info.serial, saved: info.saved }) +
        (info.hotPixels ? tr('its_hot_pixel_list') : '') +
        (info.whites.length ? tr('and_value_white_images', { value: info.whites.length }) : '') +
        tr('photos_from_this_camera_use_it_next_time');
      await showCalibrations();
    } catch (err) {
      $('cal-note').textContent = err.message || String(err);
    }
  }

  const CALIBRATION_ONLY = [tr('add_camera_calibration'), tr('adding_camera_calibration_data_needs_the')];
  $('cal-lens-source').value = lensSource();
  $('cal-lens-source').onchange = () => {
    try {
      localStorage.setItem('illuminator.lensSource', $('cal-lens-source').value);
    } catch {
      // Not remembered.
    }
    sendCalibrations();
  };
  $('cal-add').onclick = async () => (!native ? showDesktopOnly(...CALIBRATION_ONLY) : addCalibration(await openCalibrationFile().catch(() => null)));
  $('cal-folder').onclick = async () => {
    if (!native) return showDesktopOnly(...CALIBRATION_ONLY);
    const picked = await pickFolder(tr('choose_the_camera_s_calibration_folder'), { calibration: true }).catch(() => null);
    if (picked && picked.files.length) addCalibration(picked.files.map((f) => ({ path: f.path, file: f.file })));
  };

  // Settings > Upscaling models: a checkbox per optional model (core/upscalemodels.js). Ticking downloads it, unticking deletes it; a downloaded model appears in Render Settings >
  // Upscaling > Method. They need a graphics card with WebGPU.
  let modelBusy = false;
  const updatingModels = new Set();
  // Depth models (Settings > Depth models): a downloaded model is a choice under Camera > Depth > Depth method.
  let depthModelBusy = false;
  async function refreshDepthModels() {
    const select = $('depth-style');
    const before = select.value;
    const list = $('depth-models-list');
    if (!list.children.length) {
      for (const m of DEPTH_MODELS) {
        const row = document.createElement('label');
        row.className = 'check model-row';
        const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
        box.dataset.model = m.id;
        const text = document.createElement('span');
        text.textContent = tr('name_note_value_mb', { name: m.name, note: m.note, value: Math.round(m.size / 1e6) });
        const status = Object.assign(document.createElement('span'), { className: 'hint model-state' });
        row.append(box, text, status);
        list.append(row);
        box.onchange = async () => {
          if (depthModelBusy) {
            box.checked = !box.checked;
            return;
          }
          depthModelBusy = true;
          box.disabled = true;
          try {
            if (box.checked) {
              status.textContent = tr('downloading_0');
              await downloadDepthModel(m, (p) => { status.textContent = tr('downloading_value', { value: Math.round(p * 100) }); });
            } else {
              await removeDepthModel(m);
              // The worker keeps the model's session (tens of megabytes) until told to let it go.
              await engine.request('releaseDepthModel', { model: m.id }).catch(() => {});
            }
            status.textContent = '';
          } catch (err) {
            box.checked = false;
            status.textContent = err && err.message ? err.message : String(err);
          }
          depthModelBusy = false;
          await refreshDepthModels();
          if (box.checked) depthModelAdded();
        };
      }
    }
    for (const m of DEPTH_MODELS) {
      const have = (await depthModelState(m)) === 'ready';
      const box = list.querySelector(`input[data-model="${m.id}"]`);
      box.checked = have;
      const value = depthModelMethod(m.id);
      const option = [...select.options].find((o) => o.value === value);
      if (have && !option) select.append(new Option(m.name, value));
      else if (!have && option) option.remove();
    }
    // a model that was the method and is gone: back to Automatic
    if (before && ![...select.options].some((o) => o.value === before)) {
      select.value = 'auto';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (before) {
      select.value = before;
    }
    showDepthBlend();
    // (a photo that carries its depth: From the file)
    showDepthMethods();
  }
  refreshDepthModels().catch(() => {});

  // Settings > Fill model (core/fillmodel.js): ticking a model downloads it, unticking deletes it; while one is downloaded, Camera > Perspective > Fill with model can be
  // turned on. With both, "Use" says which one fills.
  let fillModelBusy = false;
  async function refreshFillModel() {
    const list = $('fill-model-list');
    if (!list.children.length) {
      for (const model of FILL_MODELS) {
        const row = document.createElement('label');
        row.className = 'check model-row';
        const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
        box.dataset.model = model.id;
        const text = document.createElement('span');
        text.textContent = tr('name_note_value_mb', { name: model.name, note: model.note, value: Math.round(model.size / 1e6) });
        const status = Object.assign(document.createElement('span'), { className: 'hint model-state' });
        row.append(box, text, status);
        list.append(row);
        box.onchange = async () => {
          if (fillModelBusy) {
            box.checked = !box.checked;
            return;
          }
          fillModelBusy = true;
          box.disabled = true;
          try {
            if (box.checked) {
              status.textContent = tr('downloading_0');
              await downloadFillModel((p) => { status.textContent = tr('downloading_value', { value: Math.round(p * 100) }); }, model);
              // (the model just downloaded is the one used)
              setFillModelChoice(model.id);
            } else {
              await removeFillModel(model);
            }
            status.textContent = '';
          } catch (err) {
            box.checked = false;
            status.textContent = err && err.message ? err.message : String(err);
          }
          fillModelBusy = false;
          await refreshFillModel();
        };
      }
      const use = $('fill-model-use');
      use.onchange = () => setFillModelChoice(use.value);
    }
    const ready = [];
    for (const model of FILL_MODELS) {
      const have = (await fillModelState(model)) === 'ready';
      const box = list.querySelector(`input[data-model="${model.id}"]`);
      box.checked = have;
      box.disabled = false;
      if (have) ready.push(model);
    }
    const use = $('fill-model-use');
    use.replaceChildren(...ready.map((m) => Object.assign(document.createElement('option'), { value: m.id, textContent: m.name })));
    const active = await activeFillModel();
    if (active) use.value = active.id;
    $('fill-model-use-row').hidden = ready.length < 2;
    const have = ready.length > 0;
    $('view-fill').disabled = !have;
    // (a preference kept in this browser, not a photo's edit)
    let wanted = false;
    try {
      wanted = localStorage.getItem('illuminator.viewFill') === '1';
    } catch {}
    $('view-fill').checked = have && wanted;
    $('fill-fade').disabled = !have;
    $('fill-fade').value = String(fillFade());
    const out = document.querySelector('output[data-for="fill-fade"]');
    if (out) out.textContent = $('fill-fade').value;
  }
  $('view-fill').addEventListener('change', () => {
    try {
      localStorage.setItem('illuminator.viewFill', $('view-fill').checked ? '1' : '0');
    } catch {}
  });
  refreshFillModel().catch(() => {});

  // First run after an install: a window listing the optional models that can be downloaded, and where to find them in Settings later. Shown once (not in automated runs).
  // Each ticked model is downloaded the way its Settings list does it, and that list is refreshed, so the model appears where it is used.
  async function showModelsIntro() {
    try {
      if (localStorage.getItem('illuminator.modelsIntro') === '1' || navigator.webdriver) return;
    } catch {
      return;
    }
    const dialog = $('models-intro-dialog');
    const list = $('models-intro-list');
    const gpuOk = await aiUpscaleAvailable();
    const groups = [
      { title: tr('depth_models'), where: tr('camera_depth_depth_method'), items: DEPTH_MODELS.map((m) => ({ m, have: () => depthModelState(m), get: (p) => downloadDepthModel(m, p) })), refresh: refreshDepthModels },
      { title: tr('upscaling_models'), where: tr('render_settings_upscaling_method'), gpu: true, items: UPSCALE_MODELS.map((m) => ({ m, have: () => modelState(m), get: (p) => downloadModel(m, p) })), refresh: refreshUpscaleModels },
      { title: tr('sharpening_models'), where: tr('render_settings_upscaling_sharpening_model'), gpu: true, items: SHARPEN_MODELS.map((m) => ({ m, have: () => modelState(m), get: (p) => downloadModel(m, p) })), refresh: refreshSharpenModels },
      { title: tr('fill_model'), where: tr('camera_perspective_fill_with_ai'), items: FILL_MODELS.map((m) => ({ m, have: () => fillModelState(m), get: (p) => downloadFillModel(p, m) })), refresh: refreshFillModel },
    ];
    const rows = [];
    for (const g of groups) {
      const head = document.createElement('h3');
      head.textContent = g.title;
      const where = Object.assign(document.createElement('p'), { className: 'hint', textContent: tr('used_in_where', { where: g.where }) });
      list.append(head, where);
      for (const it of g.items) {
        const row = document.createElement('label');
        row.className = 'check model-row';
        const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
        const text = document.createElement('span');
        text.textContent = tr('name_note_value_mb', { name: it.m.name, note: it.m.note, value: Math.round(it.m.size / 1e6) });
        const status = Object.assign(document.createElement('span'), { className: 'hint model-state' });
        row.append(box, text, status);
        list.append(row);
        const have = (await it.have()) === 'ready';
        if (have) {
          box.checked = true;
          box.disabled = true;
          status.textContent = tr('downloaded');
        } else if (g.gpu && !gpuOk) {
          box.disabled = true;
          status.textContent = tr('needs_a_gpu');
        }
        rows.push({ g, it, box, status, have });
      }
    }
    // Nothing left to offer (every model is already here): no window.
    if (!rows.some((r) => !r.box.disabled)) {
      list.textContent = '';
      return;
    }
    try {
      localStorage.setItem('illuminator.modelsIntro', '1');
    } catch {
      // It may be shown again next time.
    }
    $('models-intro-go').onclick = async () => {
      const go = $('models-intro-go');
      go.disabled = true;
      const wanted = rows.filter((r) => r.box.checked && !r.box.disabled);
      let failed = 0;
      for (const r of wanted) {
        r.box.disabled = true;
        try {
          await r.it.get((p) => { r.status.textContent = tr('downloading_value', { value: Math.round(p * 100) }); });
          r.status.textContent = tr('downloaded');
        } catch (err) {
          failed++;
          r.box.checked = false;
          r.status.textContent = err && err.message ? err.message : String(err);
        }
      }
      for (const g of new Set(wanted.map((r) => r.g))) await g.refresh().catch(() => {});
      $('models-intro-status').textContent = failed ? tr('some_models_could_not_be_downloaded') : wanted.length ? tr('done_find_them_any_time_in') : '';
      go.disabled = false;
      if (wanted.length && !failed) dialog.close();
    };
    dialog.showModal();
  }
  // (after the first screen is up, so it does not hold the start)
  setTimeout(() => { showModelsIntro().catch(() => {}); }, 1500);

  async function refreshUpscaleModels() {
    const select = $('upscale-method');
    const before = select.value;
    const gpuOk = await aiUpscaleAvailable();
    const list = $('models-list');
    if (!list.children.length) {
      for (const m of UPSCALE_MODELS) {
        const row = document.createElement('label');
        row.className = 'check model-row';
        const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
        box.dataset.model = m.id;
        const text = document.createElement('span');
        text.textContent = tr('name_note_value_mb', { name: m.name, note: m.note, value: Math.round(m.size / 1e6) });
        const status = Object.assign(document.createElement('span'), { className: 'hint model-state' });
        row.append(box, text, status);
        list.append(row);
        box.onchange = async () => {
          if (modelBusy) {
            box.checked = !box.checked;
            return;
          }
          modelBusy = true;
          box.disabled = true;
          try {
            if (box.checked) {
              status.textContent = tr('downloading_0');
              await downloadModel(m, (p) => { status.textContent = tr('downloading_value', { value: Math.round(p * 100) }); });
            } else {
              await removeModel(m);
            }
            status.textContent = '';
          } catch (err) {
            box.checked = false;
            status.textContent = err && err.message ? err.message : String(err);
          }
          modelBusy = false;
          await refreshUpscaleModels();
        };
      }
    }
    for (const m of UPSCALE_MODELS) {
      const state = await modelState(m);
      const have = state === 'ready';
      const box = list.querySelector(`input[data-model="${m.id}"]`);
      // a model replaced in the repository since it was downloaded: the new one is fetched again by itself (it was chosen once already)
      if (state === 'stale' && !modelBusy && !updatingModels.has(m.id)) {
        updatingModels.add(m.id);
        const status = box.parentElement.querySelector('.model-state');
        status.textContent = tr('updating');
        downloadModel(m, (p) => { status.textContent = tr('updating_value', { value: Math.round(p * 100) }); })
          .then(() => { status.textContent = ''; }, (err) => { status.textContent = err && err.message ? err.message : String(err); })
          .finally(() => { updatingModels.delete(m.id); refreshUpscaleModels().catch(() => {}); });
      }
      box.checked = have || state === 'stale';
      box.disabled = !gpuOk && !have;
      box.title = gpuOk ? '' : tr('needs_a_gpu');
      const value = modelMethod(m.id);
      const option = [...select.options].find((o) => o.value === value);
      if (have && !option) select.append(new Option(m.name, value));
      else if (!have && option) option.remove();
    }
    // a model that was the method and is gone: back to Lanczos
    if (before && ![...select.options].some((o) => o.value === before)) {
      select.value = 'lanczos';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (before) {
      select.value = before;
    }
    showUpscaleControls();
  }
  refreshUpscaleModels().catch(() => {});

  // Settings > Sharpening models: the same download list for models that keep the picture's size (core/upscalemodels.js, scale 1). A downloaded one is a choice under
  // Details > Sharpening > Sharpening model, run by the render engine before the blur from the depth map (core/enginesharpen.js), at the picture's size before any enlargement.
  async function refreshSharpenModels() {
    const select = $('sharpen-model');
    const before = select.value;
    const gpuOk = await aiUpscaleAvailable();
    const list = $('sharpen-models-list');
    if (!list.children.length) {
      for (const m of SHARPEN_MODELS) {
        const row = document.createElement('label');
        row.className = 'check model-row';
        const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
        box.dataset.model = m.id;
        const text = document.createElement('span');
        text.textContent = tr('name_note_value_mb', { name: m.name, note: m.note, value: Math.round(m.size / 1e6) });
        const status = Object.assign(document.createElement('span'), { className: 'hint model-state' });
        row.append(box, text, status);
        list.append(row);
        box.onchange = async () => {
          if (modelBusy) {
            box.checked = !box.checked;
            return;
          }
          modelBusy = true;
          box.disabled = true;
          try {
            if (box.checked) {
              status.textContent = tr('downloading_0');
              await downloadModel(m, (p) => { status.textContent = tr('downloading_value', { value: Math.round(p * 100) }); });
            } else {
              await removeModel(m);
            }
            status.textContent = '';
          } catch (err) {
            box.checked = false;
            status.textContent = err && err.message ? err.message : String(err);
          }
          modelBusy = false;
          await refreshSharpenModels();
        };
      }
    }
    for (const m of SHARPEN_MODELS) {
      const have = (await modelState(m)) === 'ready';
      const box = list.querySelector(`input[data-model="${m.id}"]`);
      box.checked = have;
      box.disabled = !gpuOk && !have;
      box.title = gpuOk ? '' : tr('needs_a_gpu');
      const value = sharpenMethod(m.id);
      const option = [...select.options].find((o) => o.value === value);
      if (have && !option) select.append(new Option(m.name, value));
      else if (!have && option) option.remove();
    }
    if (before && ![...select.options].some((o) => o.value === before)) select.value = '';
    else select.value = before;
    const any = select.options.length > 1;
    $('sharpen-model-row').hidden = !any;
    $('sharpen-model-amount-row').hidden = !any || !select.value;
  }
  refreshSharpenModels().catch(() => {});
  $('sharpen-model').addEventListener('change', () => {
    $('sharpen-model-amount-row').hidden = !$('sharpen-model').value;
    scheduleSave();
  });

  // Settings > Memory (the desktop app): the most RAM and video memory the app may plan to use, from 1 GB up to what the computer has less what the system keeps (4 GB of RAM, 512 MB of video memory). At the top
  // of the range (the start) there is no limit of the app's own. The limits size the heavy steps (a full sensor render, a 16-bit export, an upscaling model; core/memorybudget.js)
  // and, when the app starts, cap its JavaScript heap and the video memory Chromium plans for (electron/main.cjs).
  const GIB = 1024 ** 3;
  async function setupMemorySettings() {
    if (!native || !native.systemMemory) return;
    const sys = await native.systemMemory();
    const top = (bytes, reserve) => Math.max(1, Math.floor(((bytes - reserve) / GIB) * 2) / 2);
    const rows = [
      { key: 'ramGb', input: $('mem-ram'), out: $('mem-ram-out'), max: top(sys.ramBytes, sys.ramReserveBytes), title: tr('this_computer_has_value_gb_of', { value: (sys.ramBytes / GIB).toFixed(1) }) },
      { key: 'vramGb', input: $('mem-vram'), out: $('mem-vram-out'), max: top(sys.vramBytes, sys.vramReserveBytes), title: tr('video_memory_found_value_gb_vramsource', { value: (sys.vramBytes / GIB).toFixed(1), vramSource: sys.vramSource }) },
    ];
    const apply = (save) => {
      const gb = Object.fromEntries(rows.map((r) => [r.key, +r.input.value]));
      setMemoryLimits({ ramBytes: gb.ramGb * GIB, vramBytes: gb.vramGb * GIB });
      engine.request('memoryLimits', { ramBytes: gb.ramGb * GIB, vramBytes: gb.vramGb * GIB }).catch(() => {});
      // at the top of a range: no limit kept, so more memory in the computer later raises it by itself
      if (save) native.setMemoryLimits(Object.fromEntries(rows.map((r) => [r.key, gb[r.key] >= r.max ? null : gb[r.key]]))).catch(() => {});
    };
    for (const r of rows) {
      const saved = sys.limits && sys.limits[r.key];
      r.input.max = r.max;
      r.input.min = Math.min(1, r.max);
      r.input.value = saved ? Math.min(saved, r.max) : r.max;
      r.input.disabled = r.max <= 1;
      r.input.title = r.title;
      r.out.textContent = tr('value_gb', { value: r.input.value });
      r.input.oninput = () => {
        r.out.textContent = tr('value_gb', { value: r.input.value });
        apply(false);
      };
      r.input.onchange = () => apply(true);
    }
    $('memory-setting').hidden = false;
    apply(false);
  }
  setupMemorySettings().catch((err) => console.warn('Could not read the computer\'s memory', err));

  // Settings > Check for updates on startup (the desktop app; Help > Check for Updates works whatever it says).
  $('updates-setting').hidden = !native;
  $('check-updates').checked = updateCheckOn();
  $('check-updates').onchange = () => {
    try {
      localStorage.setItem('illuminator.checkUpdates', $('check-updates').checked ? '1' : '0');
    } catch {
      // Not remembered.
    }
  };
  // Check for updates now: the same check as Help > Check for Updates; Settings closes so its answer (a notice) can be seen.
  $('check-updates-now').onclick = () => {
    $('settings-dialog').close();
    state.checkForUpdateNow();
  };

  // Settings > Saving, and the same setting in Render Settings > Save to: ask each time, a chosen folder (kept), or (a browser) its downloads folder.
  async function showOutput() {
    await outputInit();
    {
      const select = $('rs-output-mode');
      for (const o of select.options) o.hidden = !outputChoices[o.value];
      const mode = outputMode();
      select.value = mode;
      const folder = outputFolderName();
      $('rs-output-path').hidden = mode !== 'folder' || !folder;
      $('rs-output-path').textContent = folder || '';
      $('rs-output-choose').hidden = !outputChoices.folder || mode !== 'folder';
      $('rs-output-choose').textContent = folder ? tr('choose_another_folder') : tr('choose_folder');
    }
    const select = $('output-mode');
    for (const o of select.options) o.hidden = !outputChoices[o.value];
    const mode = outputMode();
    select.value = mode;
    const folder = outputFolderName();
    $('output-path').hidden = mode !== 'folder' || !folder;
    $('output-path').textContent = folder || '';
    $('output-choose').hidden = !outputChoices.folder || mode !== 'folder';
    $('output-choose').textContent = folder ? tr('choose_another_folder') : tr('choose_folder');
    $('output-forget').hidden = !folder;
    $('output-hint').textContent =
      mode === 'folder' ? (folder ? tr('a_file_with_a_name_already') : tr('no_folder_chosen_yet_choose_one'))
      : mode === 'downloads' ? (outputChoices.folder ? tr('where_the_browser_s_settings_say') : tr('where_the_browser_s_settings_say_2'))
      : native ? tr('a_save_window_opens_for_each') : tr('a_save_window_opens_for_each_2');
  }
  for (const id of ['output-mode', 'rs-output-mode']) {
    $(id).onchange = async () => {
      const mode = $(id).value;
      if (mode === 'folder' && !outputFolderName()) {
        // (choosing "A chosen folder" asks for the folder at once; cancelling keeps the setting as it was)
        if (!(await chooseOutputFolder().catch((err) => (showError(err), false)))) return showOutput();
      }
      setOutputMode(mode);
      showOutput();
    };
  }
  for (const id of ['output-choose', 'rs-output-choose']) {
    $(id).onclick = async () => {
      await chooseOutputFolder().catch((err) => showError(err));
      showOutput();
    };
  }
  // (Render Settings shows where files go from the start)
  showOutput().catch(() => {});
  $('output-forget').onclick = async () => {
    await forgetOutputFolder().catch((err) => showError(err));
    showOutput();
  };

  $('settings-btn').onclick = async () => {
    await showLibraryLocation();
    await showOutput();
    $('cal-note').textContent = '';
    showCalibrations();
    $('settings-btn').setAttribute('aria-expanded', 'true');
    $('settings-dialog').showModal();
  };
  $('settings-dialog').addEventListener('close', () => $('settings-btn').setAttribute('aria-expanded', 'false'));

  // The About window shows the top bar's logo.
  $('about-title').prepend(document.querySelector('.toolbar h1 .logo').cloneNode(true));

  // Full screen: the whole app fills the screen (the desktop app's window too).
  function showFullscreen() {
    const on = !!document.fullscreenElement;
    const b = $('fullscreen-btn');
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? tr('exit_full_screen') : tr('full_screen');
    b.setAttribute('aria-label', b.title);
    b.querySelector('.fs-enter').hidden = on;
    b.querySelector('.fs-exit').hidden = !on;
  }
  $('fullscreen-btn').hidden = !document.fullscreenEnabled;
  $('fullscreen-btn').onclick = () => {
    const done = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    Promise.resolve(done).catch(() => {});
  };
  document.addEventListener('fullscreenchange', showFullscreen);

  $('about-btn').onclick = () => {
    $('about-version').textContent = VERSION;
    $('about-btn').setAttribute('aria-expanded', 'true');
    $('about-dialog').showModal();
  };
  $('about-dialog').addEventListener('close', () => $('about-btn').setAttribute('aria-expanded', 'false'));

  $('library-choose').onclick = async () => {
    if (!native) return;
    await useLibrary(() => native.chooseLibraryDir()).catch((err) => showError(err));
    await showLibraryLocation();
  };
  return { importFolder, sendCalibrations };
}
