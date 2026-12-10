// Browser implementations of file access. The Electron preload script can
// provide `window.lytroNative` to replace these with native dialogs and USB
// camera access.

import { PHOTO_FILE as LF_FILE, COMPANION_FILE } from './core/photoformats.js';
import { tr } from './i18n.js';


// Lytro, Inc.'s USB vendor ID (as electron/camera.cjs).
export const LYTRO_USB_VENDOR = 0x24cf;

export const native = typeof window !== 'undefined' ? window.lytroNative || null : null;

// Importing from a connected camera (Import from camera…, the Camera section,
// Detect camera…). The desktop app reads the camera over USB
// (electron/camera.cjs). A browser cannot read these cameras over USB: Chrome
// hides USB drives and HID devices from pages (WebUSB), and both the first
// generation camera and the ILLUM present as one or both of those. There it
// notices the camera being plugged in (WebUSB, Chrome and Edge) and reads the
// photos from the camera's DCIM folder, chosen once and remembered.
export const CAMERA_IMPORT = true;

function toArrayBuffer(u8) {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

// A file on disk in the desktop app, usable wherever the app expects a
// File: arrayBuffer() for the whole file, slice().arrayBuffer() for ranges.
export class NativeFile {
  constructor({ path, name, size }) {
    this.path = path;
    this.name = name;
    this.size = size;
  }

  async arrayBuffer() {
    return toArrayBuffer(await native.readFile(this.path));
  }

  slice(start, end) {
    const from = Math.max(0, start);
    const to = Math.min(this.size, end ?? this.size);
    return { arrayBuffer: async () => toArrayBuffer(await native.readRange(this.path, from, Math.max(0, to - from))) };
  }
}

// The pick still waiting for an answer, per input: a new pick on the same
// input settles it as cancelled instead of leaving its promise hanging.
const pendingPicks = new WeakMap();

function pickWithInput(input) {
  const previous = pendingPicks.get(input);
  if (previous) previous([]);
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (files) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      input.onchange = null;
      input.oncancel = null;
      if (pendingPicks.get(input) === finish) pendingPicks.delete(input);
      resolve(files);
    };
    // Older browsers fire no cancel event: when the window regains focus
    // and no change arrived shortly after, the dialog was dismissed.
    const onFocus = () => {
      timer = setTimeout(() => finish(input.files && input.files.length ? [...input.files] : []), 1000);
    };
    pendingPicks.set(input, finish);
    input.value = '';
    input.onchange = () => finish([...input.files]);
    input.oncancel = () => finish([]);
    input.addEventListener('cancel', () => finish([]), { once: true });
    window.addEventListener('focus', onFocus, { once: true });
    input.click();
  });
}

export async function openFiles() {
  if (native) return (await native.openFiles()).map((f) => new NativeFile(f));
  return pickWithInput(document.getElementById('file-input'));
}

// A camera calibration backup (.tar), or null when cancelled.
export async function openCalibrationFile() {
  if (native) return (await native.openFiles({ kind: 'calibration' }).then((f) => f.map((x) => new NativeFile(x))))[0] || null;
  return (await pickWithInput(document.getElementById('cal-input')))[0] || null;
}

// (a camera's card: its light fields; a folder: every photo, with the thumbnails, the .xmp settings and the other files that go with photos beside them)
const PHOTO_FILE = /\.(lfr|lfp|lri)$/i;
const FOLDER_FILE = new RegExp(`${LF_FILE.source}|\\.xmp$|${COMPANION_FILE.source}`, 'i');
const CALIBRATION_FILE = /\.(json|bin|txt|gct|hst|raw)$/i;

async function walkDirectory(handle, prefix, out, wanted = PHOTO_FILE) {
  for await (const entry of handle.values()) {
    if (entry.name.startsWith('.')) continue;
    const path = prefix + entry.name;
    if (entry.kind === 'directory') {
      await walkDirectory(entry, path + '/', out, wanted);
    } else if (wanted.test(entry.name)) {
      const file = await entry.getFile();
      out.push({ name: entry.name, path, size: file.size, file });
    }
  }
}

