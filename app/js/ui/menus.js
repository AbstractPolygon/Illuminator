// menus: moved out of main.js. initMenus() runs where the section used to, with what it uses from the rest of the page.
import { EXTRA } from '../extra.js';
import { EDITS_FORMAT, EDITS_VERSION } from '../edits.js';
import { native } from '../platform.js';
import { tr } from '../i18n.js';

export function initMenus({ state, showError, flushSave, currentEdits, defaultEdits, applyEdits, scheduleSave, $, renderLibrary, editName, showNotice, openItem, selection, resetPhotoSettings, newAlbum, removePhotos, deletionWhere, exportAlbum, showProgress, thumbs, hideProgress }) {

  let menuButton = null;
  let menuAt = null;

  function closeMenu() {
    if (!state.menuEl) return;
    state.menuEl.remove();
    state.menuEl = null;
    if (menuButton) menuButton.setAttribute('aria-expanded', 'false');
    menuButton = null;
  }

  function placeMenu(anchor, at = null) {
    const r = at ? { left: at.x, top: at.y, bottom: at.y } : anchor.getBoundingClientRect();
    const m = state.menuEl;
    const left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8));
    let top = r.bottom + 4;
    if (top + m.offsetHeight > innerHeight - 8) top = Math.max(8, r.top - m.offsetHeight - 4);
    m.style.left = `${left}px`;
    m.style.top = `${top}px`;
  }

  // items: { label, action, checked?, danger? } | { heading } | '-'. An action
  // that returns true keeps the menu open.
  // at: { x, y } to open at the pointer (right-click) instead of below anchor.
  function showMenu(anchor, items, at = null) {
    closeMenu();
    const m = document.createElement('div');
    m.className = 'menu';
    m.setAttribute('role', 'menu');
    state.menuEl = m;
    menuButton = anchor;
    menuAt = at;
    anchor.setAttribute('aria-expanded', 'true');
    fillMenu(items);
    document.body.append(m);
    placeMenu(anchor, at);
    const first = m.querySelector('button');
    if (first) first.focus();
  }

  function fillMenu(items) {
    state.menuEl.replaceChildren(...items.map((it) => {
      if (it === '-') return document.createElement('hr');
      if (it.heading) return Object.assign(document.createElement('p'), { className: 'menu-heading', textContent: it.heading });
      const b = Object.assign(document.createElement('button'), { type: 'button' });
      b.setAttribute('role', it.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
      if (it.checked !== undefined) b.setAttribute('aria-checked', String(it.checked));
      if (it.danger) b.classList.add('danger');
      if (it.disabled) b.disabled = true;
      // (an album inside another, set in under it)
      if (it.depth) b.style.paddingLeft = `${8 + 14 * it.depth}px`;
      if (it.checked !== undefined) b.append(Object.assign(document.createElement('span'), { className: 'tick', textContent: it.checked ? '✓' : '' }));
      b.append(document.createTextNode(it.label));
      b.onclick = async (e) => {
        e.stopPropagation();
        let keepOpen = false;
        try {
          keepOpen = (await it.action()) === true;
        } catch (err) {
          showError(err);
        } finally {
          if (!keepOpen) closeMenu();
        }
      };
      return b;
    }));
  }

  // Replaces the menu with a question and two buttons.
  function confirmInMenu(text, label, onYes) {
    const p = Object.assign(document.createElement('p'), { textContent: text });
    const row = Object.assign(document.createElement('div'), { className: 'menu-row' });
    const no = Object.assign(document.createElement('button'), { type: 'button', textContent: tr('cancel') });
    const yes = Object.assign(document.createElement('button'), { type: 'button', textContent: label, className: 'danger' });
    no.onclick = closeMenu;
    yes.onclick = async () => {
      closeMenu();
      try {
        await onYes();
      } catch (err) {
        showError(err);
      }
    };
    row.append(no, yes);
    state.menuEl.replaceChildren(p, row);
    placeMenu(menuButton, menuAt);
    yes.focus();
    return true;
  }

  document.addEventListener('pointerdown', (e) => {
    if (state.menuEl && !state.menuEl.contains(e.target) && e.target !== menuButton) closeMenu();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (state.menuEl && e.key === 'Escape') {
      e.stopPropagation();
      const b = menuButton;
      closeMenu();
      if (b) b.focus();
    }
  }, true);
  window.addEventListener('resize', closeMenu);

  // Copy settings / Paste settings (a photo's ••• menu): every setting of one
  // photo onto another, except where it was focused by clicking and its
  // viewpoint, which belong to the scene.
  let copiedSettings = null;
  async function copySettings(photo) {
    let edits;
    if (state.current && state.current.photo === photo && state.info) {
      flushSave();
      edits = currentEdits();
    } else {
      edits = await state.lib.loadEdits(photo);
      if (edits && edits.reset) edits = null;
    }
    copiedSettings = { id: photo.id, name: photo.name, edits: edits ? JSON.parse(JSON.stringify(edits)) : null };
  }
  async function pasteSettings(photo) {
    if (!copiedSettings) return;
    const open = state.current && state.current.photo === photo && state.info;
    const { view, focusPoint, ...rest } = copiedSettings.edits || { format: EDITS_FORMAT, version: EDITS_VERSION };
    const mine = open ? { view: { ...state.camera }, focusPoint: { ...state.focusPoint } } : (await state.lib.loadEdits(photo)) || {};
    const edits = { ...rest, photo: { id: photo.id, name: photo.name }, view: mine.view, focusPoint: mine.focusPoint, modified: new Date().toISOString() };
    if (!copiedSettings.edits) {
      // Copied from a photo never edited: its defaults.
      for (const group of Object.keys(defaultEdits() || {})) edits[group] = defaultEdits()[group];
    }
    if (open) {
      await flushSave();
      await applyEdits(state.info, edits);
      // One undo step, saved like any change.
      scheduleSave();
    } else {
      await state.lib.saveEdits(photo, edits);
    }
  }

  // Every setting of `from` given to `to`, as Copy settings then Paste settings would, without changing what was copied (a new photo taking the settings
  // of the one before it).
  async function carrySettings(from, to) {
    const kept = copiedSettings;
    try {
      await copySettings(from);
      await pasteSettings(to);
    } finally {
      copiedSettings = kept;
    }
  }

  // Rename (a photo's ••• menu): the name is typed in the photo's row or tile; Enter keeps it, Escape leaves the old one.
  function renamePhoto(photo) {
    const row = [...$('library-list').children].find((el) => el.dataset.photoId === photo.id)
      || [...$('photo-grid').children].find((el) => el.dataset.id === photo.id);
    const done = async (name) => {
      if (name && (await state.lib.renamePhoto(photo, name)) && state.current && state.current.photo === photo) state.current.name = photo.name;
      renderLibrary();
    };
    if (row) editName(row, photo.name, done, tr('photo_name'));
    else done(window.prompt(tr('photo_name'), photo.name));
  }

  // The name of the photo a virtual copy was made from.
  function virtualMasterName(photo) {
    const m = state.lib.get(photo.master);
    return m ? m.name : photo.name;
  }

  // Create virtual copy (a photo's ••• menu): another entry for the same photo (the same light field files, stored once) with settings of its own, starting from the photo's
  // current settings. The copy is opened so it can be changed at once.
  async function createVirtualCopy(photo) {
    // What is open has not been saved yet: the copy starts from what is on the screen.
    if (state.current && state.current.photo === photo && state.info) await flushSave();
    let copy = null;
    try {
      copy = await state.lib.createVirtualCopy(photo);
    } catch (err) {
      console.warn('Could not create the virtual copy', err);
      return showNotice(tr('the_virtual_copy_could_not_be'));
    }
    if (!copy) return;
    renderLibrary();
    openItem(copy);
  }

  function photoMenu(photo, button, at = null) {
    // ••• on one of several picked photos acts on all of them
    if (selection.size > 1 && selection.has(photo.id)) {
      const group = state.lib.photos.filter((p) => selection.has(p.id));
      if (group.length > 1) return photoGroupMenu(group, button, at);
    }
    const items = [];
    items.push({ label: tr('rename_2'), action: () => renamePhoto(photo) });
    // Settings first, so they stay in view however many albums there are.
    items.push({ label: tr('rating_flag_and_keywords_2'), action: () => state.marks.openMarks(photo) });
    items.push({ label: tr('copy_settings'), action: () => copySettings(photo) });
    items.push({ label: tr('create_virtual_copy'), action: () => createVirtualCopy(photo) });
    items.push({
      label: copiedSettings ? tr('paste_settings_from_name', { name: copiedSettings.name }) : tr('paste_settings'),
      disabled: !copiedSettings || copiedSettings.id === photo.id,
      action: () => confirmInMenu(tr('replace_the_settings_of_name_with', { name: photo.name, name2: copiedSettings.name }), tr('paste'), () => pasteSettings(photo)),
    });
    items.push({
      label: tr('reset_settings'),
      action: () => confirmInMenu(tr('reset_every_setting_of_name_its', { name: photo.name }), tr('reset'), () => resetPhotoSettings(photo)),
    });
    // Desktop only: the photo's folder in the library, in the system's file manager.
    if (native && native.library && native.library.open) {
      const fileManager = /Mac/i.test(navigator.platform) ? tr('finder') : /Win/i.test(navigator.platform) ? tr('explorer') : tr('file_manager');
      items.push({ label: tr('open_in_filemanager', { fileManager }), action: () => native.library.open(`Photos/${photo.master || photo.id}`).catch((err) => console.warn('Could not open the photo folder', err)) });
    }
    items.push('-');
    items.push({ heading: tr('albums') });
    for (const { album: a, depth } of state.lib.albumTree()) {
      const inside = a.photos.includes(photo.id);
      items.push({
        label: a.name,
        depth,
        checked: inside,
        action: async () => {
          if (inside) await state.lib.removeFromAlbum(a.id, [photo.id]);
          else await state.lib.addToAlbum(a.id, [photo.id]);
          renderLibrary();
        },
      });
    }
    items.push({ label: tr('new_album_2'), action: () => newAlbum([photo.id]) });
    items.push('-');
    const where = state.lib.store.kind === 'folder'
      ? tr('its_folder_the_photo_and_its')
      : tr('the_photo_and_its_edits_are');
    items.push({
      label: state.lib.persistent ? tr('delete_from_library') : tr('remove_from_list'),
      danger: true,
      action: () => {
        const remove = () => removePhotos([photo]);
        if (!state.lib.persistent) return remove();
        const copies = state.lib.photos.filter((p) => p.master === photo.id).length;
        const withCopies = copies ? tr('its_value_deleted_too', { value: copies === 1 ? tr('virtual_copy_is') : tr('copies_virtual_copies_are', { copies }) }) : '';
        return confirmInMenu(tr('delete_name_from_the_library', { name: photo.name, where, copies: withCopies }), tr('delete_2'), remove);
      },
    });
    showMenu(button, items, at);
  }

  // The ••• menu for several picked photos: paste or reset their settings, put them in an album or take them out, delete them.
  function photoGroupMenu(group, button, at = null) {
    const n = group.length;
    const ids = group.map((p) => p.id);
    const items = [{ heading: tr('n_photos', { n }) }];
    items.push({
      label: copiedSettings ? tr('paste_settings_from_name', { name: copiedSettings.name }) : tr('paste_settings'),
      disabled: !copiedSettings,
      action: () => confirmInMenu(tr('replace_the_settings_of_n_photos', { n, name: copiedSettings.name }), tr('paste'), async () => {
        for (const p of group) if (p.id !== copiedSettings.id) await pasteSettings(p);
      }),
    });
    items.push({
      label: tr('reset_settings'),
      action: () => confirmInMenu(tr('reset_every_setting_of_n_photos', { n }), tr('reset'), async () => {
        for (const p of group) await resetPhotoSettings(p);
      }),
    });
    items.push('-');
    items.push({ heading: tr('albums') });
    for (const { album: a, depth } of state.lib.albumTree()) {
      const all = ids.every((id) => a.photos.includes(id));
      items.push({
        label: a.name,
        depth,
        checked: all,
        action: async () => {
          if (all) await state.lib.removeFromAlbum(a.id, ids);
          else await state.lib.addToAlbum(a.id, ids.filter((id) => !a.photos.includes(id)));
          renderLibrary();
        },
      });
    }
    items.push({ label: tr('new_album_2'), action: () => newAlbum(ids) });
    items.push('-');
    items.push({
      label: state.lib.persistent ? tr('delete_n_from_library', { n }) : tr('remove_n_from_list', { n }),
      danger: true,
      action: () => {
        const remove = () => removePhotos(group);
        if (!state.lib.persistent) return remove();
        return confirmInMenu(tr('delete_n_photos_from_the_library', { n, deletionWhere: deletionWhere() }), tr('delete_2'), remove);
      },
    });
    showMenu(button, items, at);
  }

  // `at`: where a right-click was (the menu opens there).
  function albumMenu(id, li, button, at = null) {
    const album = state.lib.album(id);
    if (!album) return;
    showMenu(button, [
      {
        label: tr('rename_2'),
        action: () => editName(li, album.name, async (name) => {
          if (name) await state.lib.renameAlbum(id, name);
          renderLibrary();
        }),
      },
      {
        label: tr('add_subfolder'),
        action: () => newAlbum([], id),
      },
      // (dragging an album onto another puts it inside that one)
      ...(state.lib.albumParent(id) ? [{
        label: tr('move_out_of_name', { name: state.lib.albumParent(id).name }),
        action: async () => {
          await state.lib.moveAlbum(id, state.lib.albumParent(id).parent || null);
          renderLibrary();
        },
      }] : []),
      {
        label: tr('export_album'),
        action: () => exportAlbum(id),
      },
      {
        label: tr('delete_album'),
        danger: true,
        action: () => confirmInMenu(tr('delete_the_album_name_its_photos', { name: album.name }), tr('delete_2'), async () => {
          await state.lib.deleteAlbum(id);
          if (state.album === id) state.album = null;
          renderLibrary();
        }),
      },
    ], at);
  }

  // Copies photos (scan.js entries) into the library, adding them to the
  // album being shown. Returns the library photos.
  async function importPhotos(entries, { album = state.album, replace = false } = {}) {
    await state.libReady;
    if (!entries.length) return [];
    let added = [];
    const before = new Map(state.lib.photos.map((p) => [p.id, p.added]));
    try {
      added = await state.lib.add(entries, {
        replace,
        onProgress: (e, i, n) => {
          if (e) showProgress(n > 1 ? tr('adding_name_to_the_library_value', { name: e.name, value: i + 1, n }) : tr('adding_name_to_the_library', { name: e.name }), i / n);
        },
      });
      // Replaced photos: their thumbnails are new, and an open one opens again
      // from its new files.
      const replaced = added.filter((p) => before.has(p.id) && before.get(p.id) !== p.added);
      for (const p of replaced) {
        const url = thumbs.get(p.id);
        if (url) URL.revokeObjectURL(url);
        thumbs.delete(p.id);
      }
      const open = state.current && state.current.photo;
      if (open && replaced.includes(open)) openItem(open);
      if (album && state.lib.album(album)) await state.lib.addToAlbum(album, added.map((p) => p.id));
      // (what app/js/extra.js reads from the files beside the new photos)
      if (EXTRA && EXTRA.afterImport) {
        const report = await EXTRA.afterImport(state.lib, entries, added, new Set(before.keys()));
        if (report && report.problems && report.problems.length) showNotice(tr('some_settings_could_not_be_read'), report.problems.slice(0, 3).join(' · '));
      }
    } catch (err) {
      showError(err);
    } finally {
      hideProgress();
      renderLibrary();
    }
    return added;
  }
  return { closeMenu, showMenu, confirmInMenu, virtualMasterName, photoMenu, albumMenu, importPhotos, carrySettings };
}
