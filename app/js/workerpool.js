// What the helper worker pools (viewpool.js, depthpool.js, costpool.js, l16depthpool.js) share: starting the helpers, sending each the same data, and sharing
// independent jobs out among them, each helper taking the next job when it answers, so a slow job does not hold the rest up.
import { tr, sendWords } from './i18n.js';

const helperFailed = () => tr('helper_failed');
const failure = (e, failText) => new Error((e && e.message) || failText());

// Shuts the helpers down.
export function stopHelpers(workers) {
  for (const w of workers) w.terminate();
}

// `count` module workers from `file` (beside this module), each sent the app's words. Throws (having shut down any it made) when they cannot be made.
export function startHelpers(file, count) {
  const workers = [];
  try {
    const url = new URL(file, import.meta.url);
    for (let i = 0; i < count; i++) workers.push(sendWords(new Worker(url, { type: 'module' })));
  } catch (err) {
    stopHelpers(workers);
    throw err;
  }
  return workers;
}

// Sends `message` to every helper, and resolves when each has answered with `ready`.
export function tellAll(workers, message, ready, failText = helperFailed) {
  return Promise.all(workers.map((w) => new Promise((resolve, reject) => {
    w.onmessage = (e) => (e.data.type === ready ? resolve() : reject(new Error(e.data.message || failText())));
    w.onerror = (e) => reject(failure(e, failText));
    w.postMessage(message);
  })));
}

// Shares jobs 0 .. count - 1 out among the helpers: send(w, i) gives helper w job i, and take(answer) is called with each answer. Resolves when no more jobs are to
// be sent (all were, or stop() says to stop) and every one sent has been answered; rejects on an answer of type 'error' or a helper that fails. With `first`
// ({ message, ready }), each helper is sent first.message and starts on the jobs when it answers with first.ready.
export function shareOut(workers, count, send, take, { stop = () => false, first = null, failText = helperFailed } = {}) {
  return new Promise((resolve, reject) => {
    let next = 0;
    let done = 0;
    let over = false;
    const end = (err) => {
      if (over) return;
      over = true;
      if (err) reject(err);
      else resolve();
    };
    const feed = (w) => {
      if (over) return;
      if (next < count && !stop()) send(w, next++);
      else if (done >= next) end();
    };
    for (const w of workers) {
      w.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'error') return end(new Error(d.message || failText()));
        if (first && d.type === first.ready) return feed(w);
        take(d);
        done++;
        feed(w);
      };
      w.onerror = (e) => end(failure(e, failText));
      if (first) w.postMessage(first.message);
      else feed(w);
    }
  });
}