// In a browser the camera shows up as a removable drive (USB mass storage).
// Ask the user to pick it (or its DCIM folder) and collect light field files.
export async function pickCameraFolder() {
  if (window.showDirectoryPicker) {
    try {
      const dir = await window.showDirectoryPicker({ id: 'lytro-camera', mode: 'read' });
      return { ...(await listCameraFolder(dir)), dir };
    } catch (err) {
      // Cancelled by the user: stop. Not allowed here (e.g. inside an
      // embedded frame): fall back to the folder input below.
      if (err && err.name === 'AbortError') throw err;
    }
  }
  const files = await pickWithInput(document.getElementById('dir-input'));
  return {
    source: files.length ? files[0].webkitRelativePath.split('/')[0] : '',
    files: files.filter((f) => /\.(lfr|lfp|lri)$/i.test(f.name)).map((f) => ({ name: f.name, path: f.webkitRelativePath, size: f.size, file: f })),
  };
}

// The light field files in a folder chosen earlier (a FileSystemDirectoryHandle).
export async function listCameraFolder(dir) {
  const out = [];
  await walkDirectory(dir, dir.name + '/', out);
  return { source: dir.name, files: out };
}

// The camera's drive, remembered between plug-ins (browsers that can keep
// folder handles): IndexedDB holds the handle; reading it again needs the
// user's permission, which the browser may keep or ask for again.
const HANDLE_DB = 'illuminator-handles';

function handleStore(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(HANDLE_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('handles');
    open.onerror = () => reject(open.error);
    // Another tab holds an older connection open: do not wait forever.
    open.onblocked = () => reject(new Error(tr('the_handle_store_is_in_use')));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('handles', mode);
        const req = run(tx.objectStore('handles'));
        tx.oncomplete = () => {
          db.close();
          resolve(req && req.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error || new Error(tr('the_handle_store_transaction_was_aborted')));
        };
      } catch (err) {
        // For example a DataCloneError from put().
        db.close();
        reject(err);
      }
    };
  });
}

export async function rememberCameraFolder(dir) {
  try {
    await handleStore('readwrite', (store) => store.put(dir, 'camera'));
  } catch {
    // Not kept: the drive is chosen again next time.
  }
}

export async function recallCameraFolder() {
  try {
    return (await handleStore('readonly', (store) => store.get('camera'))) || null;
  } catch {
    return null;
  }
}

// Asks for a folder (a Lytro Desktop library, a copy of a camera card) and
// lists the photos and thumbnails in it and all its subfolders:
// { name, files: [{ path, file }] } with paths relative to the folder, or
// null when cancelled. `library` (the desktop app): the folder may be another
// kind of library this build imports, returned as `other` (electron/ipc.cjs).
export async function pickFolder(title, { calibration = false, library = false } = {}) {
  const wanted = calibration ? CALIBRATION_FILE : FOLDER_FILE;
  if (native) {
    const r = await native.pickFolder(title, library ? { library: true } : undefined);
    if (r && r.other) return { name: r.name, files: [], other: r.other };
    return r ? { name: r.name, files: r.files.map((f) => ({ path: f.rel, file: new NativeFile(f) })) } : null;
  }
  if (window.showDirectoryPicker) {
    try {
      const dir = await window.showDirectoryPicker({ id: 'lytro-library', mode: 'read' });
      const out = [];
      await walkDirectory(dir, '', out, wanted);
      return { name: dir.name, files: out.map((e) => ({ path: e.path, file: e.file })) };
    } catch (err) {
      if (err && err.name === 'AbortError') return null;
    }
  }
  const files = await pickWithInput(document.getElementById('dir-input'));
  if (!files.length) return null;
  const strip = (p) => p.split('/').slice(1).join('/');
  return {
    name: files[0].webkitRelativePath.split('/')[0],
    files: files.filter((f) => wanted.test(f.name)).map((f) => ({ path: strip(f.webkitRelativePath), file: f })),
  };
}

