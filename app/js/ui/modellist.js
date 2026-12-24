// The optional model lists in Settings (depth, upscaling, sharpening and fill models) and the first-start models window: a row per model with a checkbox, its name,
// note and size, and a status that shows the download's progress or what went wrong.
import { tr } from '../i18n.js';

export const errorText = (err) => (err && err.message ? err.message : String(err));

// One row: { row, box, status }.
export function modelRow(m) {
  const row = document.createElement('label');
  row.className = 'check model-row';
  const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
  const text = document.createElement('span');
  text.textContent = tr('name_note_value_mb', { name: m.name, note: m.note, value: Math.round(m.size / 1e6) });
  const status = Object.assign(document.createElement('span'), { className: 'hint model-state' });
  row.append(box, text, status);
  return { row, box, status };
}

// Fills `list` with a row per model once (nothing when it has rows already). Ticking a box downloads the model (`download(m, onProgress)`), unticking removes it
// (`remove(m)`); then `done(m, ticked)`. `lock` ({ busy }) is shared by the lists that must not download at the same time: a box changed while it is busy goes back.
export function fillModelList(list, models, { lock, download, remove, done }) {
  if (list.children.length) return;
  for (const m of models) {
    const { row, box, status } = modelRow(m);
    box.dataset.model = m.id;
    list.append(row);
    box.onchange = async () => {
      if (lock.busy) {
        box.checked = !box.checked;
        return;
      }
      lock.busy = true;
      box.disabled = true;
      try {
        if (box.checked) {
          status.textContent = tr('downloading_0');
          await download(m, (p) => { status.textContent = tr('downloading_value', { value: Math.round(p * 100) }); });
        } else {
          await remove(m);
        }
        status.textContent = '';
      } catch (err) {
        box.checked = false;
        status.textContent = errorText(err);
      }
      lock.busy = false;
      await done(m, box.checked);
    };
  }
}

// The model's box in a list filled by fillModelList.
export const modelBox = (list, m) => list.querySelector(`input[data-model="${m.id}"]`);

// Adds the model's choice (`value`) to `select` when it is downloaded, and takes it out when it is not.
export function showModelChoice(select, m, value, have) {
  const option = [...select.options].find((o) => o.value === value);
  if (have && !option) select.append(new Option(m.name, value));
  else if (!have && option) option.remove();
}
