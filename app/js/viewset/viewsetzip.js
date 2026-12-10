// A zip picked or dropped that is not an exported album (main.js): the light field sets kept in it as views (./viewset.js), one photo each. The
// zip is taken as holding light fields, so numbered pictures in it count as one without a disparity or settings beside them.
import { readZip } from '../library/archive.js';
import { findViewSets, packViewSet } from './viewset.js';

// Entries for the library ([{ name, label, file, sidecar, thumb }]), or null when the zip is an album or holds no set.
export async function viewSetFromZip(zip) {
  const entries = await readZip(zip);
  if (entries.has('album.json')) return null;
  const byDir = new Map();
  for (const [path, file] of entries) {
    const parts = path.split('/');
    const name = parts.pop();
    if (!name || name.startsWith('.') || parts.includes('__MACOSX')) continue;
    const dir = parts.join('/');
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push({ name, file });
  }
  const zipName = String(zip.name || '').replace(/\.zip$/i, '');
  const out = [];
  for (const [dir, files] of byDir) {
    const { sets } = findViewSets(files, { loose: true, folder: dir.split('/').pop() || zipName });
    for (const set of sets) {
      // (unpacked here: the library keeps the set as one file it can write in one go, made of the pictures themselves)
      const unpacked = async (f) => (f && typeof Blob !== 'undefined' && !(f.file instanceof Blob) ? { ...f, file: new Blob([await f.file.arrayBuffer()]) } : f);
      const views = [];
      for (const v of set.views) views.push(await unpacked(v));
      const file = packViewSet({ ...set, views, disparity: await unpacked(set.disparity), params: await unpacked(set.params) });
      out.push({ name: file.name, label: file.name.replace(/\.[^.]+$/, ''), file, sidecar: null, thumb: null });
    }
  }
  return out.length ? out : null;
}
