// A TourBox (Neo, Elite, Elite Plus) connected straight to the app, without TourBox Console: over USB (Web Serial; the TourBox is a serial port) or Bluetooth
// (Web Bluetooth). Once it is sent an unlock message it reports each event as one byte: a button's code when it is pressed and that code + 0x80 when it is let go; the
// knob, the scroll wheel and the dial a code for each click in either direction, and that code + 0x80 when they stop. Each control acts as a key of the app (wiki,
// Keyboard Shortcuts): the knob moves the chosen slider, the scroll wheel chooses it, and so on (TOURBOX_KEYS), so it does what that key does wherever you are.
// The desktop app gives the page only a TourBox (electron/tourbox.cjs).
import { tr } from '../i18n.js';

const hex = (s) => new Uint8Array(s.match(/../g).map((b) => parseInt(b, 16)));
// Sent first, over USB and Bluetooth alike: without it the TourBox reports nothing.
const UNLOCK = hex('5500078894001afe');
// The settings TourBox Console sends next (which control reports which code), with the Elite's haptic feedback off.
const SETUP = hex('b5005d04' + '00050006000700080009000b000c000d' + '000e000f0026002700280029003b003c003d003e' + '003f004000410042004300440045004600470048'
  + '0049004a004b004c004d004e004f005000510052' + '0053005400a800a900aa00ab00fe');
// What the TourBox sends back to these is a reply, not input: a burst this long, or anything in the moments after they are sent.
const REPLY_BYTES = 20;
const REPLY_MS = 600;

export const TOURBOX_USB = [{ usbVendorId: 0x0483, usbProductId: 0x5740 }, { usbVendorId: 0x0483, usbProductId: 0x5741 }];
const BT_SERVICE = 0xfff0;
const BT_NOTIFY = 0xfff1;
const BT_WRITE = 0xfff2;

const BUTTONS = { 0x00: 'tall', 0x01: 'side', 0x02: 'top', 0x03: 'short', 0x0a: 'scroll-press', 0x10: 'up', 0x11: 'down', 0x12: 'left', 0x13: 'right', 0x22: 'c1', 0x23: 'c2', 0x2a: 'tour', 0x37: 'knob-press', 0x38: 'dial-press' };
// Turned one click: the knob and the dial clockwise +1; the scroll wheel rolled down +1 (the next slider, further down the panel).
const TURNS = { 0x44: ['knob', 1], 0x04: ['knob', -1], 0x4f: ['dial', 1], 0x0f: ['dial', -1], 0x09: ['scroll', 1], 0x49: ['scroll', -1] };

// One byte from the TourBox: { control, turn: +1 or -1 } for a click of the knob, scroll wheel or dial, { control, stop: true } when it stops,
// { control, press: true or false } for a button pressed or let go; null for anything else.
export function decodeTourBox(byte) {
  const turn = TURNS[byte];
  if (turn) return { control: turn[0], turn: turn[1] };
  const low = byte & 0x7f;
  if (byte & 0x80 && TURNS[low]) return { control: TURNS[low][0], stop: true };
  if (BUTTONS[low] !== undefined) return { control: BUTTONS[low], press: !(byte & 0x80) };
  return null;
}

// The key each control sends (the keys in the wiki's Keyboard Shortcuts). Turns: name+ (clockwise, or the scroll wheel down) and name−.
export const TOURBOX_KEYS = {
  'knob+': { key: ']', code: 'BracketRight' },
  'knob-': { key: '[', code: 'BracketLeft' },
  'dial+': { key: '}', code: 'BracketRight', shiftKey: true },
  'dial-': { key: '{', code: 'BracketLeft', shiftKey: true },
  'scroll+': { key: '.', code: 'Period' },
  'scroll-': { key: ',', code: 'Comma' },
  'scroll-press': { key: '\\', code: 'Backslash' },
  'knob-press': { key: '\\', code: 'Backslash' },
  up: { key: '<', code: 'Comma', shiftKey: true },
  down: { key: '>', code: 'Period', shiftKey: true },
  left: { key: '-', code: 'Minus' },
  right: { key: '=', code: 'Equal' },
  c1: { key: '0', code: 'Digit0' },
  c2: { key: '1', code: 'Digit1' },
  side: { key: 'z', code: 'KeyZ', ctrlKey: true },
  top: { key: 'y', code: 'KeyY', ctrlKey: true },
  tall: { key: ' ', code: 'Space' },
  short: { key: 'd', code: 'KeyD' },
  tour: { key: 'f', code: 'KeyF' },
};

// The key for one decoded event (null when it does nothing: a stop, a button let go, a control with no key).
export function tourBoxKey(e) {
  if (!e || e.stop || e.press === false) return null;
  const name = e.turn ? `${e.control}${e.turn > 0 ? '+' : '-'}` : e.control;
  return TOURBOX_KEYS[name] || null;
}

