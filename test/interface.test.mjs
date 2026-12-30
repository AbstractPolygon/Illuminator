// Settings > Interface (app/js/ui/interface.js): the data made from the onboarding builder (app/interface.json) points at the page that is here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const files = [new URL('../app/interface.json', import.meta.url), new URL('../app/js/extra/interface.json', import.meta.url)].filter((u) => fs.existsSync(u));
const data = files.map((u) => JSON.parse(fs.readFileSync(u, 'utf8')));

test('every entry is somewhere in the page', () => {
  const missing = [];
  for (const d of data) {
    for (const [id, e] of [...Object.entries(d.leaves), ...Object.entries(d.boxes).filter(([, b]) => b.at)]) {
      for (const [sel] of e.at) {
        const m = /^#([\w-]+)/.exec(sel);
        if (m && !ids.has(m[1])) missing.push(`${id}: ${sel}`);
        const key = /\[data-t(?:-aria-label|-title)?="([^"]+)"\]/.exec(sel);
        if (key && !html.includes(`="${key[1]}"`)) missing.push(`${id}: ${sel}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'run scripts/interface-sync.mjs again after the page changed');
});

test('each entry has a level for every answer, and the answers and levels have words', () => {
  const en = JSON.parse(fs.readFileSync(new URL('../app/lang/en.json', import.meta.url), 'utf8'));
  const base = data[0];
  for (const d of data) for (const [id, l] of Object.entries(d.leaves)) {
    assert.equal(l.lv.length, base.purposes.length, id);
    for (const v of l.lv) assert.ok(Number.isInteger(v) && v >= -1 && v < base.levels, id);
  }
  for (const p of base.purposes.filter((x) => !x.pro)) assert.ok(en[`interface_purpose_${p.id}`], p.id);
  for (let i = 0; i < base.levels; i++) assert.ok(en[`interface_level_${i}`], `level ${i}`);
  for (const s of base.sections.filter((x) => x.other)) assert.ok(en[s.key], s.key);
});

test('the Settings button, the Settings dialog and the Interface tab are never hidden', () => {
  for (const d of data) for (const e of [...Object.values(d.leaves), ...Object.values(d.boxes)]) {
    for (const [sel] of e.at || []) assert.ok(!/settings-(btn|dialog|interface)|welcome-dialog/.test(sel), sel);
  }
});

test('Local Adjustments is the last section of Retouch, and Render Settings starts with Quality, Upscaling and 3D', () => {
  const at = (key) => html.indexOf(`<summary><h3 data-t="${key}">`);
  const panel = (key) => html.indexOf(`<summary><h2 data-t="${key}">`);
  assert.ok(panel('crop') < panel('retouch') && panel('retouch') < at('local_adjustments') && at('local_adjustments') < panel('camera'));
  if (at('blemish_removal') >= 0) assert.ok(at('blemish_removal') < at('local_adjustments'));
  assert.ok(at('quality') < at('upscaling') && at('upscaling') < at('3d'));
  const base = data[0];
  assert.deepEqual(base.sections.find((s) => s.id === 'p:retouch').subs, ['s:retouch/local-adjustments']);
  const local = base.boxes['s:retouch/local-adjustments'].leaves;
  assert.ok(local.length > 30 && local.every((l) => base.boxes['p:retouch'].leaves.includes(l)));
});
