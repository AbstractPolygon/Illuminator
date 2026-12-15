// camera section: moved out of main.js. initCameraSection() runs where the section used to, with what it uses from the rest of the page.
import { readThumbnail, blobReader } from '../core/lfp.js';
import { native, NativeFile, listCameraFolder, recallCameraFolder, pickCameraFolder, rememberCameraFolder } from '../platform.js';
import { downloadPicture } from '../camera/webusb.js';
import { groupPhotos } from '../library/scan.js';
import { partialImport } from '../core/partialimport.js';
import { tr } from '../i18n.js';

export function initCameraSection({ state, cameraThumbs, renderLibrary, $, showGrid, openItem, showProgress, showError, hideProgress, importPhotos, importFromConnectedCamera, importFromCameraFolder, showCameraDialog, showNotice = () => {} }) {
  // The Camera section above the library: the connected camera's photos.
  // { cam: { kind: 'drive' | 'adb' | 'web', id, label, files }, note, show }
  // (`show`: the Show photos… button, to choose or allow reading the drive in
  // a browser). Clicking a photo imports it (once) and opens it.

  function setCameraSection(next) {
    const was = state.cameraSection.cam;
    state.cameraSection = next;
    if (!next.cam || (was && was.id !== next.cam.id)) {
      for (const url of cameraThumbs.values()) URL.revokeObjectURL(url);
      cameraThumbs.clear();
    }
    // The camera's photos just arrived while the library grid is showing:
    // show them.
    if (next.cam && !was && state.grid) state.cameraView = true;
    renderLibrary();
  }

  // The library photo this camera file was imported as, if any.
  function importedAs(f) {
    return state.lib ? state.lib.photos.find((p) => p.name === f.name && p.size === f.size) || null : null;
  }

  function cameraThumb(cam, f) {
    if (cam.kind === 'web') return readThumbnail(blobReader(f.file));
    if (cam.kind === 'drive' || cam.kind === 'lytro') return native.cameraThumbnail(cam.id, f.id);
    return Promise.resolve(null);
  }

  // The Camera row in the sidebar: like an album, it shows the camera's
  // photos in the grid.
  function renderCameraSection() {
    const { cam, note = '', show = false } = state.cameraSection;
    $('camera-section').hidden = !cam && !note;
    $('camera-section-note').textContent = cam ? '' : note;
    $('camera-section-note').hidden = !!cam || !note;
    $('camera-show').hidden = !show || !!cam;
    $('camera-show').textContent = state.rememberedFailed ? tr('choose_dcim_folder') : tr('show_photos');
    const rows = cam || note ? [{ name: cam ? cam.label : tr('lytro_camera'), count: cam ? cam.files.length : '' }] : [];
    $('camera-rows').replaceChildren(...rows.map((row) => {
      const li = document.createElement('li');
      li.classList.toggle('current', !!state.cameraView);
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'album', title: tr('show_the_photos_on_the_camera') });
      b.append(
        Object.assign(document.createElement('span'), { className: 'name', textContent: row.name }),
        Object.assign(document.createElement('span'), { className: 'count', textContent: row.count }),
      );
      b.onclick = () => {
        state.cameraView = true;
        showGrid(true);
      };
      li.append(b);
      return li;
    }));
  }

  // The photos picked on the camera (their keys) and the last one clicked, for a Shift-click range. Picked as the library's grid picks (ui/grid.js): Ctrl-click (Cmd
  // on a Mac) or a click in Select mode adds or takes one, Shift-click a range, Ctrl+A all; Import selected brings them in.
  const picked = new Set();
  let anchor = null;
  const fileKey = (f) => String(f.id || f.path || f.name);
  const cameraFiles = () => (state.cameraSection.cam ? state.cameraSection.cam.files : []);

  function showCameraSelection() {
    const files = cameraFiles();
    const keys = new Set(files.map(fileKey));
    for (const k of [...picked]) if (!keys.has(k)) picked.delete(k);
    for (const tile of $('photo-grid').children) tile.classList.toggle('selected', picked.has(tile.dataset.key));
    const n = picked.size;
    $('photo-grid').classList.toggle('selecting', state.selectMode || n > 0);
    $('grid-select').setAttribute('aria-pressed', String(state.selectMode));
    $('grid-select').title = tr('pick_photos_to_import_in_this');
    $('grid-selection').hidden = !(state.selectMode || n > 0);
    $('grid-sel-count').textContent = n ? tr('n_selected', { n }) : tr('click_photos_to_pick_them');
    $('grid-select-all').disabled = files.length === 0 || n === files.length;
    $('grid-delete').hidden = true;
    $('grid-import-selected').hidden = false;
    $('grid-import-selected').disabled = n === 0;
  }

  function pickCameraFile(e, f) {
    const files = cameraFiles();
    const key = fileKey(f);
    if (e.shiftKey && anchor !== null) {
      const a = files.findIndex((x) => fileKey(x) === anchor);
      const b = files.indexOf(f);
      if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(fileKey(files[i]));
      else picked.add(key);
    } else if (picked.has(key)) picked.delete(key);
    else picked.add(key);
    anchor = key;
    showCameraSelection();
  }

  state.cameraPick = {
    get size() {
      return picked.size;
    },
    show: showCameraSelection,
    clear() {
      picked.clear();
      anchor = null;
    },
    selectAll() {
      for (const f of cameraFiles()) picked.add(fileKey(f));
    },
  };

  // The camera's photos as thumbnails in the grid: clicking one imports it
  // (once) and opens it; ✓ marks photos already in the library.
  function renderCameraGrid() {
    if (!state.grid) return;
    const { cam } = state.cameraSection;
    const files = cam ? cam.files : [];
    $('grid-title').textContent = cam ? cam.label : tr('lytro_camera');
    $('grid-count').textContent = cam ? tr('value_photo_value2_on_the_camera', { value: files.length, value2: files.length === 1 ? '' : 's' }) : '';
    $('grid-import-all').hidden = !files.length || files.every(importedAs);
    $('photo-grid').replaceChildren(...files.map((f) => {
      const tile = document.createElement('div');
      const inLib = importedAs(f);
      tile.className = (inLib ? 'tile imported' : 'tile') + (picked.has(fileKey(f)) ? ' selected' : '');
      tile.dataset.key = fileKey(f);
      tile.tabIndex = 0;
      tile.setAttribute('role', 'button');
      tile.setAttribute('aria-label', inLib ? tr('open_name', { name: f.name }) : tr('import_and_open_name', { name: f.name }));
      tile.title = inLib ? tr('name_in_the_library', { name: f.name }) : tr('name_value_mb', { name: f.name, value: (f.size / 1e6).toFixed(0) });
      const frame = Object.assign(document.createElement('div'), { className: 'frame' });
      const key = `${cam.id}|${f.id || f.path}`;
      if (cameraThumbs.has(key)) frame.append(Object.assign(document.createElement('img'), { src: cameraThumbs.get(key), alt: '' }));
      else {
        cameraThumb(cam, f).then((t) => {
          if (!t || state.cameraSection.cam !== cam) return;
          // The grid can be rendered again while thumbnails load: reuse the
          // URL an earlier call made for this key instead of leaking a second.
          if (!cameraThumbs.has(key)) cameraThumbs.set(key, URL.createObjectURL(new Blob([t.bytes], { type: t.mime })));
          const url = cameraThumbs.get(key);
          frame.append(Object.assign(document.createElement('img'), { src: url, alt: '' }));
        }).catch(() => {});
      }
      const name = Object.assign(document.createElement('div'), { className: 'name', textContent: f.name });
      tile.append(frame, name);
      const open = async () => {
        const photo = importedAs(f) || (await importCameraFiles(cam, [f]))[0];
        if (photo) openItem(photo);
      };
      // (Ctrl/Cmd, Shift, or Select mode on: picked instead of opened)
      const click = (e) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey || state.selectMode) return pickCameraFile(e, f);
        if (picked.size) {
          picked.clear();
          showCameraSelection();
        }
        return open();
      };
      tile.onclick = click;
      tile.onkeydown = (e) => {
        if (e.target === tile && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          click(e);
        }
      };
      return tile;
    }));
    // A browser reads the camera only from a drive the user chooses.
    $('grid-camera-choose-row').hidden = !!cam || native !== null;
    showCameraSelection();
    $('grid-empty').hidden = files.length > 0;
    $('grid-empty').textContent = cam
      ? tr('no_photos_found_on_label', { label: cam.label })
      : native ? tr('looking_for_the_photos_on_the')
      : tr('to_see_the_photos_on_the');
  }

  // Imports photos from a camera into the library: a camera drive (desktop
  // or browser) is read directly; a camera reached over adb is copied to the
  // library's staging folder first. Returns the added photos.
  async function importCameraFiles(cam, picked) {
    if (!picked.length) return [];
    let entries;
    if (cam.kind === 'web') {
      entries = picked.map((f) => ({ path: f.path, file: f.file }));
    } else if (cam.kind === 'drive') {
      entries = picked.map((f) => ({ path: `${f.folder}/${f.name}`, file: new NativeFile({ path: f.id, name: f.name, size: f.size }) }));
    } else if (cam.kind === 'webusb') {
      // Over WebUSB, in the page: each picture is read off the camera.
      entries = [];
      try {
        for (let i = 0; i < picked.length; i++) {
          showProgress(tr('copying_name_from_the_camera_value', { name: picked[i].name, value: i + 1, value2: picked.length }), i / picked.length);
          const got = await downloadPicture(state.webUsbConn.camera, picked[i].picture, state.webUsbConn.product);
          entries.push({ path: got.name, file: new File([got.data], got.name) });
        }
      } catch (err) {
        showError(err);
        return [];
      } finally {
        hideProgress();
      }
    } else {
      const stop = native.onImportProgress((p) => showProgress(tr('copying_file_from_the_camera_min', { file: p.file, min: Math.min(p.index + 1, p.count), count: p.count }), p.total ? p.bytes / p.total : 0));
      let partial = null;
      try {
        const result = await native.importFromCamera(cam.id, picked.map((f) => f.id));
        if (result && result.partial) {
          // Some photos were copied before the camera failed: they are added like a finished import, with one notice instead of the error.
          partial = partialImport({ imported: result.files, failedFile: result.failedFile });
          entries = partial.files.map((f) => ({ path: f.name, file: new NativeFile(f) }));
        } else {
          entries = result.map((f) => ({ path: f.name, file: new NativeFile(f) }));
        }
      } catch (err) {
        // Photos copied before the failure are added like a finished import, with one notice instead of the error.
        partial = partialImport(err);
        if (!partial.files.length) {
          showError(err);
          return [];
        }
        entries = partial.files.map((f) => ({ path: f.name, file: new NativeFile(f) }));
      } finally {
        stop();
        hideProgress();
      }
      const added = await importPhotos(groupPhotos(entries));
      if (cam.kind === 'adb') state.lib.store.remove('.incoming').catch(() => {});
      if (partial) {
        showNotice(partial.message);
        renderCameraSection();
      }
      return added;
    }
    const added = await importPhotos(groupPhotos(entries));
    if (cam.kind === 'adb') state.lib.store.remove('.incoming').catch(() => {});
    return added;
  }

  // The name shown for a camera folder chosen in a browser: its DCIM folder
  // (what browsers let a page choose) reads as the camera.
  function webCameraLabel(source) {
    return /^dcim$/i.test(source) ? tr('lytro_camera') : source;
  }

  // Browser: lists a camera drive (a folder handle) in the Camera section.
  // False when it has no photos or cannot be read (not mounted yet, gone).
  async function showWebCamera(dir) {
    try {
      const { source, files } = await listCameraFolder(dir);
      if (!files.length) return false;
      setCameraSection({ cam: { kind: 'web', id: `web:${source}`, label: webCameraLabel(source), files } });
      return true;
    } catch {
      return false;
    }
  }

  async function showCameraPhotos() {
    // First the drive chosen last time (asking to read it again), then, if
    // that fails, a fresh choice.
    if (!state.rememberedFailed) {
      const dir = await recallCameraFolder();
      if (dir && dir.requestPermission) {
        const ok = (await dir.requestPermission({ mode: 'read' }).catch(() => 'denied')) === 'granted';
        if (ok && (await showWebCamera(dir))) return;
        state.rememberedFailed = true;
        renderCameraSection();
        return;
      }
    }
    let result;
    try {
      result = await pickCameraFolder();
    } catch (err) {
      if (err.name !== 'AbortError') showError(err);
      return;
    }
    if (result.dir) {
      state.rememberedFailed = false;
      rememberCameraFolder(result.dir);
    }
    if (result.dir && (await showWebCamera(result.dir))) return;
    setCameraSection({ ...state.cameraSection, cam: { kind: 'web', id: `web:${result.source}`, label: webCameraLabel(result.source), files: result.files } });
  }

  $('camera-show').onclick = () => {
    state.cameraView = true;
    showGrid(true);
    showCameraPhotos();
  };
  $('grid-camera-choose').onclick = showCameraPhotos;

  $('grid-import-selected').onclick = async () => {
    const { cam } = state.cameraSection;
    if (!cam || !picked.size) return;
    const chosen = cam.files.filter((f) => picked.has(fileKey(f)));
    const fresh = chosen.filter((f) => !importedAs(f));
    picked.clear();
    anchor = null;
    state.selectMode = false;
    showCameraSelection();
    const added = await importCameraFiles(cam, fresh);
    const first = added[0] || importedAs(chosen[0]);
    if (first) openItem(first);
  };

  $('grid-import-all').onclick = async () => {
    const { cam } = state.cameraSection;
    if (!cam) return;
    const added = await importCameraFiles(cam, cam.files.filter((f) => !importedAs(f)));
    if (added.length) openItem(added[0]);
  };

  // Browser: the USB chooser is the permission to connect to a camera; it is
  // asked first (the browser offers cameras it may use, such as an ILLUM), then
  // the camera's drive is read through a folder the user chooses.
  async function importFromCamera() {
    if (native) return importFromConnectedCamera(null);
    // The drive chosen last time, if the browser lets the page read it again
    // (one click allows it): no folder to pick.
    const remembered = await recallCameraFolder();
    if (remembered && remembered.requestPermission) {
      try {
        if ((await remembered.requestPermission({ mode: 'read' })) === 'granted') {
          const listed = await listCameraFolder(remembered);
          if (listed.files.length) return importFromCameraFolder({ ...listed, dir: remembered });
        }
      } catch {
        // The drive is not there now: choose it again below.
      }
    }
    if (!navigator.usb) return importFromCameraFolder();
    // Choosing the folder needs its own click, so the dialog comes next.
    const allowed = await state.askCameraPermission();
    if (state.webUsbConn) {
      // Read over USB: the dialog lists the photos on the camera.
      const cam = state.cameraSection.cam;
      $('camera-choose').hidden = true;
      $('camera-select-row').hidden = true;
      $('camera-dest').hidden = true;
      $('camera-dialog-source').textContent = tr('value_light_field_photo_s_on', { value: cam.files.length, label: cam.label });
      showCameraDialog({
        files: cam.files,
        thumb: async () => null,
        onImport: async (picked) => {
          const added = await importCameraFiles(cam, picked);
          if (added.length) openItem(added[0]);
        },
      });
      return;
    }
    $('camera-select-row').hidden = true;
    $('camera-dest').hidden = true;
    $('camera-choose').hidden = false;
    $('camera-dialog-source').textContent = state.webUsbReport
      // What the camera answered over USB, to read and select here.
      ? tr('the_camera_was_found_but_could', { value: state.cameraSection.note || '', webUsbReport: state.webUsbReport })
      : allowed
        ? tr('camera_allowed_now_choose_its_drive')
        : tr('switch_the_camera_on_and_connect');
    showCameraDialog({ files: [], thumb: async () => null, onImport: () => {} });
  }

  $('camera-select-all').onclick = () => {
    $('camera-grid').querySelectorAll('input').forEach((b) => { b.checked = true; });
  };
  $('camera-select-none').onclick = () => {
    $('camera-grid').querySelectorAll('input').forEach((b) => { b.checked = false; });
  };
  return { setCameraSection, renderCameraSection, renderCameraGrid, importCameraFiles, webCameraLabel, showWebCamera, importFromCamera };
}
