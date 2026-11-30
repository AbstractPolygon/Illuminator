// The app starts here: its words first (i18n.js, the language files), then everything else, so a module that makes words when it is read has them.
import { loadStrings, applyStrings } from './i18n.js';

const { EXTRA } = await import('./extra.js');
await loadStrings({ extra: EXTRA && EXTRA.strings ? EXTRA.strings : null });
applyStrings();
await import('./main.js');
