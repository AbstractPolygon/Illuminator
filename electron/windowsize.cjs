// A hidden key combination that makes the window's page exactly 1920 x 1080 screen pixels (for screenshots and screen recordings): Ctrl+Alt+Shift+1 on every
// system (Control+Option+Shift+1 on a Mac). The key is read by its place on the keyboard (`code`), so it works with any layout and Option's characters on a Mac.
// The size is in screen pixels: on a display scaled to 150% (or a Mac's Retina display) the page is 1280 x 720 (960 x 540) of the system's units, which is
// 1920 x 1080 pixels on screen. The menu bar and the window's frame are outside it.
const WIDTH = 1920;
const HEIGHT = 1080;

const isFullHdKey = (input) =>
  !!input && input.type === 'keyDown' && input.code === 'Digit1' && !!input.control && !!input.alt && !!input.shift && !input.meta && !input.isAutoRepeat;

// The page's size in the system's units for a display's scale factor (1, 1.25, 1.5, 2, ...).
const fullHdContentSize = (scaleFactor) => {
  const s = scaleFactor > 0 ? scaleFactor : 1;
  return { width: Math.round(WIDTH / s), height: Math.round(HEIGHT / s) };
};

// Leaves full screen and maximized first (a full-screen window cannot be resized), then sizes the page and centers the window on its display.
function sizeToFullHd(win, screen) {
  if (!win || win.isDestroyed()) return;
  if (win.isFullScreen()) {
    win.once('leave-full-screen', () => setTimeout(() => sizeToFullHd(win, screen), 100));
    win.setFullScreen(false);
    return;
  }
  if (win.isMaximized()) win.unmaximize();
  const { scaleFactor } = screen.getDisplayMatching(win.getBounds());
  const { width, height } = fullHdContentSize(scaleFactor);
  // (some systems round a scaled size on the way, by a menu bar half a pixel high: the size is read back, the difference made up once, and the closer of the
  // two kept)
  const tryOn = (w, h) => {
    win.setContentSize(w, h);
    const [gw, gh] = win.getContentSize();
    return { w, h, gw, gh, off: Math.abs(gw - width) + Math.abs(gh - height) };
  };
  const first = tryOn(width, height);
  if (first.off) {
    const second = tryOn(width + (width - first.gw), height + (height - first.gh));
    if (second.off >= first.off) win.setContentSize(first.w, first.h);
  }
  win.center();
}

module.exports = { isFullHdKey, fullHdContentSize, sizeToFullHd, WIDTH, HEIGHT };
