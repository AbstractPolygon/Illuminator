// The app's words (app/js/i18n.js): the page carries keys, the words are in app/lang/en.json (and, for words only Illuminator has, app/js/extra/lang/en.json,
// which the public app does not have). Every key the page uses has words, the shared file holds every key outside the Pro-only parts of the page, no words are left
// in the page itself, and t() fills in values and falls back to English, then to the key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { t, setStrings, pickLanguage, LANGUAGES } from '../app/js/i18n.js';

const html = fs.readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const en = JSON.parse(fs.readFileSync(new URL('../app/lang/en.json', import.meta.url), 'utf8'));
const extraUrl = new URL('../app/js/extra/lang/en.json', import.meta.url);
const extra = fs.existsSync(extraUrl) ? JSON.parse(fs.readFileSync(extraUrl, 'utf8')) : null;
const KEY = /data-t(?:-html|-title|-aria-label|-placeholder|-alt)?="([^"]+)"/g;

test("every key the page uses has words: the shared file's outside the Pro-only parts, the Pro file's inside them", () => {
  const shared = html.replace(/<!-- extra -->[\s\S]*?<!-- \/extra -->/g, '');
  const missing = [...shared.matchAll(KEY)].map((m) => m[1]).filter((k) => !(k in en));
  assert.deepEqual(missing, [], 'keys outside the Pro-only parts with no words in app/lang/en.json');
  if (extra) {
    const pro = [...html.matchAll(/<!-- extra -->([\s\S]*?)<!-- \/extra -->/g)].flatMap((m) => [...m[1].matchAll(KEY)].map((k) => k[1]));
    assert.deepEqual(pro.filter((k) => !(k in en) && !(k in extra)), [], 'Pro-only keys with no words');
  }
});

test('the files hold words only (strings), and no words are left in the page', () => {
  for (const [file, d] of [['en.json', en], ['extra', extra || {}]]) for (const [k, v] of Object.entries(d)) assert.equal(typeof v, 'string', `${file} ${k}`);
  const body = html.slice(html.indexOf('<body')).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<!--[\s\S]*?-->|<output[^>]*>[^<]*<\/output>/g, '');
  const left = [...body.matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()).filter((x) => /[A-Za-z]/.test(x));
  assert.deepEqual(left, [], 'words written in index.html instead of a key');
  const attrs = [...body.matchAll(/\s(title|aria-label|placeholder|alt)="([^"]*[A-Za-z][^"]*)"/g)].map((m) => m[0]);
  assert.deepEqual(attrs, [], 'attributes with words instead of a data-t- key');
});

test('t(): values filled in, English under another language, the key when there are no words', () => {
  setStrings({ hello: 'Hello {name}, {count} photos', only: 'Only English' });
  assert.equal(t('hello', { name: 'Ann', count: 3 }), 'Hello Ann, 3 photos');
  assert.equal(t('hello'), 'Hello {name}, {count} photos');
  assert.equal(t('nothing.here'), 'nothing.here');
  assert.equal(LANGUAGES.en, 'English');
  assert.equal(pickLanguage(['xx-YY', 'en-US']), 'en');
  setStrings(en);
  assert.equal(t('app_name').startsWith('Illuminator'), true);
});

test("every key the code uses has words: shared code's in the shared file, Illuminator's code's in either", () => {
  const root = new URL('../app/js/', import.meta.url);
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'vendor' ? [] : walk(new URL(`${e.name}/`, dir))) : e.name.endsWith('.js') ? [new URL(e.name, dir)] : []));
  const missing = [];
  for (const file of walk(root)) {
    const rel = file.pathname.slice(root.pathname.length);
    const pro = rel.startsWith('extra/') || rel === 'extra.js';
    if (pro && !extra) continue;
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/\btr\('([^']+)'/g)) {
      if (!(m[1] in en) && !(pro && m[1] in extra)) missing.push(`${rel}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, [], 'keys with no words');
});
