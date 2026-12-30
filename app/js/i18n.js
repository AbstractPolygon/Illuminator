// The app's words, kept apart from the code and the page (app/lang/<language>.json, and in Illuminator LF the words only it has, app/js/extra/lang/<language>.json)
// so the app can be translated: a new language is a new file with the same keys; a key it does not have is shown in English.
//
// The page (index.html) carries keys instead of text: data-t="key" (the element's text), data-t-html="key" (its HTML: a string with links or bold words in it),
// and data-t-title, data-t-aria-label, data-t-placeholder, data-t-alt (those attributes). applyStrings() fills them in; the code takes its words with t(key, values).
//
// The language is the browser's (navigator.languages, the first one there is a file for), or the one saved in localStorage ('illuminator.language').

const LANGUAGE_KEY = 'illuminator.language';
// The languages there are files for (English is complete; others may leave keys out).
export const LANGUAGES = { en: 'English' };

let strings = {};
let english = {};
let language = 'en';

async function readJson(url) {
  try {
    const r = await fetch(url);
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

// The language to use: the one chosen, else the first of the browser's there is a file for, else English.
export function pickLanguage(wanted = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : []) {
  let saved = null;
  try {
    saved = localStorage.getItem(LANGUAGE_KEY);
  } catch {
    // (no storage)
  }
  for (const code of [saved, ...wanted].filter(Boolean)) {
    const base = String(code).toLowerCase().split('-')[0];
    if (LANGUAGES[base]) return base;
  }
  return 'en';
}

// Loads the words: English, then the chosen language over it; `extra` (Illuminator LF): the URL of its folder of language files, read the same way over them.
export async function loadStrings({ extra = null, lang = pickLanguage() } = {}) {
  const here = (file) => new URL(`../lang/${file}`, import.meta.url);
  english = (await readJson(here('en.json'))) || {};
  if (extra) Object.assign(english, (await readJson(new URL('en.json', extra))) || {});
  strings = { ...english };
  if (lang !== 'en') {
    Object.assign(strings, (await readJson(here(`${lang}.json`))) || {});
    if (extra) Object.assign(strings, (await readJson(new URL(`${lang}.json`, extra))) || {});
  }
  language = lang;
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  return strings;
}

// Words for tests and for code that runs without the files (a worker): set directly.
export function setStrings(values, lang = 'en') {
  strings = { ...values };
  english = { ...values };
  language = lang;
}

export const currentLanguage = () => language;

// The words for `key`, with {name} filled in from `values`; the key itself when there are none (so a missing word shows up, not a blank).
// (`tr` is the same function, for code where `t` is a time or a track)
export function t(key, values = null) {
  let s = strings[key] ?? english[key];
  if (s === undefined) return key;
  if (values) s = s.replace(/\{(\w+)\}/g, (m, name) => (values[name] !== undefined ? String(values[name]) : m));
  return s;
}

export const tr = t;

// Workers have no words of their own: the page sends them as a worker's first message (`worker.postMessage(wordsMessage())`, see sendWords), and a worker that
// imports this file takes them in before its handler sees any other message.
const WORDS = 'illuminatorWords';
export const wordsMessage = () => ({ [WORDS]: { strings, english, language } });
export function sendWords(worker) {
  worker.postMessage(wordsMessage());
  return worker;
}
if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.addEventListener('message', (event) => {
    const words = event.data && event.data[WORDS];
    if (!words) return;
    strings = words.strings;
    english = words.english;
    language = words.language;
    event.stopImmediatePropagation();
  });
}

// Under Node (the tests, scripts) the English words are read from the file at once, so code that uses them works without loadStrings().
if (typeof window === 'undefined' && typeof globalThis.process !== 'undefined' && globalThis.process.versions && globalThis.process.versions.node) {
  const { readFileSync, existsSync } = await import('node:fs');
  const read = (u) => (existsSync(u) ? JSON.parse(readFileSync(u, 'utf8')) : {});
  setStrings({ ...read(new URL('../lang/en.json', import.meta.url)), ...read(new URL('./extra/lang/en.json', import.meta.url)) });
}

const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'alt'];

// Fills in the page's keys (under `root`, the whole page by default).
export function applyStrings(root = document) {
  for (const el of root.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of root.querySelectorAll('[data-t-html]')) el.innerHTML = t(el.dataset.tHtml);
  for (const attr of ATTRIBUTES) {
    const data = `data-t-${attr}`;
    for (const el of root.querySelectorAll(`[${data}]`)) el.setAttribute(attr, t(el.getAttribute(data)));
  }
}
