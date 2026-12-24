// js/workerpool.js: sharing jobs out among helper workers (stand-in helpers that answer after a random short wait).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tellAll, shareOut } from '../app/js/workerpool.js';

function helper({ failOn = -1, crashOn = -1 } = {}) {
  const w = {
    sent: [],
    postMessage(msg) {
      w.sent.push(msg);
      setTimeout(() => {
        if (msg.type === 'init') return w.onmessage({ data: { type: 'ready' } });
        if (msg.i === crashOn) return w.onerror({ message: 'crashed' });
        w.onmessage({ data: msg.i === failOn ? { type: 'error', message: 'bad job' } : { type: 'done', i: msg.i, value: msg.i * 2 } });
      }, Math.random() * 5);
    },
  };
  return w;
}

test('workerpool: every job is done once, by whichever helper is free', async () => {
  const workers = [helper(), helper(), helper()];
  await tellAll(workers, { type: 'init' }, 'ready');
  const got = [];
  await shareOut(workers, 25, (w, i) => w.postMessage({ type: 'job', i }), (d) => got.push(d.value));
  assert.deepEqual(got.sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i * 2));
  assert.equal(workers.reduce((n, w) => n + w.sent.length, 0), 28);
});

test('workerpool: fewer jobs than helpers, and none', async () => {
  const got = [];
  await shareOut([helper(), helper(), helper()], 1, (w, i) => w.postMessage({ type: 'job', i }), (d) => got.push(d.i));
  assert.deepEqual(got, [0]);
  await shareOut([helper(), helper()], 0, () => assert.fail('no job to send'), () => assert.fail('no answer'));
});

test('workerpool: a helper first loads, then takes jobs', async () => {
  const workers = [helper(), helper()];
  const got = [];
  await shareOut(workers, 6, (w, i) => w.postMessage({ type: 'job', i }), (d) => got.push(d.i), { first: { message: { type: 'init' }, ready: 'ready' } });
  assert.deepEqual(got.sort(), [0, 1, 2, 3, 4, 5]);
  for (const w of workers) assert.equal(w.sent[0].type, 'init');
});

test('workerpool: stopping early waits for the jobs already sent', async () => {
  const got = [];
  await shareOut([helper(), helper()], 50, (w, i) => w.postMessage({ type: 'job', i }), (d) => got.push(d.i), { stop: () => got.length >= 3 });
  assert.ok(got.length >= 3 && got.length < 50);
});

test('workerpool: an error answer or a helper that fails ends it with that error', async () => {
  await assert.rejects(shareOut([helper({ failOn: 4 }), helper({ failOn: 4 })], 10, (w, i) => w.postMessage({ type: 'job', i }), () => {}), /bad job/);
  await assert.rejects(shareOut([helper({ crashOn: 2 }), helper({ crashOn: 2 }), helper({ crashOn: 2 })], 10, (w, i) => w.postMessage({ type: 'job', i }), () => {}), /crashed/);
});
