// animation: moved out of main.js. initAnimation() runs where the section used to, with what it uses from the rest of the page.
import { valueAt, frameCount } from '../core/keyframes.js';
import { toImageData } from '../engine.js';
import { fillPicture, hasHoles, isFillCancelled, rectCovers } from '../core/fillmodel.js';
import { tr } from '../i18n.js';
import { videoFrame } from '../core/video-format.js';
import { setHook } from '../core/debugflags.js';
import { resolutionSize } from '../core/resolution.js';

export function initAnimation({ shownSize = (w, h) => [w, h], cameraParams, $, keyframeFrames, liveFraming, state, viewReach, engine, withPivotZoom, pivotFor, combineMotion, showProgress, hideProgress, draw, showError, cancelSharp, setFullRes, updatePreviewStatus, canRender, previewMirror, updatePlayhead, setDepthShown, showPlayIcon, previewAt, afterLivePlay = () => {}, cropRect = () => null }) {

  function pathPoint(kind, t) {
    const a = 2 * Math.PI * t;
    switch (kind) {
      case 'horizontal': return [Math.sin(a), 0];
      case 'vertical': return [0, Math.sin(a)];
      case 'figure8': return [Math.sin(a), 0.7 * Math.sin(2 * a)];
      case 'diagonal': return [Math.sin(a) * Math.SQRT1_2, Math.sin(a) * Math.SQRT1_2];
      default: return [Math.cos(a), Math.sin(a)];
    }
  }

  function animationRequest() {
    const p = cameraParams();
    const keyed = $('anim').value === 'keyframes' ? keyframeFrames() : null;
    if (keyed) {
      return { type: 'frames', kind: 'frames', loop: 'loop', values: [], framing: keyed.framing, args: { path: keyed.path, alpha: p.alpha, aperture: p.aperture, dof: p.dof, bokeh: p.bokeh } };
    }
    if ($('anim').value === 'keyframes') {
      // Fewer than two keyframes: the current view only.
      return { type: 'frames', kind: 'frames', loop: 'loop', values: [], framing: [liveFraming()], args: { path: [{ u: p.u, v: p.v }], alpha: p.alpha, aperture: p.aperture, dof: p.dof, bokeh: p.bokeh } };
    }
    if ($('anim').value === 'focus') {
      const n = +$('steps').value;
      // Near and Far may be keyframed: step i is at i / frame rate.
      const alphas = Array.from({ length: n }, (_, i) => {
        const t = i / state.fps;
        const near = valueAt(state.anim, 'near', t) ?? +$('near').value;
        const far = valueAt(state.anim, 'far', t) ?? +$('far').value;
        return near + ((far - near) * i) / (n - 1);
      });
      // A small aperture would show little change: sweep at least wide open.
      const aperture = Math.max(p.aperture, 1);
      return { type: 'refocusFrames', kind: 'refocus', loop: 'pingpong', values: alphas, args: { alphas, u: p.u, v: p.v, aperture, dof: p.dof, bokeh: p.bokeh } };
    }
    const n = +$('frames').value;
    const path = Array.from({ length: n }, (_, i) => {
      // Amount may be keyframed: frame i is at i / frame rate.
      const r = state.info.radius * viewReach() * (valueAt(state.anim, 'amount', i / state.fps) ?? +$('amount').value);
      const [x, y] = pathPoint($('path').value, i / n);
      return { u: x * r, v: y * r };
    });
    return { type: 'frames', kind: 'frames', loop: 'loop', values: [], args: { path, alpha: p.alpha, aperture: p.aperture, dof: p.dof, bokeh: p.bokeh } };
  }

  // Stops the animation's frames of a kind ('frames' or 'refocus'), on the main engine and on the preview worker (which makes a raw photo's reduced preview frames).
  function cancelFrames(kind) {
    engine.cancel(kind);
    previewMirror.cancel(kind);
  }

  function resetAnimation() {
    cancelFrames('frames');
    cancelFrames('refocus');
    state.frames = [];
    state.frameValues = [];
    state.animKey = null;
    state.keptKey = null;
    state.animDone = null;
    state.index = 0;
    state.direction = 1;
    state.showingFrames = false;
    setPlaying(false);
    $('scrub').max = 0;
    $('scrub').value = 0;
  }

  // Each frame's view for an animation request: its viewpoint, focus, aperture, Pivot depth and framing (main.js currentPivot and the pivot point's mark work from it).
  function frameViewsOf(req) {
    const a = req.args;
    const slider = +$('pivot').value;
    if (req.type !== 'frames') return a.alphas.map((alpha) => ({ u: a.u, v: a.v, alpha, aperture: a.aperture, pivot: slider, framing: null }));
    return a.path.map((f, i) => ({ u: f.u, v: f.v, alpha: f.alpha ?? a.alpha, aperture: f.aperture ?? a.aperture, pivot: f.pivot ?? slider, framing: req.framing ? req.framing[i] : null }));
  }

  // The reach the animation's frames zoom to cover (main.js withPivotZoom): the live picture with the animation on zooms the same, so nothing jumps between the two.
  function animationReach() {
    if (!state.info) return 0;
    const views = frameViewsOf(animationRequest());
    return Math.max(0, ...views.map((f) => (pivotFor(f.u, f.v, f.alpha, f.aperture, f.pivot) || { reach: 0 }).reach));
  }

  // Renders the animation frames unless they match the current settings.
  // Each frame's pivot, pan and zoom for an animation request (see ensureAnimation).
  function framePivotsOf(req) {
    const pivots = withPivotZoom(req.type === 'frames'
      ? req.args.path.map((f) => pivotFor(f.u, f.v, f.alpha ?? req.args.alpha, f.aperture ?? req.args.aperture, f.pivot ?? null))
      : req.args.alphas.map((alpha) => pivotFor(req.args.u, req.args.v, alpha, req.args.aperture)));
    return req.framing ? pivots.map((p, i) => combineMotion(p, req.framing[i])) : pivots;
  }

  // The animation without rendering it: every frame's render settings (for a 'frames' job) and its pivot, pan and zoom. For work that needs only some of the frames, such as a
  // lenticular print.
  function animationPlan() {
    const req = animationRequest();
    const a = req.args;
    const list = req.type === 'frames'
      ? a.path.map((f) => ({ u: f.u, v: f.v, alpha: f.alpha ?? a.alpha, aperture: f.aperture ?? a.aperture, dof: f.dof ?? a.dof, bokeh: f.bokeh ?? a.bokeh, masks: f.masks || null, color: f.color || null }))
      : a.alphas.map((alpha) => ({ u: a.u, v: a.v, alpha, aperture: a.aperture, dof: a.dof, bokeh: a.bokeh }));
    return { list, pivots: framePivotsOf(req), views: frameViewsOf(req) };
  }

  // Animation > Preview > Resolution: the frames are made at a half, third or quarter of their size (a raw photo's by the preview worker set to that share of the
  // Resolution, a processed photo's from a smaller copy of its picture), and any frame wider than that (made by the main engine meanwhile) is reduced to it.
  const previewDivisor = () => Math.max(1, +$('pv-res').value || 1);
  // The width a preview frame is kept at: the frames' width (the Resolution's, with videoFit's share for a processed photo) divided by the divisor; Infinity at Full.
  function frameTarget(div, fit = 1) {
    const info = state.info;
    if (div <= 1 || !info) return Infinity;
    let w = info.width;
    if (info.processed && info.processed.source !== 'l16' && info.sizes) {
      const made = resolutionSize(info, Math.min(1, +$('detail').value || 1)) || info.sizes[1];
      if (made) w = made[0];
    }
    return Math.max(1, Math.round((w * fit) / div));
  }
  async function previewFrame(msg, target) {
    const src = msg.bitmap || toImageData(msg);
    // (a frame made at about the preview's size is kept as it is: within 5%, the rounding of the sizes)
    if (!(src.width > target * 1.05)) return msg.bitmap || createImageBitmap(src);
    const w = Math.max(1, Math.round(target));
    const h = Math.max(1, Math.round((src.height * w) / src.width));
    const small = await createImageBitmap(src, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
    if (msg.bitmap && msg.bitmap.close) msg.bitmap.close();
    return small;
  }

  // The share of a processed photo's picture (at the Resolution) that the video needs: its frames are made no larger than the video (Render Settings > Video > Size),
  // through the crop and with the animation's largest zoom, so they are not made large only to be reduced. 1 for a raw photo (its Resolution sets the frames' size)
  // and with As rendered.
  function videoFit(pivots) {
    const info = state.info;
    if (!info || !info.processed || !info.sizes) return 1;
    const k = info.processed.source === 'l16' ? 1 : Math.min(1, +$('detail').value || 1);
    const made = resolutionSize(info, k) || info.sizes[1];
    if (!made) return 1;
    const [w, h] = shownSize(made[0], made[1]);
    const frame = videoFrame($('video-size').value, w, h);
    const zoom = Math.max(1, ...pivots.map((p) => (p && p.zoom) || 1));
    return Math.min(1, (frame.width / frame.crop.w) * zoom);
  }

  // The animation's request with the frames' size (videoFit, and the preview's divisor `div`), its frames' pivots, the width its frames are kept at and the key they
  // are kept under.
  function fittedRequest(div) {
    const req = animationRequest();
    const pivots = framePivotsOf(req);
    const fit = videoFit(pivots);
    const target = frameTarget(div, fit);
    // (a processed photo's frames made from the copy of its picture that the preview's size needs)
    const share = state.info && state.info.processed ? fit / div : fit;
    if (share < 1) req.args = { ...req.args, fit: share };
    // (Camera > Perspective > Fill with model: the frames come with the parts no view saw marked, painted by the model as they arrive: ensureAnimation)
    if (req.type === 'frames' && $('view-fill').checked && !$('view-fill').disabled) req.args = { ...req.args, holes: true };
    return { req, pivots, views: frameViewsOf(req), target, key: JSON.stringify([req.type, req.args, div]) };
  }

  // What a frame is drawn with (main.js draw): its pivot, pan and zoom and its view, so it never takes the camera's or another frame's.
  function frameDrawn(i) {
    return state.framePivots ? { pivot: state.framePivots[i] || null, view: (state.frameViews && state.frameViews[i]) || null } : {};
  }

  // The frames' pivots worked out again (main.js loadViewEdges: where the lens edge is arrived after they were made), the frames' pictures kept.
  function refreshFramePivots() {
    if (!state.animKey || !state.framePivots) return;
    const req = animationRequest();
    const pivots = framePivotsOf(req);
    if (pivots.length !== state.framePivots.length) return;
    state.framePivots = pivots;
    state.frameViews = frameViewsOf(req);
    state.frameScale = Math.min(3, Math.max(1, ...pivots.map((p) => (p && p.zoom) || 1)));
  }

  // Renders the animation's frames unless they match the current settings. `full`: at the frames' full size whatever the preview's Resolution (Export video).
  function ensureAnimation({ full = false } = {}) {
    const div = full ? 1 : previewDivisor();
    const { req, pivots, views, target, key } = fittedRequest(div);
    // (the same frames: their pictures are kept, their pivots worked out again, as the pivot's settings are not part of the key; the depth map on show, say, had none)
    if (key === state.animKey) {
      state.framePivots = pivots;
      state.frameViews = views;
      state.frameScale = Math.min(3, Math.max(1, ...pivots.map((p) => (p && p.zoom) || 1)));
      return state.animDone;
    }
    // (a sharp picture or a fill for the live picture under way gives way to the frames)
    cancelSharp();
    cancelFrames(req.kind === 'frames' ? 'refocus' : 'frames');
    const count = req.type === 'frames' ? req.args.path.length : req.args.alphas.length;
    // (Render preview again after a stopped render: the frames already made stay on show until they are made again)
    const kept = key === state.keptKey && state.frames.length === count;
    state.frames = kept ? state.frames : new Array(count);
    state.frameFillRects = kept && state.frameFillRects ? state.frameFillRects : new Array(count);
    state.animKey = key;
    state.keptKey = null;
    state.framePivots = pivots;
    state.frameViews = views;
    // Zoomed frames are drawn into a canvas this much larger, so the zoom is
    // resampled once (straight to the screen) instead of blown up twice.
    state.frameScale = Math.min(3, Math.max(1, ...state.framePivots.map((p) => (p && p.zoom) || 1)));
    state.frameValues = req.values;
    state.loop = req.loop;
    // The playhead stays where it was (it was only ever reset to the start here, so any re-render sent it back to the beginning).
    state.index = Math.min(state.frames.length - 1, Math.max(0, Math.round((state.keyTime || 0) * state.fps)));
    state.direction = 1;
    $('scrub').max = Math.max(0, state.frames.length - 1);
    // A raw photo's reduced preview: made by the preview worker at that share of the Resolution, when it runs (else by the main engine, and reduced here).
    const maker = div > 1 && state.info && state.info.hasRaw && !state.info.processed ? previewMirror.framesEngine(1 / div).then((e) => e || engine, () => engine) : Promise.resolve(engine);
    // With Fill with model, the frames are filled one after the other as they arrive (the model runs one picture at a time), and the frames are done once the last is filled.
    let fills = Promise.resolve();
    const onFrame = async (msg) => {
      hideProgress();
      if (state.animKey !== key) return;
      setHook('animFrameSize', msg.bitmap ? [msg.bitmap.width, msg.bitmap.height] : [msg.width, msg.height]); // for tests: the size the frames are made at
      if (hasHoles(msg.holes)) {
        try {
          $('frame-label').textContent = tr('filling_with_ai');
          // (the preview's frames are for the screen: the quick fill, made smaller on a 150% or 200% Resolution frame; Export video's frames at full detail. Stopped
          // between model runs once these frames are no longer wanted)
          // (only inside the crop, as the frame is drawn with its pivot: framesFillCover)
          const rect = frameCrop(msg.index);
          const filled = await fillPicture(msg.bitmap || toImageData(msg), msg.holes, { quick: !full, cancelled: () => state.animKey !== key, rect });
          if (state.animKey === key && state.frameFillRects) state.frameFillRects[msg.index] = rect;
          if (msg.bitmap && msg.bitmap.close) msg.bitmap.close();
          msg = { index: msg.index, bitmap: await createImageBitmap(filled) };
        } catch (err) {
          // (the frame keeps the quick fill)
          if (!isFillCancelled(err)) console.warn('Fill with model failed on a frame', err);
        }
        if (state.animKey !== key) return;
      }
      const frame = await previewFrame(msg, target);
      if (state.animKey !== key) return;
      state.frames[msg.index] = frame;
      if (!state.playing) {
        // (rendering: each frame is shown as it is made, the playhead stays)
        showRenderedFrame(msg.index, state.frames[msg.index]);
        updateFrameLabel();
      } else if (state.showingFrames && msg.index === state.index) {
        showFrame(msg.index);
      } else if (state.showingFrames && !state.frames[state.index]) {
        // The frame at the playhead is still to come: show this one meanwhile, without moving the playhead to it.
        if (!state.fullRes && !state.depthShown) draw(state.frames[msg.index], undefined, frameDrawn(msg.index));
        updateFrameLabel();
      } else {
        updateFrameLabel();
      }
    };
    const promise = maker.then((eng) => (state.animKey !== key ? { cancelled: true } : eng.job(req.type, req.kind, req.args, {
      onProgress: showProgress,
      onFrame: req.args.holes ? (msg) => {
        const run = fills.then(() => onFrame(msg));
        fills = run.catch(() => {});
        return run;
      } : onFrame,
    }).promise)).then((r) => fills.then(() => r));
    state.animDone = promise.then(() => {
      hideProgress();
      endRenderedFrames();
    }, (err) => {
      endRenderedFrames();
      showError(err);
    });
    return state.animDone;
  }

  // While frames are rendered (Render preview, Export video), the picture shows the newest one as it is made (at most ten a second), without moving the playhead; when
  // they are done, the frame at the playhead comes back (or the live picture, when it was not rendered).
  let renderedShownAt = 0;
  function showRenderedFrame(i, img) {
    if (!img || state.queueRunner || state.playing || state.fullRes || state.depthShown || state.mode !== 'camera') return;
    const now = performance.now();
    if (now - renderedShownAt < 100) return;
    renderedShownAt = now;
    state.renderingShown = true;
    state.showingFrames = true;
    state.drawFrame = i;
    // (shown as it is: not enlarged to the video's size with the Upscaling method, which could be a model, for a picture that is gone a moment later)
    state.skipEnlarge = true;
    try {
      draw(img, undefined, frameDrawn(i));
    } finally {
      state.skipEnlarge = false;
    }
  }
  function endRenderedFrames() {
    if (!state.renderingShown) return;
    state.renderingShown = false;
    renderedShownAt = 0;
    if (state.playing) return;
    if (state.frames[state.index]) showFrame(state.index);
    else {
      state.showingFrames = false;
      state.drawFrame = state.index;
      previewAt(state.keyTime || 0);
    }
  }

  // Whether any frame of the animation is not rendered yet (the array has empty slots, which some() and every() skip).
  function framesMissing() {
    for (let i = 0; i < state.frames.length; i++) if (!state.frames[i]) return true;
    return false;
  }

  // The follow-up processing after a change (the sharp preview, the full sensor render, noise reduction and Detail recovery) waits until the time slider or playhead has been
  // still for a moment, so it does not start while it is still being moved.
  const SEEK_SETTLE = 1500;
  const seekSettled = () => performance.now() - (state.lastSeek || 0) >= SEEK_SETTLE;
  const seekWait = () => Math.max(50, SEEK_SETTLE - (performance.now() - (state.lastSeek || 0)));

  // The time slider moved: whatever was still being processed for the picture that was on show stops (the preview's frames keep what is rendered so far, and its Render
  // preview button starts the rest again).
  function stopProcessing() {
    state.lastSeek = performance.now();
    clearTimeout(state.nrFinalTimer);
    cancelSharp();
    if (state.recoveryRunning) engine.cancel('superres').catch(() => {});
    // The full resolution render (or its picture on show) gives way to the quick view again: frames are not drawn while it is up. This stops its render at once.
    if (state.fullRes) setFullRes(false, { restore: false });
    if (state.animKey && framesMissing()) stopFrames();
  }

  // The preview's render stops (its Cancel button, or the time slider moved): the frames made so far are kept (lit on the slider, shown where the playhead or a play
  // reaches them, `keptKey` naming the settings they were made with), and the rest of the animation shows the live picture.
  function stopFrames() {
    cancelFrames('frames');
    cancelFrames('refocus');
    state.keptKey = state.animKey;
    state.animKey = null;
    hideProgress();
    updatePreviewStatus();
  }

  // One frame of the animation by itself (the slider moved to a frame that is not rendered). While one is being made, moves that follow wait and only the newest position is made
  // next, so a drag keeps showing frames as they finish instead of cancelling each one before it is done.
  let singleBusy = false;
  let singlePending = null;
  function renderSingleFrame(i) {
    if (singleBusy) {
      singlePending = i;
      return;
    }
    if (!state.info || !canRender()) return;
    const plan = animationPlan();
    const f = plan.list[i];
    if (!f) return;
    singleBusy = true;
    // (Animation > Preview > Resolution while it plays; the full picture when the slider moves it or the play stops)
    const div = state.lowRes ? previewDivisor() : 1;
    // (at a reduced preview Resolution, a raw photo's frame comes from the preview worker when it is set to it and in step)
    const maker = (div > 1 && state.info.hasRaw && !state.info.processed && previewMirror.framesEngineNow(1 / div)) || previewMirror.quick();
    const target = frameTarget(div);
    const { promise } = maker.job('frames', 'frames', { path: [f], alpha: f.alpha, aperture: f.aperture, dof: f.dof, bokeh: f.bokeh }, {
      quick: true,
      onFrame: async (msg) => {
        if (state.frames[i] || state.fullRes || state.depthShown) return;
        // (drawn with its frame's pivot, pan and zoom: the camera's viewpoint is not the frame's)
        draw(await previewFrame(msg, target), undefined, { pivot: plan.pivots[i] || null, view: plan.views[i] });
      },
    });
    promise.catch(() => {}).finally(() => {
      singleBusy = false;
      const next = singlePending;
      singlePending = null;
      if (next !== null && !state.frames[next]) renderSingleFrame(next);
    });
  }

  // A camera or animation setting changed: the frames are stale.
  // The crop of frame `i` as it is drawn (with its pivot), for Fill with model; and whether every frame filled so far was filled inside it (main.js: a wider crop makes the
  // frames again).
  const frameCrop = (i) => cropRect(state.framePivots ? state.framePivots[i] || null : undefined);
  function framesFillCover() {
    if (!state.animKey || !state.frameFillRects) return true;
    return state.frameFillRects.every((r, i) => rectCovers(r, frameCrop(i)));
  }

  function invalidateAnimation() {
    // The playhead stays on the frame that was showing (while frames play, only
    // their index moves, not the playhead's time).
    if (state.showingFrames && state.frames.length > 1 && !state.renderingShown) state.keyTime = (state.drawFrame ?? state.index) / state.fps;
    if (state.animKey) {
      cancelFrames('frames');
      cancelFrames('refocus');
    }
    state.animKey = null;
    state.keptKey = null;
    state.frames = [];
    state.frameValues = [];
    updateFrameLabel();
  }

  // The play bar's readout: current frame of all frames, and the time of the
  // length (shown whenever the animation is on).
  function updateFrameLabel() {
    updatePreviewStatus();
    const n = state.frames.length;
    const animOn = $('anim-on').checked && state.mode === 'camera' && state.info;
    if (!animOn && (!n || !state.showingFrames)) {
      $('scrub-time').textContent = '';
      return;
    }
    const keyframes = $('anim').value === 'keyframes';
    const expected = keyframes ? frameCount(state.anim, state.fps) : Math.max(1, +$($('anim').value === 'focus' ? 'steps' : 'frames').value);
    // Keyframes without an animation yet render one frame: count the length.
    const total = keyframes ? expected : n || expected;
    // The play bar's slider spans the whole animation, rendered or not, so it
    // can be dragged at once.
    $('scrub').max = String(Math.max(0, expected - 1));
    const index = n > 1 && state.showingFrames ? state.index : Math.round((state.keyTime || 0) * state.fps);
    const i = Math.min(total - 1, Math.max(0, index));
    const ready = state.frames.filter(Boolean).length;
    const val = state.showingFrames ? state.frameValues[state.index] : undefined;
    $('scrub-time').textContent = tr('frame_value_total_value2_value3_s', { value: i + 1, total, value2: (i / state.fps).toFixed(2), value3: ((total - 1) / state.fps).toFixed(2) }) +
      (n && ready < n ? tr('rendering_ready', { ready }) : '') +
      (val !== undefined ? tr('focus_value', { value: val.toFixed(2) }) : '');
    if (typeof updatePlayhead === 'function') updatePlayhead();
  }

  function showFrame(i) {
    const f = state.frames[i];
    state.drawFrame = i;
    // The time of the frame on show is the playhead's, so it stays there when the frames are dropped or the camera view comes back.
    state.keyTime = i / state.fps;
    if (f && !state.fullRes && !state.depthShown) draw(f, undefined, frameDrawn(i));
    $('scrub').value = i;
    updateFrameLabel();
  }

  function advance() {
    const n = state.frames.length;
    if (n < 2) return;
    let next = state.index + state.direction;
    if (!state.repeat && (next >= n || (state.loop === 'pingpong' && next < 0))) {
      // Played once (a focus sweep: there and back): stop at the end.
      if (state.loop === 'pingpong' && next >= n) {
        state.direction = -state.direction;
        next = state.index + state.direction;
      } else {
        setPlaying(false);
        return;
      }
    } else if (state.loop === 'pingpong') {
      if (next >= n || next < 0) {
        state.direction = -state.direction;
        next = state.index + state.direction;
      }
    } else {
      next = (next + n) % n;
    }
    // Wait for frames that are still rendering.
    if (state.frames[next]) state.index = next;
  }

  function tick(t) {
    if (state.playing && state.frames.length > 1 && t - state.lastTick >= 1000 / state.fps) {
      state.lastTick = t;
      advance();
      showFrame(state.index);
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // The preview's frames are all rendered for the animation as it is now (Render preview, or a play that rendered them).
  function previewRendered() {
    if (!state.animKey || !state.frames.length || !state.frames.every(Boolean)) return false;
    return state.animKey === fittedRequest(previewDivisor()).key;
  }

  // Play without a rendered preview: the playhead moves at the frame rate and each moment is shown the way the slider shows it (the live view for keyframes,
  // a quick frame for a viewpoint or focus sweep), only the newest one being made, so playback skips frames instead of waiting for them.
  const live = { on: false, t0: 0, start: 0, shown: -1, loop: null, n: 1, frames: false };

  function startLivePlay() {
    updateFrameLabel(); // (the slider's length is the animation's)
    // The number of frames, from the animation's plan (the slider's length can change while it plays).
    const n = Math.max(1, animationPlan().list.length || +$('scrub').max + 1);
    live.n = n;
    live.on = true;
    // (the frames already made are shown when they are the preview's: not a video's, made at its full size)
    // (or the ones kept when a render stopped part way: the moments past them are shown live)
    const made = state.animKey || state.keptKey;
    live.frames = !!made && made === fittedRequest(previewDivisor()).key;
    setLowRes();
    live.t0 = performance.now();
    live.start = (state.keyTime || 0) >= (n - 1) / state.fps ? 0 : state.keyTime || 0;
    live.shown = -1;
    live.loop = animationRequest().loop;
    setFullRes(false, { restore: false });
    setDepthShown(false, { restore: false });
    showPlayIcon(true);
    requestAnimationFrame(liveTick);
  }

  function stopLivePlay() {
    if (!live.on) return;
    live.on = false;
    if (!state.playing) showPlayIcon(false);
    setLowRes();
    if (!state.lowRes) lowResEnded(live.shown);
  }

  // While the animation plays or its slider (or the keyframe editor's playhead) is dragged, the picture is made at Animation > Preview > Resolution (state.lowRes):
  // not enlarged to the Photo Size, sharpened, filled or given its full size detail either (main.js, export.js, l16zoom.js). When it stops, the full picture is made.
  function setLowRes() {
    state.lowRes = live.on || !!state.scrubbing;
  }
  function startScrub() {
    state.scrubbing = true;
    setLowRes();
  }
  function endScrub() {
    if (!state.scrubbing) return;
    state.scrubbing = false;
    setLowRes();
    if (!state.lowRes) lowResEnded(Math.round(+$('scrub').value));
  }
  // The frame on show made again at the full Resolution (a viewpoint or focus sweep; the keyframes' live view is made again by main.js).
  function lowResEnded(i) {
    if (i >= 0 && $('anim').value !== 'keyframes' && !state.showingFrames && !state.frames[i]) renderSingleFrame(i);
    afterLivePlay();
  }

  function liveTick(now) {
    if (!live.on) return;
    const n = live.n;
    const len = n / state.fps;
    let t = live.start + (now - live.t0) / 1000;
    if (live.loop === 'pingpong') {
      // there and back
      if (!state.repeat && t >= 2 * len) {
        stopLivePlay();
        return;
      }
      t %= 2 * len;
      if (t >= len) t = 2 * len - t;
    } else if (t >= len) {
      if (!state.repeat) {
        stopLivePlay();
        return;
      }
      t %= len;
    }
    const i = Math.min(n - 1, Math.max(0, Math.floor(t * state.fps)));
    if (i !== live.shown) {
      live.shown = i;
      showLiveFrame(i);
    }
    requestAnimationFrame(liveTick);
  }

  function showLiveFrame(i) {
    $('scrub').value = i;
    // (a play moves the playhead as a drag does: the slow passes wait for it to stop)
    state.lastSeek = performance.now();
    if (state.frames[i] && live.frames) {
      state.showingFrames = true;
      state.index = i;
      showFrame(i);
      return;
    }
    state.keyTime = i / state.fps;
    if ($('anim').value === 'keyframes') {
      // (the live view: not the frames, without stopping the play)
      state.showingFrames = false;
      previewAt(state.keyTime);
    } else {
      state.showingFrames = false;
      renderSingleFrame(i);
    }
    updateFrameLabel();
  }

  // Frames for the animation as it is now are still being rendered (Render preview, Export video): a play shows the ones made so far, and the render goes on.
  function previewRendering() {
    return !!state.animKey && framesMissing() && state.frames.some(Boolean) && state.animKey === fittedRequest(previewDivisor()).key;
  }

  function setPlaying(p) {
    if (p && !$('anim-on').checked) return;
    if (!p) stopLivePlay();
    // (a play of the live view would set the camera to each moment, and that stops the render and drops its frames)
    const rendering = p && !previewRendered() && previewRendering();
    if (rendering && !state.frames[state.index]) state.index = state.frames.findIndex(Boolean);
    if (p && !rendering && !previewRendered()) {
      state.playing = false;
      startLivePlay();
      return;
    }
    state.playing = p;
    showPlayIcon(p);
    if (p) {
      // Played to the end without repeating: start over.
      if (!state.repeat && state.loop !== 'pingpong' && state.frames.length > 1 && state.index >= state.frames.length - 1) {
        state.index = 0;
        state.keyTime = 0;
      }
      if (!state.repeat && state.loop === 'pingpong' && state.direction < 0 && state.index <= 0) state.direction = 1;
      setFullRes(false, { restore: false });
      setDepthShown(false, { restore: false });
      state.showingFrames = true;
      ensureAnimation();
      showFrame(state.index);
    }
  }

  // Shows the live camera view again after playing or scrubbing.
  function backToCamera() {
    if (!state.showingFrames) return;
    setPlaying(false);
    state.showingFrames = false;
    updateFrameLabel();
  }
  return { animationReach, refreshFramePivots, showRenderedFrame, endRenderedFrames, animationRequest, resetAnimation, animationPlan, ensureAnimation, framesMissing, seekSettled, seekWait, stopProcessing, stopFrames, renderSingleFrame, invalidateAnimation, framesFillCover, updateFrameLabel, showFrame, live, stopLivePlay, setPlaying, backToCamera, frameTarget, previewFrame, startScrub, endScrub };
}
