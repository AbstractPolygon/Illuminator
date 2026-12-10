// The photo file extensions the app opens: the same list as app/js/core/photoformats.js (an ES module the main process cannot load directly).
const LIGHT_FIELD_EXTENSIONS = ['lfr', 'lfp', 'raw', 'lri'];
const CAMERA_RAW_EXTENSIONS = [];
const PLAIN_IMAGE_EXTENSIONS = [];
// (a light field kept as a set of views, packed into one file, app/js/viewset/viewset.js)
const VIEW_SET_EXTENSIONS = ['lfviews'];
const ALL = [...LIGHT_FIELD_EXTENSIONS, ...VIEW_SET_EXTENSIONS];
const PHOTO_FILE = new RegExp(`\\.(${ALL.join('|')})$`, 'i');

// (files that go with photos when picked or found beside them: a light field set's views, its disparity and its settings, as app/js/core/photoformats.js has them)
const COMPANION_EXTENSIONS = ['pfm', 'cfg', 'png', 'jpg', 'jpeg', 'bmp', 'webp'];
const COMPANION_FILE = /(\.pfm|^parameters\.cfg)$|\.(png|jpe?g|bmp|webp)$/i;

module.exports = { LIGHT_FIELD_EXTENSIONS, VIEW_SET_EXTENSIONS, CAMERA_RAW_EXTENSIONS, PLAIN_IMAGE_EXTENSIONS, PHOTO_EXTENSIONS: ALL, PHOTO_FILE, COMPANION_EXTENSIONS, COMPANION_FILE };