function sendKey(k) {
  const target = document.activeElement || document.body;
  const init = { key: k.key, code: k.code, shiftKey: !!k.shiftKey, ctrlKey: !!k.ctrlKey, bubbles: true, cancelable: true };
  target.dispatchEvent(new KeyboardEvent('keydown', init));
  target.dispatchEvent(new KeyboardEvent('keyup', init));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PREF = 'illuminator.tourbox'; // 'usb' or 'bluetooth': connect again when the app starts; '' after Disconnect

export function tourBoxSupport() {
  return { usb: !!(globalThis.navigator && navigator.serial), bluetooth: !!(globalThis.navigator && navigator.bluetooth) };
}

// onStatus({ state: 'off' | 'connecting' | 'on' | 'lost' | 'error', name, via, message }) after every change.
export function initTourBox({ onStatus = () => {} } = {}) {
  const support = tourBoxSupport();
  let link = null;
  let quietUntil = 0;
  const status = (s) => onStatus(s);
  const handle = (bytes) => {
    if (bytes.length >= REPLY_BYTES || performance.now() < quietUntil) return;
    for (const b of bytes) {
      const k = tourBoxKey(decodeTourBox(b));
      if (k) sendKey(k);
    }
  };

  async function openSerial(port) {
    status({ state: 'connecting' });
    await port.open({ baudRate: 115200 });
    let reader = null;
    let closing = false;
    try {
      const writer = port.writable.getWriter();
      quietUntil = performance.now() + 10000;
      await writer.write(UNLOCK);
      await sleep(300);
      await writer.write(SETUP);
      writer.releaseLock();
      quietUntil = performance.now() + REPLY_MS;
      reader = port.readable.getReader();
    } catch (err) {
      await port.close().catch(() => {});
      throw err;
    }
    const info = port.getInfo();
    const me = {
      via: 'usb',
      port,
      name: info.usbProductId === 0x5741 ? 'TourBox Elite' : 'TourBox',
      close: async () => {
        closing = true;
        await reader.cancel().catch(() => {});
      },
    };
    link = me;
    status({ state: 'on', name: me.name, via: 'usb' });
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) handle(value);
        }
      } catch {
        // unplugged: the read fails
      }
      reader.releaseLock();
      await port.close().catch(() => {});
      if (link === me) {
        link = null;
        status({ state: closing ? 'off' : 'lost', via: me.via });
      }
    })();
  }

  async function openBluetooth(device) {
    status({ state: 'connecting' });
    const server = await device.gatt.connect();
    try {
      const service = await server.getPrimaryService(BT_SERVICE);
      const notify = await service.getCharacteristic(BT_NOTIFY);
      const write = await service.getCharacteristic(BT_WRITE);
      const send = (bytes) => (write.writeValueWithoutResponse ? write.writeValueWithoutResponse(bytes) : write.writeValue(bytes));
      quietUntil = performance.now() + 10000;
      notify.addEventListener('characteristicvaluechanged', (e) => {
        const v = e.target.value;
        handle(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
      });
      await notify.startNotifications();
      await sleep(100);
      await send(UNLOCK);
      await sleep(100);
      // Bluetooth carries 20 bytes a message.
      for (let i = 0; i < SETUP.length; i += 20) {
        await send(SETUP.slice(i, i + 20));
        await sleep(10);
      }
      quietUntil = performance.now() + REPLY_MS;
    } catch (err) {
      device.gatt.disconnect();
      throw err;
    }
    let closing = false;
    const me = {
      via: 'bluetooth',
      name: device.name || 'TourBox',
      close: async () => {
        closing = true;
        device.gatt.disconnect();
      },
    };
    link = me;
    device.addEventListener('gattserverdisconnected', () => {
      if (link !== me) return;
      link = null;
      status({ state: closing ? 'off' : 'lost', via: me.via });
    }, { once: true });
    status({ state: 'on', name: me.name, via: 'bluetooth' });
  }

  const failed = (err) => {
    const name = err && err.name;
    if (name === 'NotFoundError') return status({ state: 'error', message: tr('tourbox_not_found') });
    if (name === 'InvalidStateError' || name === 'NetworkError') return status({ state: 'error', message: tr('tourbox_in_use') });
    if (name === 'SecurityError') return status({ state: 'error', message: tr('tourbox_not_allowed') });
    return status({ state: 'error', message: tr('tourbox_failed', { message: (err && err.message) || String(err) }) });
  };

  async function connect(via) {
    if (link) await disconnect();
    try {
      if (via === 'usb') await openSerial(await navigator.serial.requestPort({ filters: TOURBOX_USB }));
      else {
        if (navigator.bluetooth.getAvailability && !(await navigator.bluetooth.getAvailability())) {
          status({ state: 'error', message: tr('tourbox_no_bluetooth') });
          return;
        }
        await openBluetooth(await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'TourBox' }], optionalServices: [BT_SERVICE] }));
      }
      localStorage.setItem(PREF, via);
    } catch (err) {
      failed(err);
    }
  }

  async function disconnect() {
    localStorage.setItem(PREF, '');
    const l = link;
    if (!l) return status({ state: 'off' });
    await l.close();
  }

  const isTourBoxPort = (port) => {
    const i = port.getInfo();
    return TOURBOX_USB.some((f) => f.usbVendorId === i.usbVendorId && f.usbProductId === i.usbProductId);
  };

  // A TourBox connected before is connected again when the app starts and when it is plugged back in (USB), without asking.
  async function reconnect() {
    const pref = localStorage.getItem(PREF);
    try {
      if (pref === 'usb' && support.usb) {
        const port = (await navigator.serial.getPorts()).find(isTourBoxPort);
        if (port) await openSerial(port);
      } else if (pref === 'bluetooth' && support.bluetooth && navigator.bluetooth.getDevices) {
        const device = (await navigator.bluetooth.getDevices()).find((d) => /^tourbox/i.test(d.name || ''));
        if (device) await openBluetooth(device);
      }
    } catch (err) {
      failed(err);
    }
  }
  if (support.usb) {
    navigator.serial.addEventListener('connect', (e) => {
      if (!link && localStorage.getItem(PREF) === 'usb' && isTourBoxPort(e.target)) openSerial(e.target).catch(failed);
    });
  }
  status({ state: 'off' });
  reconnect();

  return { connect, disconnect, support, connected: () => (link ? { name: link.name, via: link.via } : null) };
}
