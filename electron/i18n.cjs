// The desktop app's words (its menus, dialogs and the messages of its camera and file code), from the same language files as the page: app/lang/<language>.json, and in
// Illuminator LF also app/js/extra/lang/<language>.json (see docs/translations.md). English is read at once; setLanguage() puts the system's language over it once the app
// knows it (main.cjs, when Electron is ready), when there is a file for that language. A key a language leaves out is shown in English.
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'app');
const FOLDERS = [path.join(APP, 'lang'), path.join(APP, 'js', 'extra', 'lang')];

const read = (lang) => Object.assign({}, ...FOLDERS.map((dir) => {
  const file = path.join(dir, `${lang}.json`);
  try {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  } catch (err) {
    console.warn(`Could not read ${file}: ${err.message}`);
    return {};
  }
}));

const english = read('en');
let strings = english;
let language = 'en';

// The first of `wanted` (language codes such as 'de-DE', most wanted first) there is a file for; English when there is none.
function setLanguage(wanted = []) {
  for (const code of [].concat(wanted).filter(Boolean)) {
    const base = String(code).toLowerCase().split(/[-_]/)[0];
    if (base === 'en') break;
    if (/^[a-z]{2,3}$/.test(base) && fs.existsSync(path.join(FOLDERS[0], `${base}.json`))) {
      strings = { ...english, ...read(base) };
      language = base;
      return language;
    }
  }
  strings = english;
  language = 'en';
  return language;
}

// The words for `key` with {name} filled in from `values`; the key itself when there are none.
function tr(key, values = null) {
  let s = strings[key] ?? english[key];
  if (s === undefined) return key;
  if (values) s = s.replace(/\{(\w+)\}/g, (m, name) => (values[name] !== undefined ? String(values[name]) : m));
  return s;
}

module.exports = { tr, t: tr, setLanguage, currentLanguage: () => language };
