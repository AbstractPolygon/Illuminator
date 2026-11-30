// Looks (Process > Looks in the right sidebar) (the file format and rules are in core/looks.js): save the open photo's look, import a look file, put a look on the open photo, save one as a
// file to share, rename and delete. They are kept in the library (library/library.js).

import { makeLook, parseLook, applyLookToEdits, describeLook, lookFileName } from '../core/looks.js';
import { L16_LOOKS, BASE_LOOKS } from '../core/l16looks.js';
import { xmpToLook } from '../core/lightroompreset.js';
import { tr } from '../i18n.js';

export function initLooks({ $, state, defaultEdits = () => null, showMenu, editName, confirmInMenu, currentEdits, flushSave, applyEdits, scheduleSave, showNotice, showError, download }) {
  const hasPhoto = () => !!(state.info && state.current);
  const NONE = 'none';
  // The looks that come with the app, for the kind of photo that is open: a Light L16 photo has Light's presets; a Lytro raw photo has Lytro Desktop's contrast and color (and flat).
  const builtins = () => (isL16() ? L16_LOOKS : state.info && state.info.hasRaw ? BASE_LOOKS : []);
  const isL16 = () => !!(state.info && state.info.processed && state.info.processed.source === 'l16');

  // The looks are a dropdown (choosing one puts it on the open photo); the ••• button beside it acts on the look shown.
  let shown = '';
  function render() {
    const row = $('look-row');
    const looks = state.lib ? state.lib.looks : [];
    $('look-save').disabled = !hasPhoto();
    if (shown !== NONE && !looks.some((l) => l.id === shown) && !builtins().some((l) => l.id === shown)) shown = '';
    const select = Object.assign(document.createElement('select'), { title: tr('choose_a_look_to_put_on') });
    select.setAttribute('aria-label', tr('look'));
    select.append(new Option(tr('choose_a_look'), ''));
    // None puts the photo's tone, color and details back to their start (the white balance stays); then the looks that come with the app for this kind of photo, then the saved ones
    select.append(new Option(tr('none'), NONE));
    const builtin = builtins();
    for (const entry of builtin) select.append(new Option(entry.name, entry.id));
    for (const entry of looks) select.append(new Option(entry.name, entry.id));
    select.value = shown;
    select.disabled = !hasPhoto();
    select.onchange = () => {
      shown = select.value;
      more.disabled = !shown || shown === NONE || shown.startsWith('builtin:');
      if (shown) apply(shown);
    };
    const more = Object.assign(document.createElement('button'), { type: 'button', className: 'more', textContent: '•••', title: tr('apply_save_as_a_file_rename'), disabled: !shown || shown === NONE || shown.startsWith('builtin:') });
    more.setAttribute('aria-label', tr('actions_for_the_look_shown'));
    more.setAttribute('aria-haspopup', 'menu');
    more.onclick = () => menu(shown, row, more);
    row.replaceChildren(select, more);
  }

  // "None": the start values of the tone, color and details (everything a look holds but the white balance and the camera's own settings)
  function noneLook() {
    const start = defaultEdits();
    if (!start) throw new Error(tr('the_start_settings_are_not_known'));
    return makeLook(start, tr('none'), { whiteBalance: false, local: false, details: true });
  }

  // Puts a look on the open photo: its settings over the photo's, as one undo step, saved like any change.
  async function apply(id) {
    try {
      if (!hasPhoto()) {
        showNotice(tr('open_a_photo_first'), tr('a_look_is_put_on_the'));
        return;
      }
      const photoBefore = state.current;
      const look = id === NONE ? noneLook() : id.startsWith('builtin:') ? builtins().find((l) => l.id === id) : await state.lib.loadLook(id);
      if (!look) throw new Error(tr('this_look_could_not_be_read'));
      // The photo may have been closed, or another opened, while the look loaded.
      if (!hasPhoto() || state.current !== photoBefore) {
        showNotice(tr('the_photo_changed'), tr('choose_the_look_again_to_put'));
        return;
      }
      await flushSave();
      if (!hasPhoto() || state.current !== photoBefore) return;
      const edits = applyLookToEdits(currentEdits(), look);
      if (id === NONE) edits.local = {};
      await applyEdits(state.info, edits);
      scheduleSave();
    } catch (err) {
      showError(err);
    }
  }

  async function exportFile(id) {
    try {
      const look = await state.lib.loadLook(id);
      if (!look) throw new Error(tr('this_look_could_not_be_read'));
      await download(new Blob([JSON.stringify(look, null, 2)], { type: 'application/json' }), lookFileName(look.name));
    } catch (err) {
      showError(err);
    }
  }

  function menu(id, row, button) {
    const entry = state.lib.look(id);
    if (!entry) return;
    showMenu(button, [
      { label: tr('apply_to_the_open_photo'), action: () => apply(id) },
      { label: tr('save_as_a_file'), action: () => exportFile(id) },
      {
        label: tr('rename_2'),
        action: () => editName(row, entry.name, async (name) => {
          if (name) await state.lib.renameLook(id, name);
          render();
        }, tr('look_name')),
      },
      {
        label: tr('delete_look'),
        danger: true,
        action: () => confirmInMenu(tr('delete_the_look_name_photos_it', { name: entry.name }), tr('delete_2'), async () => {
          await state.lib.deleteLook(id);
          if (shown === id) shown = '';
          render();
        }),
      },
    ]);
  }

  // ------------------------------------------------------------ save
  function nextName() {
    const taken = new Set((state.lib ? state.lib.looks : []).map((l) => l.name));
    let n = taken.size + 1;
    while (taken.has(`Look ${n}`)) n++;
    return tr('look_n', { n });
  }

  $('look-save').onclick = () => {
    if (!hasPhoto()) return;
    $('look-name').value = nextName();
    $('look-dialog').showModal();
    $('look-name').select();
  };
  // Enter in the name saves (the form's default button would be Cancel, the first one).
  $('look-name').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    $('look-dialog').close('ok');
  });
  $('look-dialog').addEventListener('close', async () => {
    if ($('look-dialog').returnValue !== 'ok' || !hasPhoto()) return;
    try {
      flushSave();
      const look = makeLook(currentEdits(), $('look-name').value, { whiteBalance: $('look-wb').checked, local: $('look-local').checked, details: $('look-details').checked });
      await state.lib.addLook(look.name, look);
      render();
    } catch (err) {
      showError(err);
    }
  });

  // ------------------------------------------------------------ import
  $('look-import').onclick = () => $('look-file').click();
  $('look-file').onchange = async () => {
    const files = [...$('look-file').files];
    $('look-file').value = '';
    let added = 0;
    for (const file of files) {
      try {
        const text = await file.text();
        const baseName = file.name.replace(/\.[^.]+$/, '');
        // (a Lightroom preset: the settings this app has controls for)
        let look;
        let skipped = [];
        if (/\.xmp$/i.test(file.name)) ({ look, skipped } = xmpToLook(text, baseName));
        else look = parseLook(text);
        await state.lib.addLook(look.name || baseName, look);
        if (skipped.length) showNotice(tr('name_added', { name: file.name }), tr('not_carried_over_no_control_for', { value: skipped.join(', ') }));
        added++;
      } catch (err) {
        showNotice(tr('name_was_not_added', { name: file.name }), err.message);
      }
    }
    if (added) render();
  };

  render();
  return { render, describeLook };
}
