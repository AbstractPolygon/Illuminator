// The app's words (app/js/i18n.js): the page carries keys, the words are in app/lang/en.json (and, for words only Illuminator LF has, app/js/extra/lang/en.json,
// which the public app does not have). Every key the page uses has words, the shared file holds every key outside the Pro-only parts of the page, no words are left
// in the page itself, and t() fills in values and falls back to English, then to the key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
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

test("every key the code uses has words: shared code's in the shared file, Illuminator LF's code's in either", () => {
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

test("a readout's first value in the page is a number with its unit, never words", () => {
  const outputs = [...html.matchAll(/<output[^>]*>([^<]*)<\/output>/g)].map((m) => m[1].trim()).filter(Boolean);
  const words = outputs.filter((x) => !/^(f\/)?[-+−]?[\d.,]+\s*(px|K|EV|Mbit\/s|%|×|s|°)?$/.test(x));
  assert.deepEqual(words, [], 'readouts that start with words: give them a data-t key');
});

test("every key the desktop app's code uses has words (electron/, Illuminator LF's photoformats.cjs in either file)", () => {
  const dir = new URL('../electron/', import.meta.url);
  const missing = [];
  // (and the files only Illuminator LF has: the private paths of scripts/public-sync.mjs, which the public tree does not have)
  const sync = new URL('../scripts/public-sync.mjs', import.meta.url);
  const privatePaths = fs.existsSync(sync) ? fs.readFileSync(sync, 'utf8') : '';
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.cjs'))) {
    const pro = name === 'photoformats.cjs' || privatePaths.includes(`'electron/${name}'`);
    for (const m of fs.readFileSync(new URL(name, dir), 'utf8').matchAll(/\btr\('([^']+)'/g)) {
      if (!(m[1] in en) && !(pro && extra && m[1] in extra)) missing.push(`${name}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, [], 'keys with no words');
});

test("the desktop app's words: English, values filled in, a language with no file stays English", () => {
  const require = createRequire(import.meta.url);
  const { tr, setLanguage, currentLanguage } = require('../electron/i18n.cjs');
  assert.equal(setLanguage(['xx-YY']), 'en');
  assert.equal(currentLanguage(), 'en');
  assert.equal(tr('app_name'), en.app_name);
  assert.equal(tr('about_getname', { app: 'X' }), en.about_getname.replace('{app}', 'X'));
  assert.equal(tr('no.such.key'), 'no.such.key');
});

// Workers get their words in a message after their modules have loaded (i18n.js sendWords), so words read while a module loads would be keys there. Outside the
// interface code (main.js and ui/, which load after the words), tr() is called when the words are used: in a function, or in a getter (`get name() { ... }`).
test('no words are read while a module outside the interface code loads', () => {
  const { parse } = createRequire(createRequire(import.meta.url).resolve('eslint'))('espree');
  const root = new URL('../app/js/', import.meta.url);
  const walk = (dir, rel = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === 'vendor' || (rel === '' && e.name === 'ui') ? [] : walk(new URL(`${e.name}/`, dir), `${rel}${e.name}/`);
    return e.name.endsWith('.js') && `${rel}${e.name}` !== 'main.js' ? [`${rel}${e.name}`] : [];
  });
  // (the command line's help: read only in the desktop app's main process, where the words are there at once)
  const NODE_ONLY = new Set(['core/cliargs.js']);
  const early = [];
  for (const rel of walk(root).filter((f) => !NODE_ONLY.has(f))) {
    const code = fs.readFileSync(new URL(rel, root), 'utf8');
    if (!/\btr\(/.test(code)) continue;
    (function visit(node, inFn) {
      if (!node || typeof node.type !== 'string') return;
      if (/Function/.test(node.type) || (node.type === 'Property' && node.kind !== 'init') || node.type === 'MethodDefinition') inFn = true;
      if (!inFn && node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'tr') early.push(`${rel}: ${code.slice(node.start, node.end).slice(0, 60)}`);
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (Array.isArray(v)) v.forEach((c) => visit(c, inFn));
        else if (v && typeof v.type === 'string') visit(v, inFn);
      }
    })(parse(code, { ecmaVersion: 'latest', sourceType: 'module' }), false);
  }
  assert.deepEqual(early, [], 'tr() run while the module loads');
});
