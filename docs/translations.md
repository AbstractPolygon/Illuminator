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

## Still in the code

The page's words, and the words the interface code makes (notices, menus, dialogs, labels and tooltips set from code), are in the language files (Nov 30,
2026). Still to move: the words the workers and the file readers make (progress stages, their error messages) and the desktop app's own menus and dialogs.
