'use strict';
// Keeps the app at full speed while it works (a render, an export, the Render Queue, a photo being prepared), also when another app is in front or the window is
// covered or minimized. Chromium slows a page it thinks is out of sight (its timers run once a second, later once a minute), and macOS puts an app that is out of
// sight to sleep (App Nap): either stalled a render as soon as the person switched to another app. While the page says it is working, its window is not slowed
// (webContents.setBackgroundThrottling) and the system is asked not to suspend the app (powerSaveBlocker 'prevent-app-suspension', which also keeps the computer
// from going to sleep, not the screen). When the work is done the window is slowed in the background again, to save power.
//
// createWorking({ powerSaveBlocker }) returns set(webContents, on), the 'set-working' channel's handler (electron/ipc.cjs).
function createWorking({ powerSaveBlocker }) {
  const busy = new Set(); // webContents that are working
  const watched = new WeakSet(); // webContents whose closing is watched (once each)
  let blocker = null;

  function update() {
    if (busy.size && blocker == null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    else if (!busy.size && blocker != null) {
      if (powerSaveBlocker.isStarted(blocker)) powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  }

  function set(contents, on) {
    if (!contents) return;
    on = !!on;
    if (on === busy.has(contents)) return;
    if (on) {
      busy.add(contents);
      // (a window that closes while working lets the system go)
      if (!watched.has(contents)) {
        watched.add(contents);
        contents.once('destroyed', () => {
          busy.delete(contents);
          update();
        });
      }
    } else busy.delete(contents);
    if (!contents.isDestroyed()) contents.setBackgroundThrottling(!on);
    update();
  }

  return { set, get working() { return busy.size > 0; } };
}

module.exports = { createWorking };