// Lytro Desktop's edits file for a picture (its views carry the recipe).
export function isSidecarName(name) {
  return /(^|\.)view\.lfp$/i.test(name);
}

// The edits file next to `file` on disk (desktop app only), or null.
export async function findSidecar(file) {
  if (!native || !native.findSidecar || !(file instanceof NativeFile)) return null;
  try {
    const found = await native.findSidecar(file.path);
    return found ? new NativeFile(found) : null;
  } catch {
    return null;
  }
}

// Any photo the app opens (core/photoformats.js).
export function isLightFieldName(name) {
  return LF_FILE.test(name);
}

// The scripting interface (ui/api.js) takes saved files itself instead of the browser's or the desktop app's save step.
let downloadHook = null;
export function captureDownloads(fn) {
  downloadHook = fn;
}

// The desktop app gets a big file (a long video) in pieces of this many bytes, not at once (electron/ipc.cjs save-begin).
export const SAVE_PIECE = 64 * 1024 * 1024;
async function saveInPieces(blob, name, folder) {
  const s = await native.saveBegin(name, folder);
  if (!s) return null;
  let ok = false;
  try {
    for (let at = 0; at < blob.size; at += SAVE_PIECE) await native.savePart(s.id, new Uint8Array(await blob.slice(at, at + SAVE_PIECE).arrayBuffer()));
    ok = true;
  } finally {
    await native.saveEnd(s.id, ok);
  }
  return s.path;
}
const inPieces = (blob) => native && native.saveBegin && blob.size > SAVE_PIECE;

