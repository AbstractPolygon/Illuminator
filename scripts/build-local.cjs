// The desktop installers built on this computer instead of on GitHub's machines (which use the repository's Actions minutes): node scripts/build-local.cjs [--win] [--linux] [--mac] [--x64] [--arm64]
// (--x64, --arm64: only that processor's installers; neither: every one package.json names)
// (no option: the ones this computer can make). Out in dist/, named as the desktop.yml builds name them; nothing is published.
// On Linux, the Windows installers are made without running Wine: electron-builder runs each installer under Wine to take out its uninstaller, which fails where Wine
// cannot run (as in cloud containers); its reader that takes the uninstaller out of the file itself, which it uses on newer Macs, is used everywhere instead.
// The macOS disk image needs a Mac (the universal app and its ad-hoc signature are made with Apple's tools).
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const root = path.join(__dirname, '..');
const macosVersion = require(path.join(root, 'node_modules/app-builder-lib/out/util/macosVersion.js'));
macosVersion.isMacOsCatalina = () => true;
const { build, Platform, Arch } = require(path.join(root, 'node_modules/electron-builder'));

const args = process.argv.slice(2);
const only = ['x64', 'arm64'].filter((a) => args.includes(`--${a}`));
const wanted = { '--win': Platform.WINDOWS, '--linux': Platform.LINUX, '--mac': Platform.MAC };
let platforms = args.filter((a) => wanted[a]).map((a) => wanted[a]);
if (!platforms.length) platforms = process.platform === 'darwin' ? [Platform.MAC] : [Platform.WINDOWS, Platform.LINUX];
if (process.platform !== 'darwin' && platforms.includes(Platform.MAC)) {
  console.error('The macOS disk image can only be made on a Mac.');
  process.exit(1);
}
// package.json's build settings with each target's processors cut down to `archs`, as a file: settings given to electron-builder directly are merged into package.json's,
// and lists are merged by joining them, so the targets there (x64 and arm64) would stay. A settings file is read instead of package.json's. Undefined for every processor.
function settingsFor(archs) {
  if (!archs.length) return undefined;
  const settings = structuredClone(require(path.join(root, 'package.json')).build);
  for (const key of ['win', 'linux', 'mac']) {
    const targets = settings[key] && settings[key].target;
    if (!targets) continue;
    settings[key].target = (Array.isArray(targets) ? targets : [targets])
      .map((t) => (typeof t === 'string' ? { target: t, arch: archs } : { ...t, arch: (t.arch || archs).filter((a) => archs.includes(a)) }))
      .filter((t) => t.arch.length);
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'build-local-')), 'electron-builder.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  return file;
}

(async () => {
  for (const p of platforms) {
    const files = await build({ projectDir: root, targets: p.createTarget(null, ...only.map((a) => Arch[a])), config: settingsFor(only), publish: 'never' });
    console.log(files.filter((f) => !f.endsWith('.blockmap')).join('\n'));
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
