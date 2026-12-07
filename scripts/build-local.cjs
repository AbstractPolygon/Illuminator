// The desktop installers built on this computer instead of on GitHub's machines (which use the repository's Actions minutes): node scripts/build-local.cjs [--win] [--linux] [--mac]
// (no option: the ones this computer can make). Out in dist/, named as the desktop.yml builds name them; nothing is published.
// On Linux, the Windows installers are made without running Wine: electron-builder runs each installer under Wine to take out its uninstaller, which fails where Wine
// cannot run (as in cloud containers); its reader that takes the uninstaller out of the file itself, which it uses on newer Macs, is used everywhere instead.
// The macOS disk image needs a Mac (the universal app and its ad-hoc signature are made with Apple's tools).
const path = require('node:path');
const root = path.join(__dirname, '..');
const macosVersion = require(path.join(root, 'node_modules/app-builder-lib/out/util/macosVersion.js'));
macosVersion.isMacOsCatalina = () => true;
const { build, Platform } = require(path.join(root, 'node_modules/electron-builder'));

const args = process.argv.slice(2);
const wanted = { '--win': Platform.WINDOWS, '--linux': Platform.LINUX, '--mac': Platform.MAC };
let platforms = args.filter((a) => wanted[a]).map((a) => wanted[a]);
if (!platforms.length) platforms = process.platform === 'darwin' ? [Platform.MAC] : [Platform.WINDOWS, Platform.LINUX];
if (process.platform !== 'darwin' && platforms.includes(Platform.MAC)) {
  console.error('The macOS disk image can only be made on a Mac.');
  process.exit(1);
}
(async () => {
  for (const p of platforms) {
    const files = await build({ projectDir: root, targets: p.createTarget(), publish: 'never' });
    console.log(files.filter((f) => !f.endsWith('.blockmap')).join('\n'));
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
