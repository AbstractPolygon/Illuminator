// High level decoding shared by the worker and the command line tool.

import { parseHotPixels } from './calibration.js';
import { bufferReader, isLfp, readLightFieldPicture, photoIdOf, LfpError } from './lfp.js';
import { isLri } from './lri.js';
import { decodeL16Pooled, l16PhotoId } from './l16photo.js';
import { cameraInfo, guessRawLayout, packedSize, unpackRaw } from './raw.js';
import { findRecipe } from './recipe.js';
import { gridFromCamera, calibrateGrid, measureGrid, normalizeGrid } from './lenslet.js';
import { hashBytes } from './keptpicture.js';
import { isViewSet } from '../viewset/viewset.js';
import { EXTRA } from '../extra.js';
import { tr } from '../i18n.js';

// `extra`: options for the photos app/js/extra.js opens (where they are part of the app).
export async function decodeLightField(bytes, { onProgress = () => {}, calibrate = true, hot = true, l16Cache = null, l16Pool = null, extra = {} } = {}) {
  onProgress(tr('reading_file'), 0);
  // A Light L16 photo: a picture and a depth map measured between its camera modules, shown as a processed photo (core/l16photo.js).
  if (isLri(bytes)) {
    // (`l16Pool`: helper workers for the depth's steps, js/l16depthpool.js)
    const l16 = await decodeL16Pooled(bytes, onProgress, { hot, cache: l16Cache, pool: l16Pool });
    return { metadata: null, privateMetadata: null, geometryRef: null, stacks: [], frameDepth: null, photoId: l16PhotoId(l16.header), thumbnails: [], recipe: null, readSection: async () => null, rayWarpBytes: null, geometryBytes: null, cam: null, raw: null, l16 };
  }
  // A light field kept as a set of views (the research data sets' light fields, packed into one file: viewset/viewset.js).
  if (isViewSet(bytes)) return import('../viewset/viewsetopen.js').then((m) => m.decodeViewSet(bytes, onProgress, hashBytes));
  let picture = null;
  let rawBytes = null;
  let layout = null;
  // (what app/js/extra.js opens before the light fields)
  const first = EXTRA ? await EXTRA.decodeFirst(bytes, onProgress, hashBytes, extra) : null;
  if (first) return first;
  if (isLfp(bytes)) {
    picture = await readLightFieldPicture(bufferReader(bytes));
    if (picture.rawRef) rawBytes = await picture.container.readSection(picture.rawRef);
  } else {
    layout = guessRawLayout(bytes.length);
    // (not a Lytro sensor dump, which is known by its size: what app/js/extra.js opens, if anything)
    if (!layout) {
      const last = EXTRA ? await EXTRA.decodeLast(bytes, onProgress, hashBytes, extra) : null;
      if (last) return last;
      throw new LfpError(EXTRA ? tr('unrecognized_file_not_a_photo_illuminator') : tr('unrecognized_file_not_an_lfp_lfr'));
    }
    rawBytes = bytes;
  }

  const result = {
    metadata: picture ? picture.metadata : null,
    privateMetadata: picture ? picture.privateMetadata : null,
    // Names the camera's geometry calibration file (its SHA-1) the photo was made with.
    geometryRef: picture && picture.frame ? picture.frame.geometryCorrectionRef || null : null,
    stacks: picture ? picture.stacks : [],
    frameDepth: picture ? picture.frameDepth : null,
    photoId: picture ? photoIdOf(picture.container) : null,
    thumbnails: picture ? picture.thumbnails : [],
    // Lytro Desktop edits saved in the file, if any (recipe.js).
    recipe: picture ? findRecipe(picture.toc) : null,
    readSection: picture ? picture.container.readSection : async () => null,
    // The camera's own correction of its rays (core/raywarp.js).
    rayWarpBytes: null,
    // The camera's geometry correction table (core/geometrytable.js).
    geometryBytes: null,
    cam: null,
    raw: null,
  };

  if (picture && picture.frame && picture.frame.aberrationCorrectionRef) {
    try {
      result.rayWarpBytes = await picture.container.readSection(picture.frame.aberrationCorrectionRef);
    } catch {
      result.rayWarpBytes = null;
    }
  }
  if (picture && picture.frame && picture.frame.geometryCorrectionRef) {
    try {
      result.geometryBytes = await picture.container.readSection(picture.frame.geometryCorrectionRef);
    } catch {
      result.geometryBytes = null;
    }
  }
  // The photo's reconstruction filter bank (core/lytroedof.js).
  if (picture && picture.frame && picture.frame.reconstructionFilterRef && picture.frame.reconstructionFilterMetadataRef) {
    try {
      const png = await picture.container.readSection(picture.frame.reconstructionFilterRef);
      const meta = await picture.container.readSection(picture.frame.reconstructionFilterMetadataRef);
      result.reconFilter = { png, meta: JSON.parse(new TextDecoder().decode(meta)) };
    } catch {
      result.reconFilter = null;
    }
  }
  if (!rawBytes) return result;
  const cam = cameraInfo(result.metadata, layout);
  if (!cam.width || !cam.height || rawBytes.length < packedSize(cam.width, cam.height, cam.bits)) {
    // Not a sensor image we understand (e.g. a processed file); show stacks only.
    return result;
  }
  // The camera's defective pixel list stored with the photo (the engine's modulation correction reads it), as sensor pixel indices.
  if (picture && picture.frame && picture.frame.hotPixelRef) {
    result.readHotPixels = async () => {
      try {
        const bytes = await picture.container.readSection(picture.frame.hotPixelRef);
        return parseHotPixels(bytes, cam.width, cam.height);
      } catch {
        return null;
      }
    };
  }
  // The camera's white image stored with the photo (what the engine divides out: DemodulationAlgorithm), read on demand.
  if (picture && picture.frame && picture.frame.modulationDataRef) {
    const ref = picture.frame.modulationDataRef;
    result.readModulation = async () => {
      try {
        const bytes = await picture.container.readSection(ref);
        const img = bytes && bytes.length >= packedSize(cam.width, cam.height, cam.bits) ? unpackRaw(bytes, cam.width, cam.height, cam.bits) : null;
        if (img && picture.frame.modulationDataMetadataRef) {
          // the white image's own black level (its metadata), which the engine subtracts from it
          try {
            const meta = JSON.parse(new TextDecoder().decode(await picture.container.readSection(picture.frame.modulationDataMetadataRef)));
            const fm = meta.master.picture.frameArray[0].frame.metadata.image.rawDetails.pixelFormat.black;
            const b = Number(fm.r);
            if (Number.isFinite(b)) img.black = b;
          } catch {}
        }
        return img;
      } catch {
        return null;
      }
    };
  }
  onProgress(tr('unpacking_sensor_data'), 0.1);
  result.cam = cam;
  result.raw = unpackRaw(rawBytes, cam.width, cam.height, cam.bits);

  const metadataGrid = normalizeGrid(gridFromCamera(cam), cam);
  result.metadataGrid = metadataGrid;
  result.metadataGridQuality = measureGrid(result.raw, cam, metadataGrid);
  result.grid = metadataGrid;
  result.gridQuality = result.metadataGridQuality;
  if (calibrate) {
    onProgress(tr('locating_microlenses'), 0.2);
    const cal = calibrateGrid(result.raw, cam, metadataGrid, (p) => onProgress(tr('locating_microlenses'), 0.2 + 0.7 * p));
    if (cal.quality > result.metadataGridQuality) {
      result.grid = cal.grid;
      result.gridQuality = cal.quality;
    }
  }
  onProgress(tr('ready'), 1);
  return result;
}
