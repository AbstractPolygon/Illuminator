// libraries and the albums list: moved out of main.js. initAlbums() runs where the section used to, with what it uses from the rest of the page.
import { listLibraries, switchLibrary, librariesAreFolders, addLibrary, renameLibrary, removeLibrary } from '../library/libraries.js';
import { tr } from '../i18n.js';

export function initAlbums({ $, editName, showError, flushSave, flushProcessed, state, closePhoto, setSelectMode, openLibrary, sendCalibrations, showGrid, confirmInMenu, showMenu, albumMenu, PHOTO_DRAG, renderLibrary }) {

  // The albums list can be folded away (kept for the next start).
  const ALBUMS_COLLAPSED_KEY = 'illuminator.albumsCollapsed';
  let albumsCollapsed = (() => {
    try {
      return localStorage.getItem(ALBUMS_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  })();

  function showAlbumsToggle() {
    const b = $('albums-toggle');
    b.setAttribute('aria-expanded', String(!albumsCollapsed));
    const label = albumsCollapsed ? tr('show_the_albums') : tr('collapse_the_albums');
    b.title = label;
    b.setAttribute('aria-label', label);
  }

  $('albums-toggle').onclick = () => {
    albumsCollapsed = !albumsCollapsed;
    try {
      localStorage.setItem(ALBUMS_COLLAPSED_KEY, albumsCollapsed ? '1' : '0');
    } catch {
      // (not kept)
    }
    showAlbumsToggle();
    renderAlbums();
  };
  showAlbumsToggle();

  // The photos list (with its filter) can be folded away too, by the arrow before its heading (kept for the next start).
  const PHOTOS_COLLAPSED_KEY = 'illuminator.photosCollapsed';
  let photosCollapsed = (() => {
    try {
      return localStorage.getItem(PHOTOS_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  })();
  function showPhotosToggle() {
    const b = $('photos-toggle');
    b.setAttribute('aria-expanded', String(!photosCollapsed));
    const label = photosCollapsed ? tr('show_the_photos') : tr('collapse_the_photos');
    b.title = label;
    b.setAttribute('aria-label', label);
    b.closest('.library').classList.toggle('photos-collapsed', photosCollapsed);
  }
  $('photos-toggle').onclick = () => {
    photosCollapsed = !photosCollapsed;
    try {
      localStorage.setItem(PHOTOS_COLLAPSED_KEY, photosCollapsed ? '1' : '0');
    } catch {
      // (not kept)
    }
    showPhotosToggle();
  };
  showPhotosToggle();

  // Albums with albums inside them can be folded, hiding those (kept for the next start, by album).
  const ALBUM_DRAG = 'application/x-illuminator-album';
  const FOLDED_KEY = 'illuminator.foldedAlbums';
  const FOLD_ICON = '<svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true"><path d="M3 1.5 6.5 5 3 8.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const folded = state.foldedAlbums = (() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(FOLDED_KEY) || '[]'));
    } catch {
      return new Set();
    }
  })();
  function keepFolded() {
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded].filter((id) => state.lib && state.lib.album(id))));
    } catch {
      // (not kept)
    }
  }

  // Which libraries there are (library/libraries.js), for the name at the top of the sidebar and its menu.
  let libraryInfo = null;

  async function renderLibraryHead() {
    try {
      libraryInfo = await listLibraries();
    } catch (err) {
      console.warn('Could not list the libraries', err);
      libraryInfo = null;
    }
    const cur = libraryInfo && libraryInfo.list.find((l) => l.id === libraryInfo.current);
    $('library-name').textContent = cur ? cur.name : tr('library');
    $('library-switch').title = cur && cur.detail ? tr('detail_libraries_switch_add_or_rename', { detail: cur.detail }) : tr('libraries_switch_add_or_rename_each');
  }

  // A text field in the sidebar's heading, for the name of a library (restored when done).
  function askLibraryName(value, label, onName) {
    const head = $('library-head');
    const kids = [...head.childNodes];
    editName(head, value, async (name) => {
      head.replaceChildren(...kids);
      if (name) {
        try {
          await onName(name);
        } catch (err) {
          showError(err);
        }
      }
    }, label);
  }

  // Another library takes the place of this one: everything of this photo and library is written first, so nothing of it lands in the next.
  async function useLibrary(change) {
    await flushSave();
    await flushProcessed();
    if (state.lib) await state.lib.close().catch((err) => console.warn('Could not close the library', err));
    const result = await change();
    if (result === null) return; // (cancelled: this library stays in use)
    closePhoto();
    setSelectMode(false);
    state.album = null;
    state.cameraView = false;
    state.libReady = openLibrary();
    state.calReady = state.libReady.then(() => sendCalibrations()).catch(() => {});
    await state.libReady;
    showGrid(true);
  }

  function libraryMenu() {
    renderLibraryHead().then(() => {
      const info = libraryInfo;
      if (!info) return;
      const memory = state.lib && state.lib.store.kind === 'memory';
      const items = [];
      if (memory) {
        items.push({ label: tr('this_browser_cannot_keep_several_libraries'), disabled: true, action: () => {} });
      } else {
        for (const l of info.list) {
          items.push({ label: l.name, checked: l.id === info.current, action: () => useLibrary(() => (l.id === info.current ? null : switchLibrary(l.id))).catch((err) => showError(err)) });
        }
        items.push('-');
        items.push({
          label: librariesAreFolders() ? tr('add_library_folder') : tr('new_library'),
          action: () => {
            if (librariesAreFolders()) return useLibrary(() => addLibrary()).catch((err) => showError(err));
            askLibraryName('', tr('library_name'), (name) => useLibrary(() => addLibrary(name)));
          },
        });
        const cur = info.list.find((l) => l.id === info.current);
        if (cur) items.push({ label: tr('rename_this_library'), action: () => askLibraryName(cur.name, tr('library_name'), async (name) => { await renameLibrary(cur.id, name); await renderLibraryHead(); }) });
        for (const l of info.list.filter((x) => x.id !== info.current)) {
          const folders = librariesAreFolders();
          items.push({
            label: folders ? tr('remove_name_from_the_list', { name: l.name }) : tr('delete_library_name', { name: l.name }),
            danger: true,
            action: () => confirmInMenu(
              folders ? tr('remove_name_from_the_list_its', { name: l.name }) : tr('delete_the_library_name_and_all', { name: l.name }),
              folders ? tr('remove') : tr('delete_2'),
              async () => {
                await removeLibrary(l.id);
                await renderLibraryHead();
              },
            ),
          });
        }
      }
      showMenu($('library-switch'), items);
    });
  }
  $('library-switch').onclick = () => libraryMenu();

  function renderAlbums() {
    const list = $('album-list');
    if (!state.lib) {
      list.replaceChildren();
      return;
    }
    const lib = state.lib;
    const tree = lib.albumTree();
    // (an album's count is of the photos it shows: its own and those of the albums inside it)
    const rows = [{ id: null, name: tr('all_photos'), count: lib.photos.length, depth: 0 }, ...tree.map(({ album: a, depth }) => ({ id: a.id, name: a.name, count: lib.list(a.id).length, depth, parent: a.parent || null, kids: lib.childAlbums(a.id).length > 0 }))];
    // (with albums inside albums, each row keeps room for the button that folds an album's albums away)
    const nested = tree.some((r) => r.depth > 0);
    const hiddenBy = (row) => {
      for (let p = row.parent; p; p = lib.album(p) && lib.album(p).parent) if (folded.has(p)) return true;
      return false;
    };
    list.classList.toggle('nested', nested);
    list.replaceChildren(...rows.map((row) => {
      const li = document.createElement('li');
      li.classList.toggle('current', !state.cameraView && state.album === row.id);
      // Collapsed, the list keeps All photos and the album being shown; a folded album hides the albums inside it.
      li.hidden = (albumsCollapsed && row.id !== null && state.album !== row.id) || (!albumsCollapsed && hiddenBy(row));
      li.style.setProperty('--depth', row.depth);
      if (row.id) li.dataset.album = row.id;
      if (nested) {
        if (row.kids) {
          const open = !folded.has(row.id);
          const fold = Object.assign(document.createElement('button'), { type: 'button', className: 'fold', innerHTML: FOLD_ICON, title: open ? tr('hide_the_albums_inside_it') : tr('show_the_albums_inside_it') });
          fold.setAttribute('aria-expanded', String(open));
          fold.setAttribute('aria-label', fold.title);
          fold.onclick = () => {
            if (folded.has(row.id)) folded.delete(row.id);
            else folded.add(row.id);
            keepFolded();
            renderAlbums();
          };
          li.append(fold);
        } else li.append(Object.assign(document.createElement('span'), { className: 'fold' }));
      }
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'album' });
      const name = Object.assign(document.createElement('span'), { className: 'name', textContent: row.name });
      const count = Object.assign(document.createElement('span'), { className: 'count', textContent: row.count });
      b.append(name, count);
      // An album dragged onto another goes inside it (onto All photos: back to the top of the list).
      if (row.id) {
        b.draggable = true;
        b.ondragstart = (e) => {
          e.dataTransfer.setData(ALBUM_DRAG, row.id);
          e.dataTransfer.effectAllowed = 'move';
        };
      }
      b.onclick = () => {
        state.album = row.id;
        state.cameraView = false;
        showGrid(true);
      };
      li.append(b);
      if (row.id) {
        const more = Object.assign(document.createElement('button'), { className: 'more', type: 'button', textContent: '•••', title: tr('rename_delete') });
        more.setAttribute('aria-label', tr('actions_for_album_name', { name: row.name }));
        more.setAttribute('aria-haspopup', 'menu');
        more.onclick = () => albumMenu(row.id, li, more);
        li.append(more);
        // (a right-click on the album opens the same menu where it was clicked)
        li.oncontextmenu = (e) => {
          e.preventDefault();
          albumMenu(row.id, li, more, { x: e.clientX, y: e.clientY });
        };
      }
      // Photos dragged from the list are added to the album; an album dragged here goes inside it.
      li.ondragover = (e) => {
        const types = [...e.dataTransfer.types];
        const photos = row.id && types.includes(PHOTO_DRAG);
        if (!photos && !types.includes(ALBUM_DRAG)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = photos ? 'copy' : 'move';
        li.classList.add('drop');
      };
      li.ondragleave = () => li.classList.remove('drop');
      li.ondrop = async (e) => {
        li.classList.remove('drop');
        const album = e.dataTransfer.getData(ALBUM_DRAG);
        if (album) {
          e.preventDefault();
          e.stopPropagation();
          if (album === row.id) return;
          if (!(await state.lib.moveAlbum(album, row.id))) return;
          if (row.id) folded.delete(row.id);
          keepFolded();
          renderLibrary();
          return;
        }
        if (!row.id) return;
        // (the dragged photos' ids, one a line: ui/library.js startPhotoDrag)
        const ids = e.dataTransfer.getData(PHOTO_DRAG).split('\n').filter(Boolean);
        if (!ids.length) return;
        e.preventDefault();
        e.stopPropagation();
        await state.lib.addToAlbum(row.id, ids);
        renderLibrary();
      };
      return li;
    }));
  }
  return { renderLibraryHead, useLibrary, renderAlbums };
}
