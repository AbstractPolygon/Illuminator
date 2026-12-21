// export: moved out of main.js. initExport() runs where the section used to, with what it uses from the rest of the page.
import { methodModel, readModel } from '../core/upscalemodels.js';
import { upscaleImage, upscaleBits16 } from '../gpu/upscale.js';
import { invert, isIdentity, geometry } from '../core/geometry.js';
import { saveRender } from '../platform.js';
import { fitsMemory, exportRam, memoryProblem, superResVram } from '../core/memorybudget.js';
import { aiUpscale, aiUpscaleFits, aiSharpen, denoiseRgb16 } from '../core/aiupscale.js';
import { encodePng16 } from '../core/png16.js';
import { buildUltraHdr, hdrLinearRgb } from '../core/ultrahdr.js';
import { encodeTiffFloat } from '../core/tiff.js';
import { convertRgba8, convertRgb16, tagPng, tagJpeg, iccProfile } from '../core/colorspace.js';
import { VIDEO_FORMATS, videoType, VIDEO_CODECS, videoFrame, chooseVideoType, videoBitrate, addVideoFormats } from '../core/video-format.js';
import { MIN_VIDEO_FRAMES, playOrder, recordFrames, cancelControl } from '../core/videoexport.js';
import { openVideoEncoder } from '../core/videoencode.js';
import { EXTRA } from '../extra.js';
import { toImageData } from '../engine.js';
import { frameEnlargement, shownPart, partTransform } from '../core/videozoom.js';
import { fillBits16 } from '../core/fillmodel.js';
import { tr } from '../i18n.js';

