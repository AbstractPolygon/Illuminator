// The preview worker (ui/previewmirror.js) set to a share of the Resolution, for a raw photo's reduced preview frames (Animation > Preview > Resolution).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PreviewMirror } from '../app/js/ui/previewmirror.js';

function fakePrimary() {
  return { pending: new Map(), request: async () => ({}) };
}

function fakeEngine(calls) {
  return { pending: new Map(), worker: {}, request: async (type, args) => { calls.push([type, args]); return {}; }, cancel: async (kind) => { calls.push(['cancel', kind]); } };
}

test('the settings reach the mirror at its share of the Resolution', () => {
  const m = new PreviewMirror(fakePrimary());
  const args = { settings: { detail: 0.75, ev: 1 } };
  assert.equal(m.scaled('settings', args), args);
  m.setScale(0.5);
  assert.deepEqual(m.scaled('settings', args), { settings: { detail: 0.375, ev: 1 } });
  assert.equal(m.scaled('setLut', args), args);
  // (never a sampler only a few pixels wide)
  m.setScale(0.25);
  assert.equal(m.scaled('settings', { settings: { detail: 0.1 } }).settings.detail, 0.05);
  m.setScale(1);
  assert.equal(m.scale, 1);
  m.setScale(3);
  assert.equal(m.scale, 1);
});

test('changing the share sends the settings again, and a scaled mirror makes no quick previews of the live picture', async () => {
  const primary = fakePrimary();
  const m = new PreviewMirror(primary);
  const calls = [];
  m.engine = fakeEngine(calls);
  m.ready = true;
  primary.request('settings', { settings: { detail: 1 } });
  await m.chain;
  primary.pending.set(1, { type: 'frames' });
  assert.equal(m.quick(), m.engine);
  assert.equal(m.framesEngineNow(0.5), null);
  assert.equal(await m.framesEngine(0.5), m.engine);
  assert.deepEqual(calls.at(-1), ['settings', { settings: { detail: 0.5 } }]);
  assert.equal(m.framesEngineNow(0.5), m.engine);
  assert.equal(m.framesEngineNow(0.25), null);
  assert.equal(m.quick(), primary);
  m.engine.pending.set(2, { type: 'refocusFrames' });
  assert.equal(m.framesPending(), true);
  m.cancel('refocus');
  assert.deepEqual(calls.at(-1), ['cancel', 'refocus']);
});

test('a mirror still opening the photo leaves the frames to the main engine', async () => {
  const m = new PreviewMirror(fakePrimary());
  assert.equal(await m.framesEngine(0.5), null);
  m.engine = fakeEngine([]);
  m.opening = true;
  assert.equal(await m.framesEngine(0.5), null);
});
