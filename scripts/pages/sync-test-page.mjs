// Brings the folder behind the hosted test page (an Artifact page, which keeps its files next to page.html) up to date with app/, and prints what changed.
//
//   node scripts/pages/sync-test-page.mjs MIRROR_DIR
//
// Copies app/js/**, app/luts/**, app/vendor/**, app/models/**, app/lenses/** (where it exists), app/styles.css and app/interface.json into MIRROR_DIR when they differ (a file over PART_BYTES, which an Artifact page cannot
// keep whole, as parts: name.part0.wasm, name.part1.wasm, ... and name.parts.json, which the app puts back together, core/bigfile.js), rebuilds MIRROR_DIR/page.html from app/index.html (the page body, the style sheet link and
// js/share.js, the Artifact page's own script), and prints the changed paths as JSON: pass them as `files` (with `root` = MIRROR_DIR and the same list as `overwrite_unread`)
// when publishing page.html. Files that exist only in MIRROR_DIR (js/share.js) are left alone. With --all it prints every file of the mirror instead.
// --model ID=FILE (any number of times) also puts a depth model (core/depthmodels.js, by its id) in the mirror as models/ID.onnx, in parts: the page cannot download it
// from other sites, so the app reads that copy (checked against the model's SHA-256) when the model is not downloaded. The file is not kept in the repository.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app');
const mirror = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(mirror)) {
  console.error('usage: node scripts/pages/sync-test-page.mjs MIRROR_DIR');
  process.exit(1);
}

const changed = [];
const PART_BYTES = 15 * 1024 * 1024;
const write = (rel, data) => {
  const to = path.join(mirror, rel);
  if (fs.existsSync(to) && fs.readFileSync(to).equals(data)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, data);
  changed.push(rel.split(path.sep).join('/'));
};
function copyTree(rel) {
  const from = path.join(app, rel);
  if (!fs.existsSync(from)) return;
  if (fs.statSync(from).isDirectory()) {
    for (const name of fs.readdirSync(from)) copyTree(path.join(rel, name));
    return;
  }
  if (/LICENSE|\.md$/.test(rel) && rel.startsWith('models')) return;
  const data = fs.readFileSync(from);
  // (a model file, .onnx or its weights .data, is a type the page's host does not serve, so it is kept as parts too, whatever its size)
  if (data.length <= PART_BYTES && !/\.(onnx|data)$/.test(rel)) {
    write(rel, data);
    return;
  }
  // (the whole file is not kept next to its parts)
  fs.rmSync(path.join(mirror, rel), { force: true });
  const count = Math.ceil(data.length / PART_BYTES);
  for (let i = 0; i < count; i++) write(`${rel}.part${i}.wasm`, data.subarray(i * PART_BYTES, (i + 1) * PART_BYTES));
  write(`${rel}.parts.json`, Buffer.from(JSON.stringify({ count, size: data.length })));
}
for (const rel of ['js', 'lang', 'luts', 'vendor', 'models', 'lenses', 'styles.css', 'interface.json']) copyTree(rel);
// (depth models from outside the repository: --model ID=FILE)
function writeParts(rel, data) {
  fs.rmSync(path.join(mirror, rel), { force: true });
  const count = Math.ceil(data.length / PART_BYTES);
  for (let i = 0; i < count; i++) write(`${rel}.part${i}.wasm`, data.subarray(i * PART_BYTES, (i + 1) * PART_BYTES));
  write(`${rel}.parts.json`, Buffer.from(JSON.stringify({ count, size: data.length })));
}
process.argv.forEach((arg, i) => {
  if (arg !== '--model') return;
  const [id, file] = (process.argv[i + 1] || '').split(/=(.*)/s);
  if (!/^[a-z0-9-]+$/.test(id || '') || !file || !fs.existsSync(file)) {
    console.error('--model takes ID=FILE (the model id in core/depthmodels.js and its .onnx file)');
    process.exit(1);
  }
  writeParts(`models/${id}.onnx`, fs.readFileSync(file));
});

const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
const body = html.split(/<body[^>]*>/)[1].split('</body>')[0].replace(/^\n+/, '').trimEnd();
// (the app's title, as app/index.html has it: written out, or a key of the language files, app/lang/en.json, which this build's words in app/js/extra/lang/en.json
// may override)
const words = (rel) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(app, rel), 'utf8'));
  } catch {
    return {};
  }
};
const titleTag = /<title(?:\s+data-t="([^"]+)")?\s*>([^<]*)<\/title>/.exec(html);
const titleKey = titleTag && titleTag[1];
const title = (titleKey && ({ ...words('lang/en.json'), ...words('js/extra/lang/en.json') })[titleKey]) || (titleTag && titleTag[2]) || 'Illuminator';
const page = `<title>${title}</title>\n  <link rel="stylesheet" href="styles.css">\n${body}\n  <script type="module" src="js/share.js"></script>\n`;
const pagePath = path.join(mirror, 'page.html');
if (!fs.existsSync(pagePath) || fs.readFileSync(pagePath, 'utf8') !== page) {
  fs.writeFileSync(pagePath, page);
  console.error('page.html rebuilt');
}
// --all: every file of the mirror (but page.html), to check against the page's published files (Artifact list, scope files): a file that never changed since the
// page was made is never in the changed list, so one the page lacks is only found this way.
if (process.argv.includes('--all')) {
  const all = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(path.join(mirror, dir))) {
      const rel = dir ? `${dir}/${name}` : name;
      if (fs.statSync(path.join(mirror, rel)).isDirectory()) walk(rel);
      else if (rel !== 'page.html') all.push(rel);
    }
  };
  walk('');
  console.log(JSON.stringify(all.sort()));
} else {
  console.log(JSON.stringify(changed));
}