export function initExport({ ensureFullLevel = async () => {}, showRenderedFrame = () => {}, endRenderedFrames = () => {}, state, $, canvas, ctx, layoutCanvas, showsCamera, stereoShown, showNotice, engine, cameraParams, showProgress, hideProgress, modelUpscaleParams, sharpenParams, finishModelEnlargement, showError, showSliderValue, scheduleSave, draw, cropValues, animationRequest, eyeOffset, eyeParams, ensureAnimation, drawGeometry, stereoTag, pivotFor = () => null, stereoPivotFor = pivotFor, fillBeforeRender = async () => false, l16Layer = async () => null, l16LayerShown = () => false }) {
  function baseName() {
    return state.current ? state.current.name.replace(/\.[^.]+$/, '') : 'lytro';
  }

  // Saved photos and 3D images are enlarged by Render Settings > Upscaling >
  // Photo size, and video frames to Video > Size, both with Upscaling.
  function upscaleSettings() {
    // (an upscaling model works when a photo is saved and on the video frames it enlarges, modelFrame; the picture on show, 3D images and the rest use Lanczos)
    const method = $('upscale-method').value;
    if (!method || methodModel(method)) {
      // (the picture on show, videos and 3D images use the Lanczos settings, whatever the model's)
      const p = readParams('upscale-params').lanczos || {};
      return { method: 'lanczos', sharpen: (p.sharpen ?? 25) / 100, lobes: p.lobes ?? 3 };
    }
    return { method, sharpen: +$('upscale-sharpen').value / 100, lobes: +$('upscale-lobes').value };
  }

  // The scale a picture w pixels wide is shown at: the Photo Size, at most 4096 px wide. The preview's frames are shown as they are made, never enlarged to the
  // video's size (a preview is for quick looks; the video is enlarged when it is exported).
  function shownScale(w) {
    if (state.showingFrames || state.lowRes) return 1;
    const k = +$('photo-size').value || 1;
    return Math.max(1, Math.min(k, 4096 / Math.max(w, 1)));
  }

  // A picture is shown enlarged with the Upscaling settings, exactly as it will be saved (the picture already on the canvas, through crop and rotation, is
  // enlarged; clicks map back through the same scale). Save then writes the canvas as it is.
  function showAtPhotoSize(k = +$('photo-size').value || 1) {
    if (!(k > 1) || state.enlarged) return;
    const big = upscaleImage(canvas, Math.round(canvas.width * k), Math.round(canvas.height * k), upscaleSettings());
    canvas.width = big.width;
    canvas.height = big.height;
    ctx.drawImage(big, 0, 0);
    layoutCanvas();
    if (state.geom) {
      const canvasMatrix = (state.geom.canvasMatrix || state.geom.matrix).map((v) => v * k);
      state.geom = { ...state.geom, canvasMatrix, inverse: invert(canvasMatrix) };
    }
    state.enlarged = true;
  }

  function enlargeForSave(source) {
    if (source === canvas && state.enlarged) return source;
    const k = +$('photo-size').value || 1;
    if (k === 1) return source;
    return upscaleImage(source, Math.round(source.width * k), Math.round(source.height * k), upscaleSettings());
  }

  // A copy of `source` (a canvas or bitmap) sharpened by the chosen sharpening model (Details > Sharpening), for pictures that are not made again at 16 bits:
  // 3D images, depth and other views, and video frames. The picture itself when no model is chosen or it cannot run (said once per save).
  async function sharpened(source, notify = true) {
    const sharp = sharpenParams();
    if (!sharp) return source;
    try {
      const w = source.width;
      const h = source.height;
      const work = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const g = work.getContext('2d', { willReadFrequently: true });
      g.drawImage(source, 0, 0);
      const data = g.getImageData(0, 0, w, h);
      let rgb = new Uint16Array(w * h * 3);
      for (let i = 0; i < w * h; i++) {
        rgb[3 * i] = data.data[4 * i] * 257;
        rgb[3 * i + 1] = data.data[4 * i + 1] * 257;
        rgb[3 * i + 2] = data.data[4 * i + 2] * 257;
      }
      rgb = await aiSharpen(sharp.model, () => readModel(sharp.model), rgb, w, h, sharp.amount, notify ? showProgress : () => {});
      if (notify) hideProgress();
      for (let i = 0; i < w * h; i++) {
        data.data[4 * i] = rgb[3 * i] >> 8;
        data.data[4 * i + 1] = rgb[3 * i + 1] >> 8;
        data.data[4 * i + 2] = rgb[3 * i + 2] >> 8;
      }
      g.putImageData(data, 0, 0);
      return work;
    } catch (err) {
      if (notify) hideProgress();
      if (!sharpenFailed) {
        sharpenFailed = true;
        showNotice(tr('could_not_sharpen_with_the_model'), tr('value_the_picture_is_used_without', { value: err && err.message ? err.message : err }));
      }
      return source;
    }
  }
  let sharpenFailed = false;

  // The formats that keep the highlights above white (they need the highlight map from the graphics card).
  const isHdrFormat = (f) => f === 'jpeghdr' || f === 'tiffhdr';

  const l16Moved = () => !!(state.info && state.info.processed && state.info.processed.source === 'l16' && (state.camera.u || state.camera.v));

  // Photo > File format: PNG, or JPEG at its quality.
  let filledFor = false;
  function savePhoto(source, name) {
    // A Light L16 photo shows a smaller picture when zoomed out: what is saved is the full size one, made first.
    const levels = state.info && state.info.processed && state.info.processed.levelWidths;
    if (source === canvas && levels && canvas.width < Math.max(...levels) && showsCamera()) {
      ensureFullLevel().then(() => savePhoto(canvas, name)).catch((err) => showError(err));
      return;
    }
    const model = methodModel($('upscale-method').value);
    const k = +$('photo-size').value || 1;
    // 16-bit PNG, and enlarging or sharpening with a model, start from the picture made again at 16 bits (below). So does a Light L16 photo with its viewpoint moved, with
    // Fill with model on or the other cameras' layer on show: what that layer shows (ui/l16zoom.js) is not on the canvas, and the picture made again takes it, and the model's fill.
    const l16Fill = l16Moved() && (($('view-fill').checked && !$('view-fill').disabled) || l16LayerShown());
    if ((($('photo-format').value === 'png16') || isHdrFormat($('photo-format').value) || (model && k > 1) || sharpenParams() || l16Fill) && source === canvas && showsCamera() && !stereoShown() && state.info) {
      savePhotoRendered(name, model, k);
      return;
    }
    // (Fill with model: the picture on show is filled first, when it is not yet)
    if (source === canvas && showsCamera() && !stereoShown() && !filledFor) {
      filledFor = true;
      fillBeforeRender().catch(() => false).then(() => savePhoto(canvas, name)).finally(() => {
        filledFor = false;
      });
      return;
    }
    // (3D images, depth and other views are sharpened as they are, then enlarged)
    sharpenFailed = false;
    if (sharpenParams() && !(source === canvas && (state.enlarged || state.engineSharpened))) {
      sharpened(source).then((made) => saveAs8Bit(made, name));
      return;
    }
    saveAs8Bit(source, name);
  }

  // Photo > Color space: the color space the saved photo is converted to and tagged with (core/colorspace.js); sRGB is the picture as it is.
  const colorSpace = () => $('photo-colorspace').value || 'srgb';

  // A canvas's encoded file (`blob`) with the profile of the color space in it (PNG or JPEG), as a blob again.
  async function tagged(blob, jpeg, space) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return new Blob([jpeg ? tagJpeg(bytes, space) : await tagPng(bytes, space)], { type: blob.type });
  }

  function saveAs8Bit(source, name) {
    const jpeg = $('photo-format').value === 'jpeg' || $('photo-format').value === 'jpeghdr';
    const type = jpeg ? 'image/jpeg' : 'image/png';
    const quality = jpeg ? +$('photo-quality').value / 100 : undefined;
    const file = `${name}.${jpeg ? 'jpg' : 'png'}`;
    const space = colorSpace();
    const big = enlargeForSave(source);
    if (space === 'srgb') {
      big.toBlob((blob) => saveRender(blob, file).catch(showError), type, quality);
      return;
    }
    // Through the pixels, converted to the space.
    const w = big.width;
    const h = big.height;
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d');
    g.drawImage(big, 0, 0);
    const data = g.getImageData(0, 0, w, h);
    convertRgba8(data.data, space);
    g.putImageData(data, 0, 0);
    c.convertToBlob({ type, quality }).then((blob) => tagged(blob, jpeg, space)).then((blob) => saveRender(blob, file)).catch(showError);
  }

  // The picture on show made again by the graphics card with the high and low byte of every value kept (worker finishGpu, bits16): the source of a 16-bit PNG, which then has the
  // fine tonal steps the 8-bit canvas drops, and of an enlargement by an upscaling model, which takes the full precision in. Enlarged by the Photo Size at 16 bits too
  // (the model, then the graphics card's Lanczos to the exact size; or the Upscaling method). Without the graphics card, or for a view that is not the picture (stereo, depth,
  // lenslets), the usual 8-bit picture is saved and a notice says so.
  // The size of a full sensor render at `scale`: from the worker's list, or worked out from the view's size when the list has no entry for it.
  function stillSizeFor(scale) {
    const info = state.info;
    if (!info) return null;
    const listed = info.stillSizes && info.stillSizes[scale];
    if (listed) return listed;
    const detail = (info.settings && info.settings.detail) || 1;
    return info.width && info.height ? [Math.floor((info.width / detail) * scale), Math.floor((info.height / detail) * scale)] : null;
  }

  // An 8-bit JPEG of `data` (RGBA), at the quality of the Photo settings (or `quality`), as bytes.
  async function jpegBytes(data, width, height, quality) {
    const c = new OffscreenCanvas(width, height);
    c.getContext('2d').putImageData(data, 0, 0);
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  }

  // The HDR JPEG: `rgb` (16 bits, sRGB) as the ordinary JPEG, `gain` (8 bits, three channels, gainW x gainH: it may be smaller than the picture) as the gain map JPEG.
  async function encodeHdrJpeg(rgb, width, height, gain, gainW, gainH) {
    const base = new ImageData(width, height);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      base.data[j] = (rgb[i] + 128) >> 8;
      base.data[j + 1] = (rgb[i + 1] + 128) >> 8;
      base.data[j + 2] = (rgb[i + 2] + 128) >> 8;
      base.data[j + 3] = 255;
    }
    const map = new ImageData(gainW, gainH);
    for (let i = 0, j = 0; i < gain.length; i += 3, j += 4) {
      map.data[j] = gain[i];
      map.data[j + 1] = gain[i + 1];
      map.data[j + 2] = gain[i + 2];
      map.data[j + 3] = 255;
    }
    const quality = +$('photo-quality').value / 100;
    return buildUltraHdr(await jpegBytes(base, width, height, quality), await jpegBytes(map, gainW, gainH, 0.95));
  }

  async function savePhotoRendered(name, model, k) {
    const format = $('photo-format').value;
    const hdr = isHdrFormat(format);
    const eightBit = (why) => {
      showNotice(format === 'png16' ? tr('saved_at_8_bits_per_channel') : format === 'jpeghdr' ? tr('saved_as_an_ordinary_jpeg') : format === 'tiffhdr' ? tr('saved_as_an_ordinary_png') : tr('saved_without_the_upscaling_model'), why);
      saveAs8Bit(canvas, name);
    };
    try {
      const passes = +$('still-passes').value;
      let msg;
      // The memory limits (Settings > Memory), checked before the render is started: the card's share of it, and the 16-bit picture with its enlargement.
      if ((state.fullRes && state.still) || (passes > 0 && state.info.hasRaw && +$('detail').value >= 1)) {
        const size = stillSizeFor(state.fullRes && state.still ? +$('still-scale').value : +$('detail').value);
        if (size && !fitsMemory('vram', superResVram(size[0], size[1]))) {
          showNotice(tr('not_saved'), memoryProblem('vram', superResVram(size[0], size[1]), tr('a_value_value2_full_sensor_render', { value: size[0], value2: size[1] }), tr('lower_the_scale_render_settings_quality')));
          return;
        }
        if (size && !fitsMemory('ram', exportRam(size[0], size[1], k))) {
          showNotice(tr('not_saved'), memoryProblem('ram', exportRam(size[0], size[1], k), tr('saving_value_value2_at_16_bits', { value: Math.round(size[0] * k), value2: Math.round(size[1] * k) }), tr('lower_the_photo_size_or_raise')));
          return;
        }
      }
      if (state.fullRes && state.still) {
        const { promise } = engine.job('superRes', 'superres', { ...(state.stillFrame || cameraParams()), scale: +$('still-scale').value, passes, bits16: true, hdr }, { onProgress: showProgress });
        msg = await promise;
      } else if (passes > 0 && state.info.hasRaw && +$('detail').value >= 1) {
        const { promise } = engine.job('superRes', 'superres', { ...cameraParams(), scale: +$('detail').value, passes, label: tr('processing'), bits16: true, hdr }, { onProgress: showProgress });
        msg = await promise;
      } else {
        // (with Fill with model on, the parts no view saw come marked, for the model to paint below)
        msg = await engine.request('view', { ...cameraParams(), final: true, bits16: true, hdr, holes: $('view-fill').checked && !$('view-fill').disabled }, { onProgress: showProgress });
      }
      hideProgress();
      if (!msg || !msg.pixels16) {
        eightBit(tr('the_picture_needs_the_graphics_card', { value: hdr ? tr('full_precision_with_its_highlights') : tr('16_bits') }));
        return;
      }
      if (hdr && !msg.gain) {
        eightBit(tr('the_graphics_card_did_not_make'));
        return;
      }
      const gain = hdr ? new Uint8Array(msg.gain) : null;
      const gainW = msg.width;
      const gainH = msg.height;
      let rgb = new Uint16Array(msg.pixels16);
      let width = msg.width;
      let height = msg.height;
      const W = Math.round(width * k);
      const H = Math.round(height * k);
      // the memory limit (Settings > Memory): the 16-bit picture, its enlarged copy and the PNG's rows
      if (!fitsMemory('ram', exportRam(width, height, k))) {
        showNotice(tr('not_saved'), memoryProblem('ram', exportRam(width, height, k), tr('saving_w_h_at_16_bits', { W, H }), tr('lower_the_photo_size_or_raise')));
        return;
      }
      // A Light L16 photo with its viewpoint moved: the uncovered places as the screen shows them, filled from the other cameras' pictures (ui/l16zoom.js, worker.js
      // l16Holes), and the model paints only what that leaves
      let holes = msg.holes || null;
      if (l16Moved()) {
        let layer = null;
        try {
          showProgress(tr('filling_holes'), 0);
          layer = await l16Layer();
        } catch (err) {
          console.warn('Filling from the other cameras failed', err);
        }
        hideProgress();
        if (layer && layer.width === width && layer.height === height) {
          const ch = rgb.length / (width * height);
          const d = layer.data;
          let left = 0;
          for (let i = 0; i < width * height; i++) {
            if (d[4 * i + 3] > 0) {
              for (let c = 0; c < 3; c++) rgb[ch * i + c] = d[4 * i + c] * 257;
              if (holes) holes[i] = 0;
            } else if (holes && holes[i] === 1) left++;
          }
          if (holes && !left) holes = null;
        }
      }
      // Fill with model: what no view saw is painted first, at the picture's size (only those pixels change: the rest keeps its 16 bits)
      if (holes) {
        try {
          showProgress(tr('filling_with_ai'), 0);
          rgb = await fillBits16(rgb, width, height, holes);
        } catch (err) {
          showNotice(tr('could_not_fill_with_the_model'), tr('value_the_quick_fill_is_kept', { value: err && err.message ? err.message : err }));
        }
        hideProgress();
      }
      // a sharpening model works at the picture's size, before any enlargement (where the engine did not already run it, before the blur)
      const sharp = msg.sharpened ? null : sharpenParams();
      if (sharp) {
        try {
          rgb = await aiSharpen(sharp.model, () => readModel(sharp.model), rgb, width, height, sharp.amount, showProgress);
        } catch (err) {
          showNotice(tr('could_not_sharpen_with_the_model'), tr('value_the_picture_is_saved_without', { value: err && err.message ? err.message : err }));
        }
        hideProgress();
      }
      if (k !== 1) {
        let big = null;
        if (model) {
          try {
            const P = modelUpscaleParams();
            const grown = await aiUpscale(model, () => readModel(model), denoiseRgb16(rgb, width, height, P.denoise), width, height, showProgress);
            hideProgress();
            big = grown;
            // to the exact Photo Size (the model makes 4 times; fewer needs a reduction)
            if (grown.width !== W) {
              const sized = upscaleBits16(grown.rgb, grown.width, grown.height, W, H, { method: 'lanczos', sharpen: 0 });
              big = sized ? { rgb: sized, width: W, height: H } : grown;
            }
            big = finishModelEnlargement(big, rgb, width, height, P);
          } catch (err) {
            hideProgress();
            showNotice(tr('could_not_enlarge_with_the_model'), tr('value_the_picture_is_enlarged_with', { value: err && err.message ? err.message : err }));
          }
        }
        if (!big) {
          const plain = upscaleBits16(rgb, width, height, W, H, upscaleSettings());
          if (plain) big = { rgb: plain, width: W, height: H };
          else showNotice(tr('saved_at_the_picture_s_size'), tr('the_graphics_card_cannot_enlarge_a', { W, H, width, height }));
        }
        if (big) ({ rgb, width, height } = big);
      }
      if (format === 'tiffhdr') {
        // The HDR picture as linear light, 32-bit floats: the saved picture times the highlight map (all in sRGB colors), with the linear sRGB profile.
        // (12 bytes a pixel for the floats, and as much again for the compressed strips)
        if (!fitsMemory('ram', width * height * 24 + 64 * 1024 ** 2)) {
          showNotice(tr('not_saved'), memoryProblem('ram', width * height * 24 + 64 * 1024 ** 2, tr('saving_width_height_as_a_32', { width, height }), tr('lower_the_photo_size_or_raise')));
          return;
        }
        const light = hdrLinearRgb(rgb, width, height, gain, gainW, gainH);
        const tiff = await encodeTiffFloat(light, width, height, { icc: iccProfile('srgb', { linear: true }) });
        await saveRender(new Blob([tiff], { type: 'image/tiff' }), `${name}.tif`);
        return;
      }
      if (hdr) {
        // The ordinary picture in sRGB (the highlight map is worked out in sRGB colors), and the map of what is brighter than white: one file (core/ultrahdr.js).
        const file = await encodeHdrJpeg(rgb, width, height, gain, gainW, gainH);
        await saveRender(new Blob([file], { type: 'image/jpeg' }), `${name}.jpg`);
        return;
      }
      if (format === 'png16') {
        const space = colorSpace();
        convertRgb16(rgb, space);
        const png = await encodePng16(rgb, width, height, space);
        await saveRender(new Blob([png], { type: 'image/png' }), `${name}.png`);
        return;
      }
      // 8-bit file from the 16-bit values
      const jpeg = format === 'jpeg';
      const data = new ImageData(width, height);
      for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
        data.data[j] = (rgb[i] + 128) >> 8;
        data.data[j + 1] = (rgb[i + 1] + 128) >> 8;
        data.data[j + 2] = (rgb[i + 2] + 128) >> 8;
        data.data[j + 3] = 255;
      }
      const space = colorSpace();
      convertRgba8(data.data, space);
      const c = new OffscreenCanvas(width, height);
      c.getContext('2d').putImageData(data, 0, 0);
      const blob = await c.convertToBlob(jpeg ? { type: 'image/jpeg', quality: +$('photo-quality').value / 100 } : { type: 'image/png' });
      await saveRender(await tagged(blob, jpeg, space), `${name}.${jpeg ? 'jpg' : 'png'}`);
    } catch (err) {
      hideProgress();
      showError(err);
    }
  }

  function showPhotoFormat() {
    const format = $('photo-format').value;
    const jpeg = format === 'jpeg' || format === 'jpeghdr';
    $('photo-quality-row').hidden = !jpeg;
    // (the HDR files are always sRGB: their highlight map is worked out in sRGB colors)
    $('photo-colorspace').disabled = isHdrFormat(format);
  }
  $('photo-format').addEventListener('change', showPhotoFormat);
  $('photo-quality').oninput = () => showSliderValue($('photo-quality'));
  $('photo-quality').ondblclick = () => {
    $('photo-quality').value = $('photo-quality').dataset.default;
    showSliderValue($('photo-quality'));
    scheduleSave();
  };

  function savePng() {
    try {
      savePhoto(canvas, baseName());
    } catch (err) {
      showError(err);
    }
  }
  // Video: the compression kinds of the chosen file format, those this
  // browser cannot record marked and disabled.
  const canRecord = (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t);
  // The formats this build writes itself (app/js/extra.js videoFormats), in the lists and the menus.
  if (EXTRA && EXTRA.videoFormats) {
    addVideoFormats(EXTRA.videoFormats);
    for (const [id, f] of Object.entries(EXTRA.videoFormats.formats || {})) $('video-format').append(Object.assign(document.createElement('option'), { value: id, textContent: f.name }));
    for (const id of Object.keys(EXTRA.videoFormats.codecs || {})) $('video-codec').append(Object.assign(document.createElement('option'), { value: id, textContent: VIDEO_CODECS[id].name }));
  }
  // The codec the browser's encoder makes for a Compression choice ('h264', 'h265', 'vp9', 'av1', 'vp8'), or null (ProRes, uncompressed: written by the app).
  function encodedCodec(id) {
    const c = VIDEO_CODECS[id];
    if (c && c.encoder) return c.encoder;
    return ['h264', 'h265', 'vp9', 'av1', 'vp8'].includes(id) ? id : null;
  }
  // Render Settings > Video's encoder settings (core/videoencode.js ENCODER_DEFAULTS).
  function encoderSettings() {
    return { rate: $('video-rate').value, quality: +$('video-cq').value, profile: $('video-profile').value, keyframes: +$('video-keyframes').value, encoder: $('video-encoder').value };
  }

  function showVideoCodecs() {
    for (const o of $('video-format').options) {
      const ok = VIDEO_FORMATS[o.value].codecs.some((c) => videoType(o.value, c, canRecord));
      o.disabled = !ok;
      o.textContent = VIDEO_FORMATS[o.value].name + (ok ? '' : tr('not_available_here'));
    }
    if ($('video-format').selectedOptions[0].disabled) {
      const usable = [...$('video-format').options].find((o) => !o.disabled);
      if (usable) $('video-format').value = usable.value;
    }
    const format = $('video-format').value;
    const select = $('video-codec');
    const fits = VIDEO_FORMATS[format].codecs;
    for (const o of select.options) {
      // (a codec a build offers only sometimes, `hidden`: ProRes without an installed encoder, not shown at all)
      const shown = fits.includes(o.value) && !VIDEO_CODECS[o.value].hidden;
      const ok = shown && !!videoType(format, o.value, canRecord);
      o.hidden = !shown;
      o.disabled = !ok;
      o.textContent = VIDEO_CODECS[o.value].name + (fits.includes(o.value) && !ok ? tr('not_available_here') : '');
    }
    const current = select.selectedOptions[0];
    if (!current || current.hidden || current.disabled) {
      const first = fits.find((c) => !VIDEO_CODECS[c].hidden && videoType(format, c, canRecord)) || fits.find((c) => !VIDEO_CODECS[c].hidden) || fits[0];
      select.value = first;
    }
    showEncoderOptions();
  }
  // The encoder's settings, for the codecs the browser's encoder makes (not ProRes or uncompressed video, which have no bitrate): Rate control (Quality is the bitrate
  // unless it is Constant quality, which has its slider), Profile for H.264, Key frames and Encoder.
  function showEncoderOptions() {
    const codec = VIDEO_CODECS[$('video-codec').value] || {};
    const encoded = encodedCodec($('video-codec').value);
    const noBitrate = codec.noBitrate || VIDEO_FORMATS[$('video-format').value].noBitrate;
    const cq = !!encoded && $('video-rate').value === 'cq';
    $('video-quality').disabled = !!noBitrate || cq;
    $('video-quality').title = noBitrate || '';
    for (const id of ['video-rate-row', 'video-keyframes-row', 'video-encoder-row']) $(id).hidden = !encoded;
    // (a looping WebP: Constant quality is its quality)
    $('video-cq-row').hidden = !cq && !codec.quality;
    $('video-profile-row').hidden = encoded !== 'h264';
  }
  $('video-format').addEventListener('change', showVideoCodecs);
  // (a build's list changes once it knows what this computer has: ProRes from an installed encoder)
  document.addEventListener('video-codecs-changed', showVideoCodecs);
  for (const id of ['video-codec', 'video-rate']) $(id).addEventListener('change', showEncoderOptions);
  $('video-cq').oninput = () => showSliderValue($('video-cq'));
  showVideoCodecs();
  $('video-quality').oninput = () => showSliderValue($('video-quality'));
  $('video-quality').ondblclick = () => {
    $('video-quality').value = $('video-quality').dataset.default;
    showSliderValue($('video-quality'));
    scheduleSave();
  };
  // Each upscaling method keeps its own settings (Sharpen, Lobes, Model strength, Clean up first, Grain): the sliders show the chosen method's, and every method's are kept
  // together in the hidden `upscale-params` (saved with the photo).
  const UPSCALE_SLIDERS = { sharpen: 'upscale-sharpen', lobes: 'upscale-lobes', strength: 'upscale-strength', denoise: 'upscale-denoise', grain: 'upscale-grain' };
  function readParams(id) {
    try {
      const p = JSON.parse($(id).value || '{}');
      return p && typeof p === 'object' ? p : {};
    } catch {
      return {};
    }
  }
  function rememberUpscale() {
    const all = readParams('upscale-params');
    all[state.upscaleShown ?? $('upscale-method').value] = Object.fromEntries(Object.entries(UPSCALE_SLIDERS).map(([k, id]) => [k, +$(id).value]));
    $('upscale-params').value = JSON.stringify(all);
  }
  for (const id of Object.values(UPSCALE_SLIDERS)) {
    $(id).oninput = () => {
      showSliderValue($(id));
      rememberUpscale();
    };
    $(id).ondblclick = () => {
      $(id).value = $(id).dataset.default;
      showSliderValue($(id));
      rememberUpscale();
      scheduleSave();
    };
  }
  // The controls of the chosen method: Sharpen for all (FSR 1's is its RCAS sharpness), Lobes for Lanczos, and for a downloaded model Model strength, Clean up first and Grain.
  // `loaded`: the settings were just read from a photo's saved edits, so the sliders already hold the chosen method's values.
  function showUpscaleControls(loaded = false) {
    const method = $('upscale-method').value;
    const model = !!methodModel(method);
    if (state.upscaleShown !== method) {
      const saved = readParams('upscale-params')[method];
      if (!loaded || saved) {
        for (const [k, id] of Object.entries(UPSCALE_SLIDERS)) {
          $(id).value = saved && saved[k] !== undefined ? saved[k] : $(id).dataset.default;
          showSliderValue($(id));
        }
      }
      state.upscaleShown = method;
    }
    $('upscale-lobes-row').hidden = method !== 'lanczos';
    for (const id of ['upscale-strength-row', 'upscale-denoise-row', 'upscale-grain-row']) $(id).hidden = !model;
    $('upscale-sharpen-label').textContent = method === 'fsr' ? tr('sharpness_rcas') : tr('sharpen');
  }
  $('upscale-method').addEventListener('change', () => {
    rememberUpscale(); // the old method's settings, still in the sliders
    showUpscaleControls();
    scheduleSave();
  });
  // The picture shown follows the Photo Size, Video Size and Upscaling settings.
  for (const id of ['photo-size', 'video-size', 'upscale-method', 'upscale-sharpen']) {
    $(id).addEventListener('change', () => { if (state.lastImage && !state.lastImage.pair && !state.depthShown) draw(state.lastImage); });
  }

  // The crop, rotation and this frame's pivot, pan and zoom, for frame i of
  // the animation (an image w x h), or null when there is nothing to apply.
  // `eyeShift`: a 3D frame's eye, moved on from the frame's pivot shift by what its viewpoint needs to keep the pivot's depth still (stereoEyes).
  function frameGeometry(i, w, h, eyeShift = null) {
    const pivot = (state.framePivots && state.framePivots[i]) || null;
    const s = {
      ...(pivot && eyeShift ? { ...pivot, shift: [pivot.shift[0] + eyeShift[0], pivot.shift[1] + eyeShift[1]] } : pivot),
      orientation: +$('orientation').value || 1,
      angle: +$('straighten').value,
      crop: cropValues(),
    };
    return isIdentity(s) ? null : geometry(w, h, s);
  }

  // Each frame of the animation rendered at full resolution (Rendering >
  // Full resolution: Scale and Detail recovery), with that frame's camera and
  // local adjustment settings. Kept as JPEGs: a hundred full resolution
  // frames would not fit in memory as pixels.
  // Every animation frame's render settings.
  function frameList() {
    const req = animationRequest();
    const a = req.args;
    return req.type === 'frames'
      ? a.path.map((f) => ({ u: f.u, v: f.v, alpha: f.alpha ?? a.alpha, aperture: f.aperture ?? a.aperture, dof: f.dof ?? a.dof, bokeh: f.bokeh ?? a.bokeh, masks: f.masks || null, color: f.color || null }))
      : a.alphas.map((alpha) => ({ u: a.u, v: a.v, alpha, aperture: a.aperture, dof: a.dof, bokeh: a.bokeh }));
  }

  // 3D video: each frame for both eyes (Show 3D's Baseline), as
  // [{ left, right }] of images (full sensor: JPEG blobs, as fullResFrames).
  async function stereoEyes(n, full) {
    const b = eyeOffset();
    const frames = frameList().slice(0, n);
    const list = frames.flatMap((f) => [eyeParams(f, f.u - b), eyeParams(f, f.u + b)]);
    // (each eye's pivot shift less its frame's: the eye keeps the pivot's depth still, as a saved 3D picture does)
    const views = state.frameViews || [];
    const eyeShift = (f, i, e) => {
      const view = views[i] || {};
      const eye = stereoPivotFor(e.u, e.v, e.alpha, e.aperture, view.pivot);
      const center = stereoPivotFor(f.u, f.v, f.alpha, f.aperture, view.pivot);
      return eye && center ? [eye.shift[0] - center.shift[0], eye.shift[1] - center.shift[1]] : null;
    };
    let shots;
    if (full) {
      shots = await fullResFrames(list.length, list);
    } else {
      shots = new Array(list.length);
      const { promise } = engine.job('frames', 'frames', { path: list }, {
        onProgress: () => {},
        onFrame: async (msg) => {
          shots[msg.index] = msg.bitmap || (await createImageBitmap(toImageData(msg)));
          showProgress(tr('rendering_3d_frames'), shots.filter(Boolean).length / list.length);
        },
      });
      await promise;
      if (shots.some((x) => !x)) throw new Error(tr('3d_rendering_was_stopped'));
    }
    return Array.from({ length: list.length / 2 }, (_, i) => ({ left: shots[2 * i], right: shots[2 * i + 1], shifts: [eyeShift(frames[i], i, list[2 * i]), eyeShift(frames[i], i, list[2 * i + 1])] }));
  }

  async function fullResFrames(n, list = frameList()) {
    const scale = +$('still-scale').value;
    const passes = +$('still-passes').value;
    const count = Math.min(n, list.length);
    const size = stillSizeFor(scale);
    if (size && !fitsMemory('vram', superResVram(size[0], size[1]))) {
      throw new Error(memoryProblem('vram', superResVram(size[0], size[1]), tr('a_value_value2_full_sensor_render', { value: size[0], value2: size[1] }), tr('lower_the_scale_render_settings_quality')));
    }
    const render = (i) => engine.job('superRes', 'superres', { ...list[i], scale, passes }, {
      onProgress: (_, p) => showProgress(tr('rendering_frame_value_of_n_from', { value: i + 1, n }), (i + (p || 0)) / n),
    }).promise;
    const encode = async (msg) => {
      if (!msg || !(msg.pixels || msg.bitmap)) throw new Error(tr('full_sensor_rendering_was_stopped'));
      const img = toImageData(msg);
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d');
      if (img instanceof ImageData) g.putImageData(img, 0, 0);
      else g.drawImage(img, 0, 0);
      return { blob: await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 }), width: img.width, height: img.height };
    };
    // The worker renders the next frame while this one is encoded.
    const out = [];
    let next = count ? render(0) : null;
    for (let i = 0; i < count; i++) {
      const msg = await next;
      next = i + 1 < count ? render(i + 1) : null;
      out.push(await encode(msg));
      // (the picture follows: the frame just made, as the preview shows it; not for 3D's eyes)
      if (list.length === state.frames.length) showRenderedFrame(i, state.frames[i]);
    }
    return out;
  }

  // While a video is made, Export video is its Cancel button (so is the progress bar's Cancel): the frames still being rendered stop, then the recording, and
  // nothing is saved. Once the video is made (while it is saved) it shows Export video again, not to be pressed.
  let videoRun = null;
  function showVideoButton(mode) {
    const b = $('webm-btn');
    const key = mode === 'cancel' ? 'cancel' : 'export_video';
    b.dataset.t = key;
    b.textContent = tr(key);
    b.title = mode === 'cancel' ? tr('stop_recording_and_discard_the_video') : '';
    b.classList.toggle('cancelling', mode === 'cancel');
    b.disabled = mode === 'busy';
  }
  function cancelVideo() {
    if (!videoRun || videoRun.cancelling) return;
    videoRun.cancelling = true;
    videoRun.cancel.request();
    for (const kind of ['frames', 'refocus', 'superres']) engine.cancel(kind).catch(() => {});
    $('webm-btn').disabled = true;
    $('video-cancel-btn').disabled = true;
  }

  // A video frame enlarged by the upscaling model (Upscaling > Method): the part of frame `img` the video shows, through geometry `g` (null: none) drawn at scale `k`
  // and cut to `cut`, enlarged by the model (with its Model strength, Clean up first and Grain, as a saved photo) and put into a canvas the video's size (W x H).
  // null where the video does not enlarge this frame (a reduction needs no model), or the model cannot run (said once; the frames are then enlarged as before).
  async function modelFrame(img, g, k, cut, W, H) {
    const m = g ? g.matrix : [1, 0, 0, 1, 0, 0];
    if (frameEnlargement(m, k, cut, W, H) <= 1.05) return null;
    const part = shownPart(m, k, cut, W, H, img.width, img.height);
    if (!part) return null;
    const { x0, y0, w: rw, h: rh } = part;
    const model = methodModel($('upscale-method').value);
    // (a part too large for the model, as a slight zoom of a large frame: that frame is enlarged as before, the others still by the model)
    if (!model || !aiUpscaleFits(model, rw, rh)) return null;
    try {
      const region = Object.assign(document.createElement('canvas'), { width: rw, height: rh });
      region.getContext('2d').drawImage(img, x0, y0, rw, rh, 0, 0, rw, rh);
      // (a sharpening model sharpens the part at its size, before it is enlarged, as the other frames)
      const sharp = await sharpened(region, false);
      const data = sharp.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, rw, rh).data;
      const rgb = new Uint16Array(rw * rh * 3);
      for (let i = 0; i < rw * rh; i++) {
        rgb[3 * i] = data[4 * i] * 257;
        rgb[3 * i + 1] = data[4 * i + 1] * 257;
        rgb[3 * i + 2] = data[4 * i + 2] * 257;
      }
      const P = modelUpscaleParams();
      const grown = await aiUpscale(model, () => readModel(model), denoiseRgb16(rgb, rw, rh, P.denoise), rw, rh, () => {});
      const big = finishModelEnlargement({ rgb: grown.rgb, width: grown.width, height: grown.height }, rgb, rw, rh, P);
      const bigImage = new ImageData(big.width, big.height);
      for (let i = 0; i < big.width * big.height; i++) {
        bigImage.data[4 * i] = big.rgb[3 * i] >> 8;
        bigImage.data[4 * i + 1] = big.rgb[3 * i + 1] >> 8;
        bigImage.data[4 * i + 2] = big.rgb[3 * i + 2] >> 8;
        bigImage.data[4 * i + 3] = 255;
      }
      const bigCanvas = Object.assign(document.createElement('canvas'), { width: big.width, height: big.height });
      bigCanvas.getContext('2d').putImageData(bigImage, 0, 0);
      // the enlarged part put where the frame's geometry puts it: source pixel (x0 + q / s) through the geometry, its scale k, the cut and the video's scale
      const out = Object.assign(document.createElement('canvas'), { width: W, height: H });
      const o = out.getContext('2d');
      o.fillStyle = '#000';
      o.fillRect(0, 0, W, H);
      o.setTransform(...partTransform(m, k, cut, W, H, part, big.width / rw));
      o.imageSmoothingEnabled = true;
      o.imageSmoothingQuality = 'high';
      o.drawImage(bigCanvas, 0, 0);
      o.setTransform(1, 0, 0, 1, 0, 0);
      return out;
    } catch (err) {
      modelFailed = true;
      showNotice(tr('could_not_enlarge_with_the_model'), tr('value_the_picture_is_enlarged_with', { value: err && err.message ? err.message : err }));
      return null;
    }
  }
  let modelFailed = false;

  async function exportVideo() {
    if (videoRun) {
      cancelVideo();
      return;
    }
    const cancel = cancelControl(state);
    const cancelBtn = $('video-cancel-btn');
    cancel.begin();
    videoRun = { cancel, cancelling: false };
    showVideoButton('cancel');
    cancelBtn.onclick = cancelVideo;
    cancelBtn.disabled = false;
    cancelBtn.hidden = false;
    try {
      // (at the frames' full size: Animation > Preview > Resolution is for the preview only)
      await ensureAnimation({ full: true });
      if (cancel.isRequested()) {
        // (the frames rendered so far stay out of the preview: it renders them all again)
        if (state.frames.length && !state.frames.every(Boolean)) state.animKey = null;
        showNotice(tr('video_export_cancelled'));
        return;
      }
      const frames = state.frames.filter(Boolean);
      if (frames.length < MIN_VIDEO_FRAMES) return;
      const order = playOrder(frames.length, state.loop);
      // Full resolution on: every frame rendered again from the whole sensor.
      const fullOn = !!(state.fullResMode && state.info && state.info.hasRaw);
      // Show 3D on: both eyes of every frame, combined in the 3D type.
      const stereo = stereoShown() ? await stereoEyes(frames.length, fullOn) : null;
      const mode = $('stereo-mode').value;
      const full = fullOn && !stereo ? await fullResFrames(frames.length) : null;
      const size = stereo ? stereo[0].left : full ? full[0] : frames[0];
      const g0 = frameGeometry(0, size.width, size.height);
      const eyeW = g0 ? g0.width : size.width;
      const w = stereo && mode !== 'anaglyph' ? 2 * eyeW : eyeW;
      const h = g0 ? g0.height : size.height;
      // Sized to the chosen Video size: a height (the short side, as in
      // 1080p) keeps the picture's shape; a social media size takes the
      // largest centered part with its shape. Even pixels for the encoder.
      const frame = videoFrame($('video-size').value, w, h);
      const c = document.createElement('canvas');
      c.width = frame.width;
      c.height = frame.height;
      const cctx = c.getContext('2d', { willReadFrequently: true });
      cctx.imageSmoothingQuality = 'high';
      // Each frame is drawn at its own size, cut to the video's shape, then
      // enlarged (or reduced) by the upscaler.
      const native = Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
      const nctx = native.getContext('2d');
      const cut = frame.crop;
      const whole = cut.x === 0 && cut.y === 0 && cut.w === w && cut.h === h;
      const part = whole ? native : Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(cut.w)), height: Math.max(1, Math.round(cut.h)) });
      const opts = upscaleSettings();
      sharpenFailed = false;
      // (an upscaling model chosen under Upscaling > Method enlarges the frames the video enlarges: modelFrame)
      const model = methodModel($('upscale-method').value);
      modelFailed = false;
      // The video is made by WebCodecs where the browser encodes the chosen codec (core/videoencode.js: standard video colors, every frame in, as fast as frames are
      // made); else by the browser's recorder, which records the canvas in real time.
      const bitrate = videoBitrate($('video-quality').value);
      const settings = encoderSettings();
      // (a format this build writes itself: its writer, app/js/extra.js videoFormats)
      const own = VIDEO_FORMATS[$('video-format').value].open;
      const direct = own
        ? await own({ codec: $('video-codec').value, width: c.width, height: c.height, fps: state.fps, bitrate, settings })
        : await openVideoEncoder({ format: $('video-format').value, codec: $('video-codec').value, width: c.width, height: c.height, fps: state.fps, bitrate, settings }).catch(() => null);
      if (direct && direct.qualityDropped) showNotice(tr('the_encoder_does_not_offer_constant', { name: VIDEO_CODECS[$('video-codec').value].name }));
      const pick = direct ? { format: $('video-format').value, codec: $('video-codec').value, type: direct.type, fallback: false } : chooseVideoType($('video-format').value, $('video-codec').value, canRecord);
      if (!pick) throw new Error(tr('this_browser_cannot_record_video'));
      const mime = pick.type;
      if (pick.fallback) showNotice(tr('recording_as_name_name2_this_browser', { name: VIDEO_FORMATS[pick.format].name, name2: VIDEO_CODECS[pick.codec].name }));
      const chunks = [];
      let recorder = null;
      let done = null;
      if (!direct) {
        recorder = new MediaRecorder(c.captureStream(state.fps), { mimeType: mime, videoBitsPerSecond: bitrate });
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        done = new Promise((r) => { recorder.onstop = r; });
        // Frames go out on the frame rate's beat, however long one takes to
        // prepare (a full resolution frame is decoded first).
        recorder.start();
      }
      const eye = stereo ? Object.assign(document.createElement('canvas'), { width: Math.round(eyeW), height: Math.round(h) }) : null;
      const eyeCtx = eye ? eye.getContext('2d', { willReadFrequently: mode === 'anaglyph' }) : null;
      const decode = async (x) => (x && x.blob ? createImageBitmap(x.blob) : x);
      const prepare = async (n, i) => {
        let img = null;
        if (stereo) {
          // Each eye through the frame's crop and rotation, then side by side
          // (right eye first for cross-eyed) or as an anaglyph (red from the
          // left eye, green and blue from the right).
          const eyes = [await decode(stereo[i].left), await decode(stereo[i].right)];
          const drawn = eyes.map((img, e) => {
            const g = frameGeometry(i, img.width, img.height, stereo[i].shifts[e]);
            eyeCtx.clearRect(0, 0, eye.width, eye.height);
            if (g) drawGeometry(eyeCtx, img, g, eye.width / g.width);
            else eyeCtx.drawImage(img, 0, 0, eye.width, eye.height);
            if (fullOn) img.close();
            return eyeCtx.getImageData(0, 0, eye.width, eye.height);
          });
          const [L, R] = drawn;
          if (mode === 'anaglyph') {
            for (let k = 0; k < L.data.length; k += 4) R.data[k] = 0.299 * L.data[k] + 0.587 * L.data[k + 1] + 0.114 * L.data[k + 2];
            nctx.putImageData(R, 0, 0);
          } else {
            const [first, second] = mode === 'cross' ? [R, L] : [L, R];
            nctx.putImageData(first, 0, 0);
            nctx.putImageData(second, eye.width, 0);
          }
        } else {
          img = full ? await createImageBitmap(full[i].blob) : frames[i];
          // (the picture follows the frame going into the video, as the preview shows it)
          showRenderedFrame(i, frames[i]);
          const g = frameGeometry(i, img.width, img.height);
          // A frame the video enlarges (zoomed in, or smaller than the video) with an upscaling model chosen: the model enlarges the part on show.
          const byModel = model && !modelFailed ? await modelFrame(img, g, native.width / (g ? g.width : img.width), cut, c.width, c.height) : null;
          if (byModel) return { big: byModel, img };
          if (g) drawGeometry(nctx, img, g, native.width / g.width);
          else nctx.drawImage(img, 0, 0, native.width, native.height);
        }
        if (!whole) part.getContext('2d').drawImage(native, cut.x, cut.y, cut.w, cut.h, 0, 0, part.width, part.height);
        // (a sharpening model sharpens each frame at its size, before it is enlarged to the video's size)
        return { big: upscaleImage(await sharpened(part, false), c.width, c.height, opts), img };
      };
      // (a cancel stops the recording at the next frame)
      if (cancel.isRequested()) {
        showNotice(tr('video_export_cancelled'));
        return;
      }
      let result;
      try {
        result = await recordFrames(order, {
          // (with WebCodecs, each frame waits for the encoder to have room, and no clock: frames go in as they are made)
          prepare: direct ? async (n, i) => { await direct.ready(); return prepare(n, i); } : prepare,
          emit: ({ big, img }) => {
            cctx.drawImage(big, 0, 0);
            if (direct) direct.add(cctx.getImageData(0, 0, c.width, c.height).data);
            if (full && img) img.close();
          },
          discard: ({ img }) => { if (full && img) img.close(); },
          sleep: direct ? async () => {} : (ms) => new Promise((r) => setTimeout(r, ms)),
          now: direct ? () => 0 : () => performance.now(),
          fps: state.fps,
          cancelled: cancel.isRequested,
          // (a codec may name its step: uncompressed video is written, not compressed)
          onProgress: (p) => showProgress((VIDEO_CODECS[pick.codec] && VIDEO_CODECS[pick.codec].progressText) || tr('compressing_video'), p),
        });
      } catch (err) {
        if (direct) direct.close();
        if (recorder) recorder.stop();
        throw err;
      }
      cancelBtn.hidden = true;
      // (made: the Cancel buttons go while it is finished and saved)
      if (!cancel.stopped(result)) showVideoButton('busy');
      let made;
      if (direct) {
        // A cancelled recording is dropped: no file, no error.
        if (cancel.stopped(result)) {
          direct.close();
          showNotice(tr('video_export_cancelled'));
          return;
        }
        made = await direct.finish();
      } else {
        if (!result.cancelled) await new Promise((r) => setTimeout(r, 1000 / state.fps));
        recorder.stop();
        await done;
        if (cancel.stopped(result)) {
          showNotice(tr('video_export_cancelled'));
          return;
        }
        made = new Blob(chunks, { type: mime });
      }
      const ext = VIDEO_FORMATS[pick.format].ext;
      // A recording with no pictures in it is a few bytes of header: say so instead of saving an empty file.
      if (made.size < 1024) throw new Error(tr('no_video_was_recorded_this_computer', { name: VIDEO_FORMATS[pick.format].name, name2: VIDEO_CODECS[pick.codec].name }));
      await saveRender(made, `${baseName()}-${$('anim').value}${stereo ? stereoTag(mode) : ''}.${ext}`);
    } catch (err) {
      // (a cancel during the full sensor or 3D frames stops them with an error: it is the cancel)
      if (cancel.isRequested()) showNotice(tr('video_export_cancelled'));
      else showError(err);
    } finally {
      endRenderedFrames();
      videoRun = null;
      cancelBtn.hidden = true;
      cancelBtn.onclick = null;
      hideProgress();
      showVideoButton('idle');
    }
  }
  return { baseName, shownScale, showAtPhotoSize, savePhoto, showPhotoFormat, savePng, showVideoCodecs, readParams, showUpscaleControls, frameList, frameGeometry, exportVideo };
}
