// Bridge between the app and the main process: exposes window.lytroNative
// (see app/js/platform.js). Only these calls are available to the page.

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_e, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('lytroNative', {
  // The architecture this app was built for ('x64', 'arm64'): the update notice lists only that one.
  arch: process.arch,
  openFiles: (options) => ipcRenderer.invoke('open-files', options),
  readFile: (path) => ipcRenderer.invoke('read-file', path),
  findSidecar: (path) => ipcRenderer.invoke('find-sidecar', path),
  readRange: (path, offset, length) => ipcRenderer.invoke('read-range', path, offset, length),
  listCameras: () => ipcRenderer.invoke('list-cameras'),
  cameraProblems: () => ipcRenderer.invoke('camera-problems'),
  cameraWifiNetworks: () => ipcRenderer.invoke('camera-wifi-networks'),
  connectCameraWifi: (options) => ipcRenderer.invoke('camera-wifi-connect', options),
  disconnectCameraWifi: (id) => ipcRenderer.invoke('camera-wifi-disconnect', id),
  cameraThumbnail: (cameraId, fileId) => ipcRenderer.invoke('camera-thumbnail', cameraId, fileId),
  libraryDir: () => ipcRenderer.invoke('library-dir'),
  systemMemory: () => ipcRenderer.invoke('system-memory'),
  setMemoryLimits: (limits) => ipcRenderer.invoke('set-memory-limits', limits),
  chooseLibraryDir: () => ipcRenderer.invoke('choose-library-dir'),
  libraries: () => ipcRenderer.invoke('libraries'),
  addLibrary: () => ipcRenderer.invoke('add-library'),
  switchLibrary: (dir) => ipcRenderer.invoke('switch-library', dir),
  renameLibrary: (dir, name) => ipcRenderer.invoke('rename-library', dir, name),
  removeLibrary: (dir) => ipcRenderer.invoke('remove-library', dir),
  importFromCamera: (cameraId, fileIds) => ipcRenderer.invoke('import-from-camera', cameraId, fileIds),
  saveFile: (name, bytes) => ipcRenderer.invoke('save-file', name, bytes),
  chooseOutputFolder: () => ipcRenderer.invoke('choose-output-folder'),
  getOutputFolder: () => ipcRenderer.invoke('get-output-folder'),
  forgetOutputFolder: () => ipcRenderer.invoke('forget-output-folder'),
  writeOutput: (folder, name, bytes) => ipcRenderer.invoke('write-output', folder, name, bytes),
  // (a big file in pieces: begin, the parts in order, end)
  saveBegin: (name, folder) => ipcRenderer.invoke('save-begin', name, folder),
  saveMade: (file, name, folder) => ipcRenderer.invoke('save-made', file, name, folder),
  savePart: (id, bytes) => ipcRenderer.invoke('save-part', id, bytes),
  saveEnd: (id, ok) => ipcRenderer.invoke('save-end', id, ok),
  pickFolder: (title, opts) => ipcRenderer.invoke('pick-folder', title, opts),
  // What electron/photoformats.cjs adds (extraHandlers): channels named "extra-<name>".
  extra: (name, ...args) => ipcRenderer.invoke(`extra-${String(name).replace(/[^a-z0-9-]/gi, '')}`, ...args),
  library: {
    list: (rel) => ipcRenderer.invoke('lib-list', rel),
    readText: (rel) => ipcRenderer.invoke('lib-read-text', rel),
    write: (rel, data) => ipcRenderer.invoke('lib-write', rel, data),
    copyIn: (src, rel) => ipcRenderer.invoke('lib-copy-in', src, rel),
    stat: (rel) => ipcRenderer.invoke('lib-stat', rel),
    move: (from, to) => ipcRenderer.invoke('lib-move', from, to),
    // options.permanent: true deletes where the trash cannot take the item.
    remove: (rel, options) => ipcRenderer.invoke('lib-remove', rel, options),
    open: (rel) => ipcRenderer.invoke('lib-open', rel),
  },
  cameraUsbConnected: () => ipcRenderer.send('camera-usb-connected'),
  // The page is working (true) or done (false): the app keeps full speed while another app is in front (electron/working.cjs).
  setWorking: (on) => ipcRenderer.send('set-working', !!on),
  onCamerasChanged: (callback) => subscribe('cameras-changed', callback),
  onImportProgress: (callback) => subscribe('import-progress', callback),
  // Files the system hands to the app (file association, second launch): [{ path, name, size }].
  onOpenPaths: (callback) => subscribe('open-paths', callback),
  onMenu: (callback) => subscribe('menu', callback),
});
