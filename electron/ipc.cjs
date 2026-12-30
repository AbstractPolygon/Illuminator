'use strict';
// The page's calls into the main process (window.lytroNative, electron/preload.cjs), as plain async functions keyed by
// channel name. Everything Electron or the disk-facing environment provides is passed in, so the checks that keep the
// page inside the library and inside the files the person chose can be tested without a window. main.cjs registers
// each with ipcMain.handle(name, (event, ...args) => handlers[name](...args)).

const { isInside, resolveInside } = require('./paths.cjs');
const { PHOTO_FILE, PHOTO_EXTENSIONS, COMPANION_FILE, COMPANION_EXTENSIONS } = require('./photoformats.cjs');
const { tr } = require('./i18n.cjs');

const notFound = (err) => err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');

// deps:
//  fs, fsp, path, os      node modules (path.win32 and a platform of 'win32' test the Windows rules)
//  dialog, shell, app     Electron's
//  camera                 electron/camera.cjs
//  getSettings()          the live settings object (libraryDir, memory); saveSettings() persists it
//  getCameras()           the detected cameras; summary(); pollCameras(); scanSoon()
//  withWin(options)       argument list for dialog.* (the window as parent when there is one)
//  videoMemory(), lfpModule(), memoryReserve { ram, vram }
//  setWorking(webContents, on)  electron/working.cjs (optional)
function createIpc(deps) {
  const { fs, fsp, path, os, dialog, shell, app, camera, getSettings, saveSettings, getCameras, summary, pollCameras, scanSoon, withWin, videoMemory, lfpModule } = deps;
  // Joining the camera's Wi-Fi network (a stand-in in tests), and how long to keep trying the camera after joining.
  const wifiJoin = deps.wifiJoin || require('./wifijoin.cjs');
  const wifiWaitMs = deps.wifiWaitMs ?? 25000;
  const platform = deps.platform || process.platform;
  const reserve = deps.memoryReserve || { ram: 0, vram: 0 };
  const settings = () => getSettings();
  const setWorking = deps.setWorking || (() => {});

  // The renderer may only read files the user chose (dialogs), files on a detected camera and files in the library.
  const allowed = new Set();
  const outputFolders = new Set();

  function allow(file) {
    allowed.add(path.resolve(file));
  }

  // Where the library lives (the user can choose it in Settings).
  function libraryDir() {
    if (settings().libraryDir) return settings().libraryDir;
    // A library already made under an earlier name of the app stays there: ILLUMinator (a case-sensitive file system tells the two apart), or Illuminator for
    // Illuminator LF.
    const name = 'Illuminator LF';
    const earlier = ['ILLUMinator', ...(name === 'Illuminator LF' ? ['Illuminator'] : [])].map((n) => path.join(app.getPath('pictures'), n));
    return earlier.find((dir) => fs.existsSync(dir)) || path.join(app.getPath('pictures'), name);
  }

  // The libraries the person has added: { dir, name } in settings.libraries. The one in use is always listed.
  const sameDir = (a, b) => path.resolve(String(a || '')) === path.resolve(String(b || ''));
  function libraryList() {
    const saved = Array.isArray(settings().libraries) ? settings().libraries.filter((l) => l && typeof l.dir === 'string' && l.dir) : [];
    const list = [];
    for (const l of saved) if (!list.some((x) => sameDir(x.dir, l.dir))) list.push({ dir: l.dir, name: String(l.name || '').trim() || path.basename(l.dir) });
    const current = libraryDir();
    if (!list.some((l) => sameDir(l.dir, current))) list.unshift({ dir: current, name: path.basename(current) });
    return { current, list };
  }
  // Puts a folder in the list (or renames it there).
  function rememberLibrary(dir, name) {
    const { list } = libraryList();
    const at = list.findIndex((l) => sameDir(l.dir, dir));
    if (at < 0) list.push({ dir, name: name || path.basename(dir) });
    else if (name) list[at].name = name;
    settings().libraries = list.map(({ dir: d, name: n }) => ({ dir: d, name: n }));
  }

  // The real location of a path that may not exist yet: its nearest existing ancestor, resolved through symlinks, plus the
  // names below it. A dangling symlink counts as outside (writing through it would create a file wherever it points).
  async function realOf(p, outsideMessage) {
    const tail = [];
    for (let cur = p; ;) {
      let dangling = false;
      try {
        return path.join(await fsp.realpath(cur), ...tail);
      } catch (err) {
        if (!notFound(err)) throw err;
        dangling = await fsp.lstat(cur).then(() => true, () => false);
      }
      if (dangling) throw new Error(outsideMessage);
      const parent = path.dirname(cur);
      if (parent === cur) return p; // nothing of it exists (also a Windows path on another system)
      tail.unshift(path.basename(cur));
      cur = parent;
    }
  }

  // A symlink inside the folder must not lead out of it: compare real locations. With followLeaf false the last name is
  // kept as it is (removing or renaming a link acts on the link, never on what it points to).
  async function contained(root, target, outsideMessage, allowSame, followLeaf = true) {
    if (!followLeaf && target === path.resolve(root)) return; // the root itself, possibly a link: callers refuse to remove it
    const realRoot = await realOf(path.resolve(root), outsideMessage);
    const parent = followLeaf ? target : path.dirname(target);
    const realTarget = await realOf(parent, outsideMessage);
    const full = followLeaf ? realTarget : path.join(realTarget, path.basename(target));
    if (!isInside(realRoot, full, platform, allowSame)) throw new Error(outsideMessage);
  }

  async function checkAllowed(file) {
    const p = path.resolve(file);
    if (allowed.has(p)) return p;
    const message = tr('this_file_was_not_opened_in');
    if (isInside(libraryDir(), p, platform)) {
      await contained(libraryDir(), p, message, false);
      return p;
    }
    throw new Error(message);
  }

  // A path inside the library from one the app gives ('Photos/IMG_0001/...').
  async function inLibrary(rel, followLeaf = true) {
    const p = resolveInside(libraryDir(), rel, platform);
    await contained(libraryDir(), p, 'Outside the library', true, followLeaf);
    return p;
  }

  async function describe(file) {
    const st = await fsp.stat(file);
    return { path: file, name: path.basename(file), size: st.size };
  }

  // Every light field file and thumbnail under a folder, with paths relative to it. Used to import a Lytro Desktop library or a camera folder.
  async function walk(root, rel = '', out = [], depth = 0) {
    if (depth > 12 || out.length > 20000) return out;
    let entries = [];
    try {
      entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      return out;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(root, r, out, depth + 1);
      else if (PHOTO_FILE.test(e.name) || /\.xmp$/i.test(e.name) || COMPANION_FILE.test(e.name)) out.push(r);
    }
    return out;
  }

  // A temporary file name beside `target`, different for every call.
  let tempCounter = 0;
  const tempName = (target) => `${target}.${process.pid}-${++tempCounter}-${Math.random().toString(36).slice(2, 8)}.part`;

  function findCamera(id) {
    const c = getCameras().find((x) => x.id === id);
    if (!c) throw new Error(tr('that_camera_is_no_longer_connected'));
    return c;
  }

  // what this build adds (electron/photoformats.cjs: nothing in some builds): channels named "extra-<name>", added at the end, and functions the handlers here use
  const { extraHandlers } = require('./photoformats.cjs');
  // Files the desktop app made itself (a video from an installed encoder, electron/photoformats.cjs), waiting to be saved where the person says (save-made).
  const madeFiles = new Set();
  const extra = typeof extraHandlers === 'function' ? extraHandlers({ fs, fsp, path, dialog, withWin, allow, describe, madeFiles }) : null;

  // A name in an output folder chosen in this session (Settings > Saving renders): not over a file already there (" (2)" and so on), and not led out of the folder.
  async function outputFile(folder, name) {
    const dir = path.resolve(String(folder));
    if (!outputFolders.has(dir)) throw new Error(tr('that_folder_was_not_chosen_in'));
    const base = path.basename(String(name)) || 'picture';
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    let file = path.join(dir, base);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${stem} (${n})${ext}`);
    // The folder itself may be a link the person chose; a link inside it must not lead out.
    await contained(dir, file, 'That folder was not chosen in this session.', false);
    return file;
  }
  // The files being written piece by piece (save-begin), by id.
  const saving = new Map();

  // The save dialog for a picture or a video (save-file, save-begin): it opens in the folder the last one of that kind was saved in (Settings keeps it, as
  // lastSaveDirs { picture, video }), or in Pictures the first time and when that folder is gone. Returns the path chosen, or null when cancelled.
  const VIDEO_FILE = /\.(mp4|m4v|mov|webm|mkv|avi)$/i;
  async function askWhereToSave(name) {
    const base = path.basename(String(name));
    const kind = VIDEO_FILE.test(base) ? 'video' : 'picture';
    const dirs = settings().lastSaveDirs || {};
    let dir = typeof dirs[kind] === 'string' ? dirs[kind] : null;
    try {
      if (!dir || !(await fsp.stat(dir)).isDirectory()) dir = null;
    } catch {
      dir = null;
    }
    const res = await dialog.showSaveDialog(...withWin({ defaultPath: path.join(dir || app.getPath('pictures'), base) }));
    if (res.canceled || !res.filePath) return null;
    const chosen = path.dirname(res.filePath);
    if (chosen !== dirs[kind]) {
      settings().lastSaveDirs = { ...dirs, [kind]: chosen };
      await saveSettings();
    }
    return res.filePath;
  }

  const handlers = {
    'open-files': async (options) => {
      // `options` picks another kind of file (camera calibration backups).
      const kind = options && options.kind === 'calibration';
      const res = await dialog.showOpenDialog(...withWin({
        title: kind ? tr('add_camera_calibration_data') : tr('open_photos'),
        properties: kind ? ['openFile'] : ['openFile', 'multiSelections'],
        filters: kind
          ? [{ name: tr('camera_calibration_backup'), extensions: ['tar', 'TAR'] }]
          : [{ name: tr('photos_and_album_archives'), extensions: [...PHOTO_EXTENSIONS, 'xmp', 'zip', ...COMPANION_EXTENSIONS].flatMap((e) => [e, e.toUpperCase()]) }],
      }));
      if (res.canceled) return [];
      res.filePaths.forEach(allow);
      return Promise.all(res.filePaths.map(describe));
    },

    'read-file': async (file) => {
      const buf = await fsp.readFile(await checkAllowed(file));
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
    },

    'read-range': async (file, offset, length) => {
      // Numbers only: NaN or a string would make the buffer allocation throw an unhelpful error.
      const valid = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
      if (!valid(offset) || !valid(length)) throw new Error(tr('invalid_read_range'));
      const reader = await camera.fileReader(await checkAllowed(file));
      try {
        return await reader.read(Math.floor(offset), Math.floor(length));
      } finally {
        await reader.close();
      }
    },

    // Lytro Desktop keeps a picture's edits in stack.view.lfp, in the same folder as its raw.lfp; an exported IMG_0001.lfp next to IMG_0001.lfr carries them too.
    'find-sidecar': async (file) => {
      const p = await checkAllowed(file);
      const dir = path.dirname(p);
      const candidates = [path.join(dir, 'stack.view.lfp')];
      if (/\.lfr$/i.test(p)) {
        const base = path.basename(p).replace(/\.[^.]+$/, '').toLowerCase();
        try {
          for (const name of await fsp.readdir(dir)) {
            if (/\.lfp$/i.test(name) && name.replace(/\.[^.]+$/, '').toLowerCase() === base) candidates.push(path.join(dir, name));
          }
        } catch {
          // Folder not readable: only the fixed name is tried.
        }
      }
      for (const side of candidates) {
        if (side === p) continue;
        try {
          const found = await describe(side);
          allow(side);
          return found;
        } catch {
          // Not there.
        }
      }
      return null;
    },

    // The page saw a Lytro plugged in over USB (app/js/main.js, WebUSB).
    'camera-usb-connected': () => scanSoon(),

    // The page is working (a render, an export, the Render Queue) or done: it keeps full speed while another app is in front (electron/working.cjs).
    // main.cjs passes the window that sent it.
    'set-working': (contents, on) => setWorking(contents, !!on),

    // The first generation camera over Wi-Fi (electron/lytro-wifi.cjs). The nearby Wi-Fi networks, to choose the camera's (electron/wifijoin.cjs).
    'camera-wifi-networks': async () => wifiJoin.listNetworks(),
    // Joins the camera's network with its password (unless `join` is false: the computer is on it already), then reaches the camera, trying again
    // for a while as the computer gets an address on the new network. The password goes to the system's Wi-Fi tool only. Three ways, in turn:
    //   the first generation camera's protocol, at its fixed address and at the first address of the network joined (the ILLUM may speak it too);
    //   Android debugging over the network, where the camera offers it (the ILLUM runs Android): the camera then shows as on USB debugging;
    //   neither: the ports the camera has open are reported, for working out how it talks.
    'camera-wifi-connect': async ({ network = '', password = '', join = true } = {}) => {
      if (join) {
        if (!network) throw new Error(tr('choose_the_camera_s_wi_fi'));
        await wifiJoin.joinNetwork(String(network), String(password));
      }
      let entry = null;
      for (const until = Date.now() + (join ? wifiWaitMs : 0); ;) {
        try {
          entry = await camera.connectWifiAuto({});
          break;
        } catch {
          if (Date.now() >= until) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      if (entry) {
        scanSoon();
        return { id: entry.id, label: entry.label, count: entry.files.length, via: 'lytro' };
      }
      const probed = await camera.probeWifi({});
      const adb = probed.find((p) => p.open.includes(5555));
      if (adb) {
        await camera.adbConnectWifi(adb.host);
        scanSoon();
        return { id: `adb:${adb.host}:5555`, label: tr('lytro_camera_android_debugging_over_wi'), count: null, via: 'adb' };
      }
      const seen = probed.filter((p) => p.open.length).map((p) => `${p.host}: ${p.open.join(', ')}`);
      throw new Error(seen.length
        ? tr('this_computer_is_on_the_camera', { value: seen.join('; ') })
        : tr('no_camera_answered_on_this_network'));
    },
    'camera-wifi-disconnect': async (id) => {
      const done = await camera.disconnectWifi(String(id || ''));
      scanSoon();
      return done;
    },

    // Why a Lytro on USB could not be used, and the protocol log.
    'camera-problems': () => ({ problems: camera.usbProblems(), log: camera.usbDiagnostics() }),

    'list-cameras': async () => {
      // Through the one scan loop: a second scan at the same time would open the same camera twice.
      await pollCameras();
      return summary();
    },

    // Thumbnail of a photo on a camera drive, reading only the thumbnail.
    'camera-thumbnail': async (cameraId, fileId) => {
      const c = findCamera(cameraId);
      if (c.kind === 'lytro') return camera.lytroThumbnail(c, fileId);
      if (c.kind !== 'drive') return null;
      const { readThumbnail } = await lfpModule();
      const reader = await camera.fileReader(await checkAllowed(fileId));
      try {
        const t = await readThumbnail(reader);
        return t ? { mime: t.mime, bytes: t.bytes } : null;
      } catch {
        return null;
      } finally {
        await reader.close();
      }
    },

    // What the computer has, for Settings > Memory: its RAM and its video memory (found the way each system tells it; null where it cannot be told), and the limits kept.
    'system-memory': async () => ({ ramBytes: os.totalmem(), ...(await videoMemory()), ramReserveBytes: reserve.ram, vramReserveBytes: reserve.vram, limits: settings().memory || { ramGb: null, vramGb: null } }),

    'set-memory-limits': async (limits) => {
      const clean = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v * 2) / 2 : null);
      settings().memory = { ramGb: clean(limits && limits.ramGb), vramGb: clean(limits && limits.vramGb) };
      await saveSettings();
      return settings().memory;
    },

    'library-dir': async () => libraryDir(),

    'choose-library-dir': async () => {
      const res = await dialog.showOpenDialog(...withWin({
        title: tr('choose_library_location'),
        defaultPath: libraryDir(),
        properties: ['openDirectory', 'createDirectory'],
      }));
      if (res.canceled || !res.filePaths.length) return null;
      // (the library in use now stays in the list)
      rememberLibrary(res.filePaths[0]);
      settings().libraryDir = res.filePaths[0];
      await saveSettings();
      return libraryDir();
    },

    // Several libraries: each is a folder. The page lists them, adds one (a folder the person chooses or creates), switches to one, renames one (only its name in the list),
    // and takes one out of the list (the folder and its photos are never touched). The page can only switch to a folder that is in the list.
    'libraries': async () => libraryList(),

    'add-library': async () => {
      const res = await dialog.showOpenDialog(...withWin({
        title: tr('add_a_library_folder'),
        defaultPath: libraryDir(),
        properties: ['openDirectory', 'createDirectory'],
      }));
      if (res.canceled || !res.filePaths.length) return null;
      const dir = res.filePaths[0];
      rememberLibrary(dir);
      settings().libraryDir = dir;
      await saveSettings();
      return libraryList();
    },

    'switch-library': async (dir) => {
      const entry = libraryList().list.find((l) => sameDir(l.dir, dir));
      if (!entry) throw new Error(tr('that_library_is_not_in_the'));
      rememberLibrary(entry.dir);
      settings().libraryDir = entry.dir;
      await saveSettings();
      return libraryList();
    },

    'rename-library': async (dir, name) => {
      const clean = String(name || '').trim().slice(0, 60);
      if (!clean) throw new Error(tr('a_library_needs_a_name'));
      const entry = libraryList().list.find((l) => sameDir(l.dir, dir));
      if (!entry) throw new Error(tr('that_library_is_not_in_the'));
      rememberLibrary(entry.dir, clean);
      await saveSettings();
      return libraryList();
    },

    'remove-library': async (dir) => {
      const cur = libraryList();
      if (sameDir(cur.current, dir)) throw new Error(tr('switch_to_another_library_first'));
      if (!cur.list.some((l) => sameDir(l.dir, dir))) return cur;
      settings().libraries = cur.list.filter((l) => !sameDir(l.dir, dir)).map(({ dir: d, name }) => ({ dir: d, name }));
      await saveSettings();
      return libraryList();
    },

    // Copies photos off a camera reached over adb into the library's staging folder; the app then adds them to the library (and empties it).
    // camera.importFiles takes only ids that are in the camera's own list, so the page cannot name other paths.
    'import-from-camera': async (cameraId, fileIds, onProgress = () => {}) => {
      const c = findCamera(cameraId);
      let paths;
      try {
        paths = await camera.importFiles(c, fileIds, await inLibrary('.incoming'), onProgress);
      } catch (err) {
        // The files written before the failure stay allowed and in the staging folder; the page shows which one failed.
        const done = err && err.imported ? err.imported : [];
        done.forEach(allow);
        // An error thrown here reaches the page as its message alone (the files copied so far would be lost), so a failure after some photos were copied is returned as a result
        // that lists them; the page adds them to the library and shows the message. With nothing copied the error is thrown as before.
        const described = (await Promise.all(done.map((p) => describe(p).catch(() => null)))).filter(Boolean);
        if (described.length) return { partial: true, files: described, failedFile: String((err && err.failedFile) || ''), message: err.message };
        throw err;
      }
      paths.forEach(allow);
      return Promise.all(paths.map(describe));
    },

    // The library folder (relative paths, see inLibrary).
    'lib-list': async (rel) => {
      try {
        const dir = await inLibrary(rel);
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        // Each entry on its own: a dangling symlink or a file deleted meanwhile is skipped, it must not make the whole folder look empty.
        const listed = await Promise.all(entries.filter((e) => !e.name.startsWith('.')).map(async (e) => {
          try {
            return { name: e.name, dir: e.isDirectory(), size: e.isDirectory() ? 0 : (await fsp.stat(path.join(dir, e.name))).size };
          } catch {
            return null;
          }
        }));
        return listed.filter(Boolean);
      } catch (err) {
        if (notFound(err)) return [];
        throw err;
      }
    },

    'lib-read-text': async (rel) => {
      try {
        return await fsp.readFile(await inLibrary(rel), 'utf8');
      } catch (err) {
        if (notFound(err)) return null;
        throw err;
      }
    },

    // Written to a temporary file first, so a crash never leaves half a file.
    'lib-write': async (rel, data) => {
      const p = await inLibrary(rel);
      await fsp.mkdir(path.dirname(p), { recursive: true });
      // A name per write: two writes to one path at once must not share a temporary file.
      const tmp = tempName(p);
      try {
        await fsp.writeFile(tmp, typeof data === 'string' ? data : Buffer.from(data));
        await fsp.rename(tmp, p);
      } catch (err) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
    },

    'lib-copy-in': async (src, rel) => {
      const from = await checkAllowed(src);
      const p = await inLibrary(rel);
      await fsp.mkdir(path.dirname(p), { recursive: true });
      const tmp = tempName(p);
      try {
        await fsp.copyFile(from, tmp);
        await fsp.rename(tmp, p);
      } catch (err) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
    },

    'lib-stat': async (rel) => {
      try {
        return await describe(await inLibrary(rel));
      } catch (err) {
        if (notFound(err)) return null;
        throw err;
      }
    },

    'lib-move': async (from, to) => {
      const dest = await inLibrary(to, false);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.rename(await inLibrary(from, false), dest);
    },

    // Opens a folder of the library in the system's file manager (Explorer, Finder).
    'lib-open': async (rel) => {
      const p = await inLibrary(rel);
      const err = await shell.openPath(p);
      if (err) throw new Error(err);
    },

    // Removed photos go to the system trash. Where the trash cannot take them (network drives, Linux without a trash) nothing is deleted unless the caller passes
    // { permanent: true } (after asking the person). The app's scratch folders (Staging, dot folders) are never worth keeping and are removed outright.
    'lib-remove': async (rel, options) => {
      const p = await inLibrary(rel, false);
      if (p === path.resolve(libraryDir())) throw new Error(tr('will_not_remove_the_library_itself'));
      const scratch = /^\/*(\.|Staging(\/|$))/.test(String(rel || ''));
      if (scratch || (options && options.permanent === true)) {
        await fsp.rm(p, { recursive: true, force: true });
        return;
      }
      try {
        await shell.trashItem(p);
      } catch (err) {
        if (notFound(err) || !fs.existsSync(p)) return;
        throw new Error(tr('basename_could_not_be_moved_to', { basename: path.basename(p), message: err.message }));
      }
    },

    // Picks a folder and lists the photos in it (all subfolders included).
    // On a Mac a Lytro Desktop library is a package (Pictures/Lytro.lytrolibrary): the system's folder picker shows a package as a file and will not choose it, so files are
    // allowed too there (a file that is chosen stands for the folder it is in); the picker opens in Pictures, where the library is kept.
    // `opts.library` (Import existing library): first asks what this build adds (electron/photoformats.cjs, `libraryIn`) whether the folder is another kind of
    // library; if it is, that is returned as `other` ({ kind, name }) instead of the photos.
    'pick-folder': async (title, opts) => {
      const mac = (deps.platform || process.platform) === 'darwin';
      const res = await dialog.showOpenDialog(...withWin({
        title: title || tr('choose_a_folder'),
        properties: mac ? ['openDirectory', 'openFile'] : ['openDirectory'],
        ...(mac ? { defaultPath: app.getPath('pictures') } : {}),
      }));
      if (res.canceled || !res.filePaths.length) return null;
      let root = res.filePaths[0];
      if (mac) {
        try {
          if (!(await fsp.stat(root)).isDirectory()) root = path.dirname(root);
        } catch {
          // (it vanished: the walk below finds nothing)
        }
      }
      if (opts && opts.library && extra && typeof extra.libraryIn === 'function') {
        const other = await extra.libraryIn(root, res.filePaths[0]);
        if (other) return { root, name: path.basename(root), files: [], other };
      }
      const files = [];
      for (const rel of await walk(root)) {
        const abs = path.join(root, ...rel.split('/'));
        allow(abs);
        try {
          files.push({ rel, ...(await describe(abs)) });
        } catch {
          // Vanished while scanning.
        }
      }
      return { root, name: path.basename(root), files };
    },

    // The render queue's files: written one after another into a folder chosen here, without asking each time.
    // The folder renders are saved to (Settings > Saving renders, and the render queue's): chosen in a dialog and kept in the settings, so it is there after a
    // restart; the page may write only there.
    'choose-output-folder': async () => {
      const res = await dialog.showOpenDialog(...withWin({ title: tr('choose_where_renders_are_saved'), properties: ['openDirectory', 'createDirectory'] }));
      if (res.canceled || !res.filePaths.length) return null;
      const dir = path.resolve(res.filePaths[0]);
      outputFolders.add(dir);
      settings().outputDir = dir;
      await saveSettings();
      return dir;
    },

    // The folder kept in the settings, if it is still there.
    'get-output-folder': async () => {
      const dir = settings().outputDir;
      if (typeof dir !== 'string' || !dir) return null;
      const st = await fsp.stat(dir).catch(() => null);
      if (!st || !st.isDirectory()) return null;
      outputFolders.add(path.resolve(dir));
      return dir;
    },

    'forget-output-folder': async () => {
      const dir = settings().outputDir;
      if (dir) outputFolders.delete(path.resolve(String(dir)));
      delete settings().outputDir;
      await saveSettings();
      return true;
    },

    'write-output': async (folder, name, bytes) => {
      const file = await outputFile(folder, name);
      await fsp.writeFile(file, Buffer.from(bytes));
      return file;
    },

    'save-file': async (name, bytes) => {
      const file = await askWhereToSave(name);
      if (!file) return null;
      await fsp.writeFile(file, Buffer.from(bytes));
      return file;
    },

    // A file too big to send at once (a long video): opened here (in the chosen output folder, or where the save dialog says when `folder` is null),
    // then written piece by piece in order, then closed; closed with `ok` false (a failure on the page), what was written is deleted. Returns { id, path }, or null
    // when the dialog is cancelled.
    'save-begin': async (name, folder) => {
      let file;
      if (folder == null) {
        file = await askWhereToSave(name);
        if (!file) return null;
      } else {
        file = await outputFile(folder, name);
      }
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      saving.set(id, { file, fh: await fsp.open(file, 'w') });
      return { id, path: file };
    },
    'save-part': async (id, bytes) => {
      const s = saving.get(id);
      if (!s) throw new Error('No such file is being saved.');
      const buf = Buffer.from(bytes);
      for (let at = 0; at < buf.length; ) at += (await s.fh.write(buf, at, buf.length - at)).bytesWritten;
    },
    // A file the app made (madeFiles): moved to the chosen output folder, or where the save dialog says (`folder` null); cancelled, it is deleted. Returns the path, or null.
    'save-made': async (file, name, folder) => {
      const src = path.resolve(String(file));
      if (!madeFiles.has(src)) throw new Error('No such file was made.');
      madeFiles.delete(src);
      const drop = async () => {
        await fsp.rm(src, { force: true });
        await fsp.rmdir(path.dirname(src)).catch(() => {});
      };
      const dest = folder == null ? await askWhereToSave(name) : await outputFile(folder, name);
      if (!dest) {
        await drop();
        return null;
      }
      try {
        await fsp.rename(src, dest);
      } catch {
        // (another drive: copied, then the made one deleted)
        await fsp.copyFile(src, dest);
      }
      await drop();
      return dest;
    },
    'save-end': async (id, ok = true) => {
      const s = saving.get(id);
      if (!s) return null;
      saving.delete(id);
      await s.fh.close();
      if (!ok) {
        await fsp.rm(s.file, { force: true });
        return null;
      }
      return s.file;
    },
  };

  // (this build's channels; its other functions, such as `libraryIn`, are not channels)
  if (extra) {
    for (const [name, fn] of Object.entries(extra)) if (/^extra-[a-z0-9-]+$/.test(name)) handlers[name] = fn;
  }

  return { handlers, allow, checkAllowed, libraryDir, describe, madeFiles };
}

const createHandlers = (deps) => createIpc(deps).handlers;

module.exports = { createIpc, createHandlers };