export async function download(blob, name) {
  if (downloadHook) return downloadHook(blob, name);
  if (native) {
    if (inPieces(blob)) await saveInPieces(blob, name, null);
    else await native.saveFile(name, new Uint8Array(await blob.arrayBuffer()));
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---- where renders are saved (Settings > Saving) ----------------------------------------------------------------------------------------------------------------
//
// 'ask': where to save each picture or video is asked (the desktop app's save dialog; in a browser that can, its save picker); 'folder': every render goes to one
// chosen folder, remembered (the desktop app keeps the folder in its settings, so the page can write only there; a browser keeps the folder's handle and asks for
// permission again when it needs to); 'downloads' (a browser only): the browser's downloads folder, as its settings say. A name already in the folder gets " (2)".
const OUTPUT_MODE_KEY = 'illuminator.outputMode';
let outputDir = null;
let outputHandle = null;
let outputReady = null;

export const outputChoices = {
  ask: !!native || (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function'),
  folder: !!(native && native.chooseOutputFolder) || (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'),
  downloads: !native,
};

// Reads the remembered folder (once; every call waits for it).
export function outputInit() {
  outputReady ||= (async () => {
    try {
      if (native && native.getOutputFolder) outputDir = await native.getOutputFolder();
      else if (!native) outputHandle = (await handleStore('readonly', (store) => store.get('output'))) || null;
    } catch {
      // (no folder remembered)
    }
  })();
  return outputReady;
}

export function outputMode() {
  let m = null;
  try {
    m = localStorage.getItem(OUTPUT_MODE_KEY);
  } catch {
    // (no storage: the default)
  }
  if (m && outputChoices[m]) return m;
  return native ? 'ask' : 'downloads';
}

export function setOutputMode(mode) {
  if (!outputChoices[mode]) return;
  try {
    localStorage.setItem(OUTPUT_MODE_KEY, mode);
  } catch {
    // (kept for this visit only)
  }
}

// The chosen folder's name (its path in the desktop app), or null.
export function outputFolderName() {
  return native ? outputDir : outputHandle ? outputHandle.name : null;
}

// Asks for the folder renders are saved to; true when one was chosen. `use` (Settings and Render Settings > Save to): every save goes there from now on (the mode
// becomes 'folder'); without it (the render queue's folder) only the queue's files do, and Save and Export keep asking.
export async function chooseOutputFolder({ use = true } = {}) {
  if (native && native.chooseOutputFolder) {
    const dir = await native.chooseOutputFolder();
    if (!dir) return false;
    outputDir = dir;
  } else if (!native && typeof window.showDirectoryPicker === 'function') {
    let dir;
    try {
      dir = await window.showDirectoryPicker({ id: 'illuminator-renders', mode: 'readwrite' });
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
      throw err;
    }
    outputHandle = dir;
    await handleStore('readwrite', (store) => store.put(dir, 'output')).catch(() => {});
  } else return false;
  if (use) setOutputMode('folder');
  return true;
}

// Forgets the folder (the mode goes back to asking, or to the downloads folder).
export async function forgetOutputFolder() {
  if (native && native.forgetOutputFolder) await native.forgetOutputFolder();
  outputDir = null;
  if (!native) {
    outputHandle = null;
    await handleStore('readwrite', (store) => store.delete('output')).catch(() => {});
  }
  setOutputMode(native ? 'ask' : 'downloads');
}

// A free name in a browser folder: "name.ext", else "name (2).ext", ...
async function freeName(dir, name) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 1; n < 10000; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    try {
      await dir.getFileHandle(candidate);
    } catch {
      return candidate;
    }
  }
  return `${stem} (${Date.now()})${ext}`;
}

async function writeToHandle(dir, blob, name) {
  if ((await dir.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') return null;
  const file = await dir.getFileHandle(await freeName(dir, name), { create: true });
  const w = await file.createWritable();
  await w.write(blob);
  await w.close();
  return file.name;
}

// Saves a render (a picture, a video, a 3D image, a lenticular print) where Settings > Saving says. `batch` (the render queue): never asks; without a folder,
// a browser uses its downloads folder and the desktop app wants a folder chosen. Returns where it went (a path or a name), or null when the person cancelled.
export async function saveRender(blob, name, { batch = false } = {}) {
  if (downloadHook) return downloadHook(blob, name);
  await outputInit();
  const mode = outputMode();
  const useFolder = mode === 'folder' || batch;
  // (a file the desktop app made itself, { madeFile }: moved where the setting says)
  if (blob && blob.madeFile && native && native.saveMade) {
    if (batch && !outputDir) throw new Error(tr('no_folder_was_chosen_for_the'));
    return native.saveMade(blob.madeFile, name, useFolder && outputDir ? outputDir : null);
  }
  if (useFolder && native && outputDir && native.writeOutput) return inPieces(blob) ? saveInPieces(blob, name, outputDir) : native.writeOutput(outputDir, name, new Uint8Array(await blob.arrayBuffer()));
  if (useFolder && !native && outputHandle) {
    try {
      const saved = await writeToHandle(outputHandle, blob, name);
      if (saved) return saved;
    } catch {
      // (the folder is gone or not allowed: the downloads folder instead)
    }
  }
  if (batch && native) throw new Error(tr('no_folder_was_chosen_for_the'));
  if (!batch && !native && mode === 'ask' && typeof window.showSaveFilePicker === 'function') {
    const ext = (name.match(/\.[^.]+$/) || [''])[0];
    let file;
    try {
      // (the browser opens the picker where the last file with the same id was saved: pictures and videos each in their last folder)
      const id = /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(name) ? 'illuminator-video' : 'illuminator-render';
      file = await window.showSaveFilePicker({ id, suggestedName: name, ...(ext ? { types: [{ description: ext.slice(1).toUpperCase(), accept: { [blob.type || 'application/octet-stream']: [ext] } }] } : {}) });
    } catch (err) {
      if (err && err.name === 'AbortError') return null;
      throw err;
    }
    const w = await file.createWritable();
    await w.write(blob);
    await w.close();
    return file.name;
  }
  await download(blob, name);
  return name;
}
