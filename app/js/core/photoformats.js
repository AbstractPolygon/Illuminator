// The kinds of files the app opens, by name: light fields (Lytro, Light L16, and the research data sets' light fields kept as a set of views, packed into one file:
// viewset/viewset.js), and whatever app/js/extra.js adds. A Lytro sensor dump is a ".raw" file, known by its contents (core/decode.js).
import { EXTRA } from '../extra.js';
import { VIEWSET_EXTENSION, VIEWSET_COMPANION, VIEW_IMAGE } from '../viewset/viewset.js';

export const LIGHT_FIELD_EXTENSIONS = ['lfr', 'lfp', 'raw', 'lri'];
export const EXTRA_EXTENSIONS = [VIEWSET_EXTENSION, ...(EXTRA ? EXTRA.extensions : [])];

const re = (exts) => new RegExp(`\\.(${[...new Set(exts)].join('|')})$`, 'i');
export const LIGHT_FIELD_FILE = re(LIGHT_FIELD_EXTENSIONS);
// Every file that can be a photo.
export const PHOTO_FILE = re([...LIGHT_FIELD_EXTENSIONS, ...EXTRA_EXTENSIONS]);
// For a file input's accept: every extension, in both cases (some systems match it exactly).
export const PHOTO_ACCEPT = [...new Set([...LIGHT_FIELD_EXTENSIONS, ...EXTRA_EXTENSIONS])].flatMap((e) => [`.${e}`, `.${e.toUpperCase()}`]).join(',');
// Files that go with photos when picked or found beside them: a light field set's views (pictures named by their place), its disparity and its settings
// (viewset/viewset.js); in builds with app/js/extra.js the pictures are photos themselves.
export const COMPANION_FILE = new RegExp(`${VIEWSET_COMPANION.source}|${VIEW_IMAGE.source}`, 'i');
// (the extensions of those, for a file picker; the views are read by the browser, so PNG, JPEG, BMP and WebP)
export const COMPANION_ACCEPT = ['pfm', 'cfg', 'png', 'jpg', 'jpeg', 'bmp', 'webp'].flatMap((e) => [`.${e}`, `.${e.toUpperCase()}`]).join(',');
