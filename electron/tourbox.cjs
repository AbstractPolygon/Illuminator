'use strict';
// A TourBox connected straight to the app (app/js/ui/tourbox.js): the page opens it with Web Serial (USB) or Web Bluetooth, and Electron asks the main process which
// port or device to give it. Only a TourBox is ever given: its USB IDs, or a Bluetooth name that starts with "TourBox". Pure predicates, so they can be tested without
// a window; installTourBox wires them to Electron's events.

// The TourBox Neo, Elite and Elite Plus over USB: a serial port (USB CDC) with STMicroelectronics' vendor ID.
const TOURBOX_VENDOR = 0x0483;
const TOURBOX_PRODUCTS = new Set([0x5740, 0x5741]);

// Electron gives the IDs as decimal strings ('1155'); numbers and '0x' strings are read too.
function usbId(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).trim();
  if (!s) return NaN;
  return /^0x/i.test(s) ? parseInt(s, 16) : parseInt(s, 10);
}

function isTourBoxPort(port) {
  return !!port && usbId(port.vendorId) === TOURBOX_VENDOR && TOURBOX_PRODUCTS.has(usbId(port.productId));
}

const isTourBoxName = (name) => /^tourbox/i.test(String(name || '').trim());

// How long the app looks for a TourBox over Bluetooth before it gives up (the page then says none was found).
const BLUETOOTH_SEARCH_MS = 15000;

function installTourBox({ app, session }) {
  // USB: the page's requestPort() gets the TourBox that is plugged in, or nothing (it then says none was found).
  session.on('select-serial-port', (event, ports, _wc, callback) => {
    event.preventDefault();
    const port = ports.find(isTourBoxPort);
    callback(port ? port.portId : '');
  });
  // Bluetooth: the list grows as devices are found; the first TourBox in it is given, or nothing once the search has run long enough.
  app.on('web-contents-created', (_e, wc) => {
    let pending = null;
    wc.on('select-bluetooth-device', (event, devices, callback) => {
      event.preventDefault();
      if (!pending || pending.callback !== callback) {
        if (pending) clearTimeout(pending.timer);
        pending = { callback, timer: setTimeout(() => { if (pending && pending.callback === callback) { pending = null; callback(''); } }, BLUETOOTH_SEARCH_MS) };
      }
      const device = devices.find((d) => isTourBoxName(d.deviceName));
      if (!device) return;
      clearTimeout(pending.timer);
      pending = null;
      callback(device.deviceId);
    });
  });
}

module.exports = { isTourBoxPort, isTourBoxName, usbId, installTourBox, TOURBOX_VENDOR, TOURBOX_PRODUCTS };
