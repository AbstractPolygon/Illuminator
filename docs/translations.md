# The app's words and translations

The app's words live in language files, not in the page or the code, so the app can be translated:

- `app/lang/en.json`: every word of the app, by key (English, complete).
- `app/lang/<code>.json`: another language (`de.json`, `fr.json`, ...): the same keys, translated. A key a translation leaves out is shown in English.

The page (`app/index.html`) carries keys instead of words:

| In the page | Filled in as |
|---|---|
| `data-t="key"` | the element's text |
| `data-t-html="key"` | the element's HTML (words with a link or bold words in them: keep the markup when translating) |
| `data-t-title`, `data-t-aria-label`, `data-t-placeholder`, `data-t-alt` | that attribute (a tooltip, a label for screen readers, a hint in an empty field) |

`app/js/start.js` loads the words (`loadStrings` in `app/js/i18n.js`) before any other module is read, and fills in the page (`applyStrings`); code takes its
words with `tr('key', { name: value })` (also exported as `t`), where `{name}` in the words is filled in. The language is the first of the browser's languages there is a file for (`LANGUAGES` in `i18n.js` lists them), or
the one saved as `illuminator.language` in the browser's storage.

## Adding a language

1. Copy `app/lang/en.json` to `app/lang/<code>.json` (a two-letter code: `de`, `fr`, `ja`) and translate the values, not the keys. Keep `{name}` placeholders and
   any markup in the words as they are.
2. Add the language to `LANGUAGES` in `app/js/i18n.js` (`de: 'Deutsch'`).

## Adding words

New text goes in `app/lang/en.json` under a key (lowercase words joined by `_`, after the English words), and the page or the code uses the key. `test/i18n.test.mjs`
fails when the page has a key with no words, or words written in the page itself.

## Workers and the desktop app

- **Workers** (the renderer, the file readers, the depth helpers) have no words of their own: the page sends them as each worker's first message (`sendWords` in
  `i18n.js`, called where a worker is made), and a worker that imports `i18n.js` takes them in before its handler sees anything else. So outside the interface
  code (`main.js` and `ui/`, which load after the words), words are read when they are used: in a function, or in a getter (`get name() { return tr('...'); }`),
  never in a constant made while the module loads. `test/i18n.test.mjs` checks it.
- **The desktop app** (`electron/`) reads the same files with `electron/i18n.cjs` (`const { tr } = require('./i18n.cjs')`): English at once, then the system's
  language once Electron is ready (`setLanguage` in `main.cjs`), when there is a file for it.

## Left in English on purpose

Names that are not words of the app (camera makes, color space and model names, video codecs, file and folder names in the library), text written into files
(color profiles, the library's folders, XMP), what other programs' files call their settings (Lightroom's and Lytro's field names), the graphics card code, and
messages only a developer sees (a graphics card limit that makes the work move to the processor, a damaged cache).
