// The app keeps full speed while it works, also with another app in front: the window is not slowed in the background and the system does not suspend the app
// (electron/working.cjs), as long as the page says it is working (app/js/ui/working.js: the progress bar is up, the Render Queue runs a job).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createWorking } = require('../electron/working.cjs');

function fakes() {
  const blockers = new Set();
  let next = 1;
  const powerSaveBlocker = {
    start: (type) => {
      assert.equal(type, 'prevent-app-suspension');
      blockers.add(next);
      return next++;
    },
    stop: (id) => blockers.delete(id),
    isStarted: (id) => blockers.has(id),
  };
  const contents = () => {
    const c = new EventEmitter();
    c.throttled = true;
    c.destroyed = false;
    c.setBackgroundThrottling = (on) => { c.throttled = on; };
    c.isDestroyed = () => c.destroyed;
    c.destroy = () => { c.destroyed = true; c.emit('destroyed'); };
    return c;
  };
  return { blockers, powerSaveBlocker, contents };
}

test('working: the window runs at full speed and the app is not suspended until the work is done', () => {
  const f = fakes();
  const w = createWorking({ powerSaveBlocker: f.powerSaveBlocker });
  const win = f.contents();
  w.set(win, true);
  assert.equal(win.throttled, false);
  assert.equal(f.blockers.size, 1);
  assert.equal(w.working, true);
  // (saying it again changes nothing: one blocker)
  w.set(win, true);
  assert.equal(f.blockers.size, 1);
  w.set(win, false);
  assert.equal(win.throttled, true);
  assert.equal(f.blockers.size, 0);
  assert.equal(w.working, false);
  // (many rounds of work do not pile up listeners)
  for (let i = 0; i < 20; i++) {
    w.set(win, true);
    w.set(win, false);
  }
  assert.equal(win.listenerCount('destroyed'), 1);
  assert.equal(f.blockers.size, 0);
});

test('working: the system is let go only when every window is done, or closed', () => {
  const f = fakes();
  const w = createWorking({ powerSaveBlocker: f.powerSaveBlocker });
  const a = f.contents();
  const b = f.contents();
  w.set(a, true);
  w.set(b, true);
  assert.equal(f.blockers.size, 1);
  w.set(a, false);
  assert.equal(f.blockers.size, 1);
  assert.equal(a.throttled, true);
  assert.equal(b.throttled, false);
  b.destroy();
  assert.equal(f.blockers.size, 0);
  assert.equal(w.working, false);
  // (a closed window is not touched)
  w.set(b, false);
  w.set(null, true);
  assert.equal(f.blockers.size, 0);
});

test('working: the page tells the desktop app only when it starts or stops working', async () => {
  const calls = [];
  globalThis.window = { lytroNative: { setWorking: (on) => calls.push(on) } };
  try {
    const { setWorking, isWorking } = await import('../app/js/ui/working.js');
    setWorking('progress', true);
    setWorking('queue', true);
    setWorking('progress', false);
    assert.equal(isWorking(), true);
    setWorking('queue', false);
    setWorking('queue', false);
    assert.equal(isWorking(), false);
    assert.deepEqual(calls, [true, false]);
  } finally {
    delete globalThis.window;
  }
});
