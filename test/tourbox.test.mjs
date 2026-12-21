import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { decodeTourBox, tourBoxKey, TOURBOX_KEYS, TOURBOX_USB } from '../app/js/ui/tourbox.js';

const require = createRequire(import.meta.url);
const { isTourBoxPort, isTourBoxName, usbId, installTourBox } = require('../electron/tourbox.cjs');

test('TourBox: buttons are pressed with their code and let go with code + 0x80', () => {
  assert.deepEqual(decodeTourBox(0x01), { control: 'side', press: true });
  assert.deepEqual(decodeTourBox(0x81), { control: 'side', press: false });
  assert.deepEqual(decodeTourBox(0x00), { control: 'tall', press: true });
  assert.deepEqual(decodeTourBox(0x80), { control: 'tall', press: false });
  assert.deepEqual(decodeTourBox(0x2a), { control: 'tour', press: true });
  assert.deepEqual(decodeTourBox(0x37), { control: 'knob-press', press: true });
  assert.equal(decodeTourBox(0x7e), null);
});

test('TourBox: the knob, dial and scroll wheel click in each direction, and stop', () => {
  assert.deepEqual(decodeTourBox(0x44), { control: 'knob', turn: 1 });
  assert.deepEqual(decodeTourBox(0x04), { control: 'knob', turn: -1 });
  assert.deepEqual(decodeTourBox(0x4f), { control: 'dial', turn: 1 });
  assert.deepEqual(decodeTourBox(0x0f), { control: 'dial', turn: -1 });
  assert.deepEqual(decodeTourBox(0x09), { control: 'scroll', turn: 1 });
  assert.deepEqual(decodeTourBox(0x49), { control: 'scroll', turn: -1 });
  assert.deepEqual(decodeTourBox(0xc4), { control: 'knob', stop: true });
  assert.deepEqual(decodeTourBox(0x89), { control: 'scroll', stop: true });
  // the scroll wheel's press is not its stop
  assert.deepEqual(decodeTourBox(0x8a), { control: 'scroll-press', press: false });
});

test('TourBox: each control sends the key the wiki lists; stops and let-go buttons send nothing', () => {
  assert.deepEqual(tourBoxKey({ control: 'knob', turn: 1 }), { key: ']', code: 'BracketRight' });
  assert.deepEqual(tourBoxKey({ control: 'dial', turn: -1 }), { key: '{', code: 'BracketLeft', shiftKey: true });
  assert.deepEqual(tourBoxKey({ control: 'scroll', turn: 1 }), { key: '.', code: 'Period' });
  assert.deepEqual(tourBoxKey({ control: 'side', press: true }), { key: 'z', code: 'KeyZ', ctrlKey: true });
  assert.equal(tourBoxKey({ control: 'side', press: false }), null);
  assert.equal(tourBoxKey({ control: 'knob', stop: true }), null);
  assert.equal(tourBoxKey({ control: 'dial-press', press: true }), null);
  assert.equal(tourBoxKey(null), null);
  for (const [name, k] of Object.entries(TOURBOX_KEYS)) assert.ok(k.key && k.code, name);
});

test('TourBox: the desktop app gives the page only a TourBox', () => {
  assert.equal(usbId('1155'), 0x0483);
  assert.equal(usbId('0x5740'), 0x5740);
  assert.equal(usbId(0x5741), 0x5741);
  for (const f of TOURBOX_USB) assert.equal(isTourBoxPort({ vendorId: String(f.usbVendorId), productId: String(f.usbProductId) }), true);
  assert.equal(isTourBoxPort({ vendorId: '1155', productId: '22336' }), true);
  assert.equal(isTourBoxPort({ vendorId: '9025', productId: '67' }), false); // an Arduino
  assert.equal(isTourBoxPort({ vendorId: '1155', productId: '14155' }), false); // another STMicroelectronics device
  assert.equal(isTourBoxPort(null), false);
  assert.equal(isTourBoxName('TourBox Elite'), true);
  assert.equal(isTourBoxName('tourbox neo'), true);
  assert.equal(isTourBoxName('My Keyboard'), false);
  assert.equal(isTourBoxName(undefined), false);
});

test('TourBox: the desktop app picks the TourBox from the ports and Bluetooth devices offered', () => {
  const handlers = {};
  const wcHandlers = {};
  const app = { on: (ev, fn) => { handlers[`app:${ev}`] = fn; } };
  const session = { on: (ev, fn) => { handlers[ev] = fn; } };
  installTourBox({ app, session });
  let prevented = 0;
  const event = { preventDefault: () => { prevented++; } };
  const picks = [];
  handlers['select-serial-port'](event, [{ portId: 'a', vendorId: '9025', productId: '67' }, { portId: 'b', vendorId: '1155', productId: '22337' }], null, (id) => picks.push(id));
  handlers['select-serial-port'](event, [{ portId: 'a', vendorId: '9025', productId: '67' }], null, (id) => picks.push(id));
  assert.deepEqual(picks, ['b', '']);
  handlers['app:web-contents-created'](null, { on: (ev, fn) => { wcHandlers[ev] = fn; } });
  const bt = [];
  const cb = (id) => bt.push(id);
  wcHandlers['select-bluetooth-device'](event, [{ deviceId: '1', deviceName: 'Speaker' }], cb);
  assert.deepEqual(bt, []); // still looking
  wcHandlers['select-bluetooth-device'](event, [{ deviceId: '1', deviceName: 'Speaker' }, { deviceId: '2', deviceName: 'TourBox Elite' }], cb);
  assert.deepEqual(bt, ['2']);
  assert.equal(prevented, 4);
});
