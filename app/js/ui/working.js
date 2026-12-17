// Whether the app is working (the progress bar is up: a photo opening, a render, an export; the Render Queue running a job). The desktop app keeps full speed while
// it is, also with another app in front or the window covered or minimized (electron/working.cjs); otherwise the system slows it down and a render stalls. Each
// part of the page says for itself (`reason`); the desktop app hears only when the whole page starts or stops working. Nothing happens in a browser.
import { native } from '../platform.js';

const reasons = new Set();
let told = false;

export function setWorking(reason, on) {
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  const now = reasons.size > 0;
  if (now === told) return;
  told = now;
  if (native && typeof native.setWorking === 'function') {
    try {
      native.setWorking(now);
    } catch (err) {
      console.warn('Could not tell the app it is working', err);
    }
  }
}

export const isWorking = () => told;
