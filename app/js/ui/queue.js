// The Render Queue: pictures and videos of library photos that are made one after another in the background while editing goes on. It has its own view that takes the
// place of the photo (the icon left of Quick export), with a card per job: a thumbnail, how far it has come, and its export settings; and a small section in the right
// sidebar to add the open photo. The renders run in a hidden second copy of the app (an iframe of this page with ?queue), which has its own worker and graphics context,
// so the live view of the photo being edited is not held up; it is driven through the scripting interface (ui/api.js). The list and its rules are in core/renderqueue.js.

import { RenderQueue, uniqueName, describeSettings, phasesFor, pickPhotos, firstChosen } from '../core/renderqueue.js';
import { runNext, assertRunning } from '../core/queuerun.js';
import { saveRender, outputInit, outputFolderName, chooseOutputFolder, outputChoices } from '../platform.js';
import { applyLookToEdits } from '../core/looks.js';
import { syncCards, pruneCards } from './queuecards.js';
import { tr } from '../i18n.js';
import { setWorking } from './working.js';

// The most photos one Add puts in the list.
const MAX_AT_ONCE = 512;

export function initQueue({ $, state, native, currentEdits, showNotice, showError, thumbFor, openPhoto, renderLibrary, depthInputs }) {
  const used = new Set();
  let frame = null;
  let current = null; // { job, abort }
  let renderTimer = 0;
  let picked = []; // the photos chosen in the library while the view is open (ids)
  let anchor = null;
  const cards = new Map(); // job id -> its card (ui/queuecards.js)
  // (while a job runs the desktop app keeps full speed, with another app in front too)
  const queue = new RenderQueue({ onChange: () => { setWorking('queue', !!queue.running); scheduleRender(); } });
  queue.paused = true;

  // ---------------------------------------------------------------- what a job is
  const libraryPhoto = () => (state.current && state.current.photo ? state.current.photo : null);

  const listed = () => (state.listedPhotos || []).map((p) => p.id);
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // The photos an Add button adds: the ones chosen in the view (in the order listed), otherwise the open one.
  function chosen() {
    const open = libraryPhoto();
    if (!state.queueView) return open ? [open] : [];
    const photos = picked.map((id) => state.lib && state.lib.get(id)).filter(Boolean);
    const order = listed();
    photos.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    return photos.length ? photos : open ? [open] : [];
  }

  // What a job holds: the open photo's settings as they are now, another photo's as saved with it.
  async function specFor(kind, photo, look = null) {
    const open = libraryPhoto() === photo && state.info;
    let edits;
    if (open) edits = clone(currentEdits());
    else {
      const saved = await state.lib.loadEdits(photo);
      edits = saved ? clone(saved) : null;
    }
    // (a Light L16 photo on show ticks Full sensor by itself, as its Render is always the full one: that is not a choice to carry to other photos' jobs)
    const l16Open = !!(state.info && state.info.processed && state.info.processed.source === 'l16');
    const fullOn = $('fullres-on').checked && !l16Open && (open ? state.info.hasRaw : true);
    // The Video settings are the ones in the app now, for every video (put on in the hidden copy: see runJob).
    const videoSettings = kind === 'video' && !open ? Object.fromEntries(Object.entries(currentEdits().rendering || {}).filter(([k]) => k.startsWith('video'))) : null;
    return {
      kind,
      look,
      videoSettings,
      // (Render Settings > Quality > Resolution as it is now, for every job: the size its picture or video frames are made at)
      resolution: $('detail').value,
      photoId: photo.id,
      name: photo.name,
      edits,
      fullSensor: fullOn ? { scale: +$('still-scale').value, passes: +$('still-passes').value } : null,
      export: { format: $('photo-format').value, quality: +$('photo-quality').value, colorSpace: $('photo-colorspace').value, size: +$('photo-size').value },
    };
  }

  async function add(kind) {
    let photos = chosen().filter((p) => !(p === libraryPhoto() && !state.info));
    if (!photos.length) return;
    if (photos.length > MAX_AT_ONCE) {
      showNotice(tr('too_many_photos_at_once'), tr('value_photos_are_chosen_the_first', { value: photos.length, MAX_AT_ONCE }));
      photos = photos.slice(0, MAX_AT_ONCE);
    }
    if (kind === 'video' && photos.length === 1 && libraryPhoto() === photos[0] && !$('anim-on').checked) {
      showNotice(tr('turn_on_animation_first'), tr('a_video_is_made_from_the'));
      return;
    }
    let skipped = 0;
    // (their saved edits are read together)
    const lookId = $('queue-look').value;
    const look = lookId && state.lib ? await state.lib.loadLook(lookId) : null;
    const specs = await Promise.all(photos.map((photo) => specFor(kind, photo, look)));
    // A video of a photo that has no animation of its own uses the open photo's, when that has one (the same camera move for a whole album).
    const lent = kind === 'video' && state.info && $('anim-on').checked ? clone(currentEdits().animation) : null;
    specs.forEach((spec, i) => {
      const photo = photos[i];
      const animated = photo === libraryPhoto() && state.info ? $('anim-on').checked : !!(spec.edits && spec.edits.animation && spec.edits.animation['anim-on']);
      if (kind === 'video' && !animated) {
        if (!lent) {
          skipped++;
          return;
        }
        spec.animation = lent;
      }
      // (titled by the photo without its file's extension: what is made is a picture or a video in the format the card shows, named like the photo)
      queue.add(spec, { kind, title: String(spec.name || '').replace(/\.[^.]+$/, '') || spec.name });
    });
    if (skipped) showNotice(tr('some_photos_have_no_animation'), tr('skipped_of_value_value2_animation_turned', { skipped, value: photos.length, value2: photos.length === 1 ? tr('photo_has_2') : tr('photos_have_2'), value3: skipped === 1 ? tr('it') : tr('them') }));
  }

  // A click on a photo in the library: with the view open, Ctrl/Command and Shift choose several without opening any (true: handled); a plain click chooses that one and opens it as usual.
  function pick(photo, event) {
    if (!state.queueView) return false;
    const r = pickPhotos({ selected: picked, anchor }, listed(), photo.id, { shift: event.shiftKey, additive: event.ctrlKey || event.metaKey });
    picked = r.selected;
    anchor = r.anchor;
    if (r.handled) renderLibrary();
    return r.handled;
  }
  // Every photo in the list on the left (the album or filter shown).
  function selectAll() {
    if (!state.queueView) return;
    picked = listed();
    anchor = picked[0] || null;
    renderLibrary();
  }
  const isPicked = (photo) => !!state.queueView && picked.includes(photo.id);

  // ---------------------------------------------------------------- the hidden copy of the app
  function runnerFrame() {
    if (frame) return frame.ready;
    const el = document.createElement('iframe');
    el.setAttribute('aria-hidden', 'true');
    el.tabIndex = -1;
    el.title = tr('render_queue');
    // Off the screen but laid out at a real size (a hidden page would not render).
    el.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0;pointer-events:none;';
    const base = location.href.split('#')[0].split('?')[0];
    el.src = `${base}?queue`;
    frame = { el, ready: null };
    frame.ready = new Promise((resolve, reject) => {
      const start = performance.now();
      const wait = () => {
        const api = el.contentWindow && el.contentWindow.illuminator;
        if (api) resolve(el);
        else if (performance.now() - start > 60000) reject(new Error(tr('the_render_queue_could_not_start')));
        else setTimeout(wait, 100);
      };
      document.body.append(el);
      wait();
    });
    return frame.ready;
  }

  // Stops whatever the hidden copy is doing: it is thrown away, a new one starts with the next job.
  function dropRunner() {
    if (frame && frame.el) frame.el.remove();
    frame = null;
  }

  async function save(file) {
    const name = uniqueName(file.name, used);
    used.add(name);
    if (file.madeFile) return saveRender({ madeFile: file.madeFile, size: file.size, type: file.type }, name, { batch: true });
    // (the folder of Settings > Saving, which the queue's Choose folder… sets too; a browser without one uses its downloads folder)
    return saveRender(new Blob([file.bytes], { type: file.type }), name, { batch: true });
  }

  async function runJob(job) {
    const lib = state.lib;
    const photo = lib && lib.get(job.spec.photoId);
    if (!photo) throw new Error(tr('the_photo_is_no_longer_in'));
    const file = await lib.file(photo);
    if (!file) throw new Error(tr('name_is_missing_from_the_library_2', { name: photo.name }));
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Lytro Desktop's edits kept with the photo (they are the starting point of a photo never edited here).
    const sidecar = await lib.sidecar(photo).catch(() => null);
    const el = await runnerFrame();
    const api = el.contentWindow.illuminator;
    // The bar: each step has its share; inside a step it follows what the hidden copy reports (never backwards).
    const phases = phasesFor(job.spec);
    let phase = 0;
    let within = 0;
    const show = (stage) => queue.setProgress(job, phases.slice(0, phase).reduce((n, p) => n + p.weight, 0) + phases[phase].weight * within, stage);
    const names = { open: tr('opening_the_photo'), render: tr('rendering_from_the_full_sensor'), export: job.spec.kind === 'video' ? tr('making_the_video') : tr('saving_the_picture') };
    const step = (n) => {
      phase = n;
      within = 0;
      show(names[phases[n].name]);
    };
    const off = api.on('progress', ({ stage, progress }) => {
      within = Math.max(within, Math.min(0.98, progress || 0));
      show(stage || names[phases[phase].name]);
    });
    try {
      step(0);
      // With the photo's Lytro Desktop depth map and, in the desktop app, the depth kept beside it: the picture is the one the app draws, and the depth is not measured again.
      const inputs = depthInputs ? await depthInputs(photo).catch(() => null) : null;
      await api.open(photo.name, bytes, { edits: job.spec.edits, sidecar, userDepth: inputs && inputs.userDepth, depthCache: inputs && inputs.depthCache });
      // The look goes on top of the photo's settings (or, for a photo never edited here, of the ones Lytro Desktop made).
      if (job.spec.videoSettings || job.spec.resolution) {
        const cur = api.getEdits();
        await api.setEdits({ ...cur, rendering: { ...(cur.rendering || {}), ...(job.spec.videoSettings || {}), ...(job.spec.resolution ? { detail: job.spec.resolution } : {}) } });
      }
      if (job.spec.animation) await api.setEdits({ ...api.getEdits(), animation: job.spec.animation });
      if (job.spec.look) await api.setEdits(applyLookToEdits(api.getEdits(), job.spec.look));
      // (a job added for another photo in the library cannot know whether it has a raw light field: no full sensor render for one without)
      // (a video only turns it on: its frames are each rendered from the whole sensor as the video is made, with no still before them)
      if (job.spec.fullSensor && api.info().raw) {
        if (job.spec.kind === 'video') await api.fullSensor({ ...job.spec.fullSensor, render: false });
        else {
          step(phases.findIndex((p) => p.name === 'render'));
          await api.fullSensor(job.spec.fullSensor);
        }
      }
      step(phases.length - 1);
      const out = job.spec.kind === 'video' ? await api.exportVideo() : await api.export(job.spec.export);
      // What the job measured (its depth) is kept with the photo, for the next job and for opening it in the app.
      if (lib.persistent) {
        const processed = api.processed();
        if (processed) await lib.saveProcessed(photo, processed).catch((err) => console.warn('Could not save the processed version', err));
      }
      // Cancel stops the job at once, but this function runs on until it ends: a cancelled job saves nothing.
      assertRunning(job);
      return await save(out);
    } finally {
      off();
    }
  }

  async function pump() {
    const ran = await runNext(queue, runJob, (abort) => { current = abort ? { job: queue.running, abort } : null; });
    if (!ran) return;
    // After a failure or a cancel the copy may be in a bad state: a fresh one for the next job.
    if (ran.failed || ran.cancelled) dropRunner();
    if (!queue.next()) {
      // Nothing left: the hidden copy gives its memory back.
      dropRunner();
      if (!queue.paused && queue.counts().waiting === 0) queue.setPaused(true);
    }
    pump();
  }

  // ---------------------------------------------------------------- the view
  // `open: false` leaves the photo as it is (the library grid is about to be shown).
  function setView(on, { open = true } = {}) {
    on = !!on;
    if (state.queueView === on) return;
    state.queueView = on;
    document.querySelector('.stage').classList.toggle('queue', on);
    $('queue-view').hidden = !on;
    for (const b of document.querySelectorAll('.queue-view-toggle')) {
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    if (on && state.playing) $('play-btn').click();
    if (on) {
      const photo = libraryPhoto();
      picked = photo ? [photo.id] : [];
      anchor = photo ? photo.id : null;
    } else {
      // Back to the photo: only the first of the chosen photos stays chosen, and that is the one shown.
      const first = firstChosen(listed(), picked);
      picked = first ? [first] : [];
      anchor = first;
      const photo = first && state.lib ? state.lib.get(first) : null;
      if (open && photo && photo !== libraryPhoto() && openPhoto) openPhoto(photo);
    }
    render();
    renderLibrary();
  }

  const STATUS_TEXT = { waiting: tr('waiting'), running: tr('running'), done: tr('done'), failed: tr('failed'), cancelled: tr('cancelled') };

  function button(text, title, onclick, cls = 'link-button') {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: text, title });
    b.onclick = onclick;
    return b;
  }

  // A card is built once per job and then only updated (see ui/queuecards.js): its Cancel button must stay the same element while progress comes in.
  function card(job) {
    const li = document.createElement('li');
    const thumb = document.createElement('div');
    thumb.className = 'queue-thumb';
    const img = Object.assign(document.createElement('img'), { alt: '' });
    img.hidden = true;
    thumb.append(img);
    if (job.kind === 'video') thumb.append(Object.assign(document.createElement('span'), { className: 'queue-badge', textContent: '▶', title: tr('video') }));
    const main = document.createElement('div');
    main.className = 'queue-main';
    const head = document.createElement('div');
    head.className = 'queue-head';
    head.append(
      Object.assign(document.createElement('span'), { className: 'queue-title', textContent: job.title }),
      Object.assign(document.createElement('span'), { className: 'queue-kind', textContent: job.kind === 'video' ? tr('video') : job.spec.fullSensor ? tr('full_sensor_picture') : tr('picture') }),
    );
    const bar = document.createElement('div');
    bar.className = 'queue-bar-row';
    const track = document.createElement('div');
    track.className = 'queue-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    const fill = Object.assign(document.createElement('div'), { className: 'queue-fill' });
    track.append(fill);
    const percentText = Object.assign(document.createElement('span'), { className: 'queue-percent' });
    bar.append(track, percentText);
    const status = document.createElement('div');
    status.className = 'queue-status';
    const chips = document.createElement('div');
    chips.className = 'queue-chips';
    for (const text of describeSettings(job.spec)) chips.append(Object.assign(document.createElement('span'), { className: 'queue-chip', textContent: text }));
    main.append(head, bar, status, chips);
    const actions = document.createElement('div');
    actions.className = 'queue-actions';
    li.append(thumb, main, actions);
    let shown = null;
    return {
      el: li,
      update(j) {
        li.className = `queue-card ${j.status}`;
        // The thumbnail is read each time: it may still be loading when the card is made, and a new one replaces (and frees) the old address.
        const photo = state.lib && state.lib.get(j.spec.photoId);
        const url = (photo && thumbFor && thumbFor(photo)) || '';
        if (img.getAttribute('src') !== url) {
          if (url) img.src = url;
          else img.removeAttribute('src');
          img.hidden = !url;
        }
        const percent = Math.round(j.progress * 100);
        track.setAttribute('aria-valuenow', String(percent));
        fill.style.width = `${percent}%`;
        percentText.textContent = `${percent}%`;
        status.textContent = j.status === 'failed' ? tr('failed_error', { error: j.error })
          : j.status === 'done' ? tr('saved_value', { value: typeof j.output === 'string' ? j.output.split(/[\\/]/).pop() : '' }).trim()
            : j.status === 'running' ? j.stage || STATUS_TEXT.running : STATUS_TEXT[j.status];
        // The buttons depend on the status alone: they are replaced only when it changes.
        if (shown === j.status) return;
        shown = j.status;
        const buttons = [];
        if (j.status === 'waiting') buttons.push(button('▲', tr('earlier'), () => queue.move(j.id, -1)), button('▼', tr('later'), () => queue.move(j.id, 1)));
        if (j.status === 'waiting' || j.status === 'running') buttons.push(button(tr('cancel'), j.kind === 'video' ? tr('cancel_this_video') : tr('cancel_this_picture'), () => cancel(j)));
        else buttons.push(button(tr('remove'), tr('remove_from_the_list'), () => queue.remove(j.id)));
        actions.replaceChildren(...buttons);
      },
    };
  }

  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = 0;
      render();
    }, 120);
  }

  function render() {
    const summary = queue.summary();
    const photos = chosen().filter((p) => !(p === libraryPhoto() && !state.info));
    const canAdd = photos.length > 0;
    for (const id of ['queue-add-photo', 'queue-add-video', 'queue-add-photo-view', 'queue-add-video-view']) $(id).disabled = !canAdd;
    const many = state.queueView && photos.length > 1;
    for (const id of ['queue-add-photo-view', 'queue-add-photo']) $(id).textContent = many ? tr('add_value_pictures', { value: photos.length }) : tr('add_picture');
    for (const id of ['queue-add-video-view', 'queue-add-video']) $(id).textContent = many ? tr('add_value_videos', { value: photos.length }) : tr('add_video');
    $('queue-summary').textContent = summary;
    const lookSelect = $('queue-look');
    const keep = lookSelect.value;
    const looks = state.lib ? state.lib.looks : [];
    if (lookSelect.options.length !== looks.length + 1 || looks.some((l, i) => lookSelect.options[i + 1].value !== l.id || lookSelect.options[i + 1].textContent !== l.name)) {
      lookSelect.replaceChildren(new Option(tr('no_look'), ''), ...looks.map((l) => new Option(l.name, l.id)));
      lookSelect.value = looks.some((l) => l.id === keep) ? keep : '';
    }
    $('queue-select-all').disabled = !listed().length;
    const active = queue.jobs.filter((j) => j.status === 'waiting' || j.status === 'running').length;
    $('queue-open').textContent = active ? tr('open_render_queue_active_waiting', { active }) : tr('open_render_queue');
    if (!state.queueView) {
      pruneCards(cards, queue.jobs);
      return;
    }
    $('queue-view-summary').textContent = summary;
    $('queue-current').textContent = many ? tr('adds_from_value_chosen_photos', { value: photos.length }) : canAdd ? tr('adds_from_name', { name: photos[0].name }) : libraryPhoto() ? tr('opening_the_photo_2') : tr('choose_a_library_photo_to_add');
    const list = $('queue-list');
    syncCards(list, queue.jobs, cards, card);
    $('queue-empty').hidden = queue.jobs.length > 0;
    const running = !queue.paused;
    $('queue-toggle').textContent = running && (queue.running || queue.counts().waiting) ? tr('pause_queue') : tr('start_queue');
    $('queue-toggle').disabled = !queue.jobs.some((j) => j.status === 'waiting' || j.status === 'running');
    $('queue-clear').disabled = !queue.jobs.some((j) => !['waiting', 'running'].includes(j.status));
    $('queue-cancel-all').disabled = !active;
    $('queue-folder-row').hidden = !outputChoices.folder;
    $('queue-folder').textContent = outputFolderName() || (native ? tr('no_folder_chosen') : tr('the_browser_s_downloads_folder'));
  }

  function cancel(job) {
    const wasRunning = job.status === 'running';
    queue.cancel(job.id);
    if (wasRunning && current && current.job === job) current.abort();
  }

  // Cancels every waiting job and the running one (the hidden copy is thrown away, as for one cancel).
  function cancelAll() {
    for (const job of queue.jobs.filter((j) => j.status === 'waiting' || j.status === 'running')) cancel(job);
  }

  async function chooseFolder() {
    // (the queue's folder only: Save and Export keep to Save to's setting)
    const chosen = await chooseOutputFolder({ use: false });
    render();
    return chosen;
  }

  for (const [id, kind] of [['queue-add-photo', 'photo'], ['queue-add-video', 'video'], ['queue-add-photo-view', 'photo'], ['queue-add-video-view', 'video']]) {
    $(id).onclick = () => add(kind).catch(showError);
  }
  for (const b of document.querySelectorAll('.queue-view-toggle')) b.onclick = () => setView(!state.queueView);
  $('queue-open').onclick = () => setView(true);
  $('queue-select-all').onclick = () => selectAll();
  document.addEventListener('keydown', (e) => {
    if (!state.queueView || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'a') return;
    const el = document.activeElement;
    if (el && (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && /^(text|search|number|email|url|password)$/.test(el.type)))) return;
    e.preventDefault();
    selectAll();
  });
  $('queue-clear').onclick = () => queue.clearFinished();
  $('queue-cancel-all').onclick = () => cancelAll();
  $('queue-folder-btn').onclick = () => chooseFolder();
  $('queue-toggle').onclick = async () => {
    if (!queue.paused) {
      // Pause: the running job finishes, nothing new starts.
      queue.setPaused(true);
      return;
    }
    await outputInit();
    if (native && native.chooseOutputFolder && !outputFolderName() && !(await chooseFolder())) return;
    queue.setPaused(false);
    pump().catch(showError);
  };

  render();
  outputInit().then(() => render());
  return { queue, render, add, setView, pick, isPicked };
}
