// Decoding and rendering run here so the UI stays responsive.
// Requests: { id, type, ...args }. Replies: { id, type: 'result' | 'progress' | 'frame' | 'error', ... }.

import { filterPremultiplied } from './core/viewblur.js';
import { regionsGpu } from './gpu/regions.js';
import { decodeLightField } from './core/decode.js';
import { decodeL16Cache } from './core/l16-cache.js';
import { isLri } from './core/lri.js';
import { createL16DepthPool, l16DepthHelperCount } from './l16depthpool.js';
import { l16CostGpu } from './gpu/l16cost.js';
import { l16PrepGpu } from './gpu/l16prep.js';
import { setL16PrepGpu, setL16FuseGpu, setL16SpecksGpu, removeMergedSpecks, isLongExposure } from './core/l16fusion.js';
import { l16SpecksGpu } from './gpu/l16specks.js';
import { softEdgesGpu } from './gpu/softedges.js';
import { blendViewsGpu } from './gpu/blendviews.js';
import { l16FuseGpu } from './gpu/l16fuse.js';
import { l16DevelopGpu } from './gpu/l16develop.js';
import { l16FiltersGpu } from './gpu/l16filters.js';
import { setL16FiltersGpu, setL16NccGpu, setL16LookupGpu, setL16RegionGpu } from './core/l16hires.js';
import { l16RegionGpu } from './gpu/l16region.js';
import { l16TileGpu } from './gpu/l16tile.js';
import { l16ClassicGpu } from './gpu/l16classic.js';
import { setL16ClassicGpu, setL16ClassicSmoothGpu } from './core/l16classic.js';
import { l16ClassicSgmGpu } from './gpu/l16classicsgm.js';
import { l16HolesGpu } from './gpu/l16holes.js';
import { l16LookupGpu } from './gpu/l16lookup.js';
import { l16NccGpu } from './gpu/l16ncc.js';
import { l16SgmGpu } from './gpu/l16sgm.js';
import { l16ReduceGpu } from './gpu/l16reduce.js';
import { l16DepthFinishGpu } from './gpu/l16depthfinish.js';
import { normalizeGrid, measureGrid, calibrateGrid, lensCenters, lensCenter, toLocal, setLensletGpu } from './core/lenslet.js';
import { lensletGpu } from './gpu/lenslet.js';
import {
  buildSampler, renderView, makeDevelopParams, apertureSamples, refocus,
  colorMatrix, autoExposure, toneMap, sensorToOutput, viewSizes, RESOLUTIONS,
  clipTrust,
} from './core/render.js';
import { makeSyntheticLfr } from './core/synthetic.js';
import { userDepthAlpha, userDepthAlphaUpscaled, engineDepthInFrame, dilateNearest, DEPTH_MAP_PLACE } from './core/userdepth.js';
import { LAMBDA_TO_ALPHA } from './core/recipe.js';
import { LYTRO_EXPOSURE, lytroBalance } from './core/base.js';
import { loadSegModel, findObjectMasks, pointMask, forgetPointEncoding } from './core/segmodel.js';
import { findSubject, activeSubjectModel, subjectModelState, setSubjectModelChoice, refineEdges, solidify, releaseSubjectModel, ISNET, SUBJECT_MODELS } from './core/subjectmodel.js';
import { pickObjects, signatures, upsampleLabels } from './core/objects.js';
import { DEPTH_PASSES, measureMatch, viewColors } from './core/depthmatch.js';
import { measureMatchGpu, engineSolveGpu } from './gpu/depthmatch.js';
import { combineDepth } from './core/depthcombine.js';
import { VERSION } from './version.js';
import { CACHE_REV } from './core/cacherev.js';
import { removePeriodicPatternRepeatedly, removeLatticeByTiles } from './core/notch.js';
import { snapDepthEdges, snapToObjects, softenObjectEdges, EDGE_SNAP_DEPTH } from './core/segments.js';
import { methodDepthModel, readDepthModel, DEPTH_MODELS } from './core/depthmodels.js';
import { EXTRA } from './extra.js';
import { releaseDepthSession, runDepthModel, fitModelDepth, shapeModelDepth, fuseModelDepth } from './core/depthmodel.js';
import { depthStats, fillNonFinite, shapeDepthContrast, setDepthStyle, estimateDepth, estimateDepthPooled, poolable, DEPTH_FAST_SEARCH, focusAtPoint, smoothDepth, finishDepth, depthGuide, depthColorGuide, luminance, brightnessFloor, DEPTH_SEARCH, DEPTH_LCOST, DEPTH_CBCA, DEPTH_TRWS, DEPTH_COARSE, DEPTH_STEP, DEPTH_REGIONS, combineCoarse } from './core/depth.js';
import { applyDepthOfField, smoothMap, shapeOptions } from './core/dof.js';
import { fxOptions, applyBokehFx, fxLight, FX_KEYS } from './core/bokehfx.js';
import { makeLocalTone, localToneForSize, applyLocalTone, airlight } from './core/localtone.js';
import { defringe, autoDefringe } from './core/defringe.js';
import { makeLook, whiteBalanceGains, DEFAULT_KELVIN, solveWhiteBalance, autoWhiteBalance } from './core/color.js';
import { makeDetail, applyDetail, detailForSize, engineUnsharp, engineUsmMap, totalGain } from './core/detail.js';
import { engineDenoise, engineNrTables, NR_SPACE } from './core/enginenr.js';
import { engineModulation } from './core/enginemod.js';
import { engineModulationGpu, engineModulationGpuAvailable } from './gpu/enginemod.js';
import { fixHotPixelsGpu, hotPixelsGpuAvailable } from './gpu/hotpixels.js';
import { setMemoryLimits, fitsMemory, memoryProblem, superResVram, superResRam } from './core/memorybudget.js';
import { guideDepthEdges } from './core/depthguide.js';
import { nrFilterGpu, nrFilterTex } from './gpu/enginenr.js';
import { engineDepthMap, engineLabels, fillBlownDepth } from './core/enginedepth.js';
import { engineCostVolumeGpu, engineCostVolumeResident } from './gpu/enginecost.js';
import { mergeViews, mergeSigma } from './core/mvdenoise.js';
import { ProcessedPicture, decodeDepth, FOCUS_RANGE, APERTURE_RADIUS, setProcessedSmoother } from './core/processed.js';
import { cameraInfo } from './core/raw.js';
import { parseRayWarp, FOCUS_FIELD } from './core/raywarp.js';
import { parseGeometryTable, geometryAt } from './core/geometrytable.js';
import { isFirstGeneration, firstGenLevel } from './core/firstgen.js';
import { lytroSplat, engineColorScale, engineAperture, engineGrid, buildEngineBank, fillHoles, applyBank, bankKernels, buildBank, decodePngRgb, SPLAT as LYTRO_SPLAT, BANK as LYTRO_BANK } from './core/lytroedof.js';
import { edgeArtifactReduce, renderSuperRes, superResParams, estimateVignetting, vignettingGainAt, lensTable, estimateFocusOffset, lensIndex } from './core/superres.js';
import { fixHotPixels, blendedCcm } from './core/raw.js';
import { awbImage, engineAwb, customGains } from './core/enginewb.js';
import { parseHotPixels, measureWhite, measureWhiteRaw, whiteOffsets } from './core/calibration.js';
import { engineLensShift } from './core/lensshift.js';
import { estimateVeil, subtractVeil } from './core/flare.js';
import { lensParams, applyLens, withoutDistortion, fitDistortion, lensWarp } from './core/lens.js';
import { parseMasks, activeMasks, packMasks, resolveMasks, hasSpatial, applySpatial, subjectSourceKey, subjectBase, setSubjectBase, clearSubjectBases, SUBJECT_RES } from './core/local.js';
import { depthEditMasks, depthEditKey, editedDepth, wholeDepthChange } from './core/depthedit.js';
import { parseSpots, resolveSpots, packSpots, applySpots, rebaseSpot } from './core/retouch.js';
import { trackPoints, cropForModel, depthFromMoves, releaseTrackModel, SIZE as TRACK_SIZE, POINTS as TRACK_POINTS } from './core/trackmodel.js';
import { GpuRenderer } from './gpu/renderer.js';
import { renderL16Final } from './core/l16render.js';
import { superpixelColor, depthAtSize, synthesize, fillFromBackground, backgroundDepth, fillFromDonors } from './core/l16view.js';
import { RIG_RADIUS_MM, developL16, setL16DevelopGpu, encodePicture } from './core/l16photo.js';
import { cameraModel as l16CameraModel } from './core/l16geometry.js';
import { relativePose as l16RelativePose, setL16SgmGpu, setL16ReduceGpu, setL16DepthFinishGpu, setL16IlluminatorSmoothGpu, setL16IlluminatorWinnersGpu, measureDepthPooled as measureL16DepthPooled } from './core/l16depth.js';
import { l16WinnerGpu } from './gpu/l16winner.js';
import { lytroSplatGpu } from './gpu/lytroengine.js';
import { debugFlags, hook, setHook } from './core/debugflags.js';
import { withExtension, depthRange, searchSteps, reachProfile, reachToward, uncoveredMask, markNearSide, setUncoveredGpu } from './core/viewextend.js';
import { uncoveredGpu } from './gpu/uncovered.js';
import { preColorKey, baseKept } from './core/precolorkey.js';
import { helperCount, renderViews } from './viewpool.js';
import { depthHelperCount, createDepthPool } from './depthpool.js';
import { costHelperCount, pooledCostVolume } from './costpool.js';
import { STAGE_NAMES } from './core/speedreport.js';
import { encodeKept, decodeKept, fingerprint, keptHash, hashBytes } from './core/keptpicture.js';
import { mapF32, nthSmallestPair } from './core/typed.js';
import * as cacheKeys from './core/cachekeys.js';
import { createStaleGuard } from './core/openseq.js';
import { makeJobGuard } from './core/jobguard.js';
import { tr } from './i18n.js';
import { sharpenSettings, sharpenKey, sharpenLinear, pictureKey } from './core/enginesharpen.js';

// Requests whose picture is wanted at 16 bits per channel (see finishGpu).
const bits16Ids = new Set();
// The requests that also want the HDR gain map with their 16-bit picture (File format > JPEG HDR): presentBits16 makes it.
const hdrIds = new Set();

const state = {
  lut: null, // the photo's LUT (core/lut.js), or null
  lf: null,
  sampler: null,
  dev: null,
  settings: { ev: 0, saturation: 1, useCcm: true, autoWb: false, detail: 1, defringe: null, wb: { kelvin: null, tint: 0 }, tone: {}, color: {}, mvDenoise: { on: true, blend: 1 } },
  pp: null, // ProcessedPicture for .lfp files without raw data
  fringeAuto: null, // colors found by auto defringe
  look: null,
  detail: null, // Details panel filters (core/detail.js)
  baseExposure: 1,
  matrix: null,
  wbGains: [1, 1, 1],
  centerMeans: [1, 1, 1],
  refocusViews: null,
  vignetting: null,
  depth: null,
  // GpuRenderer when WebGL2 is available (false: not used, e.g. ?cpu).
  gpu: typeof location !== 'undefined' && new URLSearchParams(location.search).has('cpu') ? false : null,
  // Changes whenever the photo, the views or the depth map change (see
  // view()); `kept` is the last view before its color pass, on the GPU.
  gen: 0,
  kept: null,
  // The last full sensor picture before its color pass (see stillKey): on the GPU (`keptStill`), or as RGB for the engine's all in focus picture (`keptEdof`).
  keptStill: null,
  // The all in focus full sensor picture before its depth of field (it does not depend on the focus, so a change of focus makes only the blur and the color again): { key, tex, w, h }.
  keptBase: null,
  // The all in focus picture at the views' size that the full sensor render and its preview start from: { key, rgb }.
  keptAifBase: null,
  keptEdof: null,
  // The desktop app keeps the pictures next to the photo (see keptHashFor).
  stillStore: false,
  // The page's number for the photo that is open (open's openSeq), echoed on the messages tied to it; the lens grid the photo opened with (see gridTag); a renderer kept aside
  // while a photo too large for it is rendered on the CPU (see holdGpu).
  openSeq: null,
  openGrid: null,
  gpuHeld: null,
  refocusBuild: null,
  jobs: {},
  scratch: null,
};
if (hook('fs')) setHook('state', state); // test harnesses

const VIEW_SCALE = 8192;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

function channelMeans(rgb) {
  const m = [0, 0, 0];
  const n = rgb.length / 3;
  for (let i = 0; i < rgb.length; i += 3) {
    m[0] += rgb[i];
    m[1] += rgb[i + 1];
    m[2] += rgb[i + 2];
  }
  return m.map((v) => Math.max(1e-6, v / Math.max(1, n)));
}

function apertureRadius() {
  return state.lf ? state.lf.grid.pitch * 0.32 : 0;
}

// Viewpoints past the lens edge (Perspective > Reach above 100%). The light field holds views only out to the aperture's edge; a viewpoint asked for farther out is rendered
// at the edge, in the same direction, then moved on by the depth (GpuRenderer.extendView, withExtension on the CPU). `ref` is the depth that stays still: the focus for a
// refocused picture, 0 (the camera's focus) for a single view. (debugFlags().reachLimit: the share of the aperture taken as its edge, for tests.)
function viewEdge() {
  return apertureRadius() * (debugFlags().reachLimit || 1);
}
// A single view (no aperture: one viewpoint, not a refocus over many) can go farther: as far as the lens images stay bright enough in that direction, measured for each
// photo from its vignetting (core/viewextend.js reachProfile). A refocused picture is made from the views within the aperture radius, so it stops there.
function singleViewEdge(u, v) {
  if (!state.lf || !state.lf.raw) return viewEdge();
  if (!state.vignetting) state.vignetting = estimateVignetting(state.lf.raw, state.lf.cam, state.dev, state.lf.grid);
  if (!state.reachProfile || state.reachProfile.of !== state.vignetting) {
    state.reachProfile = { of: state.vignetting, profile: reachProfile(state.vignetting, apertureRadius(), state.lf.grid.rotation || 0) };
  }
  return reachToward(state.reachProfile.profile, u, v) * (debugFlags().reachLimit || 1);
}
// Where the views give out, for the page's Custom pivot (main.js pivotFor): past these the picture is moved on by the depth map, so a picked spot moves at its depth there.
// `aperture`: the edge of a refocused picture; `single`: a single view's edge in each of `single.length` directions (core/viewextend.js reachToward reads it). Null
// without a raw photo.
function viewEdges() {
  if (!state.lf || !state.lf.raw) return null;
  singleViewEdge(1, 0);
  return { aperture: viewEdge(), single: Array.from(state.reachProfile.profile.radius), limit: debugFlags().reachLimit || 1, photoId: state.lf.photoId };
}
function splitView(u = 0, v = 0, single = false) {
  const len = Math.hypot(u, v);
  if (!(len > 0)) return null;
  const R = single ? singleViewEdge(u, v) : viewEdge();
  if (!(R > 0) || !(len > R * 1.0001)) return null;
  const k = R / len;
  return { u: u * k, v: v * k, total: [u, v] };
}
// The picture `tex` (GPU) or `rgb` (CPU) rendered at the split's edge, moved on to its full viewpoint. Without a depth, it stays at the edge.
// (the depth map's range, worked out once for each depth)
function viewDepthRange() {
  if (!state.depthRange || state.depthRange.of !== state.depth.alpha) state.depthRange = { of: state.depth.alpha, range: depthRange(state.depth.alpha) };
  return state.depthRange.range;
}
async function extendGpu(id, tex, w, h, split, ref) {
  if (!split || !(await ensureViewDepth(id))) return tex;
  const range = viewDepthRange();
  return state.gpu.extendView(tex, w, h, [split.u, split.v], split.total, ref, state.settings.detail, range, searchSteps(range, ref, split.total, state.settings.detail));
}
async function extendCpu(id, rgb, w, h, split, ref) {
  if (!split || !(await ensureViewDepth(id))) return rgb;
  return withExtension(rgb, w, h, state.depth.alpha, state.sampler.outW, state.sampler.outH, [split.u, split.v], split.total, ref, state.settings.detail, viewDepthRange());
}

// The pixels of a picture moved on past the lens edge that no view saw (core/viewextend.js uncoveredMask), for Fill with model, which paints them in the page: sent with the
// picture when the request asks for `holes`, with the near object beside each area marked 2 (markNearSide). Null when nothing was moved on.
async function holesFor(id, split, ref) {
  if (!split || !(await ensureViewDepth(id))) return null;
  const { outW, outH } = state.sampler;
  const args = [state.depth.alpha, outW, outH, [split.u, split.v], split.total, ref, state.settings.detail, viewDepthRange()];
  const mask = uncoveredMask(outW, outH, ...args);
  // (depth-aware filling: the near object beside each area marked, for the fill model to leave out)
  if (debugFlags().noNearSide) return mask; // the fill model sees the near object, as before depth-aware filling
  return markNearSide(mask, outW, outH, ...args);
}

// Highlight views: eight on the darker outer ring of each lens image
// (0.44 of the lens pitch, about 1.5 to 3.5 times darker), which clip
// later than the views above. Refocusing takes highlights from them where
// the picture is near clipping. Directions the vignetting table cannot
// correct (too dark) are left out.
function highlightSamples() {
  if (!state.lf) return [];
  const r = state.lf.grid.pitch * 0.44;
  const out = [];
  for (let k = 0; k < 8; k++) {
    const u = r * Math.cos((k * Math.PI) / 4);
    const v = r * Math.sin((k * Math.PI) / 4);
    if (state.vignetting) {
      const g = vignettingGainAt(state.vignetting, u, v);
      if (g.some((x) => !(x > 0) || x > 4)) continue;
    }
    out.push({ u, v });
  }
  return out;
}

// Views away from the center are darker and slightly tinted because of
// microlens vignetting; scale each channel to match the center view.
function equalize(rgb) {
  const m = channelMeans(rgb);
  const g = state.centerMeans.map((c, i) => c / m[i]);
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] *= g[0];
    rgb[i + 1] *= g[1];
    rgb[i + 2] *= g[2];
  }
  return rgb;
}

function render(u, v) {
  if (state.gpu) return state.gpu.renderView(u, v);
  const { lf, dev, sampler } = state;
  const per = sampler.lenses.cx.length * 3;
  if (!state.scratch || state.scratch.length !== per) state.scratch = new Float32Array(per);
  return renderView(lf.raw, lf.cam, dev, sampler, u, v, state.scratch);
}

// A view as the engine renders it for its depth: through a circular aperture (radius 0.12 lens pitches, ShiftedAperture(CircularAperture(0.12), u, v, ...)), here the mean of
// seven sub-aperture samples inside the disc of radius `r` px around (u, v).
function renderDisc(u, v, r) {
  if (!(r > 0)) return render(u, v);
  const pts = [[0, 0]];
  for (let k = 0; k < 6; k++) pts.push([r * 0.7 * Math.cos((k * Math.PI) / 3), r * 0.7 * Math.sin((k * Math.PI) / 3)]);
  let acc = null;
  for (const [du, dv] of pts) {
    const img = render(u + du, v + dv);
    if (!acc) acc = Float32Array.from(img);
    else for (let i = 0; i < acc.length; i++) acc[i] += img[i];
  }
  for (let i = 0; i < acc.length; i++) acc[i] /= pts.length;
  return acc;
}

// The center view (linear RGB), rendered once per sampler: color settings
// measure it on every change. Read only.
function centerView() {
  if (!state.center) state.center = render(0, 0);
  return state.center;
}

// First generation photos (no engine units: core/firstgen.js): the engine's pipeline is x = clamp((u - black) * gain, 0, 1) with u the white balanced camera colour times the ISO gain,
// then the colour matrix as the file has it, then the Lab contrast spline and sRGB. Returns { matrix, lytro } for the given white balance gains and settings, or null.
function firstGenColor(s, gains, center) {
  const cam = state.lf && state.lf.cam;
  if (!isFirstGeneration(cam) || s.lytroLook === false || state.engineScale) return null;
  const { outW, outH } = state.sampler;
  // (kept for the centre view: the percentiles are not cheap)
  if (!state.firstLevel || state.firstLevel.center !== center) state.firstLevel = { center, level: firstGenLevel(center, outW, outH, cam.capture && cam.capture.iso) };
  const level = state.firstLevel.level;
  if (!level) return null;
  const k = level.isoGain * level.gain;
  return {
    matrix: colorMatrix(cam, { ...s, saturation: 1 }),
    lytro: { saturation: s.saturation ?? 1, exact: false, first: true, pre: { gain: gains.map((g) => g * k), offset: level.black * level.gain } },
  };
}

function asShotKelvin() {
  const c = state.lf && state.lf.cam && state.lf.cam.capture;
  return (c && c.cct) || DEFAULT_KELVIN;
}

function updateColor() {
  const { lf } = state;
  if (state.pp) {
    updateProcessedColor();
    return;
  }
  const center = centerView();
  state.centerMeans = channelMeans(center);
  const s = state.settings;
  const asShot = asShotKelvin();
  // Auto white balance replaces the manual temperature and tint.
  const awb = s.autoWb ? autoWhiteBalance(state.centerMeans, lf.cam) : null;
  const manual = awb ? awb.manual : whiteBalanceGains(s.wb.kelvin || asShot, asShot, s.wb.tint);
  state.wbGains = (awb ? awb.auto : [1, 1, 1]).map((g, i) => g * manual[i]);
  state.wbGains = customWbGains(s) || engineAutoGains(s) || state.wbGains;
  state.look = makeLook(s);
  state.detail = makeDetail({ ...s, engineSharpen: s.engineSharpen ?? !!(state.lf && state.lf.raw && !state.pp) });
  state.localTone = withAirlight(makeLocalTone(s), center);
  state.lens = lensParams(s.lens, state.lf && state.lf.cam);
  setLocalAndSpots(s);
  // The Lytro Desktop look applies saturation after its curve (toneMap).
  const camCcm = engineCcm(s);
  const exactColor = s.lytroLook !== false && !!state.engineScale && Array.isArray(camCcm) && camCcm.length === 9 && s.engineColor !== false;
  state.lytro = s.lytroLook !== false ? { saturation: s.saturation ?? 1, exact: exactColor } : null;
  const ccm = colorMatrix(lf.cam, state.lytro ? { ...s, saturation: 1 } : s);
  // Fold the white balance gains into the matrix columns.
  // The Lytro Desktop look balances the result slightly (core/base.js); the engine's own pipeline scales by its colour units instead.
  state.matrix = exactColor
    ? chosenCcm(s, camCcm).map((v, i) => v * state.engineScale[i % 3] * state.wbGains[i % 3])
    : ccm.map((v, i) => v * state.wbGains[i % 3] * (state.lytro ? lytroBalance(state.lf.cam.capture && state.lf.cam.capture.cct)[Math.floor(i / 3)] : 1));
  // Reduce flare: the veil is measured once on the center view.
  const { outW, outH } = state.sampler;
  if (!(s.flare && s.flare.on)) state.veil = null;
  else if (!state.veil || state.veilOf !== center) state.veil = estimateVeil(center, outW, outH);
  state.veilOf = state.veil ? center : null;
  state.veilAmount = state.veil ? s.flare.amount : 0;
  if (state.gpu) state.gpu.setVeil(state.veil);
  // The Lytro Desktop look keeps the camera's exposure; the flat look picks
  // one for the photo.
  if (debugFlags().printColor) console.error('COLOR', JSON.stringify({ swb: s.wb, autoWb: s.autoWb, exactColor, camCcm, scale: state.engineScale, wb: state.wbGains, cct: asShot, camwb: lf.cam.wb, matrix: state.matrix }));
  state.baseExposure = state.lytro ? (exactColor ? 1 : LYTRO_EXPOSURE) : autoExposure(state.veil ? subtractVeil(center, outW, outH, state.veil, state.veilAmount) : center, state.matrix);
  // First generation photos have the engine's own pipeline (clamp before the matrix, Lab contrast spline), with its auto level.
  const first = state.lytro ? firstGenColor(s, state.wbGains, center) : null;
  if (first) {
    state.matrix = first.matrix;
    state.lytro = first.lytro;
    state.baseExposure = 1;
  }
  applyAutoDefringe(center, state.sampler.outW, state.sampler.outH);
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// The color pass for an animation frame whose Process and Optics settings
// are keyframed: `color` (main.js colorSettings) over the photo's settings.
// Returns what toPixels and finishGpu read (the photo's own: `state`).
// The engine's colour matrix for the photo's white balance temperature (blended from the sensor's matrices); the photo's own at the as-shot temperature.
// The engine's own white balance for the photo (core/enginewb.js): its gains against the camera's and the temperature it blends the colour matrix at.
function computeEngineWb() {
  const { lf } = state;
  const cam = lf && lf.cam;
  const dbg = debugFlags();
  if (!cam || !state.modulation || state.settings.engineWb === false || dbg.noEngineWb || !cam.capture || !cam.capture.responses || !cam.wb || !Number.isFinite(cam.capture.exposure)) return null;
  try {
    const W = Math.round(cam.width / lf.grid.pitch);
    const H = Math.round(cam.height / lf.grid.pitch);
    const image = awbImage(lf.raw, state.modulation.frame || state.modulation, cam, state.dev, engineLatticeIdx(lf), W, H, state.modulation.frame ? state.modulation.awbMean : null);
    const res = engineAwb({ image, W, H, exposure: cam.capture.exposure, gain: cam.capture.analogGain || 1, responses: cam.capture.responses, camera: cam.wb });
    const rel = res.gains.map((g, i) => g / cam.wb[i]);
    if (dbg.logTime) console.error('ENGINE_WB', JSON.stringify(res.gains), 'camera', JSON.stringify(cam.wb), 'cct', Math.round(res.cct));
    return { gains: res.gains, rel, cct: res.cct };
  } catch (e) {
    console.error('ENGINE_WB failed', e && e.message);
    return null;
  }
}

// The engine's gains over the camera's (depth views), when the white balance is the photo's own (not set by the user, not automatic).
function engineWbRel(s) {
  return state.engineWb && !debugFlags().noWbRel && !(s && s.wb && s.wb.kelvin) && !(s && s.autoWb) ? state.engineWb.rel : [1, 1, 1];
}

// The photo's own white balance on a raw photo (no temperature set, not automatic in our sense): the engine's automatic gains over the camera's (the engine's picture is balanced with its own gains; the camera's only start it).
function engineAutoGains(s) {
  const dbg = debugFlags();
  if ((s && s.wb && s.wb.kelvin) || (s && s.autoWb) || !state.engineWb || !state.engineScale || state.pp || dbg.noAutoGains) return null;
  return state.engineWb.rel;
}

// A temperature (and tint) set by the user or a recipe, on a raw photo with the engine's own white balance known: the engine's gains for it (core/enginewb.js customGains) over the camera's, which the raw data already carries.
function customWbGains(s) {
  const k = s && s.wb && s.wb.kelvin;
  const dbg = debugFlags();
  if (!k || s.autoWb || !state.engineWb || !state.engineScale || state.pp || dbg.noCustomWb || !state.lf.cam.wb) return null;
  return customGains(k, (s.wb.tint || 0) / 600, state.engineWb.gains).map((g, i) => g / state.lf.cam.wb[i]);
}

// The Color Matrix choice on the engine's colors (Desktop Classic on a photo with the engine's color units): Camera keeps `engine` (the engine's matrix at the photo's temperature),
// None takes the camera's colors as they are, Custom its nine values, the same as colorMatrix does for the other looks.
function chosenCcm(s, engine) {
  if (s && Array.isArray(s.ccm) && s.ccm.length === 9) return s.ccm;
  if (s && s.useCcm === false) return IDENTITY;
  return engine;
}

function engineCcm(s) {
  const cam = state.lf.cam;
  if (!cam.ccm) return cam.ccm;
  const kelvin = s && s.wb && s.wb.kelvin ? s.wb.kelvin : state.engineWb && !debugFlags().noWbCct && !(s && s.autoWb) ? state.engineWb.cct : asShotKelvin();
  return blendedCcm(cam.perCcm, kelvin, cam.ccm);
}

function colorState(color) {
  if (!color) return state;
  const s = { ...state.settings, ...color };
  // Auto defringe keeps the colors it found; radius and threshold animate.
  if (s.defringe && s.defringe.auto && state.settings.defringe) s.defringe = { ...s.defringe, colors: state.settings.defringe.colors };
  const asShot = asShotKelvin();
  const awb = s.autoWb ? autoWhiteBalance(state.centerMeans, state.lf && state.lf.cam) : null;
  const auto = awb ? awb.auto : [1, 1, 1];
  const manual = awb ? awb.manual : whiteBalanceGains(s.wb.kelvin || asShot, asShot, s.wb.tint);
  const look = makeLook(s);
  if (state.pp) {
    const sat = colorMatrix({ ccm: null }, { ...s, useCcm: false, ccm: null });
    const veil = s.flare && s.flare.on ? state.veil : null;
    return { settings: s, look, lens: lensParams(s.lens, null), matrix: sat.map((v, i) => v * auto[i % 3] * manual[i % 3]), baseExposure: 1, veil, veilAmount: veil ? s.flare.amount : 0, lytro: null };
  }
  const gains = customWbGains(s) || engineAutoGains(s) || auto.map((g, i) => g * manual[i]);
  // The engine's own colour pipeline when the photo's engine units are known (colour matrix, tone spline, sRGB); the fitted Lytro look otherwise.
  const ccm = engineCcm(s);
  const exact = s.lytroLook !== false && !!state.engineScale && Array.isArray(ccm) && ccm.length === 9 && s.engineColor !== false;
  const lytro = s.lytroLook !== false ? { saturation: s.saturation ?? 1, exact } : null;
  const matrix = exact
    ? chosenCcm(s, ccm).map((v, i) => v * state.engineScale[i % 3] * gains[i % 3])
    : colorMatrix(state.lf.cam, lytro ? { ...s, saturation: 1 } : s).map((v, i) => v * gains[i % 3] * (lytro ? lytroBalance(state.lf.cam.capture && state.lf.cam.capture.cct)[Math.floor(i / 3)] : 1));
  // The veil is measured once (with Reduce flare on); its amount animates.
  const veil = s.flare && s.flare.on ? state.veil : null;
  const veilAmount = veil ? s.flare.amount : 0;
  const center = centerView();
  const { outW, outH } = state.sampler;
  const baseExposure = lytro ? (exact ? 1 : LYTRO_EXPOSURE) : autoExposure(veil ? subtractVeil(center, outW, outH, veil, veilAmount) : center, matrix);
  const first = lytro ? firstGenColor(s, gains, center) : null;
  if (first) return { settings: s, look, lens: lensParams(s.lens, state.lf.cam), matrix: first.matrix, baseExposure: 1, veil, veilAmount, lytro: first.lytro };
  return { settings: s, look, lens: lensParams(s.lens, state.lf.cam), matrix, baseExposure, veil, veilAmount, lytro };
}

// Local adjustments for a w x h picture (core/local.js), or null. `ctx`:
// { focus, overrides } of this picture (see resolveMasks).
// The spots for one picture (`ctx` as for the masks: the focus and the viewpoint), anchored to the scene: null when there are none.
function spotsFor(ctx, w = 0, h = 0) {
  if (!state.spots || !state.spots.length) return null;
  const resolved = resolveSpots(state.spots, sceneAnchor(ctx));
  // A tile of a bigger picture (the L16 render and its zoomed-in layer): ctx.window = { x, y, width, height } is where the tile's corner sits in the whole picture and its size;
  // the spots, placed in fractions of the whole picture, are moved into the tile's.
  const win = ctx && ctx.window;
  if (!win || !w || !h) return resolved;
  const bigWhole = Math.max(win.width, win.height);
  const bigTile = Math.max(w, h);
  return resolved.map((sp) => ({
    ...sp,
    x: (sp.x * win.width - win.x) / w,
    y: (sp.y * win.height - win.y) / h,
    sx: (sp.sx * win.width - win.x) / w,
    sy: (sp.sy * win.height - win.y) / h,
    r: (sp.r * bigWhole) / bigTile,
    feather: sp.feather,
  }));
}

// The viewpoint and focus a picture is seen from, and the scale of the scene's movement, for anything stuck to the scene (spots, painted masks).
function sceneAnchor(ctx) {
  const view = (ctx && ctx.view) || {};
  const total = ctx && Array.isArray(ctx.total) ? ctx.total : [view.u || 0, view.v || 0];
  const focus = Number.isFinite(ctx && ctx.ref) ? ctx.ref : Number.isFinite(ctx && ctx.focus) ? ctx.focus : 0;
  return { u: total[0] || 0, v: total[1] || 0, focus, open: ctx && typeof ctx.open === 'boolean' ? ctx.open : focus !== 0, ...sceneMoveScale() };
}

// How far a point of the scene moves per unit of viewpoint and of depth (focus units), in fractions of the picture's width and height (kx, ky; see core/retouch.js
// sceneMove). A light field: a view moved by (u, v) shows a point at depth alpha `detail` sampler pixels times alpha (u, v) away, the same pixels across and down, so a
// fraction of each side; a refocused one too (its views are shifted against the aperture's middle); past the lens edge (`inside`) by its depth map value. A processed photo moved by its depth (pp): a point at lambda shows lambda (u, v) pxPerLambda pixels the other way,
// whatever the focus, and lambda is linear in the focus value (toLambda), so the depth where lambda is 0 stays still (`still`); its viewpoints held to the picture's
// (clamp, inView). Nothing moves for a photo that cannot change its viewpoint.
function sceneMoveScale(pic = state.pp) {
  if (pic) {
    const [lo, hi] = pic.lambdaRange || [0, 0];
    const half = (hi - lo) / 2;
    if (!pic.movesByDepth() || !(half > 0) || !(pic.width > 0 && pic.height > 0)) return { kx: 0, ky: 0 };
    const k = (-pic.pxPerLambda * half) / FOCUS_RANGE;
    return { kx: k / pic.width, ky: k / pic.height, still: (-(lo + hi) / 2 / half) * FOCUS_RANGE, clamp: (u, v) => pic.inView(u, v), viewBox: pic.viewBox || 0 };
  }
  const s = state.sampler;
  if (!s) return { kx: 0, ky: 0 };
  const inside = (u, v, open) => {
    const len = Math.hypot(u, v);
    const R = open ? viewEdge() : singleViewEdge(u, v);
    return len > R && R > 0 ? [(u * R) / len, (v * R) / len] : [u, v];
  };
  return { kx: state.settings.detail / s.outW, ky: state.settings.detail / s.outH, inside };
}

// A light field retouching spot's depths measured with the tracking model (core/trackmodel.js). The depth map is a little off from the depth the views show (it is
// placed for refocusing, and it is a measurement): the view the spot was made at and two far viewpoints are rendered, points about the blemish and the source (and along
// a stroke) are followed between them, and the depth that explains how they moved is the one the spot moves by inside the lenses (core/retouch.js sceneMove), so it moves
// as the scene does. Returns { depth, sdepth, pdepth (a stroke's, one per path point) }, each null where too few points were followed well; null for a photo that is not a
// light field (a picture with a depth is moved by its depth map, so the map's value is exact there).
async function trackSpot({ spot: s }) {
  const move = sceneMoveScale();
  if (!s || state.pp || !(state.lf && state.lf.raw && state.sampler) || !move.inside) return null;
  const { outW: W, outH: H } = state.sampler;
  // (the views inside the lenses, where the picture is the views themselves)
  const clamp = (u, v) => move.inside(u, v, false);
  // A light field's finished picture is lens corrected; its views are not: places are followed in the views (the movement there is the renderer's), as focusAt does.
  const warp = lensWarp(state.lens, W, H);
  const toView = (fx, fy) => (warp ? warp.source(fx * W, fy * H) : [fx * W, fy * H]);
  // The single view the spot was made at (a refocused picture or one past the edge shows the scene elsewhere: where the spot is in that view, sceneMove)
  const [uA, vA] = clamp(s.u0 || 0, s.v0 || 0);
  const sharp = rebaseSpot(s, { ...move, u: uA, v: vA, focus: 0, open: false });
  // The far viewpoints, well inside the lenses
  const reach = 0.45 * apertureRadius();
  const others = [clamp(reach, reach), clamp(-reach, -reach)];
  const view = (u, v) => render(u, v);
  const ref = 0;
  // pixels a point moves per unit of depth from A to a view (u, v), and the rest
  const per = ([u, v]) => ({ a: [move.kx * W * (u - uA), move.ky * H * (v - vA)], b: [-move.kx * W * (u - uA) * ref, -move.ky * H * (v - vA) * ref] });
  const lin = others.map(per);
  // the points: about the blemish, about the source, along a stroke
  const side = Math.max(W, H);
  const ring = Math.max(3, Math.min(40, 0.5 * (s.r || 0.03) * side));
  const around = (fx, fy, group) => {
    const [cx, cy] = toView(fx, fy);
    const list = [{ x: cx, y: cy, group }];
    for (let k = 0; k < 8; k++) list.push({ x: cx + ring * Math.cos((k * Math.PI) / 4), y: cy + ring * Math.sin((k * Math.PI) / 4), group });
    return list;
  };
  const pts = [...around(sharp.x, sharp.y, 'depth')];
  if (s.mode !== 'redeye') pts.push(...around(sharp.sx, sharp.sy, 'sdepth'));
  const path = sharp.path && sharp.path.length > 1 ? sharp.path : null;
  if (path) path.forEach(([px, py], i) => { const [x, y] = toView(px, py); pts.push({ x, y, group: `p${i}` }); });
  // Squares of the model's size, at full resolution (twice for a small picture), each for the points that fit in it, following them by the depth they have now
  const scale = side < 1000 ? 2 : 1;
  const span = TRACK_SIZE / scale;
  const pictures = [view(uA, vA), ...others.map(([u, v]) => view(u, v))];
  const guess = { depth: s.depth || 0, sdepth: s.sdepth || 0 };
  const groups = [];
  for (const p of pts) {
    const g = groups.find((q) => Math.abs(p.x - q.cx) < span * 0.4 && Math.abs(p.y - q.cy) < span * 0.4);
    if (g) g.pts.push(p);
    else groups.push({ cx: p.x, cy: p.y, pts: [p] });
  }
  const found = new Map();
  for (const g of groups) {
    const list = g.pts.slice(0, TRACK_POINTS);
    const z0 = guess[list[0].group] ?? guess.depth;
    const corners = [[0, 0], ...lin].map((l, j) => {
      const [dx, dy] = j ? [l.a[0] * z0 + l.b[0], l.a[1] * z0 + l.b[1]] : [0, 0];
      return [Math.round(g.cx + dx - span / 2), Math.round(g.cy + dy - span / 2)];
    });
    // (the same white for every picture: the bright end of the first square)
    const lum = [];
    const rgb0 = pictures[0];
    for (let y = Math.max(0, corners[0][1]); y < Math.min(H, corners[0][1] + span); y += 2) for (let x = Math.max(0, corners[0][0]); x < Math.min(W, corners[0][0] + span); x += 2) lum.push(Math.max(rgb0[3 * (y * W + x)], rgb0[3 * (y * W + x) + 1], rgb0[3 * (y * W + x) + 2]));
    lum.sort((p, q) => p - q);
    const white = lum.length ? lum[Math.floor(lum.length * 0.995)] : 1;
    const squares = pictures.map((rgb, j) => cropForModel(rgb, W, H, corners[j][0], corners[j][1], scale, white));
    const asked = list.map((p) => [(p.x - corners[0][0]) * scale, (p.y - corners[0][1]) * scale]);
    const [atA, ...atB] = await trackPoints(squares[0], squares.slice(1), asked);
    list.forEach((p, i) => {
      if (atA.seen[i] < 0.5 || atB.some((r) => r.seen[i] < 0.5)) return;
      const a = [corners[0][0] + atA.at[i][0] / scale, corners[0][1] + atA.at[i][1] / scale];
      const moves = atB.map((r, j) => ({ d: [corners[j + 1][0] + r.at[i][0] / scale - a[0], corners[j + 1][1] + r.at[i][1] / scale - a[1]], ...lin[j] }));
      const fit = depthFromMoves(moves);
      if (fit && fit.miss < 1.5) found.set(p, fit.z);
    });
  }
  // each depth: the middle of its points' (at least 3 of the 9 about a place), a path point's its own
  const middle = (group, least) => {
    const zs = pts.filter((p) => p.group === group && found.has(p)).map((p) => found.get(p)).sort((p, q) => p - q);
    return zs.length >= least ? zs[zs.length >> 1] : null;
  };
  const depth = middle('depth', 3);
  const out = { depth, sdepth: s.mode === 'redeye' ? null : middle('sdepth', 3), pdepth: null };
  if (path) out.pdepth = path.map((_, i) => middle(`p${i}`, 1) ?? depth ?? s.depth ?? 0);
  return out;
}

// The same for the page (no function): { kx, ky, still, viewBox }.
function sceneMoveInfo() {
  const { kx, ky, still, viewBox } = sceneMoveScale();
  return { kx, ky, ...(Number.isFinite(still) ? { still } : {}), ...(viewBox ? { viewBox } : {}) };
}

function localFor(w, h, ctx) {
  if (!state.masks || !state.masks.length) return null;
  const d = state.depth && state.sampler ? { depth: state.depth.alpha, dw: state.sampler.outW, dh: state.sampler.outH } : processedMaskDepth();
  // (a tile of a bigger picture, ctx.window: the masks are placed on the whole picture)
  const frame = ctx && ctx.window ? ctx.window : null;
  return { masks: resolveMasks(state.masks, { ...ctx, anchor: sceneAnchor(ctx) }), w, h, show: state.maskShow, ...d, ...(frame ? { frame } : {}), ...backdropParts() };
}

// What a mask's Replace needs (core/local.js applySpatial): the photo's backdrop picture, and the matrix from display-linear RGB to the colors the masks' spatial effects
// work in (the inverse of the color matrix and exposure the picture gets after them), so the backdrop looks as it is.
function backdropParts(cs = state) {
  if (!state.masks || !state.masks.some((m) => m.fx.replace > 0)) return {};
  const exposure = (cs.baseExposure || 1) * Math.pow(2, (cs.settings && cs.settings.ev) || 0);
  const m = cs.matrix || [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const key = `${m.join(',')}|${exposure}`;
  if (!state.toScene || state.toScene.key !== key) state.toScene = { key, matrix: invert3(m).map((v) => v / exposure) };
  return { toScene: state.toScene.matrix, backdrop: state.backdrop || null };
}
function invert3([a, b, c, d, e, f, g, h, i]) {
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}

// The backdrop picture saved with the photo's edits (a JPEG data address, Local Adjustments): linear RGB, at most BACKDROP_SIZE pixels on its longer side.
const BACKDROP_SIZE = 2048;
let backdropSerial = 0;
async function setBackdrop({ url }) {
  state.backdrop = null;
  if (url) {
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const scale = Math.min(1, BACKDROP_SIZE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = new OffscreenCanvas(w, h).getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const px = ctx.getImageData(0, 0, w, h).data;
    const lin = new Float32Array(256);
    for (let v = 0; v < 256; v++) lin[v] = v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
    const data = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      data[3 * i] = lin[px[4 * i]];
      data[3 * i + 1] = lin[px[4 * i + 1]];
      data[3 * i + 2] = lin[px[4 * i + 2]];
    }
    // (named by its serial in the cache keys, which are JSON)
    state.backdrop = { w, h, data, serial: `backdrop${++backdropSerial}`, toJSON() {
      return this.serial;
    } };
  }
  state.gen++;
  return {};
}

// A processed photo's depth (Light L16 photos and .lfp files with a depth map) in focus units, for the depth masks: {} when it has none.
function processedMaskDepth() {
  const pp = state.pp;
  if (!pp || !pp.depth) return {};
  // (the depth with Local Adjustments' Depth effect, as the blur reads it)
  const grid = pp.depthGrid();
  if (!state.ppMaskDepth || state.ppMaskDepth.of !== grid) {
    const { width, height, lambda } = grid;
    const alpha = new Float32Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pp.toAlpha(lambda[i]);
    state.ppMaskDepth = { of: grid, depth: alpha, dw: width, dh: height };
  }
  const { depth, dw, dh } = state.ppMaskDepth;
  return { depth, dw, dh };
}

// Lens columns across the picture at one pixel per lens (the view at Resolution 1).
function lensColumns() {
  return state.sampler ? state.sampler.outW / state.settings.detail : 0;
}

// Linear camera RGB (w x h) -> displayable RGBA bytes.
// `cs`: the color pass to use (colorState), the photo's by default.
// The engine's unsharp-mask parameters over the picture: from the depth of the last render (per pixel), else the baseline at one depth.
function usmMap() {
  if (!state.usmMap) {
    const d = state.usmDepth;
    state.usmMap = d ? engineUsmMap(d.lambda, d.w, d.h, totalGain(state.lf && state.lf.cam)) : engineUsmMap(null, 1, 1, totalGain(state.lf && state.lf.cam));
  }
  return state.usmMap;
}

function engineNrOn(cs, w) {
  return !state.pp && !!(cs.lytro && cs.lytro.exact) && !!(state.detail && state.detail.engine) && cs.settings.engineNr !== false && w >= 1000 && !!(state.lf && state.lf.cam);
}

function toPixels(rgb, w, h, ctx, cs = state, distortionCorrected = false, onGpu = false, skipNr = false) {
  // (from the GPU path the detail pass, the spatial effects and the depth of field are already in the picture)
  if (!onGpu) rgb = applyDetail(rgb, w, h, detailForSize(state.detail, w, lensColumns()));
  // Texture, Clarity and Dehaze (core/localtone.js); from the GPU path already in the picture
  if (!onGpu) rgb = applyLocalTone(rgb, w, h, localToneForSize(state.localTone, w, lensColumns()));
  // (retouching: the spots, before the rest; from the GPU path they are already in the picture)
  if (!onGpu) rgb = applySpots(rgb, w, h, spotsFor(ctx, w, h));
  // (a tile of a bigger picture, ctx.window: the flare veil and the lens correction are placed on the whole picture)
  const frame = (ctx && ctx.window) || null;
  rgb = subtractVeil(rgb, w, h, cs.veil, cs.veilAmount, frame);
  rgb = applyLens(rgb, w, h, distortionCorrected ? withoutDistortion(cs.lens) : cs.lens, frame);
  const exposure = cs.baseExposure * Math.pow(2, cs.settings.ev);
  const f = cs.settings.defringe;
  const local = localFor(w, h, ctx);
  // Blur, pixelate and sketch look at neighbouring pixels: before the rest.
  if (!onGpu && local && hasSpatial(local.masks)) rgb = applySpatial(rgb, w, h, local);
  const grade = state.lut ? { lut: state.lut, amount: cs.settings.lutAmount ?? 1 } : null;
  const sharp = (px) => (state.detail && state.detail.engine && !state.pp ? engineUnsharp(px, w, h, state.detail.engine, usmMap()) : px);
  // The engine's noise reduction (Neat Image) runs on the colour-matrixed picture, before the tone curve; at the engine's own picture size only, where its noise profiles hold.
  if (!skipNr && engineNrOn(cs, w)) {
    const m = cs.matrix.map((v) => v * exposure);
    const srgb = new Float32Array(rgb.length);
    for (let i = 0; i < rgb.length; i += 3) {
      const r = rgb[i];
      const g = rgb[i + 1];
      const b = rgb[i + 2];
      srgb[i] = m[0] * r + m[1] * g + m[2] * b;
      srgb[i + 1] = m[3] * r + m[4] * g + m[5] * b;
      srgb[i + 2] = m[6] * r + m[7] * g + m[8] * b;
    }
    const clean = engineDenoise(srgb, w, h, { gain: totalGain(state.lf.cam), luminance: cs.settings.engineNrLuma ?? 50, color: cs.settings.engineNrColor ?? 50 }, undefined, state.gpu && !debugFlags().noGpuNr ? (planes, pw, ph, tables, prog) => nrFilterGpu(state.gpu, planes, pw, ph, tables, prog) : null);
    const flt = cs.settings.defringe;
    return sharp(toneMap(flt && flt.on && flt.colors.some(([amount]) => amount > 0) ? defringe(clean, w, h, flt) : clean, IDENTITY, 1, undefined, cs.look, local, grade, cs.lytro));
  }
  if (!f || !f.on || !f.colors.some(([amount]) => amount > 0)) return sharp(toneMap(rgb, cs.matrix, exposure, undefined, cs.look, local, grade, cs.lytro));
  // Defringing judges hue in output colors, so apply the color matrix first.
  const m = cs.matrix;
  const pre = cs.lytro && cs.lytro.pre;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const srgb = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const r = pre ? clamp01(rgb[i] * pre.gain[0] - pre.offset) : rgb[i];
    const g = pre ? clamp01(rgb[i + 1] * pre.gain[1] - pre.offset) : rgb[i + 1];
    const b = pre ? clamp01(rgb[i + 2] * pre.gain[2] - pre.offset) : rgb[i + 2];
    srgb[i] = m[0] * r + m[1] * g + m[2] * b;
    srgb[i + 1] = m[3] * r + m[4] * g + m[5] * b;
    srgb[i + 2] = m[6] * r + m[7] * g + m[8] * b;
  }
  return sharp(toneMap(defringe(srgb, w, h, f), IDENTITY, exposure, undefined, cs.look, local, grade, cs.lytro && cs.lytro.pre ? { ...cs.lytro, pre: null } : cs.lytro));
}

// A full sensor picture is kept before its color pass (core/precolorkey.js), so a change to the color settings makes it again from the kept picture instead of from the
// sensor. `parts`: what the request itself carries; `skip`: settings that only the color pass reads for this kind of picture.
const objectIds = new WeakMap();
let nextObjectId = 1;
function objectId(o) {
  if (!o || typeof o !== 'object') return o ?? null;
  let id = objectIds.get(o);
  if (!id) {
    id = nextObjectId++;
    objectIds.set(o, id);
  }
  return id;
}
function stillKey(parts, skip = []) {
  const photo = [
    state.gen, objectId(state.sampler), objectId(state.depth), objectId(state.depthPlain), objectId(state.depthRaw), objectId(state.userDepth), objectId(state.vignetting),
    objectId(state.lensOffsets), state.focusOffset ?? null, objectId(state.modulation), debugFlags(),
  ];
  return preColorKey(state.settings, photo, parts, skip);
}
// Frees the kept pictures (the photo or its sampler changed).
function dropKeptStills() {
  state.keptStill = null;
  state.keptBase = null;
  state.keptAifBase = null;
  state.keptEdof = null;
  if (state.gpu && state.gpu.releaseKeptStill) state.gpu.releaseKeptStill();
}

// The same picture kept next to the photo (desktop app), named by what decides it: not the session's object ids (stillKey) but the contents of the depth and the like, so
// a photo opened again finds it. The app's version is part of it, as the picture can change with the code.
// The lens grid when it is not the one the photo was opened with (the Lenslets view sets another): part of what the depth and the pictures made from it depend on. Undefined
// for the grid the photo opened with, so those keys (and the caches saved under them) stay as they were.
const gridTag = () => cacheKeys.gridTag(state);
function keptHashFor(parts, skip = []) {
  const grid = gridTag();
  const photo = [
    VERSION, state.lf.photoId, fingerprint(state.depth), fingerprint(state.depthPlain), fingerprint(state.depthRaw), fingerprint(state.userDepth), fingerprint(state.lensOffsets),
    state.focusOffset ?? null, useWhites, fingerprint(calibrations), debugFlags(), ...(grid ? [grid] : []),
  ];
  return keptHash(preColorKey(state.settings, photo, parts, skip));
}
// Asks the page for the picture it may have kept (an RGB Float32Array of w * h * 3), or null.
const stillWaits = new Map();
let nextStillWait = 1;
function loadKeptPicture(hash, w, h) {
  return new Promise((resolve) => {
    const nonce = nextStillWait++;
    const timer = setTimeout(() => {
      stillWaits.delete(nonce);
      resolve(null);
    }, 8000);
    stillWaits.set(nonce, (bytes) => {
      clearTimeout(timer);
      const kept = bytes ? decodeKept(bytes) : null;
      resolve(kept && kept.key === hash && kept.w === w && kept.h === h ? kept.rgb : null);
    });
    post({ type: 'stillWant', photoId: state.lf.photoId, openSeq: state.openSeq, hash, nonce });
  });
}
async function stillData({ nonce, bytes }) {
  const done = stillWaits.get(nonce);
  if (done) {
    stillWaits.delete(nonce);
    done(bytes);
  }
  return {};
}
async function stillStore({ on }) {
  state.stillStore = !!on;
  return {};
}
// Tells the page to save a picture (a Float32Array of w * h * 3) next to the photo.
function postKeptPicture(hash, w, h, rgb) {
  if (!state.stillStore || !state.lf || !state.lf.photoId) return;
  const bytes = encodeKept({ key: hash, w, h, rgb });
  post({ type: 'stillKept', photoId: state.lf.photoId, openSeq: state.openSeq, hash, bytes }, [bytes]);
}

// GPU path: finishes a picture held in a GPU texture (synthetic depth of
// field and bokeh, then color, defringing and tone mapping) and posts it as
// an ImageBitmap. `pxPerUnit`: blur pixels per unit of focus difference per
// unit of `dof`, for this image's size. `keep`: keep the picture as it is
// before the color pass, so color changes can redraw it (see view()).
// A position in the finished picture (fractions across and down) as the blur sees it. The blur works on the rays' picture before the lens correction moves things, so a point the person
// picked on the corrected picture is the lens correction's source for it there (up to about 10 px at the edges of a 625 px wide view). A picture whose distortion is already corrected
// (the engine's, the full sensor's) is the same frame as the finished one.
function pointBeforeLens(point, w, h, distortionCorrected) {
  if (!point || distortionCorrected) return point;
  const warp = lensWarp(state.lens, w, h);
  if (!warp) return point;
  const [sx, sy] = warp.source(point[0] * w, point[1] * h);
  return [sx / w, sy / h];
}

// The depth map as the finished (lens corrected) picture lays it out. The blur of a picture whose distortion is already corrected (the engine's, the full sensor's) reads the depth at
// the same place in the picture, but the depth map is in the frame before the lens correction: without this a thin thing near the edge (a tree trunk in front) was looked up up to
// about 10 px (625 px wide view) from where it is and came out blurred, though the click that set the focus was on it. Null where there is no lens correction.
let correctedDepthKept = null;
function depthInCorrectedFrame() {
  const { outW, outH } = state.sampler;
  const warp = lensWarp(state.lens, outW, outH);
  if (!warp || !state.depth) return null;
  const key = [state.lens.k || 0, state.lens.k2 || 0, state.lens.edge || 0, state.lens.zoom || 1, outW, outH].join();
  if (correctedDepthKept && correctedDepthKept.alpha === state.depth.alpha && correctedDepthKept.key === key) return correctedDepthKept.out;
  const src = state.depth.alpha;
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const [sx, sy] = warp.source(x + 0.5, y + 0.5);
      const fx = Math.min(outW - 1.001, Math.max(0, sx - 0.5));
      const fy = Math.min(outH - 1.001, Math.max(0, sy - 0.5));
      // nearest (a blend would invent depths between a thin near thing and what is behind it)
      out[y * outW + x] = src[Math.round(fy) * outW + Math.round(fx)];
    }
  }
  correctedDepthKept = { alpha: src, key, out };
  return out;
}

// The sharpening model (Details > Sharpening) before the blur from the depth map, on the picture as it is made (core/enginesharpen.js). The sharpened picture is kept
// for the next time the same one is asked for (only the focus, the blur or a color changed). Notes on `message` that it was sharpened, or why not (`sharpenError`).
let sharpenedKept = null;
// (kept at full strength: a change of Sharpening strength only mixes it with the picture again)
async function sharpenedRgb(id, rgb, w, h, sharp, message, white = 0) {
  const full = { ...sharp, amount: 1 };
  const key = `${w}x${h}|${pictureKey(rgb)}|${sharpenKey(full)}|${white}`;
  try {
    if (!sharpenedKept || sharpenedKept.key !== key) {
      sharpenedKept = null;
      const made = await sharpenLinear(rgb, w, h, full, { white, onProgress: (stage, p) => post({ id, type: 'progress', stage, progress: p }) });
      if (made === rgb) return rgb;
      sharpenedKept = { key, rgb: made };
    }
    const kept = sharpenedKept.rgb;
    const t = sharp.amount;
    const out = new Float32Array(rgb.length);
    for (let i = 0; i < out.length; i++) out[i] = rgb[i] + t * (kept[i] - rgb[i]);
    message.sharpened = true;
    return out;
  } catch (e) {
    console.warn('The sharpening model failed; the picture is used without it', e);
    message.sharpenError = String((e && e.message) || e);
    return rgb;
  }
}
async function sharpenedTex(id, tex, w, h, sharp, message, white = 0) {
  const gpu = state.gpu;
  const [r, g, b] = gpu.readChannels(tex, w, h, 3);
  const rgb = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    rgb[3 * i] = r[i];
    rgb[3 * i + 1] = g[i];
    rgb[3 * i + 2] = b[i];
  }
  const out = await sharpenedRgb(id, rgb, w, h, sharp, message, white);
  return out === rgb ? tex : gpu.uploadRGB(out, w, h, { full: true, name: 'sharpened' });
}

// `sharpen`: the sharpening model's settings (core/enginesharpen.js sharpenSettings), run before the blur; `white`: the picture's white where it is known.
async function presentGpu(id, tex, w, h, { alpha = 0, dof = 0, bokeh = {}, pxPerUnit, masks = { focus: alpha }, keep = null, keepStill = null, draft = false, mode = undefined, color = null, distortionCorrected = false, parallax = false, sharpen = null, white = 0 }, message) {
  const gpu = state.gpu;
  // Depth map contrast on the viewpoint's parallax (see state.depthParallax).
  const moved = parallax && masks.view && (masks.view.u || masks.view.v);
  if (moved && wantsParallax()) await ensureViewDepth(id);
  if (moved && state.depthParallax) tex = gpu.parallaxWarp(tex, w, h, masks.view.u, masks.view.v, state.settings.detail);
  if (sharpen) tex = await sharpenedTex(id, tex, w, h, sharpen, message, white);
  if (dof > 0 && (await ensureViewDepth(id))) {
    // The focus mask (GpuRenderer.focusMask) is off unless settings.focusMask is true: it kept what the views agree on at the focus depth sharp, to keep thin
    // objects the depth map misses (the wires of a fence), but it judges depth far more coarsely than a strong blur needs, and it keeps only edges: parts
    // near the focus came out with their edges sharp and the flat parts beside them blurred, small sharp squares all over the picture (and it did not keep
    // the wires on the fence photo either). The blur follows the depth map alone. (Not with a tilted focus plane, whose depth differs across the picture.)
    const tilted = bokeh.tilt && (bokeh.tilt[0] || bokeh.tilt[1]);
    const sharp = state.settings.focusMask === true && gpu.views && !tilted ? gpu.focusMask(alpha, { u0: masks.view ? masks.view.u : 0, v0: masks.view ? masks.view.v : 0, clip: state.dev.clip }) : null;
    // (a picture whose distortion is corrected is blurred with the depth laid out the same way)
    const corrected = distortionCorrected ? depthInCorrectedFrame() : null;
    const realDepth = corrected ? state.depth.alpha : null;
    if (corrected) gpu.setDepth(corrected, state.sampler.outW, state.sampler.outH);
    try {
    tex = gpu.depthOfField(tex, w, h, {
      sharp,
      focus: alpha,
      strength: dof * pxPerUnit * (bokeh.size ?? 1),
      ...shapeOptions(bokeh),
      highlights: bokeh.highlights,
      tilt: bokeh.tilt,
      point: pointBeforeLens(bokeh.point, w, h, distortionCorrected),
      spread: bokeh.spread,
      smooth: bokeh.smooth,
      feather: (bokeh.blur || 0) * pxPerUnit,
      clip: state.dev.clip,
      draft,
    });
    } finally {
      if (realDepth) gpu.setDepth(realDepth, state.sampler.outW, state.sampler.outH);
    }
  }
  // Lens effects round bright points (streaks, spikes, ghosts, fog, dirt): with or without the blur.
  const lensFx = fxOptions(bokeh);
  if (lensFx) tex = gpu.bokehFx(tex, w, h, lensFx, state.dev.clip);
  if (state.detail) tex = gpu.details(tex, w, h, detailForSize(state.detail, w, lensColumns()));
  if (state.localTone) tex = gpu.localTone(tex, w, h, localToneForSize(state.localTone, w, lensColumns()));
  const spots = spotsFor(masks);
  if (spots && spots.length) tex = gpu.retouch(tex, w, h, packSpots(spots));
  const packed = packedMasks(masks);
  if (packed && packed.spatial) tex = gpu.localSpatial(tex, w, h, packed);
  if (keep) state.kept = { key: keep, tex: gpu.keep(tex, w, h), w, h };
  if (keepStill) state.keptStill = { key: keepStill, tex: gpu.keep(tex, w, h, 'still'), w, h };
  finishGpu(tex, w, h, packed, message, colorState(color), distortionCorrected, masks, mode || (draft ? 'draft' : undefined));
}

// Local adjustments resolved for a picture, packed for the GPU, or null.
function packedMasks(ctx) {
  const resolved = state.masks && state.masks.length ? resolveMasks(state.masks, { ...ctx, anchor: sceneAnchor(ctx) }) : null;
  return resolved ? { ...packMasks(resolved), show: state.maskShow, spatial: hasSpatial(resolved), ...backdropParts() } : null;
}

// The color pass: color, defringing, local adjustments and tone mapping.
// The engine's noise reduction wholly on the GPU: the colour matrix (lens and flare before it), the filter between two textures, then the tone, defringe, local adjustments and
// sharpening of the usual present. Returns the picture as an ImageBitmap; throws where a step is not possible (the CPU path follows).
function nrOnGpu(tex, w, h, packed, cs, distortionCorrected, bits16 = false, gain = false) {
  const gpu = state.gpu;
  const gl = gpu.gl;
  if (w < 40 || h < 40) throw new Error('picture too small');
  const lin = gpu.texture(w, h, gl.RGBA32F);
  let clean = null;
  try {
    gpu.present(tex, w, h, {
      matrix: cs.matrix,
      exposure: cs.baseExposure * Math.pow(2, cs.settings.ev),
      veilAmount: cs.veil ? cs.veilAmount : 0,
      lens: distortionCorrected ? withoutDistortion(cs.lens) : cs.lens,
      toTexture: lin,
    });
    const tables = engineNrTables({ gain: totalGain(state.lf.cam), luminance: cs.settings.engineNrLuma ?? 50, color: cs.settings.engineNrColor ?? 50 });
    clean = nrFilterTex(gpu, lin, w, h, tables, NR_SPACE);
    return gpu[bits16 ? 'presentBits16' : 'present'](clean, w, h, {
      gain,
      matrix: IDENTITY,
      exposure: 1,
      fringe: cs.settings.defringe,
      look: cs.look,
      lutAmount: state.lut ? cs.settings.lutAmount ?? 1 : 0,
      local: packed,
      lytro: cs.lytro,
      sharpen: state.detail && state.detail.engine && !state.pp ? state.detail.engine : 0,
      usm: state.detail && state.detail.engine && !state.pp ? usmMap() : null,
    });
  } finally {
    gl.deleteTexture(lin);
    if (clean) gl.deleteTexture(clean);
  }
}

// `mode` (the noise reduction is a CPU filter that takes long at a large picture size): 'draft', shown while a slider or the picture is dragged, and 'defer', a view that is quick now with
// the filter done by a later 'final' view (message.nrDeferred tells the page to ask for it), both leave it out; 'final' does it without the preview picture; otherwise a picture without it
// is sent first as a preview frame, then the finished one.
// The engine's noise reduction on the GPU taking longer than this to make a picture is put off while changes keep coming (see finishGpu).
const NR_QUICK_MS = 120;

function finishGpu(tex, w, h, packed, message, cs = state, distortionCorrected = false, ctx = undefined, mode = undefined) {
  // A picture saved at 16 bits per channel (the page asked with bits16): RGB values instead of an ImageBitmap; where a step can only run on the CPU the usual 8-bit picture comes back and the page says so.
  const bits16 = message && bits16Ids.has(message.id);
  const hdr = !!(message && hdrIds.has(message.id));
  const send = (pic) => {
    if (!(pic instanceof Uint16Array)) return post({ ...message, width: w, height: h, bitmap: pic }, [pic]);
    // (with the HDR gain map the picture was made with: its three channels, 8 bits each)
    if (pic.gain) return post({ ...message, width: w, height: h, pixels16: pic.buffer, gain: pic.gain.buffer }, [pic.buffer, pic.gain.buffer]);
    return post({ ...message, width: w, height: h, pixels16: pic.buffer }, [pic.buffer]);
  };
  // The color pass on the GPU: an ImageBitmap (or the 16-bit values).
  const presentBitmap = () => state.gpu[bits16 ? 'presentBits16' : 'present'](tex, w, h, {
    gain: hdr,
    matrix: cs.matrix,
    exposure: cs.baseExposure * Math.pow(2, cs.settings.ev),
    fringe: cs.settings.defringe,
    look: cs.look,
    veilAmount: cs.veil ? cs.veilAmount : 0,
    lens: distortionCorrected ? withoutDistortion(cs.lens) : cs.lens,
    lutAmount: state.lut ? cs.settings.lutAmount ?? 1 : 0,
    local: packed,
    lytro: cs.lytro,
    sharpen: state.detail && state.detail.engine && !state.pp ? state.detail.engine : 0,
    usm: state.detail && state.detail.engine && !state.pp ? usmMap() : null,
  });
  const nr = engineNrOn(cs, w);
  // (where the filter is quick on the GPU, it is not put off; where it is slow, as at 2x on most cards, a change shows the picture without it at once and the filter follows when the changes stop)
  if (nr && mode === 'defer' && state.gpuNr && !(state.gpuNrMs > NR_QUICK_MS)) mode = undefined;
  if (nr && (mode === 'draft' || mode === 'defer')) {
    if (mode === 'defer') message = { ...message, nrDeferred: true };
  } else if (nr) {
    if (!debugFlags().noGpuNr) {
      try {
        const started = performance.now();
        const pic = nrOnGpu(tex, w, h, packed, cs, distortionCorrected, bits16, hdr);
        state.gpu.gl.finish();
        // How long it took, to tell whether the next change may wait for it (a final picture, or one saved, is not a guide).
        if (mode !== 'final' && !bits16) state.gpuNrMs = performance.now() - started;
        state.gpuNr = true;
        send(pic);
        return;
      } catch (e) {
        state.gpuNr = false;
        gpuFellBack(tr('the_noise_reduction'), e);
      }
    }
    if (mode !== 'final' && !bits16 && message.type === 'result' && message.id != null) {
      const preview = presentBitmap();
      post({ id: message.id, type: 'frame', index: -1, preview: true, width: w, height: h, bitmap: preview }, [preview]);
    }
    const planes = state.gpu.readChannels(tex, w, h, 3);
    const rgb = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      rgb[3 * i] = planes[0][i];
      rgb[3 * i + 1] = planes[1][i];
      rgb[3 * i + 2] = planes[2][i];
    }
    const pixels = toPixels(rgb, w, h, ctx, cs, distortionCorrected, true);
    post({ ...message, width: w, height: h, pixels: pixels.buffer }, [pixels.buffer]);
    return;
  }
  send(presentBitmap());
}

// The viewpoint for masks that follow it (see resolveMasks).
function viewOf(u = 0, v = 0) {
  return { u, v, r: apertureRadius() };
}

// Blur pixels per unit of focus difference per unit of `dof` in the view.
function viewPxPerUnit() {
  return 14 * state.settings.detail;
}

function frameMessage(id, index, rgb, ctx, cs = state, holes = null) {
  const pixels = toPixels(rgb, state.sampler.outW, state.sampler.outH, ctx, cs);
  post({ id, type: 'frame', index, width: state.sampler.outW, height: state.sampler.outH, pixels: pixels.buffer, ...(holes ? { holes } : {}) }, [pixels.buffer]);
}

// Each photo's sampler (and its lens vignetting, the other part of opening that depends only on the photo) is kept with that photo, the last few photos' in memory, so a photo
// opened again, or the same photo after another setting that rebuilds the sampler is changed back, does not build them again. One entry per photo (and per detail and
// hot pixel setting): photos never share a sampler, so the checks that tell one photo from another by its sampler object keep working.
const samplerCache = new Map();
const SAMPLER_CACHE_PHOTOS = 2;
function samplerKey(lf, exactOffsets) {
  if (!lf.photoId) return null;
  return JSON.stringify([lf.photoId, lf.grid, state.settings.detail, lf.cam.width, lf.cam.height, lf.raw === state.rawOriginal ? 'original' : 'fixed', exactOffsets ? fingerprint(exactOffsets) : null, VERSION]);
}

function rebuildSampler() {
  const { lf } = state;
  const exactOffsets = lf.raw ? exactLensOffsets() : null;
  state.exactOffsets = exactOffsets;
  const cacheKey = samplerKey(lf, exactOffsets);
  const cached = cacheKey ? samplerCache.get(cacheKey) : null;
  if (cached) {
    samplerCache.delete(cacheKey);
    samplerCache.set(cacheKey, cached); // most recently used last
  }
  state.sampler = cached ? cached.sampler : buildSampler(lf.grid, lf.cam, state.settings.detail, 1.0, exactOffsets);
  state.center = null;
  state.engineViews = undefined;
  state.gen++;
  dropKeptStills();
  state.refocusViews = null;
  state.vignetting = null;
  // From the camera's calibration when it has the white image for this photo
  // (else measured from the photo at the first full render).
  state.lensOffsets = lf.raw ? (exactOffsets ? null : calibratedLensOffsets() || restoredLensOffsets()) : null;
  state.depth = null;
  state.depthRaw = null;
  state.modelDepth = null;
  state.focusOffset = undefined;
  state.objects = null;
  // Depth placed for the old rays (and the field curvature from the old grid) is made again for the new sampler.
  state.depthExact = null;
  state.rayField = null;
  if (state.gpu) {
    state.vignetting = cached && cached.vignetting ? cached.vignetting : estimateVignetting(lf.raw, lf.cam, state.dev, lf.grid);
    const vg = state.vignetting;
    state.gpu.setSampler(state.sampler, (u, v) => vignettingGainAt(vg, u, v));
  }
  if (cacheKey && !cached) {
    samplerCache.set(cacheKey, { sampler: state.sampler, vignetting: state.vignetting });
    while (samplerCache.size > SAMPLER_CACHE_PHOTOS) samplerCache.delete(samplerCache.keys().next().value);
  } else if (cached && state.vignetting && !cached.vignetting) {
    cached.vignetting = state.vignetting;
  }
  updateColor();
}

function summary() {
  const { lf, sampler } = state;
  const base = {
    hasRaw: !!(lf && lf.raw),
    metadata: lf.metadata,
    privateMetadata: lf.privateMetadata,
    stacks: lf.stacks.map((s) => ({ kind: s.kind, source: s.source, count: s.images.length })),
    photoId: lf.photoId,
    recipe: lf.recipe || null,
    userDepth: !!(state.userDepth && lf.raw),
  };
  if (state.pp) {
    const pp = state.pp;
    let cam = null;
    try {
      const c = lf.metadata ? cameraInfo(lf.metadata) : null;
      if (c) cam = { model: c.model, make: c.make, capture: c.capture };
      else if (lf.l16 && lf.l16.camera) cam = lf.l16.camera;
      else if (lf.photo && lf.photo.camera) cam = lf.photo.camera;
    } catch {
      // Not every processed file keeps the camera metadata.
    }
    return {
      ...base,
      cam,
      processed: { kind: pp.kind, source: pp.source, count: pp.images.length, hasDepth: pp.hasDepth, canDrag: pp.canDrag, ...(pp.viewBox ? { viewBox: pp.viewBox } : {}), ...(pp.depth ? { lambdaRange: [...pp.lambdaRange], pxPerLambda: pp.pxPerLambda } : {}), ...(pp.source === 'l16' ? { hires: true, native: [pp.width * 2, pp.height * 2] } : {}), ...(pp.levels ? { levelWidths: pp.levels.map((l) => l.width) } : {}) },
      width: pp.width,
      height: pp.height,
      // (the Resolutions below 1 reduce the picture; above, it is shown at its size)
      sizes: Object.fromEntries(RESOLUTIONS.map((k) => [k, pp.scaledSize(k)])),
      // (any other Resolution: core/resolution.js)
      sizeRule: { base: [pp.width, pp.height], max: 1 },
      radius: pp.radius,
      sceneMove: sceneMoveInfo(),
      settings: state.settings,
      fringeAuto: state.fringeAuto,
      renderer: 'CPU',
    };
  }
  if (!base.hasRaw) return base;
  const { cam } = lf;
  return {
    ...base,
    cam: { model: cam.model, make: cam.make, firmware: cam.firmware, width: cam.width, height: cam.height, bits: cam.bits, upperLeft: cam.upperLeft, capture: cam.capture, hasCcm: !!cam.ccm, ccm: cam.ccm ? Array.from(cam.ccm) : null },
    grid: lf.grid,
    metadataGrid: lf.metadataGrid,
    gridQuality: lf.gridQuality,
    hotPixels: lf.hotPixels || 0,
    width: sampler.outW,
    height: sampler.outH,
    // View size at each Resolution setting, and full resolution size at each
    // Scale (as renderSuperRes computes it).
    sizes: viewSizes(lf.grid, cam, RESOLUTIONS),
    // (any other Resolution, the slider's: core/resolution.js, as samplerExtent works it out)
    sizeRule: { base: [cam.width / lf.grid.rowStep, cam.height / lf.grid.rowStep], max: 2 },
    stillSizes: Object.fromEntries([2, 3, 4].map((k) => [k, [
      Math.floor((sampler.outW / state.settings.detail) * k),
      Math.floor((sampler.outH / state.settings.detail) * k),
    ]])),
    radius: apertureRadius(),
    sceneMove: sceneMoveInfo(),
    settings: state.settings,
    fringeAuto: state.fringeAuto,
    renderer: state.gpu ? tr('gpu_name', { name: state.gpu.name }) : 'CPU',
  };
}

function requireRaw() {
  if (!state.lf || !state.lf.raw) throw new Error('No light field loaded');
}

// The page numbers its opens (`openSeq`, increasing): a request older than one already received is refused, and one overtaken while it waits stops at its next check. Every cache,
// kept picture and depth message of a photo carries the `openSeq` it was opened with, so the page can tell them from a previous photo's.
const openGuard = createStaleGuard(() => tr('this_photo_was_replaced_by_one'));

// Lets go of what belongs to the photo that was open, before another is set up (and for the 'release' request): the raw sensor data and everything made from it on the CPU and
// on the graphics card. What a photo opened again needs (its sampler, in samplerCache) stays unless `all`.
function releasePhoto({ all = false } = {}) {
  state.lf = null;
  depthHistogramKept = null;
  state.pp = null;
  processedBuilt = null;
  state.sampler = null;
  for (const k of ['depth', 'depthRaw', 'depthPlain', 'depthParts', 'depthParallax', 'depth5', 'depthExact', 'depthOwnF', 'modelDepth', 'modelJob', 'objects', 'userDepth', 'depthJob',
    'rawOriginal', 'rawFixed', 'rawWhite', 'rayWarp', 'rayWarpEdof', 'geoTable', 'geoTableExact', 'reconSource', 'rayField', 'refocusViews', 'kept', 'vignetting', 'center', 'exactOffsets',
    'lensOffsets', 'lensShiftFor', 'lensOut', 'lensCacheIn', 'depthCacheIn', 'depthCacheOut', 'openOut', 'usmDepth', 'usmMap', 'engineScale', 'engineWb', 'scratch', 'ppGpuFailed', 'ppDepthOnGpu']) state[k] = null;
  if (state.ppSrcTex && state.gpu) state.gpu.gl.deleteTexture(state.ppSrcTex.tex);
  state.ppSrcTex = null;
  // (the subjects found belong to the photo: core/local.js)
  clearSubjectBases();
  forgetPointEncoding();
  state.subjectPic = null;
  state.wholeDepthEdit = null;
  if (state.blendViews && state.blendViews.gpu === state.gpu) state.blendViews.run.release();
  processedBase = null;
  state.engineViews = undefined;
  state.modulation = undefined;
  state.photoWhite = undefined;
  state.focusOffset = undefined;
  state.depthFast = false;
  state.depthMethods = new Map();
  state.modelMaps = new Map();
  for (const k of Object.keys(state.jobs)) state.jobs[k] = null;
  dropKeptStills();
  if (state.gpu) {
    for (const call of ['deleteViews', 'releaseDepthWork', 'releaseRaw']) {
      try {
        if (state.gpu[call]) state.gpu[call]();
      } catch (e) {
        console.warn(`Releasing graphics memory (${call}) failed`, e && e.message);
      }
    }
  }
  // The demodulation plane is kept for the next photo of the same camera, but not the sensor frame it was read with (about 130 MB on an ILLUM).
  if (modulationCache && modulationCache.plane) modulationCache.plane.frame = null;
  if (all) {
    modulationCache = null;
    samplerCache.clear();
  }
}

async function release() {
  releasePhoto({ all: true });
  return {};
}

// A photo whose sensor is bigger than the graphics card's textures is rendered on the CPU; the renderer is kept for the next photo that fits.
function holdGpu() {
  state.gpuHeld = { gpu: state.gpu, regions: DEPTH_REGIONS.gpu };
  state.gpu = false;
  DEPTH_REGIONS.gpu = null;
}
function restoreHeldGpu() {
  if (!state.gpuHeld) return;
  state.gpu = state.gpuHeld.gpu;
  DEPTH_REGIONS.gpu = state.gpuHeld.regions;
  state.gpuHeld = null;
}

async function open({ id, bytes, synthetic, userDepth = null, depthCache = null, l16Cache = null, openSeq = null }) {
  const { check: checkOpen } = openGuard.begin(openSeq);
  releasePhoto();
  restoreHeldGpu();
  state.openSeq = openSeq;
  // The processed version kept with the photo (core/processed-cache.js), if there is one: the depth the engine's way, and the focus offset.
  state.depthCacheIn = depthCache;
  state.lensCacheIn = depthCache && depthCache.lens ? depthCache.lens : null;
  state.lensOut = null;
  state.depthCacheOut = null;
  state.openOut = null;
  // The depth of each depth method measured so far, by what it was measured with (depthMethodKey): switching back to a method does not measure again. The Illuminator
  // method's depths kept with the photo are the first entries.
  // (a damaged entry counts as absent; the page is asked to write the cache again once the photo is open)
  const kept0 = cacheKeys.keptMethods(depthCache);
  state.depthMethods = kept0.methods;
  // (and what each depth model made for the photo: it does not run again on every open)
  state.modelMaps = cacheKeys.keptModels(depthCache);
  const cacheDamaged = kept0.damaged;
  // A Lytro Desktop depth map kept with the photo replaces the measured one.
  state.userDepth = userDepth;
  state.gen++;
  const onProgress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
  let data = bytes ? new Uint8Array(bytes) : null;
  if (synthetic) {
    onProgress(tr('generating_sample'), 0);
    data = await makeSyntheticLfr(synthetic);
    checkOpen();
  }
  // Where the time of opening goes (printed to the console once the photo is open).
  const laps = {};
  let t0 = Date.now();
  const lap = (name) => {
    const t = Date.now();
    laps[name] = t - t0;
    t0 = t;
  };
  state.pp = null;
  processedBuilt = null;
  // (a Light L16 photo: what an earlier opening measured, kept with the photo, core/l16-cache.js; its depth's steps made by helper workers side by side,
  // js/l16depthpool.js, which are shut down after)
  let l16Pool = null;
  if (data && isLri(data)) {
    // The depth's steps on the graphics card when there is one (gpu/l16cost.js), else (or where it fails) on helper workers side by side, else here.
    if (state.gpu === null && state.settings.gpu !== false) state.gpu = GpuRenderer.create({ width: 4160, height: 3120 }) || false;
    const helpers = createL16DepthPool(l16DepthHelperCount((self.navigator && self.navigator.hardwareConcurrency) || 0));
    const gpu = state.gpu && !debugFlags().noGpuL16Depth ? state.gpu : null;
    // (and the camera pictures made there, gpu/l16prep.js)
    setL16PrepGpu(state.gpu && !debugFlags().noGpuL16Prep ? l16PrepGpu(state.gpu) : null);
    setL16FiltersGpu(state.gpu && !debugFlags().noGpuL16Filters ? l16FiltersGpu(state.gpu) : null);
    setL16NccGpu(state.gpu && !debugFlags().noGpuL16Align ? l16NccGpu(state.gpu) : null);
    setL16LookupGpu(state.gpu && !debugFlags().noGpuL16Lookup ? l16LookupGpu(state.gpu) : null);
    setL16RegionGpu(state.gpu && !debugFlags().noGpuL16Detail ? l16RegionGpu(state.gpu) : null);
    setL16FuseGpu(state.gpu && !debugFlags().noGpuL16Merge ? l16FuseGpu(state.gpu) : null);
    setL16DepthFinishGpu(state.gpu && !debugFlags().noGpuL16DepthFinish ? l16DepthFinishGpu(state.gpu) : null);
    setUncoveredGpu(state.gpu && !debugFlags().noGpuUncovered ? uncoveredGpu(state.gpu) : null);
    // (on a software renderer the depth pictures are slower than here)
    setL16ReduceGpu(hardwareGpu() && !debugFlags().noGpuL16DepthPictures ? l16ReduceGpu(state.gpu) : null);
    setL16DevelopGpu(state.gpu && !debugFlags().noGpuL16Develop ? l16DevelopGpu(state.gpu) : null);
    // (the smoothing is thousands of small steps: on a software renderer, which runs them on the processor, it is slower than the processor's)
    setL16SgmGpu(hardwareGpu() && !debugFlags().noGpuL16Smooth ? l16SgmGpu(state.gpu) : null);
    setL16ClassicGpu(state.gpu && !debugFlags().noGpuL16Classic ? l16ClassicGpu(state.gpu) : null);
    setL16SpecksGpu(state.gpu && !debugFlags().noGpuL16Specks ? l16SpecksGpu(state.gpu) : null);
    // (thousands of small steps, as the smoothing above: on a real graphics card only)
    setL16ClassicSmoothGpu(hardwareGpu() && !debugFlags().noGpuL16ClassicSmooth ? l16ClassicSgmGpu(state.gpu) : null);
    l16Pool = {
      async run(job, steps, onSlice) {
        const onCard = gpu ? l16CostGpu(gpu, job) : null;
        if (onCard) {
          try {
            await onCard.run(job, steps, onSlice);
            return;
          } catch (e) {
            console.warn('L16 depth on the graphics card failed; using the processor', e);
          } finally {
            onCard.close();
          }
        }
        if (helpers) await helpers.run(job, steps, onSlice);
      },
      close() {
        if (helpers) helpers.close();
      },
    };
  }
  // (the microlens grid's fit on the graphics card, gpu/lenslet.js: long loops, which a software renderer runs slower than the processor)
  setLensletGpu(!debugFlags().noGpuLenslet ? (raw, width, height) => {
    const gpu = rawPhotoGpu({ width, height });
    return gpu && hardwareGpu() ? lensletGpu(gpu, raw, width, height) : null;
  } : null);
  let decoded;
  try {
    decoded = await decodeLightField(data, { onProgress, hot: state.settings.hotPixels !== false, l16Cache: l16Cache ? decodeL16Cache(l16Cache) : null, l16Pool, extra: { lensProfile: lensAutoOn(state.settings) } });
  } finally {
    if (l16Pool) l16Pool.close();
  }
  checkOpen();
  state.lf = decoded;
  // measured now: handed to the page to keep with the photo
  if (decoded.l16 && decoded.l16.cacheOut) {
    const out = decoded.l16.cacheOut;
    decoded.l16.cacheOut = null;
    post({ type: 'l16Cache', photoId: decoded.photoId, openSeq, bytes: out.buffer }, [out.buffer]);
  }
  // The grid the photo opens with (the metadata's, or the calibrated one): depth and the pictures made from it are keyed on the grid only when it later differs (gridTag).
  state.openGrid = decoded.grid ? JSON.stringify(decoded.grid) : null;
  lap('decode');
  if (!state.lf.raw && (state.lf.stacks.length || state.lf.l16 || state.lf.photo)) {
    onProgress(tr('decoding_images'), 0.5);
    const built = await buildProcessed(state.lf, onProgress);
    checkOpen();
    state.pp = built;
    // (the graphics card for its blur, effects and color pass, processedGpu, and the depth's smoothing: made here when no raw photo has made it yet)
    if (state.gpu === null && state.settings.gpu !== false) {
      state.gpu = GpuRenderer.create({ width: built.width, height: built.height }) || false;
      if (state.gpu && state.lut) state.gpu.setLut(state.lut);
    }
    ppSmoothing(state.settings.depthSmoothing ?? 0.3);
    updateColor();
  }
  if (state.lf.raw) {
    // (the graphics card first: the hot pixels are taken out there too)
    rawPhotoGpu(state.lf.cam);
    state.rawOriginal = state.lf.raw;
    state.rawFixed = null;
    if (state.settings.hotPixels !== false) useHotPixelFix(true);
    lap('hotPixels');
    state.dev = makeDevelopParams(state.lf.cam);
    // Off until its meaning is settled: applied as a direction shift it made the picture worse against the engine's (MAE 4.62 -> 4.96).
    state.geoTable = state.lf.geometryBytes && hook('useGeo') ? parseGeometryTable(state.lf.geometryBytes) : null;
    state.rayWarpEdof = null;
    state.modulation = undefined;
    state.photoWhite = undefined;
    state.lensShiftFor = null;
    state.rayWarp = null;
    try {
      // A corrupt ray table must not stop the photo opening: it goes without one.
      if (state.lf.rayWarpBytes) state.rayWarp = parseRayWarp(state.lf.rayWarpBytes, state.lf.cam.width, state.lf.cam.height);
    } catch {
      state.rayWarp = null;
    }
    // The photo's own distortion, from its ray table, rather than the one fitted for its zoom.
    state.lf.cam.distortionFit = state.rayWarp && !hook('noTableLens') ? fitDistortion(state.rayWarp.distortionProfile(state.lf.cam.width, state.lf.cam.height)) : null;
    lap('setup');
    if (state.gpu) {
      try {
        state.gpu.setRaw(state.lf.raw, state.lf.cam, state.dev);
      } catch (e) {
        if (!/sensor exceeds GPU texture size/.test(String(e && e.message))) throw e;
        // The renderer was made for an earlier, smaller sensor: this photo is rendered on the CPU, and the next one that fits gets the renderer back.
        holdGpu();
        post({ id, type: 'notice', message: tr('this_photo_s_sensor_is_larger') });
      }
    }
    lap('uploadRaw');
    rebuildSampler();
    lap('sampler');
    // The engine's colour units for this photo (from its modulation frame), for the engine's colour pipeline; without the frame the Lytro look stays.
    state.engineScale = null;
    state.engineWb = null;
    state.usmDepth = null;
    state.usmMap = null;
    if (state.lf.readModulation) {
      try {
        const kept = usableOpenCache(state.depthCacheIn && state.depthCacheIn.open);
        state.openOut = kept;
        if (kept) {
          // Worked out when the photo was opened before: the modulation frame is read only if a render needs it.
          state.engineScale = kept.scale;
          state.engineWb = kept.wb || null;
          lap('fromKept');
        } else {
          const loaded = await loadModulation(state.lf);
          checkOpen();
          state.modulation = loaded;
          lap('modulation');
          state.engineScale = state.modulation ? engineColorScale(state.modulation, state.lf.cam, state.dev, state.lf.grid) : null;
          lap('colourScale');
          state.engineWb = state.modulation ? computeEngineWb() : null;
          lap('whiteBalance');
          if (finite3(state.engineScale)) {
            state.openOut = { key: openCacheKey(), scale: Array.from(state.engineScale), wb: state.engineWb ? { gains: Array.from(state.engineWb.gains), rel: Array.from(state.engineWb.rel), cct: state.engineWb.cct } : null };
            postDepthCache();
          }
        }
      } catch (e) {
        checkOpen(); // (a superseded open ends here, not as a failed colour setup of the new photo)
        console.error('ENGINESCALE failed', e && e.message);
        state.modulation = undefined;
      }
      if (debugFlags().printGrid) console.error('ENGINESCALE', JSON.stringify(state.engineScale));
      if (state.engineScale) updateColor();
      lap('colour');
    }
    if (cacheDamaged) postDepthCache();
    console.info(`Opened in ${((Object.values(laps).reduce((a, b) => a + b, 0)) / 1000).toFixed(1)} s (${state.gpu ? 'GPU' : 'no GPU'}): ${JSON.stringify(laps)}`);
  }
  return summary();
}

// Viewpoint animation along `path`; with an open aperture each frame is
// refocused at `alpha` through an aperture around the path point.
// Animation frames along `path`: [{ u, v }] with the shared focus, aperture
// and blur, or with any of them per frame ({ u, v, alpha, aperture, dof },
// for keyframed animations).
// `fit` (a processed photo): the share of the picture's size the video needs (below 1: made that much smaller, not larger than the video).
async function frames({ id, job, path, alpha = 0, aperture = 0, dof = 0, bokeh, holes = false, fit = 1 }) {
  const list = path.map((f) => ({ u: f.u, v: f.v, alpha: f.alpha ?? alpha, aperture: f.aperture ?? aperture, dof: f.dof ?? dof, bokeh: f.bokeh ?? bokeh, masks: f.masks || null, color: f.color || null }));
  if (state.pp) return processedFrames({ id, job, kind: 'frames', list, holes, fit });
  requireRaw();
  state.jobs.frames = job;
  if (list.some((f) => f.aperture > 0) && !(await ensureRefocusViews(id))) return { cancelled: true };
  const { outW, outH } = state.sampler;
  for (let i = 0; i < list.length; i++) {
    if (state.jobs.frames !== job) return { cancelled: true };
    const f = list[i];
    if (state.gpu) {
      const split = splitView(f.u, f.v, !(f.aperture > 0));
      const at = split ? { ...f, u: split.u, v: split.v } : f;
      let tex = f.aperture > 0 ? state.gpu.refocusTo(f.alpha, apertureOptions(at)) : await singleView(id, at.u, at.v, f.dof);
      tex = await extendGpu(id, tex, outW, outH, split, f.aperture > 0 ? f.alpha : 0);
      // (a stop request is heard here, not only between frames)
      await tick();
      if (state.jobs.frames !== job) return { cancelled: true };
      const unseen = holes ? await holesFor(id, split, f.aperture > 0 ? f.alpha : 0) : null;
      await presentGpu(id, tex, outW, outH, { alpha: f.alpha, dof: f.dof, bokeh: f.bokeh, color: f.color, pxPerUnit: viewPxPerUnit(), parallax: true, masks: { focus: f.alpha, ref: f.aperture > 0 ? f.alpha : 0, open: f.aperture > 0, total: [f.u, f.v], overrides: f.masks, view: viewOf(at.u, at.v) } }, { id, type: 'frame', index: i, ...(unseen ? { holes: unseen } : {}) });
      await tick();
      continue;
    }
    const split = splitView(f.u, f.v, !(f.aperture > 0));
    const at = split ? { ...f, u: split.u, v: split.v } : f;
    let rgb = f.aperture > 0 ? refocusRGB(f.alpha, apertureOptions(at)) : await singleView(id, at.u, at.v, f.dof);
    rgb = await extendCpu(id, rgb, outW, outH, split, f.aperture > 0 ? f.alpha : 0);
    await tick();
    if (state.jobs.frames !== job) return { cancelled: true };
    rgb = await applyParallax(id, rgb, outW, outH, at.u, at.v);
    frameMessage(id, i, await withDepthOfField(id, rgb, outW, outH, f.alpha, f.dof, 1, f.bokeh), { focus: f.alpha, ref: f.aperture > 0 ? f.alpha : 0, open: f.aperture > 0, total: [f.u, f.v], overrides: f.masks, view: viewOf(at.u, at.v) }, colorState(f.color), holes ? await holesFor(id, split, f.aperture > 0 ? f.alpha : 0) : null);
    await tick();
  }
  return { done: true };
}

// The picture seen from viewpoint (u, v) through a pinhole: one view, or
// with multi-view denoising on, every refocus view merged into it (see
// core/mvdenoise.js). The merge shifts each view by the depth, so where the
// depth is off it softens the picture: a fully in focus picture (no depth of
// field blur, `dof` 0) is the plain view. A GPU texture on the GPU, linear
// RGB otherwise.
async function singleView(id, u, v, dof = 1) {
  const mv = state.settings.mvDenoise;
  if (dof > 0 && mv && mv.on && mv.blend > 0 && (await ensureViewDepth(id))) {
    const m = state.centerMeans;
    const sigma = mergeSigma(0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]);
    if (state.gpu) return state.gpu.mergedViewTex(u, v, { sigma, blend: mv.blend });
    const { outW, outH } = state.sampler;
    return mergeViews(state.refocusViews, outW, outH, state.depth.alpha, equalize(render(u, v)), {
      u0: u, v0: v, detail: state.settings.detail, sigma, blend: mv.blend,
    });
  }
  return state.gpu ? state.gpu.renderViewTex(u, v) : equalize(render(u, v));
}

// The views used for refocusing are built once per sampler and shared by
// every request that needs them (refocus, the camera view, depth). Requests
// that arrive while they are being built wait for the same build and all
// receive its progress.
async function ensureRefocusViews(id) {
  if (state.refocusViews) return true;
  if (!state.refocusBuild) {
    const sampler = state.sampler;
    const listeners = new Set();
    const build = (async () => {
      const samples = apertureSamples(apertureRadius(), 7);
      // On the GPU the views stay in GPU memory: refocusing, depth and
      // focus measuring all work there.
      if (state.gpu) {
        state.gpu.buildViews(samples, state.settings.detail, highlightSamples());
        for (const l of listeners) post({ id: l, type: 'progress', stage: tr('preparing_refocus'), progress: 1 });
        await tick();
        return state.sampler === sampler ? state.gpu.views : null;
      }
      // Without a graphics card the views are rendered by a few helper workers side by side (js/viewpool.js): the same views, made the same way. Where that cannot
      // be done (too few cores, no nested workers) they are made here, one after the other.
      const ringSamples = highlightSamples();
      const helpers = state.settings.viewHelpers === false || typeof Worker === 'undefined' ? 0 : helperCount(typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0, samples.length + ringSamples.length, state.lf.raw.byteLength);
      if (helpers > 0) {
        const jobs = [...samples.map(({ u, v }) => ({ u, v, scale: VIEW_SCALE })), ...ringSamples.map(({ u, v }) => ({ u, v }))];
        const made = new Array(jobs.length);
        let count = 0;
        const ok = await renderViews({ raw: state.lf.raw, cam: state.lf.cam, dev: state.dev, sampler, centerMeans: state.centerMeans }, jobs, helpers, {
          stillWanted: () => state.sampler === sampler,
          onView: (index, r) => {
            made[index] = r;
            count++;
            for (const l of listeners) post({ id: l, type: 'progress', stage: tr('preparing_refocus'), progress: count / jobs.length });
          },
        });
        if (state.sampler !== sampler) return null;
        if (ok) {
          const views = samples.map(({ u, v }, i) => ({ u, v, rgb: made[i].rgb, gain: 1 / VIEW_SCALE, detail: state.settings.detail, trust: made[i].trust }));
          views.ring = ringSamples.map(({ u, v }, i) => ({ u, v, rgb: made[samples.length + i].rgb, gain: 1, detail: state.settings.detail, trust: made[samples.length + i].trust }));
          return views;
        }
        console.warn('The helper workers could not render the views; rendering them here.');
      }
      const views = [];
      for (let i = 0; i < samples.length; i++) {
        if (state.sampler !== sampler) return null;
        const { u, v } = samples[i];
        // Stored as 16 bit to keep ~37 full views affordable in memory.
        const raw = render(u, v);
        const trust = clipTrust(raw, state.dev.clip);
        const rgb = equalize(raw);
        const q = new Uint16Array(rgb.length);
        for (let k = 0; k < rgb.length; k++) q[k] = Math.min(65535, rgb[k] * VIEW_SCALE + 0.5);
        views.push({ u, v, rgb: q, gain: 1 / VIEW_SCALE, detail: state.settings.detail, trust });
        for (const l of listeners) post({ id: l, type: 'progress', stage: tr('preparing_refocus'), progress: (i + 1) / samples.length });
        await tick();
      }
      const ring = [];
      for (const { u, v } of ringSamples) {
        if (state.sampler !== sampler) return null;
        const raw = render(u, v);
        const trust = clipTrust(raw, state.dev.clip);
        ring.push({ u, v, rgb: equalize(raw), gain: 1, detail: state.settings.detail, trust });
      }
      views.ring = ring;
      return views;
    })();
    state.refocusBuild = { build, listeners, sampler };
  }
  const { build, listeners, sampler } = state.refocusBuild;
  listeners.add(id);
  const views = await build;
  listeners.delete(id);
  if (state.refocusBuild && state.refocusBuild.build === build) state.refocusBuild = null;
  if (!views || state.sampler !== sampler) return false;
  state.refocusViews = views;
  return true;
}

// Refocused picture (linear RGB) at `alpha` with aperture options `opts`.
function refocusRGB(alpha, opts) {
  if (state.gpu && state.gpu.views) return state.gpu.refocus(alpha, opts);
  return refocus(state.refocusViews, state.sampler.outW, state.sampler.outH, alpha, { ...opts, ring: state.refocusViews.ring, clip: state.dev.clip });
}

// Every depth in focus at view size, as Lytro Desktop's pictures are: the
// views refocused at steps across the photo's depth range, each pixel taken
// from the two steps around its own depth. A single view alone leaves what
// is far from the camera's focus (a fence just in front of the lens) soft.
const FOCUS_STEP = 0.15;
// (kept: it depends on the photo, its depth and the viewpoint, not on the focus, so the preview and the render of a changed focus use the one made before)
async function allInFocusBase(id, u, v) {
  if (!state.depth || !(await ensureRefocusViews(id))) return equalize(render(u, v));
  // (not the lens centers: they are measured by the first full sensor render, after this, and the refocused views do not use them)
  const photo = [state.gen, objectId(state.sampler), objectId(state.depth), objectId(state.depthPlain), objectId(state.depthRaw), objectId(state.vignetting), state.focusOffset ?? null, debugFlags()];
  const key = preColorKey(state.settings, photo, ['aif', u, v]);
  if (state.keptAifBase && state.keptAifBase.key === key) return state.keptAifBase.rgb;
  const rgb = await buildAllInFocusBase(id, u, v);
  if (rgb) state.keptAifBase = { key, rgb };
  return rgb;
}

async function buildAllInFocusBase(id, u, v) {
  const depth = state.depth.alpha;
  let lo = Infinity;
  let hi = -Infinity;
  for (const d of depth) {
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  const steps = Math.max(1, Math.min(32, Math.ceil((hi - lo) / FOCUS_STEP)));
  const step = (hi - lo) / steps || 1;
  const n = depth.length;
  const out = new Float32Array(n * 3);
  const opts = apertureOptions({ u, v, aperture: 1 });
  for (let k = 0; k <= steps; k++) {
    const a = lo + k * step;
    const rgb = refocusRGB(a, opts);
    for (let i = 0; i < n; i++) {
      const w = 1 - Math.abs((depth[i] - a) / step);
      if (w <= 0) continue;
      out[3 * i] += w * rgb[3 * i];
      out[3 * i + 1] += w * rgb[3 * i + 1];
      out[3 * i + 2] += w * rgb[3 * i + 2];
    }
    post({ id, type: 'progress', stage: tr('focusing_every_depth'), progress: (k + 1) / (steps + 1) });
    await tick();
  }
  return out;
}

// Synthetic aperture options from a request: viewpoint (u, v) and aperture
// size as a fraction of the lens aperture (0 = a single view).
function apertureOptions({ u = 0, v = 0, aperture = 1 }) {
  return { u0: u, v0: v, sigma: aperture >= 1 ? Infinity : Math.max(0.05, aperture) * apertureRadius() * 0.6 };
}

// Narrows the depth of field synthetically (strength `dof`, 0 = off) around
// focus value `alpha`; `scale` is the image's size relative to the views.
// `bokeh` is { shape: 'smooth' | 'circle' | 'blades', blades, oval, rotation,
// onion, highlights: 0..1 } (see core/dof.js).
// Whether the viewpoint's parallax follows the reshaped depth (the Depth map contrast checkbox, with some contrast): the depth is needed even with no blur.
function wantsParallax() {
  return !!state.settings.depthContrastPersp && (state.settings.depthContrast ?? 0) > 0 && !state.pp;
}

// The same on the CPU: a view's pixels taken from where the reshaped depth puts them (see PARALLAX in gpu/renderer.js). rgb is three floats per pixel.
function withParallax(rgb, w, h, u, v) {
  const extra = state.depthParallax;
  if (!extra || !(u || v) || !state.sampler) return rgb;
  const { outW, outH } = state.sampler;
  const kx = state.settings.detail * u * (w / outW);
  const ky = state.settings.detail * v * (h / outH);
  const out = new Float32Array(rgb.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = extra[Math.min(outH - 1, Math.floor(((y + 0.5) * outH) / h)) * outW + Math.min(outW - 1, Math.floor(((x + 0.5) * outW) / w))];
      const fx = x - d * kx;
      const fy = y - d * ky;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const xa = Math.max(0, Math.min(w - 1, x0));
      const xb = Math.max(0, Math.min(w - 1, x0 + 1));
      const ya = Math.max(0, Math.min(h - 1, y0));
      const yb = Math.max(0, Math.min(h - 1, y0 + 1));
      for (let c = 0; c < 3; c++) {
        const top = rgb[(ya * w + xa) * 3 + c] * (1 - tx) + rgb[(ya * w + xb) * 3 + c] * tx;
        const bottom = rgb[(yb * w + xa) * 3 + c] * (1 - tx) + rgb[(yb * w + xb) * 3 + c] * tx;
        out[(y * w + x) * 3 + c] = top * (1 - ty) + bottom * ty;
      }
    }
  }
  return out;
}

// A view's picture (the CPU path) with the depth contrast on its parallax, when that is on: the depth is measured first if need be.
async function applyParallax(id, rgb, w, h, u, v) {
  return wantsParallax() && (await ensureViewDepth(id)) ? withParallax(rgb, w, h, u, v) : rgb;
}

async function withDepthOfField(id, rgb, w, h, alpha, dof, scale = 1, bokeh = {}, distortionCorrected = false) {
  // (the lens effects round bright points come after the blur, which needs the depth; they need none)
  const fx = fxOptions(bokeh);
  if (!(dof > 0) || !(await ensureViewDepth(id))) return applyBokehFx(rgb, w, h, fx, state.dev.clip);
  const { outW, outH } = state.sampler;
  return applyBokehFx(applyDepthOfField(rgb, w, h, (distortionCorrected && depthInCorrectedFrame()) || state.depth.alpha, outW, outH, alpha, dof * (bokeh.size ?? 1), 14 * scale * state.settings.detail, {
    ...shapeOptions(bokeh), highlights: bokeh.highlights, clip: state.dev.clip, tilt: bokeh.tilt, point: pointBeforeLens(bokeh.point, w, h, distortionCorrected), spread: bokeh.spread,
    smooth: bokeh.smooth, feather: (bokeh.blur || 0) * 14 * scale * state.settings.detail,
  }), w, h, fx, state.dev.clip);
}

async function refocusFrames({ id, job, alphas, u, v, aperture, dof = 0, bokeh, fit = 1 }) {
  if (state.pp) return processedFrames({ id, job, kind: 'refocus', fit, list: alphas.map((alpha) => ({ u, v, alpha, aperture, dof, bokeh })) });
  requireRaw();
  state.jobs.refocus = job;
  if (!(await ensureRefocusViews(id))) return { cancelled: true };
  const { outW, outH } = state.sampler;
  const total = [u, v];
  const split = splitView(u, v);
  if (split) ({ u, v } = split);
  const opts = apertureOptions({ u, v, aperture });
  for (let i = 0; i < alphas.length; i++) {
    if (state.jobs.refocus !== job) return { cancelled: true };
    if (state.gpu) {
      const tex = await extendGpu(id, state.gpu.refocusTo(alphas[i], opts), outW, outH, split, alphas[i]);
      await tick();
      if (state.jobs.refocus !== job) return { cancelled: true };
      await presentGpu(id, tex, outW, outH, { alpha: alphas[i], dof, bokeh, pxPerUnit: viewPxPerUnit(), parallax: true, masks: { focus: alphas[i], ref: alphas[i], open: true, total, view: viewOf(u, v) } }, { id, type: 'frame', index: i });
      await tick();
      continue;
    }
    let rgb = await extendCpu(id, refocusRGB(alphas[i], opts), outW, outH, split, alphas[i]);
    await tick();
    if (state.jobs.refocus !== job) return { cancelled: true };
    rgb = await applyParallax(id, rgb, outW, outH, u, v);
    frameMessage(id, i, await withDepthOfField(id, rgb, outW, outH, alphas[i], dof, 1, bokeh), { focus: alphas[i], ref: alphas[i], open: true, total, view: viewOf(u, v) });
    await tick();
  }
  return { done: true };
}

// Full resolution still of what the camera shows: every raw pixel splatted at
// its refocused position. With the aperture closed every depth is kept sharp
// (each lens uses the depth under it); otherwise the picture is refocused at
// `alpha` with detail where it is in focus and smooth blur elsewhere.
// `masks`: an animation frame's local adjustment settings (see resolveMasks).
// `label`: the progress text (the picture's own Detail recovery is not a Full sensor render).
// A quick look at what a full sensor render will make, shown while it is made: one pixel per lens (scale 1), a quarter of the lenses, no focus probe and no lens center
// measuring, and the depth only if it is already known (otherwise a refocus at the camera's focus through a small aperture). On the graphics card only, and not for the
// engine's own all in focus picture (core/lytroedof.js), which has no thinned version: those return { none: true }.
// What the all in focus full sensor picture (before its blur and color pass) depends on: kept by superRes, and looked up by the quick look to see whether the picture can be made again from it.
function superResBaseKey(scale, passes, u, v, cs) {
  const lensKey = cs.lens ? [cs.lens.k || 0, cs.lens.k2 || 0, cs.lens.edge || 0, cs.lens.zoom || 1] : null;
  return stillKey(['srbase', scale, passes, u, v, state.detail, state.localTone, lensKey]);
}

// Whether a full sensor picture is made from the engine's all in focus picture (lytroEdof): at aperture 0, with no blur, or with the depth based blur drawn on it (the graphics card does
// that, and a moved viewpoint has no engine picture). Setting lytroEngine (on unless false) turns the engine picture off; engineBlur (on unless false) only its blur.
function engineBase(aperture, dof, u, v) {
  if (aperture > 0 || state.settings.lytroEngine === false || !state.lf.rayWarpBytes || !state.lf.readModulation) return null;
  // (the engine's picture is the center view: a moved viewpoint is made from the rays, so it moves as the live view does and a custom pivot holds)
  if (u || v) return null;
  if (!(dof > 0)) return 'plain';
  return state.gpu && state.settings.engineBlur !== false ? 'blur' : null;
}

async function superResPreview({ id, job, alpha = 0, u = 0, v = 0, aperture = 0, dof = 0, bokeh, color = null, masks = null, scale, passes = 0 }) {
  if (state.pp) return { none: true };
  // (a full sensor render keeps to the views the sensor recorded: a viewpoint past the lens edge is taken at the edge)
  const split = splitView(u, v);
  if (split) ({ u, v } = split);
  requireRaw();
  const gpu = state.gpu;
  if (!gpu || !gpu.floatBlend || state.settings.fullSensorPreview === false) return { none: true };
  if (engineBase(aperture, dof, u, v)) return { none: true };  // (the engine's picture is made instead: see superRes)
  state.jobs.preview = job;
  const { lf, dev, sampler } = state;
  // The quick look is optional: where the card could not hold even it, there is none.
  if (!checkRenderMemory(sampler, 1, { cpu: false, quiet: true })) return { none: true };
  if (!state.vignetting) state.vignetting = estimateVignetting(lf.raw, lf.cam, dev, lf.grid);
  const allInFocus = aperture <= 0 && !!state.depth && !state.depthFast && state.focusOffset !== undefined;
  // The picture is made again from the kept all in focus picture within moments (only the focus, the blur or the effects changed): no quick look first.
  if (aperture <= 0 && scale && baseKept(state.keptBase, superResBaseKey(scale, passes, u, v, colorState(color)))) return { none: true };
  const opts = apertureOptions({ u, v, aperture: aperture > 0 ? aperture : 0.25 });
  if (!(await ensureRefocusViews(id))) return { cancelled: true };
  if (state.jobs.preview !== job) return { cancelled: true };
  const baseOnGpu = !allInFocus && gpu.views && gpu.floatBlend;
  if (baseOnGpu) gpu.refocusTo(alpha, opts);
  const base = allInFocus ? await allInFocusBase(id, u, v) : baseOnGpu ? null : refocusRGB(alpha, opts);
  const params = superResParams(sampler, { scale: 1, apertureSigma: allInFocus ? Infinity : opts.sigma });
  const cs = colorState(color);
  const tex = gpu.superRes({
    ...params, alpha, allInFocus, u0: u, v0: v, apertureSigma: allInFocus ? Infinity : opts.sigma, thin: 2,
    vignetting: state.vignetting, base, baseFromView: baseOnGpu, baseW: sampler.outW, baseH: sampler.outH, depth: state.depth ? state.depth.alpha : undefined, passes: 0,
    lensOffsets: state.lensOffsets, calibrate: false, lens: cs.lens, rayWarp: activeRayWarp(),
  });
  if (!tex) return { none: true };
  if (state.jobs.preview !== job) return { cancelled: true };
  const stillCtx = { focus: alpha, ref: aperture > 0 ? alpha : 0, open: aperture > 0, overrides: masks, view: viewOf(u, v) };
  await presentGpu(id, tex, params.W, params.H, { alpha, dof, bokeh, color, pxPerUnit: 14, masks: stillCtx, distortionCorrected: true }, { id, type: 'result', preview: true });
  return undefined;
}

// The memory limits (Settings > Memory) are the page's to apply before it asks for a render, but a request can arrive from other places (the render queue, the CLI): a full sensor
// render that would not fit says so, instead of running the computer out of memory. The size comes from the sampler, so it does not depend on the page's list of sizes.
function checkRenderMemory(sampler, scale, { cpu = !state.gpu, quiet = false } = {}) {
  try {
    checkRenderMemoryNow(sampler, scale, cpu);
  } catch (e) {
    // (a background render the page started on its own just does not happen)
    if (quiet) return false;
    throw e;
  }
  return true;
}
function checkRenderMemoryNow(sampler, scale, cpu) {
  const { W, H } = superResParams(sampler, { scale });
  const what = tr('a_w_h_full_sensor_render', { W, H });
  const hint = tr('lower_the_scale_render_settings_quality_2');
  if (state.gpu && !fitsMemory('vram', superResVram(W, H))) throw new Error(tr('this_picture_is_too_large_for', { memoryProblem: memoryProblem('vram', superResVram(W, H), what, hint) }));
  if (cpu && !fitsMemory('ram', superResRam(W, H))) throw new Error(tr('this_picture_is_too_large_for', { memoryProblem: memoryProblem('ram', superResRam(W, H), what, hint) }));
}

// (what the progress says when the picture comes from one kept before, not from the sensor)
const keptLabel = () => tr('applying_change');

// The smooth (Natural) blur of the processor blurs about twice as far as the graphics card's at the same strength (two box passes of the radius, against the card's
// ball of the radius; measured on noise at radius 5 to 40): a processed photo's blur on the card is made twice as strong there, so it looks as it did on the
// processor. The shaped blurs (circle, blades, drawn and custom shapes) already match.
function cardStrength(bokeh) {
  // (bokehKernel's kind 0: any shape but these)
  const shape = (bokeh && bokeh.shape) || 'smooth';
  return ['circle', 'custom', 'optical', 'blades', 'hexagon', 'star', 'heart'].includes(shape) ? 1 : 2;
}

// One tile of a Light L16 picture made in tiles (the Render, the zoomed-in view) with its depth of field blur on the graphics card: the picture for the viewpoint and
// focus is made here (as ProcessedPicture.render does), blurred on the card, read back, and given its share of the whole picture's glow and flare (`light`). The
// card's tilted plane of focus is the tile's own, so the whole picture's is put in its terms (tilt scaled by the tile's share, the turning point moved). Null where
// there is no blur to make, no card, or the card fails (the processor makes the tile; the card is not tried again for the photo).
// A tile of a processed photo (an L16 photo's zoomed-in detail, its Render, a filled-in view) through the depth of field on the graphics card: the texture (throws where the card fails).
function tileTexOnGpu(tile, { u, v, alpha, blur, bokeh, frame, light }) {
  const gpu = state.gpu;
  {
    const { width: w, height: h } = tile;
    const lambda = tile.toLambda(alpha);
    const grid = tile.depthGrid();
    const scale = (tile.lambdaRange[1] - tile.lambdaRange[0]) / 2 / FOCUS_RANGE;
    const pxPer = APERTURE_RADIUS * tile.pxPerLambda;
    const tilt = (bokeh.tilt || [0, 0]).map((t) => t * scale);
    const point = bokeh.point || [0.5, 0.5];
    const FW = frame ? frame.width : w;
    const FH = frame ? frame.height : h;
    const ox = frame ? frame.x : 0;
    const oy = frame ? frame.y : 0;
    const tileTilt = [tilt[0] * (w / FW), tilt[1] * (h / FH)];
    const strength = cardStrength(bokeh) * blur * (bokeh.size ?? 1) * pxPer;
    let tex;
    const img = tile.images[0];
    const du = u - img.u;
    const dv = v - img.v;
    if (tile.source === 'l16' && (Math.abs(du) > 1e-6 || Math.abs(dv) > 1e-6) && !debugFlags().noGpuExtend) {
      // (the viewpoint moved on by the depth on the card, as for the live view)
      const e = tile.extension();
      gpu.setDepth(e.neg, tile.depth.width, tile.depth.height);
      tex = gpu.extendView(gpu.uploadSRGB8(img.data, w, h), w, h, [0, 0], [du, dv], 0, e.detail, e.range, searchSteps(e.range, 0, [du, dv], e.detail));
    } else if (tile.kind === 'single' && tile.images.length === 1 && Math.abs(du) < 1e-6 && Math.abs(dv) < 1e-6) {
      // (the tile's picture decoded on the card: no linear copy made here)
      tex = gpu.uploadSRGB8(img.data, w, h);
    } else tex = gpu.uploadRGB(tile.base(u, v, lambda), w, h, { full: true });
    gpu.setDepth(grid.lambda, grid.width, grid.height);
    // (the live view's depth is no longer the one on the card)
    state.ppDepthOnGpu = null;
    tex = gpu.depthOfField(tex, w, h, {
      focus: lambda,
      strength,
      ...shapeOptions(bokeh),
      highlights: bokeh.highlights,
      tilt: tileTilt,
      point: [(point[0] * FW - ox) / w, (point[1] * FH - oy) / h],
      spread: (bokeh.spread || 0) * scale,
      smooth: (bokeh.smooth || 0) * scale,
      feather: (bokeh.blur || 0) * scale * pxPer,
      clip: 1,
    });
    // (the glow and flare light, made for the whole picture, added at the tile's place)
    if (light) tex = tileGpu().addLight(tex, w, h, light, frame);
    return tex;
  }
}

// The same, read back as linear RGB, or null (the processor's render is used then).
function tileOnGpu(tile, opts) {
  const gpu = state.gpu;
  if (!gpu || state.ppGpuFailed || debugFlags().noProcessedGpu || !tile.depth) return null;
  try {
    const { width: w, height: h } = tile;
    const tex = tileTexOnGpu(tile, opts);
    const [r, g, b] = gpu.readChannels(tex, w, h, 3);
    const out = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      out[3 * i] = r[i];
      out[3 * i + 1] = g[i];
      out[3 * i + 2] = b[i];
    }
    return out;
  } catch (e) {
    console.warn('L16 tile on the graphics card failed; using the processor', e);
    state.ppGpuFailed = true;
    return null;
  }
}

// The tile finished on the graphics card, as the live view finishes the picture (processedGpu): the depth of field, the detail, Texture/Clarity/Dehaze, the spots, the
// masks' spatial effects and the color pass, all placed on the whole picture (`ctx.window`). Returns the RGBA pixels toPixels would (the processor's path when null).
function tilePixelsOnGpu(tile, opts, ctx, cs) {
  const gpu = state.gpu;
  if (!gpu || state.ppGpuFailed || state.tileFinishFailed || debugFlags().noProcessedGpu || debugFlags().noGpuTileFinish || !tile.depth) return null;
  const { width: w, height: h } = tile;
  const gl = gpu.gl;
  let out = null;
  try {
    let tex = tileTexOnGpu(tile, opts);
    if (state.detail) tex = gpu.details(tex, w, h, detailForSize(state.detail, w, lensColumns()));
    if (state.localTone) tex = gpu.localTone(tex, w, h, localToneForSize(state.localTone, w, lensColumns()));
    const spots = spotsFor(ctx, w, h);
    if (spots && spots.length) tex = gpu.retouch(tex, w, h, packSpots(spots));
    const frame = (ctx && ctx.window) || null;
    const packed = packedMasks(ctx);
    if (packed) {
      // (the depth masks read the whole picture's depth, in focus units, as the processor's localFor)
      const d = processedMaskDepth();
      if (d.depth) gpu.setDepth(d.depth, d.dw, d.dh);
      state.ppDepthOnGpu = null;
    }
    if (packed && packed.spatial) tex = gpu.localSpatial(tex, w, h, packed, frame);
    out = gpu.texture(w, h, gl.RGBA8);
    gpu.present(tex, w, h, {
      matrix: cs.matrix,
      exposure: cs.baseExposure * Math.pow(2, cs.settings.ev),
      fringe: cs.settings.defringe,
      look: cs.look,
      veilAmount: cs.veil ? cs.veilAmount : 0,
      lens: cs.lens,
      lutAmount: state.lut ? cs.settings.lutAmount ?? 1 : 0,
      local: packed,
      lytro: cs.lytro,
      into: out,
      frame,
    });
    return tileGpu().pixels(out, w, h);
  } catch (e) {
    console.warn('L16 tile color on the graphics card failed; using the processor', e);
    state.tileFinishFailed = true;
    return null;
  } finally {
    if (out) gl.deleteTexture(out);
  }
}
// (the tile steps' module on the current card)
function tileGpu() {
  if (!state.tileGpu || state.tileGpu.gpu !== state.gpu) state.tileGpu = { gpu: state.gpu, steps: l16TileGpu(state.gpu) };
  return state.tileGpu.steps;
}

// Glow and flare for a Light L16 picture made in tiles: the effects' light made once from the whole picture (the quick picture, with the same viewpoint, focus and blur), so
// every tile gets its share of the whole's streaks, ghosts, fog and dirt (sized and placed on the whole picture, not on each tile). Null when no effect is on.
function wholeFxLight(top, { u, v, alpha, blur, bokeh }) {
  const fx = fxOptions(bokeh || {});
  if (!fx) return null;
  const plain = { ...(bokeh || {}) };
  for (const k of FX_KEYS) plain[k] = 0;
  // (on the graphics card where there is one: the picture with its depth of field, as the tiles are, and the light made from it as the live view makes it; else here)
  const gpu = state.gpu;
  if (gpu && !state.ppGpuFailed && !debugFlags().noProcessedGpu && !debugFlags().noGpuFxLight && top.depth) {
    try {
      const { width: w, height: h } = top;
      const tex = tileTexOnGpu(top, { u, v, alpha, blur, bokeh: plain, frame: null, light: null });
      const hw = Math.ceil(w / 2);
      const hh = Math.ceil(h / 2);
      const [r, g, b] = gpu.readChannels(gpu.bokehFxLight(tex, w, h, fx, 1), hw, hh, 3);
      const light = new Float32Array(3 * hw * hh);
      for (let i = 0; i < hw * hh; i++) {
        light[3 * i] = r[i];
        light[3 * i + 1] = g[i];
        light[3 * i + 2] = b[i];
      }
      return { light, hw, hh };
    } catch (e) {
      console.warn('The glow and flare light on the graphics card failed; making it here', e);
    }
  }
  return fxLight(top.render({ u, v, alpha, blur, bokeh: plain }), top.width, top.height, fx, 1);
}

// The final render of a Light L16 photo (core/l16render.js): the picture at `scale` times the camera's size (1 is 4160 x 3120), with the viewpoint, blur and color of the camera view.
async function l16Still({ id, job, scale = 1, u = 0, v = 0, alpha = 0, dof = 0, bokeh, color = null }) {
  state.jobs.superres = job;
  const l16 = state.lf.l16;
  const top = state.pp;
  const params = { u, v, alpha, aperture: 0, dof, bokeh, color };
  const blur = processedBlur(params);
  const sOut = 2 * scale;
  // what the viewpoint's shift and the blur reach, in output pixels
  const span = Math.max(Math.abs(top.lambdaRange[0]), Math.abs(top.lambdaRange[1])) * sOut;
  const fullSpan = (top.lambdaRange[1] - top.lambdaRange[0]) * sOut;
  const margin = Math.min(480, Math.ceil(span * Math.max(Math.abs(u), Math.abs(v)) + (blur > 0 ? blur * (bokeh && bokeh.size != null ? bokeh.size : 1) * 0.5 * fullSpan : 0) + 8));
  const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
  const light = wholeFxLight(top, { u, v, alpha, blur, bokeh });
  const res = await renderL16Final(l16, {
    scale,
    margin,
    depthLambda: top.depth,
    onProgress: progress,
    cancelled: () => state.jobs.superres !== job,
    renderTile: ({ data, width, height, lambda, window }) => {
      const tile = new ProcessedPicture({ kind: 'single', source: 'l16', images: [{ width, height, data }], depth: { width, height, lambda }, pitchRatio: { x: 1, y: 1 } });
      tile.lambdaRange = top.lambdaRange.map((x) => x * sOut);
      // (Local Adjustments' Depth effect, placed on the whole picture)
      if (top.depthEdit) tile.setDepthEdit(depthEditFor(state.depthEdits, window), top.depthEditKey);
      // (`window`: where the tile sits in the whole picture, for what is placed on the whole picture: the tilted plane of focus, the glow and flare; the blur on the
      // graphics card where there is one)
      const ctx = { focus: alpha, view: { u, v }, window };
      const cs = colorState(color);
      const opts = { u, v, alpha, blur, bokeh: bokeh || {}, frame: window, light };
      // (finished on the card where it can, as the live view; else its blur there and the rest here)
      const done = tilePixelsOnGpu(tile, opts, ctx, cs);
      if (done) return done;
      const rgb = tileOnGpu(tile, opts) || tile.render({ u, v, alpha, blur, bokeh: { ...(bokeh || {}), frame: window, fxLight: light } });
      return toPixels(rgb, width, height, ctx, cs);
    },
  });
  if (!res) return { cancelled: true };
  post({ id, type: 'result', width: res.width, height: res.height, pixels: res.pixels.buffer }, [res.pixels.buffer]);
  return undefined;
}


// A Light L16 photo with the viewpoint moved: what the nearer things uncover is taken from the other cameras' own pictures (they saw it from where they stand) instead of being the
// background stretched over it. The view is made again from the reference's picture and the depth by splatting, the holes it leaves are looked up in the other color cameras through
// the calibration (background depth, nearest camera to the viewpoint first), what none saw is filled from its farther neighbours, and the result goes through the same camera render as the
// picture (focus, blur, color). Returns the whole picture, opaque only where the live view shows an uncovered place (and a few pixels round it), or { none: true } with no such place.
async function l16Holes({ id, job, u = 0, v = 0, alpha = 0, dof = 0, bokeh, color = null }) {
  state.jobs.holes = job;
  const l16 = state.lf && state.lf.l16;
  const top = state.pp;
  if (!l16 || !top) return { none: true };
  const mask = top.holes(u, v);
  let count = 0;
  if (mask) for (let i = 0; i < mask.length; i++) count += mask[i];
  if (!mask || count < 50) return { none: true };
  const { wide, measured: depth, parsed, bytes, colorOptions: opts } = l16;
  const w = wide.width;
  const h = wide.height;
  const z = depthAtSize(depth.invZ, depth.width, depth.height, w, h);
  const focal = depth.K[0] / 2;
  const tx = 2 * RIG_RADIUS_MM * u;
  const ty = 2 * RIG_RADIUS_MM * v;
  const refCam = l16CameraModel(parsed.header, parsed.modules[depth.ref][0]);
  const colorIds = depth.modules.filter((m) => (parsed.modules[m][0].module.sensor_bayer_red_override || { x: 0 }).x >= 0);
  // (on the graphics card where there is one, gpu/l16holes.js: the same steps; the processor's below if it fails)
  let view = null;
  let gap = null;
  // (a real graphics card only: the splat is millions of small rectangles, far slower on a software renderer than the processor's)
  if (hardwareGpu() && !state.holesGpuFailed && !debugFlags().noGpuL16Holes) {
    try {
      const donors = colorIds
        .map((m) => {
          const frame = parsed.modules[m][0];
          const sd = frame.module.sensor_data_surface;
          const cam = l16CameraModel(parsed.header, frame);
          const rel = l16RelativePose(refCam, cam);
          // (the donor's centre relative to the reference, for the order: nearest the new viewpoint first)
          const c = [-(rel.R[0] * rel.T[0] + rel.R[3] * rel.T[1] + rel.R[6] * rel.T[2]), -(rel.R[1] * rel.T[0] + rel.R[4] * rel.T[1] + rel.R[7] * rel.T[2])];
          const start = frame.blockStart + sd.data_offset;
          if (sd.format !== 'RAW_PACKED_10BPP' || start + (sd.size.y - 1) * sd.row_stride + (sd.size.x / 4) * 5 > bytes.length) throw new Error('a donor frame is not packed 10 bit');
          return { cam, rel, dist: Math.hypot(c[0] - tx, c[1] - ty), packed: { bytes, start, stride: sd.row_stride }, size: sd.size, red: frame.module.sensor_bayer_red_override || { x: 0, y: 0 }, mono: false, opts };
        })
        .sort((a, b) => a.dist - b.dist);
      const r = l16HolesGpu(state.gpu)({ rgb: wide.rgb, z, w, h, focal, tx, ty, pivotZ: l16.pivotZ, K: depth.K, S: 2, donors });
      view = { rgb: r.rgb, z: r.z };
      gap = r.gap;
    } catch (e) {
      console.warn('L16 hole filling on the graphics card failed; filling here', e);
      state.holesGpuFailed = true;
    }
  }
  if (!view) {
    view = synthesize({ rgb: wide.rgb, width: w, height: h, z }, focal, tx, ty, l16.pivotZ);
    if (state.jobs.holes !== job) return { cancelled: true };
    const donors = colorIds.map((m) => {
      const cam = l16CameraModel(parsed.header, parsed.modules[m][0]);
      return { id: m, cam, rel: l16RelativePose(refCam, cam), color: superpixelColor(bytes, parsed.modules[m][0], opts) };
    });
    await tick();
    if (state.jobs.holes !== job) return { cancelled: true };
    // (where the splatted view itself has a gap: the places that are both a gap here and uncovered in the live view are the ones replaced)
    gap = Uint8Array.from(view.hole);
    fillFromDonors(view, { rgb: wide.rgb, width: w, height: h, z, K: depth.K, scale: 2 }, donors, tx, ty, backgroundDepth(view.z, view.hole, w, h));
    fillFromBackground(view, w, h);
  }
  if (state.jobs.holes !== job) return { cancelled: true };
  // (the holes are filled from the other cameras' own pictures: what is left there of a long exposure's warm pixels and colored spots goes too)
  if (l16.colorOptions.hot !== false && isLongExposure(parsed.modules[depth.ref][0])) removeMergedSpecks(view.rgb, w, h, 1);
  const data = encodePicture(view.rgb, w, h, l16.gain, l16.colorMatrix);
  const lambda = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    lambda[i] = Number.isFinite(view.z[i]) ? l16.k * (1 / view.z[i] - l16.inv0) : 0;
  }
  const blur = processedBlur({ u: 0, v: 0, alpha, aperture: 0, dof, bokeh, color });
  const tile = new ProcessedPicture({ kind: 'single', source: 'l16', images: [{ width: w, height: h, data }], depth: { width: w, height: h, lambda }, pitchRatio: { x: 1, y: 1 } });
  tile.lambdaRange = top.lambdaRange;
  if (top.depthEdit) tile.setDepthEdit(depthEditFor(state.depthEdits, null), top.depthEditKey);
  const ctx = { focus: alpha, view: { u: 0, v: 0 } };
  const cs = colorState(color);
  const tileOpts = { u: 0, v: 0, alpha, blur, bokeh: bokeh || {} };
  const pixels = tilePixelsOnGpu(tile, tileOpts, ctx, cs) || toPixels(tileOnGpu(tile, tileOpts) || tile.render(tileOpts), w, h, ctx, cs);
  // opaque on the uncovered places (and a pixel round them)
  const near = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x] || !gap[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) near[yy * w + xx] = 1;
        }
      }
    }
  }
  for (let i = 0; i < w * h; i++) pixels[4 * i + 3] = near[i] ? 255 : 0;
  if (state.jobs.holes !== job) return { cancelled: true };
  post({ id, type: 'result', width: w, height: h, pixels: pixels.buffer }, [pixels.buffer]);
  return undefined;
}

// A Light L16 photo zoomed in: only the part of the picture on the screen, made at the zoom's resolution (output pixels per pixel of the quick picture: zs) from the half size merge with
// the longer lens cameras' detail added through the depth (core/l16render.js), with the viewpoint, blur and color of the camera view. `window` is in picture pixels (the quick picture's).
async function l16Detail({ id, job, gx0, gy0, gw, gh, zs, u = 0, v = 0, alpha = 0, dof = 0, bokeh, color = null }) {
  state.jobs.detail = job;
  const l16 = state.lf && state.lf.l16;
  const top = state.pp;
  if (!l16 || !top) return { none: true };
  const params = { u, v, alpha, aperture: 0, dof, bokeh, color };
  const blur = processedBlur(params);
  const scale = zs / 2;
  const span = Math.max(Math.abs(top.lambdaRange[0]), Math.abs(top.lambdaRange[1])) * zs;
  const fullSpan = (top.lambdaRange[1] - top.lambdaRange[0]) * zs;
  const margin = Math.min(480, Math.ceil(span * Math.max(Math.abs(u), Math.abs(v)) + (blur > 0 ? blur * (bokeh && bokeh.size != null ? bokeh.size : 1) * 0.5 * fullSpan : 0) + 8));
  const light = wholeFxLight(top, { u, v, alpha, blur, bokeh });
  const res = await renderL16Final(l16, {
    scale,
    margin,
    depthLambda: top.depth,
    wide: l16.wide,
    grid: 2,
    window: { x: Math.round(gx0 * zs), y: Math.round(gy0 * zs), w: Math.max(1, Math.round(gw * zs)), h: Math.max(1, Math.round(gh * zs)) },
    tile: 384,
    onProgress: (stage, p) => post({ id, type: 'progress', stage, progress: p }),
    // (each tile shows as soon as it is made)
    onTile: (t) => post({ id, type: 'frame', tile: true, x: t.x, y: t.y, width: t.width, height: t.height, pixels: t.pixels.buffer }, [t.pixels.buffer]),
    cancelled: () => state.jobs.detail !== job,
    renderTile: ({ data, width, height, lambda, window }) => {
      const tile = new ProcessedPicture({ kind: 'single', source: 'l16', images: [{ width, height, data }], depth: { width, height, lambda }, pitchRatio: { x: 1, y: 1 } });
      tile.lambdaRange = top.lambdaRange.map((x) => x * zs);
      // (Local Adjustments' Depth effect, placed on the whole picture)
      if (top.depthEdit) tile.setDepthEdit(depthEditFor(state.depthEdits, window), top.depthEditKey);
      // (`window`: where the tile sits in the whole picture, for what is placed on the whole picture: the tilted plane of focus, the glow and flare; the blur on the
      // graphics card where there is one)
      const ctx = { focus: alpha, view: { u, v }, window };
      const cs = colorState(color);
      const opts = { u, v, alpha, blur, bokeh: bokeh || {}, frame: window, light };
      // (finished on the card where it can, as the live view; else its blur there and the rest here)
      const done = tilePixelsOnGpu(tile, opts, ctx, cs);
      if (done) return done;
      const rgb = tileOnGpu(tile, opts) || tile.render({ u, v, alpha, blur, bokeh: { ...(bokeh || {}), frame: window, fxLight: light } });
      return toPixels(rgb, width, height, ctx, cs);
    },
  });
  if (!res) return { cancelled: true };
  post({ id, type: 'result', width: res.width, height: res.height, pixels: res.pixels.buffer }, [res.pixels.buffer]);
  return undefined;
}

async function superRes({ id, job, alpha = 0, scale, u = 0, v = 0, aperture = 0, dof = 0, bokeh, passes = 0, masks = null, color = null, quiet = false, label = tr('rendering_from_the_full_sensor'), sharpen = null }) {
  // (the sharpening model, before the blur: presentGpu; on the background sharp picture, `quiet`, only when it is made at the render size, Quality > Size)
  const sharp = quiet && Math.abs(scale - state.settings.detail) > 1e-6 ? null : sharpenSettings(sharpen);
  // a Light L16 photo: the final render, in tiles, with the telephoto cameras' detail
  if (state.lf && state.lf.l16) return l16Still({ id, job, scale, u, v, alpha, dof, bokeh, color });
  // (a full sensor render keeps to the views the sensor recorded: a viewpoint past the lens edge is taken at the edge)
  const split = splitView(u, v);
  if (split) ({ u, v } = split);
  requireRaw();
  // Setting lytroEngine (on unless set to false): the all in focus picture the way Lytro's engine builds it (lytroEdof), for photos that carry its ray table and white image (raw camera files).
  // (it has no depth of field of its own: a blur is drawn on it below)
  if (engineBase(aperture, dof, u, v) === 'plain') return lytroEdof({ id, job, scale, color, masks, quiet });
  // With a blur (the depth based one, aperture 0) on a graphics card: the same engine picture, with the blur drawn on it (not for a moved viewpoint, which the engine picture has none of).
  // (Setting engineBlur, on unless set to false.)
  // (the background sharp preview does not start the depth measurement or work on after a card step fell back to the processor: the general picture below does, as before)
  if (engineBase(aperture, dof, u, v) === 'blur' && !(quiet && (!state.depth || (state.cpuFallbacks && state.cpuFallbacks.size)))) {
    try {
      return await lytroEdof({ id, job, scale, color, masks, quiet, blur: { alpha, dof, bokeh: bokeh || {} } });
    } catch (err) {
      // the blur on the engine's picture failed (a card step): the general picture below follows
      console.warn('The blur on the engine picture failed; using the general picture', err);
      state.jobs.superres = job;
    }
  }
  state.jobs.superres = job;
  const { lf, dev, sampler } = state;
  const samplerJob = makeJobGuard(() => state.sampler);
  if (!checkRenderMemory(sampler, scale, { cpu: !state.gpu, quiet })) return { cancelled: true };
  const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
  if (!state.vignetting) {
    progress(tr('measuring_lens_vignetting'), 0);
    state.vignetting = estimateVignetting(lf.raw, lf.cam, dev, lf.grid);
  }
  if (!(await ensureDepth(id)) || samplerJob.stale()) return { cancelled: true };
  const allInFocus = aperture <= 0;
  // The depth is a little off from where this photo's rays meet (Lytro's by
  // an amount that differs from photo to photo): find by how much, once per
  // photo, and move the depth map by it.
  if (state.focusOffset === undefined && state.depthCacheIn && state.depthCacheIn.key === depthCacheKey() && Number.isFinite(state.depthCacheIn.focusOffset)) {
    state.focusOffset = state.depthCacheIn.focusOffset;
    applyDepthSmoothing();
  }
  if (allInFocus && state.depth && state.focusOffset === undefined) {
    progress(tr('finding_the_focus'), 0);
    const probeBase = await allInFocusBase(id, u, v);
    // Another photo was opened (or the grid changed) while the base was built: its focus offset and cache are not this picture's to set.
    if (samplerJob.stale()) return { cancelled: true };
    const probe = estimateFocusOffset(lf.raw, lf.cam, dev, sampler, {
      base: probeBase, baseW: sampler.outW, baseH: sampler.outH, depth: state.depth.alpha,
      vignetting: state.vignetting, lensOffsets: state.lensOffsets, lambdaToAlpha: LAMBDA_TO_ALPHA, rayWarp: activeRayWarp(),
      gpuSplat: state.gpu ? (params) => state.gpu.splat(params) : undefined,
    });
    setHook('focusMetrics', probe.metrics);
    state.focusOffset = probe.focusOffset;
    setHook('focusOffset', state.focusOffset);
    postDepthCache();
    if (hook('probeOnly')) return { cancelled: true };
    applyDepthSmoothing();
  }
  // Each lens's center is measured once per photo from an all-in-focus
  // render (core/superres.js LENS_CAL), then used by every render.
  if (!state.lensOffsets && !allInFocus) {
    progress(tr('measuring_lens_centers'), 0);
    await renderFullSensor({ alpha: 0, allInFocus: true, u: 0, v: 0, scale, passes: 0, base: await allInFocusBase(id, 0, 0) }, () => {});
    if (state.jobs.superres !== job || samplerJob.stale()) return { cancelled: true };
  }
  // The same picture was made just before (only color settings changed since): its color pass again, from the kept picture.
  const stillCtx = { focus: alpha, ref: aperture > 0 ? alpha : 0, open: aperture > 0, overrides: masks, view: viewOf(u, v) };
  let keepStill = null;
  let baseKey = null;
  let diskHash = null;
  // (the background sharp picture, `quiet`, keeps only the all in focus picture: a later focus or blur change then only puts the blur and the color pass on it again)
  if (state.gpu && !color && quiet && allInFocus) baseKey = superResBaseKey(scale, passes, u, v, colorState(color));
  if (state.gpu && !color && !quiet) {
    const csKept = colorState(color);
    const lensKey = csKept.lens ? [csKept.lens.k || 0, csKept.lens.k2 || 0, csKept.lens.edge || 0, csKept.lens.zoom || 1] : null;
    const packedKept = packedMasks(stillCtx);
    const { W: keptW, H: keptH } = superResParams(sampler, { scale });
    const keyParts = ['sr', scale, passes, alpha, u, v, aperture, dof, bokeh || null, state.detail, state.localTone, packedKept && packedKept.spatial ? packedKept : null, state.spotsKey, lensKey, ...(sharp ? [sharpenKey(sharp)] : [])];
    keepStill = stillKey(keyParts);
    // What the all in focus picture depends on: not the focus, the blur or the effects (only for the depth-based blur, aperture 0).
    if (allInFocus) {
      baseKey = superResBaseKey(scale, passes, u, v, csKept);
    }
    if (state.keptStill && state.keptStill.key === keepStill && state.keptStill.w === keptW && state.keptStill.h === keptH) {
      progress(keptLabel(), 1);
      finishGpu(state.keptStill.tex, keptW, keptH, packedKept, { id, type: 'result', kept: true, ...(sharp ? { sharpened: true } : {}) }, csKept, true, stillCtx, undefined);
      return undefined;
    }
    // Or kept next to the photo by an earlier session (desktop app).
    if (state.stillStore && state.lf.photoId) {
      diskHash = keptHashFor(keyParts);
      progress(label, 0);
      const disk = await loadKeptPicture(diskHash, keptW, keptH);
      if (state.jobs.superres !== job) return { cancelled: true };
      if (disk) {
        state.keptStill = { key: keepStill, tex: state.gpu.keep(state.gpu.uploadRGB(disk, keptW, keptH, { full: bits16Ids.has(id) }), keptW, keptH, 'still'), w: keptW, h: keptH };
        progress(keptLabel(), 1);
        finishGpu(state.keptStill.tex, keptW, keptH, packedKept, { id, type: 'result', kept: true, ...(sharp ? { sharpened: true } : {}) }, csKept, true, stillCtx, undefined);
        return undefined;
      }
    }
  }
  // The all in focus picture was made just before (only the focus, the blur or a color changed): the blur and the color pass again from it, without rendering the depth
  // views, focusing every depth and splatting every ray once more.
  if (baseKept(state.keptBase, baseKey)) {
    const { tex: baseTex, w: baseW, h: baseH } = state.keptBase;
    progress(keptLabel(), 0.5);
    await presentGpu(id, baseTex, baseW, baseH, { alpha, dof, bokeh, color, pxPerUnit: 14 * scale, masks: stillCtx, keepStill, distortionCorrected: true, sharpen: sharp }, { id, type: 'result', get kept() { return !!(keepStill && state.keptStill && state.keptStill.key === keepStill); } });
    return undefined;
  }
  const opts = apertureOptions({ u, v, aperture });
  // A refocused (not all in focus) base stays on the graphics card when the full render runs there.
  const baseOnGpu = !allInFocus && state.gpu && state.gpu.views && state.gpu.floatBlend;
  if (baseOnGpu) state.gpu.refocusTo(alpha, opts);
  const base = allInFocus ? await allInFocusBase(id, u, v) : baseOnGpu ? null : refocusRGB(alpha, opts);
  if (state.gpu) {
    // The whole render on the GPU: the picture stays there for the color pass.
    progress(label, 0);
    const params = superResParams(sampler, { scale, apertureSigma: allInFocus ? Infinity : opts.sigma });
    const cs = colorState(color);
    const tex = state.gpu.superRes({
      ...params, alpha, allInFocus, u0: u, v0: v, apertureSigma: allInFocus ? Infinity : opts.sigma,
      vignetting: state.vignetting, base, baseFromView: baseOnGpu, baseW: sampler.outW, baseH: sampler.outH, depth: state.depth.alpha, passes,
      lensOffsets: state.lensOffsets, calibrate: true, lens: cs.lens, rayWarp: activeRayWarp(),
    });
    if (tex) {
      state.lensOffsets = state.gpu.lensOffsets;
      noteLensOffsets();
      if (state.jobs.superres !== job) return { cancelled: true };
      // (keyed after the render: it measures the lens centers on the first one, which the key covers)
      if (baseKey) state.keptBase = { key: superResBaseKey(scale, passes, u, v, cs), tex: state.gpu.keep(tex, params.W, params.H, 'stillbase'), w: params.W, h: params.H };
      await presentGpu(id, tex, params.W, params.H, { alpha, dof, bokeh, color, pxPerUnit: 14 * scale, masks: stillCtx, keepStill, distortionCorrected: true, sharpen: sharp }, { id, type: 'result', get kept() { return !!(keepStill && state.keptStill && state.keptStill.key === keepStill); } });
      // The picture before its color pass, saved next to the photo (the page keeps the last two).
      if (diskHash && state.keptStill && state.keptStill.key === keepStill) {
        const { tex: kept, w: keptW, h: keptH } = state.keptStill;
        const [r, g, b] = state.gpu.readChannels(kept, keptW, keptH, 3);
        const rgb = new Float32Array(keptW * keptH * 3);
        for (let i = 0; i < keptW * keptH; i++) {
          rgb[3 * i] = r[i];
          rgb[3 * i + 1] = g[i];
          rgb[3 * i + 2] = b[i];
        }
        postKeptPicture(diskHash, keptW, keptH, rgb);
      }
      return undefined;
    }
  }
  // The lens distortion is corrected as the rays are combined.
  const cs = colorState(color);
  const sr = await renderFullSensor({ alpha, allInFocus, u, v, scale, passes, base, sigma: allInFocus ? Infinity : opts.sigma, lens: cs.lens }, (p) => progress(label, p));
  if (state.jobs.superres !== job) return { cancelled: true };
  if (state.gpu) {
    const tex = state.gpu.uploadRGB(sr.rgb, sr.width, sr.height, { full: bits16Ids.has(id) });
    await presentGpu(id, tex, sr.width, sr.height, { alpha, dof, bokeh, color, pxPerUnit: 14 * scale, masks: { focus: alpha, ref: aperture > 0 ? alpha : 0, open: aperture > 0, overrides: masks, view: viewOf(u, v) }, distortionCorrected: sr.distortionCorrected, sharpen: sharp }, { id, type: 'result' });
    return undefined;
  }
  const notes = {};
  const srBase = sharp ? await sharpenedRgb(id, sr.rgb, sr.width, sr.height, sharp, notes) : sr.rgb;
  if (dof > 0) progress(tr('applying_depth_of_field'), 1);
  const rgb = await withDepthOfField(id, srBase, sr.width, sr.height, alpha, dof, scale / state.settings.detail, bokeh, sr.distortionCorrected);
  const pixels = toPixels(rgb, sr.width, sr.height, { focus: alpha, ref: aperture > 0 ? alpha : 0, open: aperture > 0, overrides: masks, view: viewOf(u, v) }, cs, sr.distortionCorrected);
  post({ id, type: 'result', width: sr.width, height: sr.height, pixels: pixels.buffer, ...notes }, [pixels.buffer]);
  return undefined;
}

// Lytro Desktop's all in focus picture (core/lytroedof.js): the rays
// splatted with a depth each, holes filled, and the depth aware filter bank of
// the photo applied.
// The engine's rays sit about (-0.25, -0.4) sensor px from the metadata lattice (fit on tnt renders at a wrong constant depth, whose lattice moire is very sensitive to the
// lens centres: b4-1 (-0.2, -0.4), b4-3 (-0.3, -0.4), b4-2 better by the same shift).
const ENGINE_LATTICE = [-0.25, -0.4];
function probeGrid(g, dbg) {
  if (dbg.printGrid) console.error('GRID', JSON.stringify(g));
  return { ...g, ox: g.ox + ENGINE_LATTICE[0], oy: g.oy + ENGINE_LATTICE[1] };
}
// The engine's window is the full nominal hexagon (0.9025 on b4-1); with the engine's lattice offset, narrowing ours to 0.665 of it still scores best on all three photos (aperture 0.6 on b4-1: fitted 2.51 against
// 2.57 at 0.5 and 2.70 at 0.9025; b4-3 2.20 / 2.20 / 2.24; b4-2 3.27 / 3.36 / 3.43), so some error that grows toward the window's edge remains in our rays.
const ENGINE_APERTURE_FRACTION = 0.665;
// With the engine's exact geometry, depth placement and highlight handling (BlendIlluminantSharpenGain) the engine's own window is the best one: against Lytro Desktop's pre-adjust pictures
// (13 photos) the mean difference is 1.13 at the full nominal window, 1.22 at 0.9 and 1.33 at 0.8 without BlendIlluminantSharpenGain.
const EXACT_APERTURE_FRACTION = 1;
// Our own measured depth is less exact than the engine's (b4-1 with the app's combined depth, fitted mean difference against tnt: 2.35 at 0.5, 2.28 at 0.65, 2.32 at 0.8; with the classic depth alone 3.34 at 0.8, 2.78 at 0.5), so the window stays narrower there.
const EXACT_APERTURE_FRACTION_OWN = 0.8;
// The engine's lens lattice (HexDiskArrayModel) in pixel indices: its coordinates are pixel edges (a pixel's centre is x + 0.5), the app's are pixel centres.
function engineLatticeIdx(lf) {
  const g = engineGrid(lf.metadata, lf.cam.width, lf.cam.height);
  return { ...g, ox: g.ox - 0.5, oy: g.oy - 0.5 };
}
// Where Lytro's depth map sits in our picture, for the engine's own picture (userdepth.js DEPTH_MAP_PLACE, texels of the depth map about its center). The engine's depth
// map spans its picture, which is 1.6 % tighter than ours, so away from the center our nominal placement was off by up to 4 lenses (fit on the engine's binary depth oracle:
// fence wire edge region 18.6 -> 6.4 on the binary oracle; on b4-1e the three edge blocks 8.4 7.7 7.6 -> 6.3 7.6 5.7, whole picture 3.25 -> 3.18; the fit is coordinate descent on those blocks, halo and whole; b4-2 and b4-3 do not move).
const ENGINE_PLACE = { kx: 0.995, ky: 1.015, dx: -2, dy: -1.5 };
// texels (5 per lens) the near side of a depth step grows by in the x5 map (core/userdepth.js dilateNearest)
const D5_GROW = 4;
const D5_LEVEL = false;

// `quiet`: the background sharp preview of the live view (main.js runSharp). It must not hold up what the user does next, so it never starts
// the depth measurement (the worker is busy until that ends) and stays away once a graphics card step has fallen back to the CPU (that is slow).
async function lytroEdof({ id, job, scale = 3, color = null, masks = null, quiet = false, blur = null, sharpen = null }) {
  // (the sharpening model, before the blur; on the background sharp picture, `quiet`, only when it is made at the render size, Quality > Size)
  const sharp = quiet && Math.abs(scale - state.settings.detail) > 1e-6 ? null : sharpenSettings(sharpen);
  requireRaw();
  if (quiet && (!state.depth || (state.cpuFallbacks && state.cpuFallbacks.size))) return { cancelled: true };
  state.jobs.superres = job;
  const { lf, dev, sampler } = state;
  const samplerJob = makeJobGuard(() => state.sampler);
  const lfJob = makeJobGuard(() => state.lf);
  // (the engine's picture is combined on the processor whatever the card does, so its memory counts too)
  if (!checkRenderMemory(sampler, scale, { cpu: true, quiet })) return { cancelled: true };
  const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
  if (!state.vignetting) {
    progress(tr('measuring_lens_vignetting'), 0);
    state.vignetting = estimateVignetting(lf.raw, lf.cam, dev, lf.grid);
  }
  if (!(await ensureDepth(id)) || samplerJob.stale()) return { cancelled: true };
  const { W, H } = superResParams(sampler, { scale });
  const cs = colorState(color);
  const dbg = debugFlags();
  // With a blur: the picture is blurred on the graphics card (its memory counts too), and the engine picture kept there, so a later focus or blur change only draws the blur again.
  if (blur && !checkRenderMemory(sampler, scale, { cpu: false, quiet })) return { cancelled: true };
  const blurBaseKey = blur ? stillKey(['srbase-engine', scale, state.detail, state.localTone, cs.lens ? [cs.lens.k || 0, cs.lens.k2 || 0, cs.lens.edge || 0, cs.lens.zoom || 1] : null]) : null;
  const blurCtx = blur ? { focus: blur.alpha, ref: 0, open: false, overrides: masks, view: viewOf(0, 0) } : null;
  const presentBlur = (tex, w, h) => presentGpu(id, tex, w, h, { alpha: blur.alpha, dof: blur.dof, bokeh: blur.bokeh, color, pxPerUnit: 14 * scale, masks: blurCtx, distortionCorrected: true, sharpen: sharp }, { id, type: 'result' });
  if (blur && baseKept(state.keptBase, blurBaseKey)) {
    const { tex: baseTex, w: baseW, h: baseH } = state.keptBase;
    progress(keptLabel(), 0.5);
    await presentBlur(baseTex, baseW, baseH);
    return undefined;
  }
  // The same picture was made just before (only color settings changed since; the sharpening and noise reduction and the local adjustments are part of the color pass here):
  // its rays are not combined again.
  const keepKey = !color && (!quiet || blur) ? stillKey(['edof', scale], ['details']) : null;
  const reuse = !!keepKey && !!state.keptEdof && state.keptEdof.key === keepKey && state.keptEdof.W === W && state.keptEdof.H === H
    && !dbg.dumpField && !dbg.cmpDepth && !hook('depthOverride') && !hook('depthFinal') && !hook('depthOnly') && !hook('edofLinear');
  // Or kept next to the photo by an earlier session (desktop app).
  const diskHash = keepKey && !reuse && state.stillStore && state.lf.photoId && !dbg.dumpField && !dbg.cmpDepth ? keptHashFor(['edof', scale], ['details']) : null;
  let disk = null;
  if (diskHash) {
    progress(tr('looking_for_the_kept_picture'), 0);
    disk = await loadKeptPicture(diskHash, W, H);
    if (state.jobs.superres !== job) return { cancelled: true };
  }
  let out;
  if (reuse || disk) {
    out = reuse ? state.keptEdof.out : disk;
    if (disk) state.keptEdof = { key: keepKey, out: disk, W, H };
    progress(tr('splatting_the_rays'), 1);
  } else {
    if (dbg.dumpField && lf.rayWarpBytes) {
      const rw = parseRayWarp(lf.rayWarpBytes, lf.cam.width, lf.cam.height, { tilt: false, chief: true });
      const out = new Float64Array(4);
      const rows = [];
      for (let j = 0; j <= 6; j++) {
        const row = [];
        for (let i = 0; i <= 6; i++) {
          const cell = rw.lens(-0.49 + (0.98 * i) / 6, -0.49 + (0.98 * j) / 6);
          rw.fromLens(cell, 0, 0, out);
          row.push([+(out[0] * lf.cam.width / lf.grid.rowStep).toFixed(2), +(out[1] * lf.cam.height / lf.grid.rowStep).toFixed(2)]);
        }
        rows.push(row);
      }
      console.log('RAYFIELD', JSON.stringify(rows));
    }
    if (hook('depthOverride')) state.depth = { ...state.depth, alpha: hook('depthOverride') };
    if (hook('depthFinal')) hook('depthFinal')(state.depth.alpha, state.sampler.outW, state.sampler.outH);
    if (hook('depthOnly')) return { cancelled: true };
    // The engine reads its depth map upscaled 5 times with edge preserving weights (DmResampler); only where its own depth map is what the picture uses.
    // Lytro's depth maps seen through the engine's rays sit about 1 lambda off the plain rays (b4-1e -0.9, b4-3 -1.1 from the app's ray table estimate; the estimate is -4.5 on b4-2, where a constant
    // -1 scores as well as none: MAE against the engine's own picture 5.1 vs 5.3 with the estimate, 35.8 when the x5 map did not move with it).
    const exactGeo = !dbg.noExact && !!lf.geometryBytes && !!lf.rayWarpBytes && !!lf.metadata;
    // With the engine's exact geometry its depth map needs no fitted placement: it is read where the ray falls on the sensor.
    const engineMap = state.depthRaw && state.depthRaw.engineMap ? state.depthRaw.engineMap : state.userDepth && state.depthRaw && state.depthRaw.fromLytro && state.settings.lytroDepth !== false ? state.userDepth : null;
    const exactDepth = exactGeo && !!engineMap && !dbg.noExactDepth;
    const exactKey = `${state.sampler.outW}x${state.sampler.outH}:${gridTag() || ''}`;
    if (exactDepth && (!state.depthExact || state.depthExact.src !== engineMap || state.depthExact.key !== exactKey)) {
      state.depthExact = { src: engineMap, key: exactKey, ...engineDepthInFrame(engineMap, state.sampler, state.lf.cam, 5, dbg.dmSimilar ?? 0.8, dbg.dmLevel ?? D5_LEVEL, !dbg.noDmExact) };
    }
    const place = ENGINE_PLACE;
    const placeKey = JSON.stringify(place);
    // A depth measured here is in the frame of the plain views: the engine's rays start where the ray table puts them (up to +-32 lens pixels at the picture corners on b4-1),
    // so the depth is read through the table's origin field (b4-1e edge blocks 10.7 8.6 8.3 -> 6.6 7.8 5.9, whole 3.35 -> 3.07; b4-2 5.36 -> 5.33, b4-3 unchanged).
    // Views rendered through the geometry and ray tables (prepareEngineViews) give a depth that is already in the engine's frame.
    const viewsEngine = !!state.engineViews && !state.depthRaw?.fromLytro;
    const ownField = !state.pp && !viewsEngine && state.depthPlain && state.lf.rayWarpBytes ? 1 : 0;
    if (ownField && (!state.depthOwnF || state.depthOwnF.sign !== ownField || state.depthOwnF.exact !== exactGeo || state.depthOwnF.src !== state.depthPlain)) {
      state.depthOwnF = { sign: ownField, exact: exactGeo, src: state.depthPlain, plain: fieldPlacedGrid(state.depthPlain, state.sampler.outW, state.sampler.outH, ownField, exactGeo) };
    }
    // A depth measured here sits this far (lambda) from the engine's rays: the ray table's own estimate of Lytro's lambda offset less the 1 lambda most photos carry (b4-2: 3.5 of the 5 that
    // gave the sharpest picture; b4-1e and b4-3 about 0).
    const ownShift = !state.pp && !viewsEngine && state.depthPlain ? Math.max(0, -activeRayWarpForShift() / LAMBDA_TO_ALPHA - 1) * LAMBDA_TO_ALPHA : 0;
    if (dbg.cmpDepth && state.userDepth) {
      // debug: our depth against the engine's in the picture's frame (alpha -> lambda): mean difference, spread, and the fit ours = a * engine + b
      const eng = engineDepthInFrame(state.userDepth, state.sampler, state.lf.cam, 5).plain;
      const n = eng.length;
      let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, m = 0;
      for (let i = 0; i < n; i++) {
        const a = eng[i] / LAMBDA_TO_ALPHA;
        const b = (ownField ? state.depthOwnF.plain[i] : state.depthPlain[i]) / LAMBDA_TO_ALPHA;
        sx += a; sy += b; sxx += a * a; sxy += a * b; syy += b * b; m++;
      }
      const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx);
      const icpt = (sy - slope * sx) / m;
      const corr = (m * sxy - sx * sy) / Math.sqrt((m * sxx - sx * sx) * (m * syy - sy * sy));
      if (hook('cmpDump')) hook('cmpDump')(eng, ownField ? state.depthOwnF.plain : state.depthPlain, state.sampler.outW, state.sampler.outH);
      console.error('CMPDEPTH', JSON.stringify({ meanEng: sx / m, meanOurs: sy / m, slope, icpt, corr }));
    }
    if (dbg.printGrid) console.error('DEPTHPATH', JSON.stringify({ exactDepth, ownField, hasOffsets: !!state.exactOffsets, fromLytro: !!(state.depthRaw && state.depthRaw.fromLytro), pp: !!state.pp, userDepth: !!state.userDepth }));
    const depthUsed = exactDepth ? Float32Array.from(state.depthExact.plain) : ownField ? mapF32(state.depthOwnF.plain, (x, i) => x + ownShift + (state.depth.alpha[i] - state.depthPlain[i])) : ownShift ? mapF32(state.depthPlain, (x) => x + ownShift) : state.depth.alpha;
    state.usmMap = null;
    state.usmDepth = state.pp ? null : { lambda: mapF32(depthUsed, (a) => a / LAMBDA_TO_ALPHA), w: state.sampler.outW, h: state.sampler.outH };
    let depth5 = null;
    if (state.userDepth && state.settings.lytroDepth !== false && !dbg.noDm5) {
      const key = `${state.sampler.outW}x${state.sampler.outH}:${placeKey}`;
      if (!state.depth5 || state.depth5.key !== key || state.depth5.src !== state.userDepth) {
        state.depth5 = { key, src: state.userDepth, map: withPlace(place, () => userDepthAlphaUpscaled(state.userDepth, state.sampler, state.lf.cam, 0, lensWarp(state.lens, state.sampler.outW, state.sampler.outH), 5, dbg.dmSimilar ?? 0.8, dbg.dmLevel ?? D5_LEVEL)) };
      }
      depth5 = state.depth5.map;
      const grow = dbg.d5Grow ?? D5_GROW;
      if (grow) {
        if (state.depth5.grown?.r !== grow || state.depth5.grown.round !== !!dbg.d5Round) state.depth5.grown = { r: grow, round: !!dbg.d5Round, map: dilateNearest(state.depth5.map, grow, !!dbg.d5Round) };
        depth5 = state.depth5.grown.map;
      }
    }
    if (exactDepth) depth5 = state.depthExact.up;
    progress(tr('splatting_the_rays'), 0);
    if (state.modulation === undefined) {
      const loaded = lf.readModulation ? await loadModulation(lf) : null;
      // Another photo was opened while the frame was read: it is not this photo's modulation to keep.
      if (lfJob.stale()) return { cancelled: true };
      state.modulation = loaded;
    }
    const sp = lytroSplat({
      depth5,
      modulation: dbg.noModulation ? null : state.modulation,
      geoTable: lf.geometryBytes ? parseGeometryTable(lf.geometryBytes) : null,
      lensShift: exactGeo ? await lensShiftForPhoto(id) : null,
      raw: lf.raw, cam: lf.cam, dev, grid: exactGeo ? engineLatticeIdx(lf) : probeGrid(lf.grid, dbg), sampleGrid: { ...lf.grid, ox: 0, oy: 0, rotation: 0 }, sampler, vignetting: state.vignetting, depth: depthUsed, scale, lens: cs.lens, W, H,
      // As the engine loads the table: the chief ray angle is removed and the spatial scale applied, but not the focus plane offset (cfg 0x26c0 is off), so the table keeps its defocus term and the engine depth maps apply as they are.
      rayWarp: dbg.noTable || !lf.rayWarpBytes ? null : (state.rayWarpEdof ||= parseRayWarp(lf.rayWarpBytes, lf.cam.width, lf.cam.height, { tilt: false, chief: true })),
      onProgress: (p) => progress(tr('splatting_the_rays'), p),
    }, {
      ...LYTRO_SPLAT,
      exact: exactGeo,
      bisg: exactGeo && !dbg.noBisg,
      aperture: engineAperture(lf.cam, exactGeo ? (exactDepth ? EXACT_APERTURE_FRACTION : EXACT_APERTURE_FRACTION_OWN) : ENGINE_APERTURE_FRACTION),
      // The sensor side (corrected plane, demosaic, luma boost, ray splat) on the GPU when there is one; the CPU does it otherwise.
      gpu: state.gpu && !dbg.noGpuEngine ? (input) => {
        try {
          const acc = lytroSplatGpu(state.gpu, input, (p) => progress(tr('splatting_the_rays'), p));
          if (acc) state.lytroGpu = true;
          return acc;
        } catch (e) {
          gpuFellBack(tr('rendering_the_sensor_rays'), e);
          return null;
        }
      } : null,
    });
    if (state.jobs.superres !== job) return { cancelled: true };
    progress(tr('filling_holes'), 0);
    const filled = dbg.noFill ? null : fillHoles(sp.acc, W, H);
    const img = new Float32Array(W * H * 3);
    for (let p = 0; p < W * H; p++) {
      if (filled) {
        img[3 * p] = filled[4 * p];
        img[3 * p + 1] = filled[4 * p + 1];
        img[3 * p + 2] = filled[4 * p + 2];
      } else {
        const a = sp.acc[4 * p + 3] || 1;
        img[3 * p] = sp.acc[4 * p] / a;
        img[3 * p + 1] = sp.acc[4 * p + 1] / a;
        img[3 * p + 2] = sp.acc[4 * p + 2] / a;
      }
    }
    out = img;
    // The engine's JointAdaptiveFilter (method 10) runs the photo's own reconstruction kernel PNG; the designed filters are only its fallback for photos without one.
    if (!dbg.noBank && !lf.reconFilter) {
      progress(tr('reconstructing_with_the_filter_bank'), 0);
      let lo = Infinity;
      let hi = -Infinity;
      for (let p = 0; p < W * H; p++) {
        const z = sp.zMap[p];
        if (z < lo) lo = z;
        if (z > hi) hi = z;
      }
      // the standardized lightfield: 14 px disks
      const imgW = (lf.cam.width * 14) / lf.grid.pitch;
      const imgH = (lf.cam.height * 14) / lf.grid.pitch;
      const bank = buildEngineBank(W, H, imgW, imgH, lo, hi);
      const r = applyBank(img, sp.zMap, W, H, bank);
      out = r.rgb;
      for (let p = 0; p < W * H; p++) if (r.wsum[p] > 0) for (let c = 0; c < 3; c++) out[3 * p + c] /= r.wsum[p];
    } else if (!dbg.noBank && lf.reconFilter) {
      progress(tr('reconstructing_with_the_filter_bank'), 0);
      if (!state.reconSource) {
        const source = bankKernels(await decodePngRgb(new Uint8Array(lf.reconFilter.png)), lf.reconFilter.meta);
        if (lfJob.stale()) return { cancelled: true };
        state.reconSource = source;
      }
      const bank = buildBank(state.reconSource, W, H, LYTRO_BANK);
      const r = applyBank(img, sp.zMap, W, H, bank);
      out = r.rgb;
      for (let p = 0; p < W * H; p++) if (r.wsum[p] > 0) for (let c = 0; c < 3; c++) out[3 * p + c] /= r.wsum[p];
    }
    if (!dbg.noEar) {
      // EdgeArtifactReduction (cfg 0x1fc8 on): per channel, along rows then columns, where the output depth steps.
      const plane = new Float32Array(W * H);
      for (let c = 0; c < 3; c++) {
        for (let p = 0; p < W * H; p++) plane[p] = out[3 * p + c];
        edgeArtifactReduce(plane, W, H, sp.zMap);
        for (let p = 0; p < W * H; p++) out[3 * p + c] = plane[p];
      }
    }
    // At 3x and 4x the splat can leave faint lens-lattice peaks (prominence 13 .. 54 at 3x and 4x, none at 2x; the filter's usual cut-off is 25): take out those that stand out from their surroundings. The same detection and strength defaults (50, 75) take the pattern down to ~1% of its band energy at both scales.
    // Off unless Lattice filter is ticked: the engine has no such stage, and on b4-1e it took the detail near the focal plane with it (against tnt's picture: MAE 2.82 with it, 1.23 without; edge sharpness 0.84 against 0.96 of the engine's).
    if (scale >= 3 && !debugFlags().noNotch && state.settings.latticeOn === true) {
      // the lattice's sharp peaks, and what a drifting frequency leaves of it (core/notch.js); Render settings > Quality > Lattice strength and detection
      const strength = state.settings.latticeStrength ?? 0.75;
      const prominence = Math.max(3, 12 - 12 * (state.settings.latticeDetect ?? 0.5));
      removeLatticeByTiles(out, W, H, { ratio: Math.max(0.05, 1.1 - strength), prominence });
      removePeriodicPatternRepeatedly(out, W, H, { prominence });
    }
    if (hook('edofLinear')) hook('edofLinear')(out, W, H);
    setHook('lytroStats', sp.stats);
  if (keepKey) state.keptEdof = { key: keepKey, out: out.slice(), W, H };
  }
  if (blur) {
    if (state.jobs.superres !== job) return { cancelled: true };
    progress(tr('applying_depth_of_field'), 0);
    const tex = state.gpu.uploadRGB(out, W, H, { full: bits16Ids.has(id) });
    state.keptBase = { key: blurBaseKey, tex: state.gpu.keep(tex, W, H, 'stillbase'), w: W, h: H };
    await presentBlur(tex, W, H);
    return undefined;
  }
  const notes = {};
  const shown = sharp ? await sharpenedRgb(id, out, W, H, sharp, notes) : null;
  const pixels = toPixels(shown && shown !== out ? shown : reuse || disk ? out.slice() : out, W, H, { focus: 0, overrides: masks, view: viewOf(0, 0) }, cs, true);
  post({ id, type: 'result', width: W, height: H, pixels: pixels.buffer, kept: !!(keepKey && state.keptEdof && state.keptEdof.key === keepKey), ...notes }, [pixels.buffer]);
  // The picture before its color pass, saved next to the photo (the page keeps the last two).
  if (diskHash && !reuse && !disk && state.keptEdof && state.keptEdof.key === keepKey) postKeptPicture(diskHash, W, H, state.keptEdof.out);
  return undefined;
}

// renderSuperRes on the CPU (with GPU splats where available), measuring the
// lens centers first if they are not known yet.
async function renderFullSensor({ alpha, allInFocus, u, v, scale, passes, base, sigma = Infinity, lens = null }, onProgress) {
  const { lf, dev, sampler } = state;
  if (state.gpu && !state.lensOffsets && allInFocus) {
    // The GPU measures them in its own render; drop the picture.
    const params = superResParams(sampler, { scale, apertureSigma: Infinity });
    const tex = state.gpu.superRes({
      ...params, alpha, allInFocus, u0: u, v0: v, apertureSigma: Infinity, vignetting: state.vignetting, base,
      baseW: sampler.outW, baseH: sampler.outH, depth: state.depth.alpha, passes: 0, calibrate: true, rayWarp: activeRayWarp(),
    });
    if (tex) {
      state.lensOffsets = state.gpu.lensOffsets;
      noteLensOffsets();
      state.gpu.gl.deleteTexture(tex);
      return null;
    }
  }
  const sr = renderSuperRes(lf.raw, lf.cam, dev, sampler, {
    alpha, allInFocus, u0: u, v0: v, apertureSigma: sigma,
    scale, passes, vignetting: state.vignetting, base, baseW: sampler.outW, baseH: sampler.outH, depth: state.depth.alpha,
    onProgress, lensOffsets: state.lensOffsets, calibrate: allInFocus, lens, rayWarp: activeRayWarp(), geoTable: state.geoTable,
    gpuSplat: state.gpu ? (params) => state.gpu.splat(params) : undefined,
  });
  state.lensOffsets = sr.lensOffsets;
  noteLensOffsets();
  // What the lens grid correction leaves of the dotted pattern (core/notch.js).
  removePeriodicPatternRepeatedly(sr.rgb, sr.width, sr.height);
  return sr;
}

// One picture for the interactive camera: a single view when the aperture
// is closed, otherwise refocused at `alpha` through an aperture around (u, v).
// `draft`: a quicker picture while the user drags (see main.js).
// A photo's depth is measured when something first needs it (the depth of field, the depth map, a render). On a real graphics card it is also measured in the background
// once the first picture of the photo has been shown and nothing has been asked for a moment, so the first change that needs it finds it done. Opening another photo
// stops it at its next stage boundary. settings.prefetchDepth = false turns it off, true makes it run without a real graphics card too.
let prefetchTimer = 0;
function schedulePrefetch() {
  const s = state.settings.prefetchDepth;
  if (s === false || state.pp || !(s === true || hardwareGpu())) return;
  if (state.depth && !state.depthFast) return;
  clearTimeout(prefetchTimer);
  const sampler = state.sampler;
  prefetchTimer = setTimeout(async () => {
    if (state.sampler !== sampler || state.depthJob || (state.depth && !state.depthFast)) return;
    try {
      await ensureDepth(0);
    } catch (e) {
      console.warn('The depth could not be measured in the background:', e && e.message);
    }
  }, 1500);
}

async function view({ id, u, v, alpha = 0, aperture = 0, dof = 0, bokeh, draft = false, deferNr = false, final = false, holes = false, maxWidth = 0, sharpen = null }) {
  if (state.pp) return processedView({ id, u, v, alpha, aperture, dof, bokeh, holes, maxWidth, sharpen, draft, final });
  // The sharpening model runs on the finished picture only (not while dragging); a quicker picture says it is still to come (sharpenDeferred).
  let sharp = draft ? null : sharpenSettings(sharpen);
  const sharpLater = !!sharp && !final;
  if (sharpLater) sharp = null;
  requireRaw();
  // (past the lens edge: rendered at the edge, then moved on by the depth)
  const asked = [u, v];
  const split = splitView(u, v, !(aperture > 0));
  if (split) ({ u, v } = split);
  if (state.gpu) {
    const { outW, outH } = state.sampler;
    const masks = { focus: alpha, ref: aperture > 0 ? alpha : 0, open: aperture > 0, total: asked, view: viewOf(u, v) };
    // Everything that decides the picture before the color pass. When only
    // color settings changed since the last view, redraw from the kept
    // picture instead of rendering it again.
    if (dof > 0 && !(await ensureViewDepth(id))) return { cancelled: true };
    const packed = packedMasks(masks);
    const key = JSON.stringify([state.gen, asked, alpha, aperture, dof, dof > 0 && draft, bokeh || null, state.settings.mvDenoise, state.detail, state.localTone, packed && packed.spatial ? packed : null, state.spotsKey, sharpenKey(sharp)]);
    // The GPU time of each view, for the photo info (where available).
    const message = { id, type: 'result', gpuMs: state.gpu.gpuMs(), ...(sharpLater ? { sharpenDeferred: true } : {}) };
    if (holes) {
      const unseen = await holesFor(id, split, aperture > 0 ? alpha : 0);
      if (unseen) message.holes = unseen;
    }
    const mode = draft ? 'draft' : final ? 'final' : deferNr ? 'defer' : undefined;
    state.gpu.beginTiming();
    if (state.kept && state.kept.key === key) {
      if (sharp) message.sharpened = true;
      finishGpu(state.kept.tex, outW, outH, packed, message, state, false, undefined, mode);
      state.gpu.endTiming();
      return undefined;
    }
    let tex;
    if (aperture > 0) {
      if (!(await ensureRefocusViews(id))) return { cancelled: true };
      tex = state.gpu.refocusTo(alpha, apertureOptions({ u, v, aperture }));
    } else {
      tex = await singleView(id, u, v, dof);
    }
    tex = await extendGpu(id, tex, outW, outH, split, aperture > 0 ? alpha : 0);
    await presentGpu(id, tex, outW, outH, { alpha, dof, bokeh, pxPerUnit: viewPxPerUnit(), parallax: true, masks, keep: key, draft, mode, sharpen: sharp }, message);
    state.gpu.endTiming();
    if (!draft) schedulePrefetch();
    return undefined;
  }
  let rgb;
  if (aperture > 0) {
    if (!(await ensureRefocusViews(id))) return { cancelled: true };
    rgb = refocusRGB(alpha, apertureOptions({ u, v, aperture }));
  } else {
    rgb = await singleView(id, u, v, dof);
  }
  rgb = await extendCpu(id, rgb, state.sampler.outW, state.sampler.outH, split, aperture > 0 ? alpha : 0);
  rgb = await applyParallax(id, rgb, state.sampler.outW, state.sampler.outH, u, v);
  const notes = sharpLater ? { sharpenDeferred: true } : {};
  if (sharp) rgb = await sharpenedRgb(id, rgb, state.sampler.outW, state.sampler.outH, sharp, notes);
  rgb = await withDepthOfField(id, rgb, state.sampler.outW, state.sampler.outH, alpha, dof, 1, bokeh);
  const skipNr = draft || deferNr;
  const pixels = toPixels(rgb, state.sampler.outW, state.sampler.outH, { focus: alpha, ref: aperture > 0 ? alpha : 0, open: aperture > 0, total: asked, view: viewOf(u, v) }, state, false, false, skipNr);
  const unseen = holes ? await holesFor(id, split, aperture > 0 ? alpha : 0) : null;
  post({ id, type: 'result', width: state.sampler.outW, height: state.sampler.outH, pixels: pixels.buffer, nrDeferred: deferNr && !draft && engineNrOn(state, state.sampler.outW), ...notes, ...(unseen ? { holes: unseen } : {}) }, [pixels.buffer]);
  return undefined;
}

// Calibration kept for each camera, by serial number: { hotPixelFile }.
const calibrations = new Map();

// `useWhites` false: lens centers are measured from each photo instead of
// taken from the camera's white images.
let useWhites = true;

async function setCalibrations({ list, useWhites: use = true }) {
  calibrations.clear();
  for (const c of list) calibrations.set(c.serial, c);
  const changed = use !== useWhites;
  useWhites = use;
  // The open photo takes the new choice at its next full render.
  if (state.lf && state.lf.raw && changed) state.lensOffsets = state.exactOffsets ? null : calibratedLensOffsets();
  return true;
}

// A white image measured in the import (core/calibration.js): the camera's
// real lens centers at one zoom and focus, used for the photos made with it.
async function measureWhiteImage({ id, bytes, meta }) {
  const m = measureWhite(new Uint8Array(bytes), meta);
  post({ id, type: 'result', result: m }, [m.off.buffer]);
  return undefined;
}

// The physical lens centres of the open photo from the photo's own tables, as the engine has them: the lattice node (HexDiskArrayModel) plus the geometry table's cell offset
// (lens pitches, lens axes) times the pitch. Returned as the offset of each lens from the app's grid, the whole of it (no common shift removed), or null without the tables.
function exactLensOffsets() {
  const { lf } = state;
  if (debugFlags().noExact) return null;
  if (!lf.geometryBytes || !lf.metadata || !lf.raw) return null;
  const geo = (state.geoTableExact ||= parseGeometryTable(lf.geometryBytes));
  if (!geo) return null;
  const ge = engineLatticeIdx(lf);
  const cos = Math.cos(ge.rotation);
  const sin = Math.sin(ge.rotation);
  const pitchY = ge.rowStep / 0.8660254037844386;
  const table = lensTable(lf.grid, lf.cam);
  const out = [0, 0];
  for (let r = 0; r < table.rows; r++) {
    for (let c = 0; c < table.cols; c++) {
      const [px, py] = lensCenter(lf.grid, r + table.r0, c + table.c0);
      const dx = px - ge.ox;
      const dy = py - ge.oy;
      const X = cos * dx + sin * dy;
      const Y = -sin * dx + cos * dy;
      const rr = Math.round(Y / ge.rowStep);
      const cc = Math.round((X - (rr & 1) * ge.pitch * 0.5) / ge.pitch);
      const lx = cc * ge.pitch + (rr & 1) * ge.pitch * 0.5;
      const ly = rr * ge.rowStep;
      const ex = ge.ox + cos * lx - sin * ly;
      const ey = ge.oy + sin * lx + cos * ly;
      geometryAt(geo, (ex + 0.5) / lf.cam.width - 0.5, (ey + 0.5) / lf.cam.height - 0.5, out);
      const gx = out[0] * ge.pitch;
      const gy = out[1] * pitchY;
      const k = r * table.cols + c;
      table.dx[k] = ex + cos * gx - sin * gy - px;
      table.dy[k] = ey + sin * gx + cos * gy - py;
    }
  }
  return table;
}

// The white image of the open photo's camera in its calibration (matched by the geometry file's SHA-1), or null.
function cameraWhite() {
  const { lf } = state;
  const serial = lf.privateMetadata && lf.privateMetadata.camera && lf.privateMetadata.camera.serialNumber;
  const cal = serial && calibrations.get(String(serial));
  const ref = lf.geometryRef && String(lf.geometryRef).replace(/^sha1-/i, '').toLowerCase();
  return (cal && ref && (cal.whites || []).find((w) => w.gct === ref)) || null;
}

// The white image stored inside the open photo (the one the engine divides the picture by), measured: each lens's disc centre. Once per photo.
async function photoWhite() {
  const { lf } = state;
  const lfJob = makeJobGuard(() => state.lf);
  if (state.photoWhite === undefined) {
    state.photoWhite = null;
    try {
      const img = lf.readModulation ? await lf.readModulation() : null;
      const white = img ? measureWhiteRaw(img, lf.cam, Number.isFinite(img.black) ? img.black : lf.cam.black[0]) : null;
      if (lfJob.stale()) return white;
      state.photoWhite = white;
    } catch {
      if (!lfJob.stale()) state.photoWhite = null;
    }
  }
  return state.photoWhite;
}

// Each lens's own center offset for the engine's ray model (core/lensshift.js), by the setting Lens centres: the camera's calibration white image, the white image stored
// with the photo, or (Automatic) the camera's when it has been imported and the photo's white image otherwise. Null for none.
async function lensShiftForPhoto(id) {
  const { lf } = state;
  const mode = state.settings.lensCentres || 'auto';
  if (mode === 'off' || !lf.raw) return null;
  const ge = engineLatticeIdx(lf);
  const camera = mode === 'photo' ? null : cameraWhite();
  const white = camera || (mode === 'camera' ? null : await photoWhite());
  if (!white) return null;
  const key = `${mode}:${camera ? 'camera' : 'photo'}`;
  if (state.lensShiftFor && state.lensShiftFor.key === key && state.lensShiftFor.white === white) return state.lensShiftFor.shift;
  const shift = engineLensShift(white, lf.grid, lf.cam, ge);
  state.lensShiftFor = { key, white, shift };
  if (debugFlags().printGeo) {
    let ss = 0;
    if (shift) for (let i = 0; i < shift.du.length; i++) ss += shift.du[i] ** 2 + shift.dv[i] ** 2;
    console.log('GEO', JSON.stringify({ mode, source: camera ? 'camera' : 'photo', white: !!white, count: shift && shift.count, rms: shift ? Math.sqrt(ss / Math.max(1, shift.count)) : null }));
  }
  return shift;
}

// Lens centers for the open photo from the white image of its camera's
// calibration (matched by the geometry file's SHA-1), or null.
// What the lens centers measured for this photo depend on: the cache revision (core/cacherev.js: the measurement can change), the photo and its lens grid.
function lensKey() {
  const { lf } = state;
  return JSON.stringify({ rev: CACHE_REV, photo: lf && lf.photoId, grid: lf && lf.grid });
}

// The lens centers kept with the photo by an earlier session (desktop app), when they fit this photo's lens table: rendering then starts from the calibrated centers and
// does not render the photo once just to measure them.
function restoredLensOffsets() {
  const c = state.lensCacheIn;
  const { lf } = state;
  if (!c || !lf || !lf.photoId || c.key !== lensKey()) return null;
  const t = lensTable(lf.grid, lf.cam);
  if (t.rows !== c.rows || t.cols !== c.cols || t.r0 !== c.r0 || t.c0 !== c.c0 || c.dx.length !== t.dx.length || c.dy.length !== t.dy.length) return null;
  t.dx.set(c.dx);
  t.dy.set(c.dy);
  return t;
}

// The photo's lens centers were measured (or changed): kept with the photo for the next session.
function noteLensOffsets() {
  const t = state.lensOffsets;
  if (!t || state.exactOffsets || !state.lf || !state.lf.photoId || !t.dx) return;
  state.lensOut = { key: lensKey(), r0: t.r0, c0: t.c0, rows: t.rows, cols: t.cols, dx: Float32Array.from(t.dx), dy: Float32Array.from(t.dy) };
  postDepthCache();
}

function calibratedLensOffsets() {
  const { lf } = state;
  if (!useWhites) return null;
  const white = cameraWhite();
  if (!white) return null;
  const table = lensTable(lf.grid, lf.cam);
  return whiteOffsets(white, lf.grid, table) > 1000 ? table : null;
}

// The pixels the open photo's camera lists as defective (null when its
// calibration has not been imported).
function cameraHotPixels() {
  const { lf } = state;
  const serial = lf.privateMetadata && lf.privateMetadata.camera && lf.privateMetadata.camera.serialNumber;
  const cal = serial && calibrations.get(String(serial));
  if (!cal || !cal.hotPixelFile) return null;
  if (!cal.hotPixels) cal.hotPixels = parseHotPixels(cal.hotPixelFile, lf.cam.width, lf.cam.height) || [];
  return cal.hotPixels.length ? cal.hotPixels : null;
}

// The graphics card for a raw photo of the camera `cam` (its sensor size), made when no photo has made it yet; false where there is none.
function rawPhotoGpu(cam) {
  if (state.gpu === null && state.settings.gpu !== false) {
    state.gpu = GpuRenderer.create(cam) || false;
    DEPTH_REGIONS.gpu = state.gpu && !debugFlags().noGpuRegions ? regionsGpu(state.gpu, gpuFellBack) : null;
    if (state.gpu && state.lut) state.gpu.setLut(state.lut);
  }
  return state.gpu || false;
}

// Remove hot pixels: the raw image with hot and dead pixels fixed (made
// once per photo) or the original.
function useHotPixelFix(on) {
  const { lf } = state;
  if (on && !state.rawFixed) {
    const listed = cameraHotPixels();
    // (on a real graphics card, which runs it faster than the processor, where the camera’s list of defective pixels is not used, gpu/hotpixels.js; the same pixels)
    if (!listed && hardwareGpu() && !debugFlags().noGpuHotPixels && hotPixelsGpuAvailable(state.gpu, lf.cam.width, lf.cam.height)) {
      try {
        state.rawFixed = fixHotPixelsGpu(state.gpu, state.rawOriginal, lf.cam.width, lf.cam.height);
      } catch (e) {
        console.warn('Remove hot pixels on the graphics card failed; using the processor', e);
      }
    }
    if (!state.rawFixed) state.rawFixed = fixHotPixels(state.rawOriginal, lf.cam.width, lf.cam.height, listed);
  }
  lf.raw = on ? state.rawFixed.raw : state.rawOriginal;
  lf.hotPixels = on ? state.rawFixed.count : 0;
}

// The depth method a setting stands for: 'auto' (or none) is the engine's own way where its tables are there, the blend otherwise.
function resolveDepthStyle(v) {
  // a depth model works on top of Classic Desktop's measurement (and a photo saved with the removed Automatic choice gets it too)
  if (methodDepthModel(v)) v = 'auto';
  // Classic Desktop is Lytro Desktop's style: the engine's own estimator for raw photos with its ray tables, the Lytro-style estimator for the rest. The list has no Automatic
  // choice any more; a photo saved with it ('auto') and the depth models (which add to this measurement) get this style.
  // ('file', the depth a processed photo carries, means nothing for a raw photo: it gets Classic Desktop too)
  return v && v !== 'auto' && v !== 'guided' && v !== 'file' ? v : 'match';
}

// The model's relative depth with the model's smoothing and curve settings applied, and fitted to the measured depth (kept until a setting or the measurement changes).
function shapedModelDepth() {
  const m = state.modelDepth;
  const { outW, outH } = state.sampler;
  const smooth = state.settings.depthModelSmooth ?? 0;
  const curve = state.settings.depthModelCurve ?? 0.5;
  if (!m.shaped || m.shaped.smooth !== smooth || m.shaped.curve !== curve || m.shaped.raw !== state.depthRaw) {
    const rel = shapeModelDepth(m.rel, outW, outH, { smooth, curve });
    m.shaped = { smooth, curve, raw: state.depthRaw, rel, fit: fitModelDepth(rel, state.depthRaw.alpha, state.depthRaw.confidence, outW, outH) };
  }
  return m.shaped;
}

// A depth model (Camera > Depth > Depth method, once downloaded in Settings): its relative depth for the picture, fitted to the measurement, mixed in by Model blend. The
// model runs once per photo and model; the blend (and the smoothing, contrast and the rest) is applied with applyDepthSmoothing.
async function ensureModelDepth(id) {
  const model = methodDepthModel(state.settings.depthStyle);
  if (!model || !state.depthRaw || state.pp || !state.sampler) return;
  const sampler = state.sampler;
  if (!(state.modelDepth && state.modelDepth.id === model.id && state.modelDepth.sampler === sampler)) {
    const { outW, outH } = sampler;
    try {
      // The model's map kept with the photo (or made earlier in this session) is used as it is; the model runs only when there is none.
      const mapKey = cacheKeys.modelDepthKey(state, model, outW, outH);
      let rel = state.modelMaps && state.modelMaps.get(mapKey) ? state.modelMaps.get(mapKey).rel : null;
      let fresh = false;
      if (!rel) {
        // One run per photo and model at a time: a second request while it runs waits for it (a setting changed, or the open and a setting both asked).
        if (!(state.modelJob && state.modelJob.key === mapKey)) {
          const job = { key: mapKey, promise: runDepthModel(model, readDepthModel, centerView(), outW, outH, (stage, p) => post({ id, type: 'progress', stage, progress: p })) };
          state.modelJob = job;
          job.promise.then(() => { if (state.modelJob === job) state.modelJob = null; }, () => { if (state.modelJob === job) state.modelJob = null; });
          fresh = true;
        }
        rel = await state.modelJob.promise;
      }
      if (state.sampler !== sampler || !state.depthRaw) return;
      if (fresh && state.modelMaps) {
        // (only the newest map of a model is kept with the photo: ones made at another size or with other settings would only add to its file)
        for (const k of [...state.modelMaps.keys()]) if (JSON.parse(k).model === model.id) state.modelMaps.delete(k);
        state.modelMaps.set(mapKey, { rel, w: outW, h: outH });
        postDepthCache();
      }
      state.modelDepth = { id: model.id, sampler, rel, shaped: null };
    } catch (e) {
      state.modelDepth = null;
      post({ id, type: 'notice', message: tr('the_depth_model_could_not_run_2', { value: (e && e.message) || e }) });
      return;
    }
  }
  applyDepthSmoothing();
  post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
}

// A depth model on a photo that carries its depth (a Light L16 photo, a Lytro file saved with its depth): the model looks at the photo's picture, its depth is fitted to
// the photo's and mixed in by Model blend, as for a raw photo (ensureModelDepth). Does nothing when what is applied is already this.
async function ensureProcessedModel(id) {
  const pp = state.pp;
  if (!pp || !pp.depth) return;
  const model = methodDepthModel(state.settings.depthStyle);
  const smooth = state.settings.depthModelSmooth ?? 0;
  const curve = state.settings.depthModelCurve ?? 0.5;
  const blend = state.settings.depthModelBlend ?? 1;
  const sign = model ? JSON.stringify([model.id, smooth, curve, blend]) : null;
  if (state.ppModel && state.ppModel.pp === pp && state.ppModel.sign === sign) return;
  if (!model) {
    state.ppModel = { pp, sign };
    pp.setModel(null);
  } else {
    const d = pp.depthOriginal || pp.depth;
    const { width: w, height: h } = d;
    const mapKey = cacheKeys.modelDepthKey(state, model, w, h);
    let rel = state.ppModelMap && state.ppModelMap.key === mapKey && state.ppModelMap.pp === pp ? state.ppModelMap.rel : null;
    if (!rel && state.modelMaps && state.modelMaps.get(mapKey)) rel = state.modelMaps.get(mapKey).rel;
    if (!rel) {
      try {
        // (the photo's picture at the depth map's size, linear)
        const img = pp.linear(pp.images[0]);
        const rgb = new Float32Array(3 * w * h);
        for (let y = 0; y < h; y++) {
          const sy = Math.min(pp.height - 1, Math.floor(((y + 0.5) * pp.height) / h));
          for (let x = 0; x < w; x++) {
            const sx = Math.min(pp.width - 1, Math.floor(((x + 0.5) * pp.width) / w));
            for (let c = 0; c < 3; c++) rgb[3 * (y * w + x) + c] = img[3 * (sy * pp.width + sx) + c];
          }
        }
        rel = await runDepthModel(model, readDepthModel, rgb, w, h, (stage, p) => post({ id, type: 'progress', stage, progress: p }));
      } catch (e) {
        post({ id, type: 'notice', message: tr('the_depth_model_could_not_run_2', { value: (e && e.message) || e }) });
        return;
      }
      if (state.pp !== pp) return;
      if (state.modelMaps) {
        for (const k of [...state.modelMaps.keys()]) if (JSON.parse(k).model === model.id) state.modelMaps.delete(k);
        state.modelMaps.set(mapKey, { rel, w, h });
        postDepthCache();
      }
    }
    state.ppModelMap = { key: mapKey, pp, rel };
    const shaped = shapeModelDepth(rel, w, h, { smooth, curve });
    // (each picture size's depth has its own scale: the fit is made on the one it mixes into)
    pp.setModel({ apply: (lambda, lw, lh) => (lw === w && lh === h ? fuseModelDepth(lambda, shaped, fitModelDepth(shaped, lambda, null, w, h), blend) : lambda) });
    state.ppModel = { pp, sign };
  }
  state.ppDepthOnGpu = null;
  state.ppMaskDepth = null;
  state.gen++;
  post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
}

// A photo app/js/extra.js opened without depth (no depth model was downloaded, or none could run), measured now that a model has been downloaded, so it refocuses and its view
// turns without opening it again. Its summary, or null when it has its depth or is not such a photo.
async function measurePhotoDepth({ id }) {
  const lf = state.lf;
  if (!state.pp || !lf || !lf.photo || lf.photo.depth || !EXTRA) return null;
  lf.photo.depth = undefined;
  const built = await buildProcessed(lf, (stage, p) => post({ id, type: 'progress', stage, progress: p }));
  if (state.lf !== lf || !built.depth) return null;
  state.pp = built;
  ppSmoothing(state.settings.depthSmoothing ?? 0.3);
  state.ppDepthOnGpu = null;
  state.ppMaskDepth = null;
  await ensureProcessedModel(id);
  updateColor();
  post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
  return summary();
}

// Optics > Lens Correction's checkbox (`lens.auto`): Lytro's distortion correction, and the lens profile of a photo app/js/extra.js opens. On unless turned off.
const lensAutoOn = (s) => !(s && s.lens && s.lens.auto === false);

async function settings({ id, settings: s }) {
  const lensAutoChanged = !!s.lens && s.lens.auto !== undefined && lensAutoOn(s) !== lensAutoOn(state.settings);
  const hotChanged = s.hotPixels !== undefined && s.hotPixels !== (state.settings.hotPixels ?? true);
  const detailChanged = s.detail !== undefined && s.detail !== state.settings.detail;
  const smoothingChanged = s.depthSmoothing !== undefined && s.depthSmoothing !== state.settings.depthSmoothing;
  const contrastChanged = (s.depthContrast !== undefined && s.depthContrast !== (state.settings.depthContrast ?? 0))
    || (s.depthContrastPersp !== undefined && !!s.depthContrastPersp !== !!state.settings.depthContrastPersp);
  const modelOf = (v) => (methodDepthModel(v) ? v : null);
  const modelChanged = s.depthStyle !== undefined && modelOf(s.depthStyle) !== modelOf(state.settings.depthStyle);
  const modelBlendChanged = (s.depthModelBlend !== undefined && s.depthModelBlend !== (state.settings.depthModelBlend ?? 1))
    || (s.depthModelSmooth !== undefined && s.depthModelSmooth !== (state.settings.depthModelSmooth ?? 0))
    || (s.depthModelCurve !== undefined && s.depthModelCurve !== (state.settings.depthModelCurve ?? 0.5));
  const objectSoftChanged = s.depthObjectSoft !== undefined && s.depthObjectSoft !== (state.settings.depthObjectSoft ?? 0.3);
  const qualityChanged = s.depthQuality !== undefined && s.depthQuality !== (state.settings.depthQuality ?? 'normal');
  const styleChanged = s.depthStyle !== undefined && (s.depthStyle === 'guided') !== (state.settings.depthStyle === 'guided') || (s.depthStyle !== undefined && resolveDepthStyle(s.depthStyle) !== resolveDepthStyle(state.settings.depthStyle));
  const objectsChanged = s.depthObjects !== undefined && !!s.depthObjects !== !!state.settings.depthObjects;
  const blendChanged = s.depthBlend !== undefined && s.depthBlend !== (state.settings.depthBlend ?? 0.5);
  const sourceChanged = s.lytroDepth !== undefined && s.lytroDepth !== (state.settings.lytroDepth ?? true) && !!state.userDepth;
  Object.assign(state.settings, s);
  if ((qualityChanged || sourceChanged || objectsChanged || styleChanged) && state.depthRaw && !detailChanged) {
    // Measure the depth again, the new way (after one still running, whose result it replaces).
    if (state.depthJob) await state.depthJob.promise.catch(() => {});
    state.depth = null;
    state.depthRaw = null;
    await ensureDepth(id);
  } else if (blendChanged && !detailChanged && state.depthParts && state.depthRaw) {
    // The blend of the two measurements changes without measuring again.
    const { classic, match, outW, outH } = state.depthParts;
    state.depthRaw = { ...state.depthRaw, alpha: combineDepth(classic, match, outW, outH, undefined, state.settings.depthBlend ?? 0.5) };
    settleDepth(outW, outH);
  } else if (modelChanged && state.depthRaw && !detailChanged) {
    if (methodDepthModel(state.settings.depthStyle)) await ensureModelDepth(id);
    else {
      state.modelDepth = null;
      applyDepthSmoothing();
      post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
    }
  } else if ((smoothingChanged || contrastChanged || objectSoftChanged || modelBlendChanged) && !detailChanged) {
    applyDepthSmoothing();
    // (main.js applies a click to focus again on the changed depth)
    if (state.depth && !state.pp) post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
  }
  // A depth mask needs the depth map.
  if (state.lf && state.lf.raw && !state.depth && parseMasks(s.local && s.local.masks).some((m) => m.kind === 'depth')) await ensureDepth(id);
  // A subject mask needs its subject found (kept from the last time when it was: subjectCover).
  await ensureSubjectCovers(id, parseMasks(s.local && s.local.masks));
  if (state.pp) {
    // Remove hot pixels on a processed photo: a Light L16 photo's cameras are merged again with or without them; another processed photo's pictures are filtered again
    if (hotChanged && state.lf) {
      const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
      const l16 = state.lf.l16;
      if (l16) {
        l16.colorOptions = { ...l16.colorOptions, hot: s.hotPixels !== false };
        const d = developL16(l16.bytes, l16.parsed, l16.measured, l16.ref, l16.colorOptions, progress);
        Object.assign(l16, { picture: d.picture, gain: d.gain, colorMatrix: d.colorMatrix, wide: d.wide, corrections: null });
      } else progress(tr('removing_hot_pixels'), null);
      const built = await buildProcessed(state.lf, progress);
      state.pp = built;
      ppSmoothing(state.settings.depthSmoothing ?? 0.3);
    }
    // A photo app/js/extra.js opened, developed again when the lens correction is turned on or off (its lens profile), and its depth measured again
    if (lensAutoChanged && state.lf && state.lf.photo && EXTRA && EXTRA.redevelop) {
      const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
      const again = await EXTRA.redevelop(state.lf, { lensProfile: lensAutoOn(s) }, progress);
      if (again) {
        state.lf.photo = again;
        const built = await buildProcessed(state.lf, progress);
        state.pp = built;
        ppSmoothing(state.settings.depthSmoothing ?? 0.3);
        state.ppDepthOnGpu = null;
        state.ppMaskDepth = null;
        post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
      }
    }
    // A Light L16 photo's depth method: Classic Depth (the depth measured when it opened) or Illuminator (its cameras' cost volume with a raw photo's smoothing, measured on
    // first use and kept).
    if (state.lf && state.lf.l16 && (await l16DepthMethod(id))) {
      const built = await buildProcessed(state.lf, (stage, p) => post({ id, type: 'progress', stage, progress: p }));
      state.pp = built;
      ppSmoothing(state.settings.depthSmoothing ?? 0.3);
      state.ppDepthOnGpu = null;
      state.ppMaskDepth = null;
      post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
    }
    // (a depth model chosen, or its settings changed; also after the picture was made again above)
    await ensureProcessedModel(id);
    updateColor();
    return summary();
  }
  if (state.lf && state.lf.raw) {
    if (hotChanged && state.rawOriginal) {
      useHotPixelFix(s.hotPixels);
      if (state.gpu) state.gpu.setRaw(state.lf.raw, state.lf.cam, state.dev);
      state.depth = null;
      state.depthRaw = null;
    }
    if (detailChanged || hotChanged) rebuildSampler();
    else updateColor();
  }
  return state.lf && state.lf.raw ? summary() : null;
}

async function setGrid({ id, grid, mode }) {
  requireRaw();
  const { lf } = state;
  if (mode === 'metadata') {
    lf.grid = lf.metadataGrid;
  } else if (mode === 'auto') {
    const cal = calibrateGrid(lf.raw, lf.cam, lf.metadataGrid, (p) => post({ id, type: 'progress', stage: tr('locating_microlenses'), progress: p }));
    lf.grid = cal.grid;
  } else {
    lf.grid = normalizeGrid(grid, lf.cam);
  }
  lf.gridQuality = measureGrid(lf.raw, lf.cam, lf.grid);
  // What was measured with the old grid (depth of each method, the copy kept with the photo) does not describe the new one.
  state.depthMethods = new Map();
  state.modelMaps = new Map();
  state.depthCacheIn = null;
  state.depthCacheOut = null;
  state.depthParts = null;
  rebuildSampler();
  return summary();
}

// Grey-scale crop of the raw sensor image plus the lens centers inside it,
// for the calibration view.
// The raw sensor for the Lenslets view: the window (x0, y0, w, h) in sensor
// pixels drawn into ow x oh pixels (blocks averaged when zoomed out, nearest
// pixel when zoomed in), with the lens centers in it. Brightness is scaled to
// the whole sensor's highlights, so it does not jump while moving around.
// Also how a full sensor render at `scale` uses the window.
async function rawCrop({ id, x0, y0, w, h, ow, oh, scale = 3, alpha = 0, allInFocus = false }) {
  requireRaw();
  const { raw, cam, grid } = state.lf;
  const { width, height } = cam;
  if (!state.rawWhite || state.rawWhite.raw !== raw) {
    const vals = [];
    for (let i = 0; i < raw.length; i += 97) vals.push(raw[i]);
    vals.sort((p, q) => p - q);
    state.rawWhite = { raw, value: vals[Math.floor(vals.length * 0.997)] };
  }
  const black = state.dev.black[1];
  const range = Math.max(1, state.rawWhite.value - black);
  const pixels = new Uint8ClampedArray(ow * oh * 4);
  const step = w / ow; // sensor pixels per output pixel
  const n = Math.max(1, Math.min(4, Math.round(step))); // samples per axis
  for (let j = 0; j < oh; j++) {
    for (let i = 0; i < ow; i++) {
      let sum = 0;
      let cnt = 0;
      for (let b = 0; b < n; b++) {
        const sy = Math.floor(y0 + (j + (b + 0.5) / n) * step);
        if (sy < 0 || sy >= height) continue;
        for (let a = 0; a < n; a++) {
          const sx = Math.floor(x0 + (i + (a + 0.5) / n) * step);
          if (sx < 0 || sx >= width) continue;
          sum += Math.max(0, raw[sy * width + sx] - black);
          cnt++;
        }
      }
      const o = (j * ow + i) * 4;
      const v = cnt ? Math.round(255 * Math.sqrt(Math.min(1, sum / cnt / range))) : 24;
      pixels[o] = pixels[o + 1] = pixels[o + 2] = v;
      pixels[o + 3] = 255;
    }
  }
  // Lens centers, only when they are far enough apart to see.
  const centers = [];
  if (grid.pitch / step >= 5) {
    const lenses = lensCenters(grid, width, height);
    for (let k = 0; k < lenses.cx.length; k++) {
      const cx = lenses.cx[k] - x0;
      const cy = lenses.cy[k] - y0;
      if (cx >= -grid.pitch && cy >= -grid.pitch && cx < w + grid.pitch && cy < h + grid.pitch) centers.push(cx, cy);
    }
  }
  const extra = samplingAt(x0, y0, w, h, scale, alpha, allInFocus);
  const transfer = [pixels.buffer];
  if (extra.coverage) transfer.push(extra.coverage.buffer);
  post({ id, type: 'result', pitch: grid.pitch, pixels: pixels.buffer, centers, ...extra }, transfer);
  return undefined;
}

// How a full sensor render at `scale` samples the sensor window (x0, y0,
// w, h), for the Lenslets view (follows renderSuperRes in core/superres.js):
//  - rUse: the radius around each lens center whose pixels are used;
//  - coverage: the splat weight every output pixel over the window receives
//    at focus `alpha` (per lens depth when `allInFocus`), cw x ch pixels of
//    the render starting at (cx0, cy0); gaps show where samples are sparse;
//  - box: the window in lens units, to find it in a rendered picture
//    (baseW lens units across).
function samplingAt(x0, y0, w, h, scale, alpha, allInFocus) {
  const { sampler } = state;
  const g = sampler.grid;
  const { width, height } = state.lf.cam;
  const { rUse, sigma, reach, unit, xMin, yMin, detail } = superResParams(sampler, { scale });
  const cos = Math.cos(g.rotation);
  const sin = Math.sin(g.rotation);
  // the picture's frame is the sensor's
  const toLens = (x, y) => [(x - xMin) / unit, (y - yMin) / unit];
  const corners = [[x0, y0], [x0 + w, y0], [x0, y0 + h], [x0 + w, y0 + h]].map(([x, y]) => toLens(x, y));
  const bx0 = Math.min(...corners.map((c) => c[0]));
  const by0 = Math.min(...corners.map((c) => c[1]));
  const bx1 = Math.max(...corners.map((c) => c[0]));
  const by1 = Math.max(...corners.map((c) => c[1]));
  const cx0 = Math.floor(bx0 * scale);
  const cy0 = Math.floor(by0 * scale);
  const fullW = Math.max(1, Math.ceil(bx1 * scale) - cx0);
  const fullH = Math.max(1, Math.ceil(by1 * scale) - cy0);
  // Zoomed out, render pixels are gathered in bin x bin blocks (the lattice
  // is then too fine to see; the coverage of each area still shows).
  const bin = Math.max(1, Math.ceil(Math.max(fullW, fullH) / 400));
  const cw = Math.ceil(fullW / bin);
  const ch = Math.ceil(fullH / bin);
  const coverage = new Float32Array(cw * ch);
  const depth = allInFocus && state.depth ? state.depth.alpha : null;
  const bw = sampler.outW;
  const bh = sampler.outH;
  const depthAt = (lx, ly) => {
    const fx = Math.min(bw - 1.001, Math.max(0, lx * detail));
    const fy = Math.min(bh - 1.001, Math.max(0, ly * detail));
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const ax = fx - ix;
    const ay = fy - iy;
    const q = iy * bw + ix;
    return (depth[q] * (1 - ax) + depth[q + 1] * ax) * (1 - ay) + (depth[q + bw] * (1 - ax) + depth[q + bw + 1] * ax) * ay;
  };
  const inv2s2 = 1 / (2 * sigma * sigma);
  const r2 = rUse * rUse;
  // Lenses whose samples can land in the window: as far out as the largest
  // shift at this focus, plus a lens.
  const maxAlpha = depth ? 3 : Math.abs(alpha);
  const margin = (maxAlpha * rUse + 2) * unit + g.pitch;
  const lenses = lensCenters(g, width, height);
  for (let k = 0; k < lenses.cx.length; k++) {
    const lx0 = lenses.cx[k];
    const ly0 = lenses.cy[k];
    if (lx0 < x0 - margin || ly0 < y0 - margin || lx0 > x0 + w + margin || ly0 > y0 + h + margin) continue;
    const lu = (lx0 - xMin) / unit;
    const lv = (ly0 - yMin) / unit;
    const a = depth ? depthAt(lu, lv) : alpha;
    for (let y = Math.ceil(ly0 - rUse); y <= Math.floor(ly0 + rUse); y++) {
      if (y < 2 || y >= height - 2) continue;
      for (let x = Math.ceil(lx0 - rUse); x <= Math.floor(lx0 + rUse); x++) {
        if (x < 2 || x >= width - 2) continue;
        const dx = x - lx0;
        const dy = y - ly0;
        if (dx * dx + dy * dy > r2) continue;
        const u = cos * dx + sin * dy;
        const v = -sin * dx + cos * dy;
        const conf = 1 - (u * u + v * v) / r2;
        const ox = (lu - a * u) * scale - cx0;
        const oy = (lv - a * v) * scale - cy0;
        if (bin > 1) {
          const bx = Math.floor(ox / bin);
          const by = Math.floor(oy / bin);
          if (bx >= 0 && by >= 0 && bx < cw && by < ch) coverage[by * cw + bx] += conf;
          continue;
        }
        const px = Math.round(ox);
        const py = Math.round(oy);
        for (let j = -reach; j <= reach; j++) {
          const yy = py + j;
          if (yy < 0 || yy >= ch) continue;
          const wy = Math.exp(-((yy - oy) ** 2) * inv2s2) * conf;
          for (let i = -reach; i <= reach; i++) {
            const xx = px + i;
            if (xx < 0 || xx >= cw) continue;
            coverage[yy * cw + xx] += wy * Math.exp(-((xx - ox) ** 2) * inv2s2);
          }
        }
      }
    }
  }
  return { rUse, coverage, cw, ch, bin, scale, box: [bx0, by0, bx1, by1], baseW: bw / detail };
}

// Maps a point of the rendered image back to the sensor (for the calibration
// view: clicking the picture shows the raw lenslets under that point).
async function outputToSensor({ x, y }) {
  requireRaw();
  const { sampler } = state;
  // Invert sensorToOutput numerically using its affine form.
  const [ax, ay] = sensorToOutput(sampler, 0, 0);
  const [bx, by] = sensorToOutput(sampler, 1, 0);
  const [cx, cy] = sensorToOutput(sampler, 0, 1);
  const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  const dx = x - ax;
  const dy = y - ay;
  return { x: (dx * (cy - ay) - dy * (cx - ax)) / det, y: ((bx - ax) * dy - (by - ay) * dx) / det };
}

// ---------------------------------------------------------------- subject masks
// The picture a subject is found in (core/local.js subject masks): the middle view, linear RGB { rgb, w, h }, the same array each time for the photo open (the object
// model keeps its reading of it for the next click).
function subjectPicture() {
  if (state.pp) {
    const pp = state.pp;
    const img = pp.images.length > 1 && pp.nearestImage ? pp.nearestImage(0, 0) : pp.images[0];
    if (!state.subjectPic || state.subjectPic.of !== img) state.subjectPic = { of: img, rgb: pp.linear(img), w: pp.width, h: pp.height };
    return state.subjectPic;
  }
  requireRaw();
  const { outW, outH } = state.sampler;
  const rgb = centerView();
  if (!state.subjectPic || state.subjectPic.of !== rgb) state.subjectPic = { of: rgb, rgb, w: outW, h: outH };
  return state.subjectPic;
}

// The subjects found are kept between visits (Cache Storage, compressed): found again only when the photo, the question or the model is new.
const SUBJECT_CACHE = 'illuminator-subjects-v1';
const SUBJECT_KEEP = 400;
const SUBJECT_REV = 2;
// (`by`: the model's hash; the object model's answers to clicks are the same whichever finds the subject)
function subjectCacheUrl(key, by) {
  let h = 0x811c9dc5;
  // (SUBJECT_REV: raised when the way a subject is made changes)
  const text = `${key}|${by}|${SUBJECT_RES}|${SUBJECT_REV}`;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `https://illuminator.local/subjects/${encodeURIComponent(String(state.lf && state.lf.photoId))}/${h.toString(16)}/${text.length}`;
}
async function keptSubject(key, by) {
  try {
    if (!state.lf || !state.lf.photoId || typeof caches === 'undefined' || typeof DecompressionStream === 'undefined') return null;
    const hit = await (await caches.open(SUBJECT_CACHE)).match(subjectCacheUrl(key, by));
    if (!hit) return null;
    const data = new Uint8Array(await new Response(hit.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    return data.length === SUBJECT_RES * SUBJECT_RES ? data : null;
  } catch {
    return null;
  }
}
async function keepSubject(key, by, data) {
  try {
    if (!state.lf || !state.lf.photoId || typeof caches === 'undefined' || typeof CompressionStream === 'undefined') return;
    const cache = await caches.open(SUBJECT_CACHE);
    const packed = await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    await cache.put(subjectCacheUrl(key, by), new Response(packed));
    // (the oldest dropped past SUBJECT_KEEP)
    const keys = await cache.keys();
    for (let i = 0; i < keys.length - SUBJECT_KEEP; i++) await cache.delete(keys[i]);
  } catch {
    // (found again next time)
  }
}

// Finds the subject a subject mask asks for (core/local.js; its coverage kept there for rendering) when it is not found yet. Returns { depth (the depth most of it is at,
// focus units, or null when the photo has no depth yet), cover (how much of the picture it covers, 0..1) }.
// (one search a subject at a time: the render waiting for it and the page asking for it share it)
const subjectSearches = new Map();
async function subjectCover(id, m) {
  const key = subjectSourceKey(m);
  if (!subjectBase(key)) {
    if (!subjectSearches.has(key)) subjectSearches.set(key, findSubjectFor(id, m, key).finally(() => subjectSearches.delete(key)));
    await subjectSearches.get(key);
  }
  const base = subjectBase(key);
  if (!base) return { depth: null, cover: 0 };
  let covered = 0;
  for (let i = 0; i < base.data.length; i++) covered += base.data[i];
  return { depth: subjectDepth(base), cover: covered / 255 / base.data.length };
}

// The subject models that failed here (too little memory): not tried again in this visit where the light one can do it.
const subjectModelsFailed = new Set();
async function subjectModelNow() {
  const model = await activeSubjectModel();
  return model && subjectModelsFailed.has(model.id) && (await subjectModelState(ISNET)) === 'ready' ? ISNET : model;
}

async function findSubjectFor(id, m, key) {
  const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
  const photo = state.lf;
  const gone = () => state.lf !== photo;
  // (the preview worker asks for the same subject: one of the two finds it, the other waits and reads what was kept)
  const find = async () => {
    if (m.source === 'points') {
      const kept = await keptSubject(key, 'points');
      if (kept || gone()) return kept;
      let data = new Uint8Array(SUBJECT_RES * SUBJECT_RES);
      if (m.points.some((p) => p[2] !== 0)) {
        const { rgb, w, h } = subjectPicture();
        const f = await pointMask(await loadSegModel(progress), rgb, w, h, m.points, { n: SUBJECT_RES, onProgress: progress });
        // (the object model's edge follows the picture's: core/subjectmodel.js refineEdges)
        data = solidify(refineEdges(f, rgb, w, h, SUBJECT_RES), SUBJECT_RES);
      }
      if (!gone()) await keepSubject(key, 'points', data);
      return data;
    }
    let model = await subjectModelNow();
    // (without a model here, one found before still serves)
    for (const k of model ? [model] : SUBJECT_MODELS) {
      const kept = await keptSubject(key, k.sha256);
      if (kept) return kept;
    }
    if (!model) throw Object.assign(new Error(tr('name_is_not_downloaded_settings_models', { name: ISNET.name })), { code: 'not-downloaded' });
    if (gone()) return null;
    const { rgb, w, h } = subjectPicture();
    let data;
    try {
      data = await findSubject(rgb, w, h, { model, n: SUBJECT_RES, onProgress: progress });
    } catch (err) {
      if (model === ISNET) throw err;
      const failed = model.name;
      subjectModelsFailed.add(model.id);
      if ((await subjectModelState(ISNET)) !== 'ready') throw new Error(tr('name_could_not_run_here_try', { name: failed, other: ISNET.name }), { cause: err });
      model = ISNET;
      data = await findSubject(rgb, w, h, { model, n: SUBJECT_RES, onProgress: progress });
      post({ id, type: 'notice', message: tr('name_could_not_run_here_other', { name: failed, other: ISNET.name }) });
    }
    if (!gone()) await keepSubject(key, model.sha256, data);
    return data;
  };
  let started = false;
  const once = () => {
    started = true;
    return find();
  };
  let data;
  try {
    data = await navigator.locks.request('illuminator-subject', once);
  } catch (err) {
    // (no locks here, such as in a sandboxed page: no waiting)
    if (started) throw err;
    data = await once();
  }
  // (a photo opened since keeps none of it)
  if (!data || gone()) return;
  setSubjectBase(key, { n: SUBJECT_RES, data });
  state.gen++;
  // (the depth edits made with it are made again)
  applyDepthEdits({ notify: false });
}

// The subject model chosen in Settings: another one finds the subjects again.
function setSubjectModel({ model }) {
  setSubjectModelChoice(model);
  subjectModelsFailed.clear();
  clearSubjectBases();
  state.gen++;
  return {};
}

// The depth most of a subject is at (the median of the depth where it is more than half covered), focus units; null when the photo has no depth yet.
function subjectDepth(base) {
  let depth = null;
  let dw = 0;
  let dh = 0;
  if (state.pp) ({ depth, dw, dh } = processedMaskDepth());
  else if (state.depth && state.sampler) [depth, dw, dh] = [state.depth.alpha, state.sampler.outW, state.sampler.outH];
  if (!depth) return null;
  const N = base.n;
  const vals = [];
  for (let y = 0; y < dh; y++) {
    const by = Math.min(N - 1, Math.floor(((y + 0.5) / dh) * N));
    for (let x = 0; x < dw; x++) {
      if (base.data[by * N + Math.min(N - 1, Math.floor(((x + 0.5) / dw) * N))] > 127 && Number.isFinite(depth[y * dw + x])) vals.push(depth[y * dw + x]);
    }
  }
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  return vals[vals.length >> 1];
}

// The subject masks' subjects found before the picture is drawn (a model that is not downloaded is said once, as a notice: the mask covers nothing until it is).
async function ensureSubjectCovers(id, masks) {
  const want = new Map();
  for (const m of masks || []) if (m.kind === 'subject' && m.on && !subjectBase(subjectSourceKey(m))) want.set(subjectSourceKey(m), m);
  for (const m of want.values()) {
    try {
      await subjectCover(id, m);
    } catch (e) {
      post({ id, type: 'notice', message: tr('the_subject_could_not_be_found', { message: e.message }) });
    }
  }
}

// One label per pixel for the objects in the photo (core/segmodel.js), or
// null when the model is not available: depth is then measured without it.
async function findObjects(id) {
  const { outW, outH } = state.sampler;
  if (state.objects && state.objects.w === outW && state.objects.h === outH) return state.objects.labels;
  try {
    const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
    const model = await loadSegModel(progress);
    const found = await findObjectMasks(model, centerView(), outW, outH, { onProgress: progress, prep: DEPTH_REGIONS.gpu && DEPTH_REGIONS.gpu.segInput });
    // the whole of it on the graphics card when there is one (gpu/regions.js), else here
    let labels = DEPTH_REGIONS.gpu && DEPTH_REGIONS.gpu.findObjects ? DEPTH_REGIONS.gpu.findObjects(found.masks, found.w, found.h, outW, outH) : null;
    if (!labels) labels = upsampleLabels(signatures(pickObjects(found.masks, found.w, found.h), found.w, found.h), found.w, found.h, outW, outH);
    state.objects = { w: outW, h: outH, labels };
    return state.objects.labels;
  } catch (e) {
    post({ id, type: 'notice', message: tr('object_edges_are_not_available_message', { message: e.message }) });
    return null;
  }
}

// The camera view's multi-view merge only needs a depth to steer by. For raw photos the full depth is measured the engine's way (many views, minutes on a slow machine), so the picture
// is not held up for it: a quick plain measurement stands in (`depthFast`) until something needs the real depth (depth of field, the depth map, a render), which measures it then.
async function ensureViewDepth(id) {
  if (state.depth) return true;
  const style = resolveDepthStyle(state.settings.depthStyle);
  if (state.pp || state.userDepth || style === 'classic' || hook('forceFullDepth')) return ensureDepth(id);
  const samplerJob = makeJobGuard(() => state.sampler);
  if (!(await ensureRefocusViews(id)) || samplerJob.stale()) return false;
  if (state.depth) return true;
  const quick = await measureClassic(id, true, () => {});
  if (!quick || samplerJob.stale()) return false;
  state.depthRaw = quick;
  state.depthFast = true;
  applyDepthSmoothing();
  return !!state.depth;
}

// One measurement at a time: a second caller (a render, the depth map, a click) while one runs waits for it instead of measuring again.
async function ensureDepth(id) {
  if (state.depth && !state.depthFast) return true;
  const sampler = state.sampler;
  if (state.depthJob && state.depthJob.sampler === sampler) return state.depthJob.promise;
  const promise = measureDepthOnce(id).finally(() => {
    if (state.depthJob && state.depthJob.promise === promise) state.depthJob = null;
  });
  state.depthJob = { sampler, promise };
  return promise;
}

// The speed report: a stage's time, and where it ran.
function postTiming(stage, ms) {
  post({ type: 'timing', stage, ms, where: state.gpu ? (hardwareGpu() ? tr('graphics_card') : tr('software_renderer')) : tr('processor') });
}

// What the speed report says about this computer.
function speedFacts() {
  return {
    renderer: state.gpu ? tr('gpu_name', { name: state.gpu.name }) : 'CPU',
    hardware: hardwareGpu(),
    depth: state.depthReport ? { ...state.depthReport, stages: state.depthReport.stages.map(({ stage, alpha, w, h }) => ({ stage, ...depthStats(alpha, w, h) })) } : null,
    fallbacks: [...(state.cpuFallbacks || new Map())].map(([step, error]) => [step, String(error).slice(0, 120)]),
    cores: (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 0,
    memoryGB: (typeof navigator !== 'undefined' && navigator.deviceMemory) || null,
  };
}

// The measurement of a photo's depth, timed (one that was kept or recalled takes no time and is not counted).
async function measureDepthOnce(id) {
  const started = performance.now();
  const ok = await measureDepthTimed(id);
  const ms = performance.now() - started;
  if (ok && ms > 50) postTiming('depth', ms);
  return ok;
}

// The stages of a measurement are separated by a tick (`tick`) so requests that arrived meanwhile (a colour change, a view) are served between them.
async function measureDepthTimed(id) {
  if (state.depth && !state.depthFast) return true;
  const samplerJob = makeJobGuard(() => state.sampler);
  if (state.depthFast) {
    state.depthFast = false;
    state.depth = null;
    state.depthRaw = null;
  }
  if (!(await ensureRefocusViews(id)) || samplerJob.stale()) return false;
  if (!state.depth && state.userDepth && state.settings.lytroDepth !== false && state.settings.depthStyle !== 'guided') {
    const { outW, outH } = state.sampler;
    const alpha = userDepthAlpha(state.userDepth, state.sampler, state.lf.cam, 0, lensWarp(state.lens, outW, outH));
    let lo = Infinity, hi = -Infinity;
    for (const a of alpha) {
      lo = Math.min(lo, a);
      hi = Math.max(hi, a);
    }
    state.depthRaw = { alpha, confidence: new Float32Array(outW * outH).fill(1), range: [lo, hi], fromLytro: true };
    applyDepthSmoothing();
  }
  if (!state.depth && state.userDepth && hook('lytroDump')) {
    const { outW: ow, outH: oh } = state.sampler;
    hook('lytroDump')(userDepthAlpha(state.userDepth, state.sampler, state.lf.cam, 0, lensWarp(state.lens, ow, oh)), ow, oh);
  }
  if (!state.depth) {
    const { outW, outH } = state.sampler;
    // Normal quality: the plain cost volume, about twice as fast; high adds
    // occlusion-aware matching and edge-aware filtering (core/depth.js).
    const fast = state.settings.depthQuality !== 'high';
    // The default is Lytro Desktop's style ('match'): raw photos with the engine's ray tables measure depth the engine's way (its views and its estimator,
    // core/enginedepth.js: within 0.05 of Lytro Desktop's own pictures, the blend scores worse), on the CPU too; other photos get the Lytro-style estimator. Without a
    // real GPU that estimator would take minutes, so classic alone is measured there. 'Blended' (combined) mixes the classic and the Lytro-style depth
    // (core/depthcombine.js) when chosen.
    const engineDefault = engineDepthAvailable();
    let style = resolveDepthStyle(state.settings.depthStyle);
    if ((style === 'combined' || (style === 'match' && !engineDefault)) && !hardwareGpu() && !hook('forceStyle')) style = 'classic';
    // This method measured with these settings before (in this session, or kept with the photo): its depth is used as it was.
    const methodKey = depthMethodKey(style);
    const recalled = state.depthMethods && state.depthMethods.get(methodKey);
    if (recalled && recalled.w === outW && recalled.h === outH) {
      if (state.settings.depthObjects) await findObjects(id);
      // Another photo (or a new grid) was set up while the objects were found: its depth must not be replaced by this one's.
      if (samplerJob.stale()) return false;
      state.depthParts = recalled.parts || null;
      state.depthRaw = recalled.raw;
      state.depthFast = false;
      applyDepthSmoothing();
      post({ type: 'depthReady', reapply: true, openSeq: state.openSeq });
      if (methodDepthModel(state.settings.depthStyle)) await ensureModelDepth(id);
      return true;
    }
    // Object outlines for the depth edges (high quality only; Camera > Depth).
    state.depthParts = null;
    state.cpuFallbacks = new Map();
    const tDepth = Date.now();
    const lap = {};
    DEPTH_REGIONS.objects = state.settings.depthObjects ? await findObjects(id) : null;
    await tick();
    if (samplerJob.stale()) return false; // another photo was opened meanwhile: stop at this stage boundary
    const report = (from, to) => (p) => post({ id, type: 'progress', stage: tr('measuring_depth'), progress: from + (to - from) * p });
    if (style === 'combined' || style === 'match') {
      const kept = state.depthCacheIn && state.depthCacheIn.alpha.length && state.depthCacheIn.key === depthCacheKey() && style === 'match' && engineDepthAvailable() ? state.depthCacheIn : null;
      // With the processed version kept, the depth views are not rendered again; only their raster size is needed.
      if (kept) state.engineViews = Object.assign([], { raster: { w: kept.w, h: kept.h } });
      else await prepareEngineViews(id);
      await tick();
    if (samplerJob.stale()) return false; // another photo was opened meanwhile: stop at this stage boundary
    }
    lap.views = Date.now() - tDepth;
    try {
      if (style === 'combined') {
        const classic = await measureClassic(id, fast, report(0, 0.4));
        lap.classic = Date.now() - tDepth - lap.views;
        await tick();
    if (samplerJob.stale()) return false; // another photo was opened meanwhile: stop at this stage boundary
        const tMatch = Date.now();
        const match = await measureLytro(report(0.4, 0.95));
        if (samplerJob.stale()) return false;
        lap.match = Date.now() - tMatch;
        lap.inFrame = state.frameMs;
        if (match && classic) {
          state.depthParts = { classic: classic.alpha, match: match.alpha, outW, outH };
          const tCombine = Date.now();
          state.depthRaw = { ...match, engineMap: undefined, alpha: combineDepth(classic.alpha, match.alpha, outW, outH, undefined, state.settings.depthBlend ?? 0.5) };
          lap.combine = Date.now() - tCombine;
        } else {
          state.depthRaw = classic || match || (await measureClassic(id, fast, report(0, 1), true));
        }
      } else if (style === 'match') {
        const matched = await measureLytro(report(0, 1));
        if (samplerJob.stale()) return false;
        state.depthRaw = matched || (await measureClassic(id, fast, report(0, 1)));
      } else {
        state.depthRaw = await measureClassic(id, fast, report(0, 1));
      }
    } finally {
      DEPTH_REGIONS.objects = null;
    }
    // 'Lytro edges, our depth': Lytro Desktop's depth regions filled with our depth (core/depthguide.js), for photos that carry its map.
    if (state.settings.depthStyle === 'guided' && state.userDepth && state.depthRaw) {
      const guide = userDepthAlpha(state.userDepth, state.sampler, state.lf.cam, 0, lensWarp(state.lens, outW, outH));
      state.depthRaw = { ...state.depthRaw, alpha: guideDepthEdges(state.depthRaw.alpha, guide, outW, outH) };
    }
    // Lytro Desktop puts depth edges on the picture's edges (a joint adaptive
    // filter and an MRF in its engine): the same here, on the depth as finally
    // measured, so every style gets it.
    await tick();
    if (samplerJob.stale()) return false; // another photo was opened meanwhile: stop at this stage boundary
    if (samplerJob.stale()) return false;  // another photo was opened (or the detail changed) meanwhile
    const tSettle = Date.now();
    settleDepth(outW, outH, lap);
    state.depthFast = false;  // a quick measurement made while this one ran is replaced by it
    lap.settle = Date.now() - tSettle;
    if (state.depthRaw && state.depthMethods) {
      state.depthMethods.set(depthMethodKey(style), { raw: state.depthRaw, parts: state.depthParts, w: outW, h: outH });
      if (style === 'classic') postDepthCache();
    }
    post({ type: 'depthReady', openSeq: state.openSeq });  // (main.js re-applies a click to focus on it)
    if (methodDepthModel(state.settings.depthStyle)) await ensureModelDepth(id);
    // Where the time went, and a warning when a GPU step fell back to the CPU.
    console.info(`Depth measured in ${((Date.now() - tDepth) / 1000).toFixed(1)} s (${style}; ${state.gpu ? `GPU ${state.gpu.name || ''}${hardwareGpu() ? '' : ' (software)'}` : 'no GPU'}): ${JSON.stringify(lap)}`);
    if (state.cpuFallbacks && state.cpuFallbacks.size) {
      post({ id, type: 'notice', message: tr('the_depth_was_measured_partly_on', { value: [...state.cpuFallbacks].map(([k, v]) => `${k} (${v})`).join('; ') }) });
    } else if (state.gpu && !hardwareGpu()) {
      post({ id, type: 'notice', message: tr('this_computer_has_no_graphics_card') });
    }
  }
  if (hook('depthOverride') && state.depth) state.depth = { ...state.depth, alpha: hook('depthOverride') };
  return true;
}

// The depth cost volume on the graphics card, left there for the solver (engineCostVolumeResident); as an array (read back after every four labels) if that
// cannot be done, and the CPU's if neither can.
function gpuCostVolume(views, w, h, labels) {
  try {
    return engineCostVolumeResident(state.gpu, views, w, h, labels);
  } catch (e) {
    console.warn('The cost volume could not stay on the GPU:', e && e.message);
  }
  try {
    return engineCostVolumeGpu(state.gpu, views, w, h, labels);
  } catch (e) {
    gpuFellBack(tr('the_depth_cost_volume'), e);
    throw e;
  }
}

// A GPU step that failed and was done on the CPU instead (much slower): remembered, and told to the user once the depth is measured.
function gpuFellBack(what, e) {
  (state.cpuFallbacks ||= new Map()).set(what, (e && e.message) || String(e));
  console.warn(`${what}: the GPU failed, using the CPU:`, e);
}

// True when the GPU is a real graphics card; software renderers (SwiftShader,
// llvmpipe) are too slow for the Lytro-style depth.
function hardwareGpu() {
  return !!state.gpu && !/swiftshader|llvmpipe|software|softpipe/i.test(state.gpu.name || '');
}

// The classic depth (plain cost volume; high quality adds occlusion-aware
// matching, a coarse match and edge-aware filtering). On the GPU when there is
// one. Returns the finished, unsmoothed depth.
async function measureClassic(id, fast, progress) {
  const { outW, outH } = state.sampler;
  setDepthStyle('classic');
  DEPTH_PASSES.on = false;
  // The coarse-first search over the trial depths (core/depth.js searchPlanner); settings.fastSearch = false measures every one.
  DEPTH_FAST_SEARCH.on = state.settings.fastSearch !== false;
  if (state.gpu) {
    progress(0);
    // The cost volume on the GPU takes most of the time; the two (fine and
    // coarse) measurements share the bar, then the clean-up steps follow.
    const coarseOn = !fast && DEPTH_COARSE.on;
    const share = (from, to) => (p) => progress(from + (to - from) * p);
    const rgb = centerView();
    const center = luminance(rgb);
    const guide = depthGuide(center);
    const floor = brightnessFloor(center);
    let measured = state.gpu.measureDepth({ ...DEPTH_SEARCH, occlusion: !fast, guided: !fast, floor, guide, onProgress: share(0, coarseOn ? 0.45 : 0.8) });
    if (!fast && DEPTH_COARSE.on) {
      // The coarse match for far out-of-focus texture (core/depth.js).
      const coarse = state.gpu.measureDepth({ ...DEPTH_SEARCH, window: DEPTH_SEARCH.window + 1, detail: DEPTH_COARSE.detail, blur: DEPTH_COARSE.blur, occlusion: false, guided: true, floor, guide, onProgress: share(0.45, 0.8) });
      measured = combineCoarse(measured, coarse);
    }
    // The weighted median runs at both qualities: without it wrong matches in dark or blank parts stayed as blotches. The region clean-up runs with High quality only: at
    // Normal quality its flat regions and smoothed ramps made the depth splotchy (soft blobs over surfaces that are not flat).
    return finishDepth(measured, outW, outH, guide, { refine: true, regions: !fast, color: depthColorGuide(rgb), median: state.gpu.weightedMedian.bind(state.gpu), fill: state.gpu.edgeAwareFill.bind(state.gpu), onProgress: share(0.8, 1) });
  }
  const opts = { ...(fast ? { occlusion: false, guided: false } : {}), onProgress: progress };
  // Without a graphics card the trial depths are scored by a few helper workers side by side (js/depthpool.js): the same scores as one worker makes in turn.
  const views = state.refocusViews;
  const helpers = state.settings.depthHelpers === false || typeof Worker === 'undefined' || !poolable() ? 0 : depthHelperCount(typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0, views.length, outW * outH);
  if (helpers > 0) {
    const pool = await createDepthPool(helpers);
    if (pool) {
      try {
        const done = await estimateDepthPooled(views, outW, outH, opts, pool);
        if (done) return done;
      } catch (e) {
        console.warn('The helper workers could not measure the depth; measuring it here:', e && e.message);
      } finally {
        pool.close();
      }
    }
  }
  return estimateDepth(views, outW, outH, opts);
}

// The views the maker's tool measures depth from (read off its stack files: the seven perspective images
// sit at the center and at six points 0.4 of a lens pitch away, at 30, 90 ... 330 degrees; its u and v are in
// lens pitches, checked against the parallax of those images). The center is the middle one.
// The engine's depth views (CreateSubApertureImages): a window of radius 0.12 lens pitches centred at each point of the ring (radius 0.25, every 45 degrees) and at the center, every ray taken
// through the geometry table and the ray table and placed at lambda 0 (RefocusSimpleMultiAperture, cfg 0x380 and 0x2660 on), rendered on the sampler's raster.
// Sharpening amount of the raw picture the depth views are rendered from (fitted: the engine's depth from our views is closest at 0.3 to 0.4; 0.25 and 0.5 are worse).
const VIEW_SHARPEN = 0.2;
// The engine's depth views are smoothed by its reconstruction filter at lambda 0 (fitted on b4-2 against the engine's views: separable, normalised).
const VIEW_KERNEL = [0.1688, 0.6624, 0.1688];
const DEPTH_VIEW_RING = [0, 45, 90, 135, null, 180, 225, 270, 315];
// The engine's depth path needs the photo's own tables; settings.engineViews = false (or the debug hooks) turns it off.
function engineDepthAvailable() {
  const { lf } = state;
  const dbg = debugFlags();
  return !!lf && state.settings.engineViews !== false && dbg.engineViews !== false && !dbg.noExact && !state.pp && !!lf.geometryBytes && !!lf.rayWarpBytes && !!lf.metadata;
}

// The engine's demodulation plane for the photo (core/enginemod.js): the white image run through the engine's Fit (hot pixel list, per-colour means, response curve, disk
// centre rescale). settings.engineModulation = false (or __lytro.rawModulation) keeps the plain white image.
// The last demodulation plane built (see loadModulation), with what it was built from. The plane is a 16 bit value per sensor pixel: a full ILLUM sensor is 83 MB, kept
// as one entry, and not at all for something larger than 128 MB.
let modulationCache = null;
// (The plane and the frame it is read with are both held, so both count.)
const MODULATION_CACHE_BYTES = 256 * 1024 * 1024;
function modulationKey(raw, hot, lf) {
  const { cam, grid } = lf;
  return [
    hashBytes(raw), raw.length, hot ? hot.length : 0, hot ? hashBytes(Int32Array.from(hot.flat ? hot.flat() : hot)) : 0,
    cam.width, cam.height, JSON.stringify([cam.black, cam.white, cam.wb, cam.cfa]), JSON.stringify(grid), state.gpu ? 'g' : 'c', VERSION,
  ].join('|');
}

async function loadModulation(lf) {
  const raw = await lf.readModulation();
  const dbg = debugFlags();
  if (!raw || dbg.rawModulation || state.settings.engineModulation === false) return raw;
  let hot = null;
  try {
    hot = lf.readHotPixels ? await lf.readHotPixels() : null;
  } catch {
    hot = null;
  }
  try {
    let plane = null;
    // The plane depends only on the camera's white image, its hot pixel list, the sensor's black and white levels and the lens grid, not on the photo: the next photo of the
    // same camera at the same zoom and focus finds it here (the last one is kept while it is small enough to keep).
    const key = modulationKey(raw, hot, lf);
    if (modulationCache && modulationCache.key === key && modulationCache.plane) {
      plane = modulationCache.plane;
      plane.frame = raw;
      return plane;
    }
    // On the graphics card where there is one (gpu/enginemod.js): the same plane to within 32 bit precision, without the six passes over the sensor on the CPU.
    if (state.gpu && state.settings.engineModulationGpu !== false && !dbg.noGpuModulation && engineModulationGpuAvailable(state.gpu, lf.cam)) {
      try {
        plane = engineModulationGpu(state.gpu, raw, lf.cam, state.dev, lf.grid, hot);
      } catch (e) {
        console.warn('The modulation plane could not be built on the GPU; using the CPU:', e && e.message);
        plane = null;
      }
    }
    if (!plane) plane = engineModulation(raw, lf.cam, state.dev, lf.grid, hot);
    // the engine's white balance reads the plain frame (its image is divided by the frame over its mean), not the demodulation plane
    plane.frame = raw;
    modulationCache = plane.byteLength + (plane.frame ? plane.frame.byteLength : 0) <= MODULATION_CACHE_BYTES ? { key, plane } : null;
    return plane;
  } catch (e) {
    console.error('ENGINEMOD failed', e && e.message);
    return raw;
  }
}

async function prepareEngineViews(id) {
  state.engineViews = null;
  const { lf, dev, sampler } = state;
  const lfJob = makeJobGuard(() => state.lf);
  const dbg = debugFlags();
  // On by default for raw photos (settings.engineViews = false turns it off): the GPU ray splat when there is one (gpu/lytroengine.js, agrees with the CPU to about 1 %), else the CPU (about a minute on a full sensor).
  if (!lf || !engineDepthAvailable() || dbg.noExact || state.pp || !lf.geometryBytes || !lf.rayWarpBytes || !lf.metadata) return;
  if (!state.vignetting) state.vignetting = estimateVignetting(lf.raw, lf.cam, dev, lf.grid);
  if (state.modulation === undefined) {
    const loaded = lf.readModulation ? await loadModulation(lf) : null;
    if (lfJob.stale()) return;
    state.modulation = loaded;
  }
  if (!state.modulation) return;
  // the engine's aperture raster (256 x 256, dumped from MNOAPTask): discs of radius 7.65 cells = 0.06 pitches around the 0.25 ring
  const radius = 0.06;
  const ring = 0.25;
  const views = DEPTH_VIEW_RING.map((deg) => ({ deg, u: deg === null ? 0 : ring * Math.cos((deg * Math.PI) / 180), v: deg === null ? 0 : ring * Math.sin((deg * Math.PI) / 180), r2: radius * radius }));
  // The engine measures depth on its own raster: one sample per lens pitch over the whole sensor (the standardized image over the pitch), texel (i, j) centred at ((i + 0.5) / W, (j + 0.5) / H) of the sensor.
  const raster = !dbg.noEngineRaster;
  const W = raster ? Math.round(lf.cam.width / lf.grid.pitch) : sampler.outW;
  const H = raster ? Math.round(lf.cam.height / lf.grid.pitch) : sampler.outH;
  const tViews = Date.now();
  let blurredOnGpu = false;
  const sp = lytroSplat({
    modulation: state.modulation,
    geoTable: parseGeometryTable(lf.geometryBytes),
    raw: lf.raw, cam: lf.cam, dev, grid: engineLatticeIdx(lf), sampleGrid: { ...lf.grid, ox: 0, oy: 0, rotation: 0 }, sampler, vignetting: state.vignetting, depth: new Float32Array(W * H), scale: 1, lens: null, W, H,
    rayWarp: (state.rayWarpEdof ||= parseRayWarp(lf.rayWarpBytes, lf.cam.width, lf.cam.height, { tilt: false, chief: true })),
    onProgress: (p) => post({ id, type: 'progress', stage: tr('rendering_the_depth_views'), progress: p }),
  }, { ...LYTRO_SPLAT, exact: true, bisg: !dbg.noBisg, aperture: engineAperture(lf.cam, EXACT_APERTURE_FRACTION), gpu: state.gpu && !dbg.noGpuEngine && !dbg.noGpuViews ? (input) => {
      try {
        // the blur after the splat runs there too, before the read-back
        const kx = VIEW_KERNEL;
        const ky = VIEW_KERNEL;
        const onGpu = !dbg.noGpuBlur;
        const blur = onGpu ? { kx, ky, keepRaw: !!dbg.blurCheck } : null;
        const acc = lytroSplatGpu(state.gpu, blur ? { ...input, viewBlur: blur } : input, (p) => post({ id, type: 'progress', stage: tr('rendering_the_depth_views'), progress: p }));
        if (acc && blur && blur.raw) {
          // test hook (dbg.blurCheck): the GPU's blurred views against the CPU's blur of the same unblurred views
          let worst = 0;
          let sum = 0;
          const per = W * H * 4;
          for (let v = 0; v < input.views.length; v++) {
            const ref = blur.raw.slice(v * per, (v + 1) * per);
            filterPremultiplied(ref, W, H, kx, ky);
            for (let i = 0; i < per; i++) {
              const d = Math.abs(ref[i] - acc[v * per + i]);
              if (d > worst) worst = d;
              sum += d;
            }
          }
          setHook('blurCheckResult', { worst, mean: sum / (per * input.views.length), views: input.views.length, W, H });
          console.info('BLURCHECK', JSON.stringify(hook('blurCheckResult')));
        }
        if (acc) {
          state.lytroGpu = true;
          blurredOnGpu = onGpu;
        }
        return acc;
      } catch (e) {
        gpuFellBack(tr('rendering_the_depth_views'), e);
        return null;
      }
    } : null, views, sensorRaster: raster, sharpen: { ...LYTRO_SPLAT.sharpen, amount: VIEW_SHARPEN } });
  if (dbg.logTime) console.error('VIEWS_MS', Date.now() - tViews);
  const pitch = lf.grid.pitch;
  const list = sp.views.map((acc, k) => {
    const rgb = new Float32Array(W * H * 3);
    if (!blurredOnGpu) filterPremultiplied(acc, W, H, VIEW_KERNEL, VIEW_KERNEL);
    const filled = fillHoles(acc, W, H);
    for (let p = 0; p < W * H; p++) {
      const a = acc[4 * p + 3];
      for (let c = 0; c < 3; c++) rgb[3 * p + c] = filled ? filled[4 * p + c] : acc[4 * p + c] / (a || 1);
    }
    return { u: views[k].u * pitch, v: views[k].v * pitch, rgb, gain: 1, detail: state.settings.detail };
  });
  if (raster) list.raster = { w: W, h: H };
  if (hook('awbDump')) hook('awbDump')(list, W, H);
  state.engineViews = list;
}

function depthViews() {
  if (state.engineViews) return state.engineViews;
  const pitch = state.lf.grid.pitch;
  // The tnt engine's own set (GetBlitzenVersion1Configuration: sub-aperture radius 0.25, step 45): a ring of eight views at 0.25 lens
  // pitches, 45 degrees apart, and the center. Measured against its depth map this gives the closest depth (MAE 0.93 lambda against 1.0 for the stack's seven views at 0.4).
  const radius = 0.25;
  return [0, 45, 90, 135, null, 180, 225, 270, 315].map((deg) => {
    const u = deg === null ? 0 : radius * pitch * Math.cos((deg * Math.PI) / 180);
    const v = deg === null ? 0 : radius * pitch * Math.sin((deg * Math.PI) / 180);
    const raw = renderDisc(u, v, 0);
    return { u, v, rgb: state.gpu || DEPTH_PASSES.engineView ? raw : equalize(raw), gain: 1, detail: state.settings.detail };
  });
}

// The colour matrix of the engine's depth views (its final image pipeline: camera colour matrix on the engine's colour units, then the HDTV gamma).
function engineViewMatrix() {
  const ccm = state.lf && state.lf.cam && state.lf.cam.ccm;
  if (state.pp || !state.engineScale || !Array.isArray(ccm) || ccm.length !== 9) return null;
  // the views: the stored matrix (as-shot temperature) with the engine's gains over the camera's (b4-2 against the engine's views: colour error 0.0120 -> 0.0067); the final picture takes its matrix at the engine's temperature instead
  const cct = debugFlags().viewCct;
  const base = cct ? blendedCcm(state.lf.cam.perCcm, cct, ccm) : ccm;
  const rel = engineWbRel(state.settings);
  return base.map((v, i) => v * state.engineScale[i % 3] * rel[i % 3]);
}

// The Lytro-style depth (core/depthmatch.js): on the GPU when there is one,
// and on the CPU if the GPU cannot do it. Returns the finished, unsmoothed depth.
// The processed version of the photo (core/processed-cache.js): what the depth the engine's way was measured with. A cache with another key is not used. The key holds the cache
// revision (core/cacherev.js), not the app's version, so a new release keeps the caches of the last.
const depthCacheKey = () => cacheKeys.depthCacheKey(state);
// What a measured depth depends on (core/cachekeys.js).
const depthMethodKey = (style) => cacheKeys.depthMethodKey(state, style);

function depthCacheFor(raster) {
  return cacheKeys.depthCacheFor(state.depthCacheIn, depthCacheKey(), raster);
}
// What opening the photo works out (the engine's colour units and white balance, from its modulation frame), kept with the photo so reopening it does not read and
// process that frame (about 3 s on a full sensor). The key says what it was worked out with.
const openCacheKey = () => cacheKeys.openCacheKey(state);
const finite3 = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
function usableOpenCache(o) {
  if (!o || o.key !== openCacheKey() || !finite3(o.scale)) return null;
  if (o.wb && !(finite3(o.wb.gains) && finite3(o.wb.rel) && Number.isFinite(o.wb.cct))) return null;
  return o;
}
// Tells the page to keep the measurement (and the focus offset, and what opening worked out) with the photo.
function postDepthCache() {
  if (state.pp || !state.lf || !state.lf.photoId) return;
  const kept = state.depthCacheIn && state.depthCacheIn.alpha.length && state.depthCacheIn.key === depthCacheKey() ? state.depthCacheIn : null;
  const c = state.depthCacheOut || kept;
  const open = state.openOut || undefined;
  // the Illuminator method's depths (the engine style's is the main one above), copied for the message
  const extra = [];
  for (const [key, e] of state.depthMethods || []) {
    if (JSON.parse(key).style !== 'classic' || !e.raw.alpha || !e.raw.confidence) continue;
    extra.push({ key, w: e.w, h: e.h, range: e.raw.range, flat: !!e.raw.flat, alpha: Float32Array.from(e.raw.alpha), confidence: Float32Array.from(e.raw.confidence) });
  }
  const lens = state.lensOut || (state.lensCacheIn && state.lensCacheIn.key === lensKey() ? state.lensCacheIn : null);
  // what the depth models made for the photo (core/cachekeys.js modelDepthKey)
  const models = [...(state.modelMaps || [])].map(([key, m]) => ({ key, w: m.w, h: m.h, rel: Float32Array.from(m.rel) }));
  if (!c && !open && !extra.length && !lens && !models.length) return;
  const alpha = c ? Float32Array.from(c.alpha) : new Float32Array(0);
  const focusOffset = Number.isFinite(state.focusOffset) ? state.focusOffset : c && c.focusOffset;
  const lensCopy = lens ? { ...lens, dx: Float32Array.from(lens.dx), dy: Float32Array.from(lens.dy) } : undefined;
  post({ type: 'cache', photoId: state.lf.photoId, openSeq: state.openSeq, cache: { key: c ? c.key : depthCacheKey(), w: c ? c.w : 0, h: c ? c.h : 0, alpha, focusOffset, open, extra, lens: lensCopy, models } }, [alpha.buffer, ...models.map((m) => m.rel.buffer), ...extra.flatMap((e) => [e.alpha.buffer, e.confidence.buffer]), ...(lensCopy ? [lensCopy.dx.buffer, lensCopy.dy.buffer] : [])]);
}

async function measureLytro(progress) {
  const samplerJob = makeJobGuard(() => state.sampler);
  const raster = state.engineViews && state.engineViews.raster;
  const { outW, outH } = raster ? { outW: raster.w, outH: raster.h } : state.sampler;
  setDepthStyle('match');
  DEPTH_PASSES.on = true;
  // The maker's tool measures whole lambda labels from -35 up to three past the whole part of the lens's
  // infinity lambda (the stack's maxLambda is that rounded up to a multiple of four). The GPU holds 64.
  const infinity = state.lf && state.lf.cam && state.lf.cam.capture && state.lf.cam.capture.infinityLambda;
  const top = Number.isFinite(infinity) ? Math.min(100, Math.floor(infinity) + 3) : 8;
  DEPTH_PASSES.top = Math.max(top, DEPTH_PASSES.first + 8);
  if (debugFlags().logTop) console.log('LYTRO_TOP', infinity, top, DEPTH_PASSES.top);
  DEPTH_PASSES.step = Math.max(1, Math.ceil((DEPTH_PASSES.top - DEPTH_PASSES.first + 1) / 64));
  Object.assign(DEPTH_SEARCH, { min: DEPTH_PASSES.first * DEPTH_PASSES.lambda, max: DEPTH_PASSES.top * DEPTH_PASSES.lambda });
  // The maker's tool compares the views as they are: linear light, full scale (1.0) at the sensor's clip level,
  // no brightness curve and no smoothing (its cost cap 0.2, blown-out level 0.95 and flat level 0.15 are in those units).
  Object.assign(DEPTH_LCOST, { gamma: 1, normQ: 0, fixedTop: state.dev.clip || 1 });
  DEPTH_PASSES.noisy = 0.075;
  DEPTH_PASSES.engineView = engineViewMatrix();
  if (debugFlags().printGrid) console.error("ENGINEVIEW", JSON.stringify(DEPTH_PASSES.engineView));
  {
    // debug overrides of the estimator's constants
    const o = debugFlags();
    if (o.cbca) Object.assign(DEPTH_CBCA, o.cbca);
    if (o.trws) Object.assign(DEPTH_TRWS, o.trws);
    if (o.lcost) Object.assign(DEPTH_LCOST, o.lcost);
    if (o.passes) Object.assign(DEPTH_PASSES, o.passes);
  }
  let measured = null;
  const kept = depthCacheFor(raster);
  if (kept) {
    measured = { alpha: Float32Array.from(kept.alpha), cost: null, meanCost: null };
    state.depthCacheOut = { key: kept.key, w: kept.w, h: kept.h, alpha: kept.alpha };
  }
  let engineMeasured = false;
  if (!measured && raster && state.engineViews) {
    engineMeasured = true;
    // The engine's own estimator on its views (core/enginedepth.js): in the engine's order, the centre last.
    const colors = viewColors(depthViews(), outW * outH, outW, outH);
    const ordered = [0, 1, 2, 3, 5, 6, 7, 8, 4].map((i) => colors[i]);
    const labelValues = engineLabels(Number.isFinite(infinity) ? infinity : 5);
    // Without a graphics card the cost volume (the largest step on the CPU) is made by helper workers taking bands of rows (js/costpool.js), the same volume.
    let sharedCost = null;
    if (!(state.gpu && !debugFlags().noGpuCost) && state.settings.depthHelpers !== false && typeof Worker !== 'undefined') {
      const helpers = costHelperCount(typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0, outW * outH);
      if (helpers > 0) sharedCost = await pooledCostVolume(ordered, outW, outH, labelValues, helpers, (p) => progress(0.3 * p));
    }
    // Another photo was opened (or the grid changed) while the helpers ran: this depth belongs to a picture that is gone, and its cache must not carry the new photo's key.
    if (samplerJob.stale()) return null;
    const lam = engineDepthMap(ordered, outW, outH, labelValues, (stage, p) => progress(p), state.gpu && !debugFlags().noGpuCost ? gpuCostVolume : sharedCost ? () => sharedCost : null, state.gpu && !debugFlags().noGpuSolve ? (cost, guide, w, h, labels, prog) => { try { return engineSolveGpu(state.gpu, cost, guide, w, h, labels, prog); } catch (e) { gpuFellBack(tr('the_depth_solver'), e); throw e; } } : null);
    // pixels of blown-out highlights have no cost to solve from: they take their surroundings' depth (core/enginedepth.js fillBlownDepth)
    const filled = fillBlownDepth(lam, ordered[8], outW, outH);
    measured = { alpha: mapF32(filled, (v) => v * LAMBDA_TO_ALPHA), cost: null, meanCost: null };
  }
  if (engineMeasured && measured) {
    state.depthCacheOut = { key: depthCacheKey(), w: raster.w, h: raster.h, alpha: measured.alpha };
    postDepthCache();
  }
  if (!measured && state.gpu) {
    try {
      measured = measureMatchGpu(state.gpu, depthViews(), outW, outH, { onProgress: progress });
    } catch (e) {
      gpuFellBack(tr('matching_the_depth_views'), e);
    }
  }
  if (!measured) measured = measureMatch(depthViews(), outW, outH, { onProgress: progress });
  if (raster && measured) {
    // On the engine's raster the measurement is final as the engine leaves it (sub label estimate, 3 x 3 median); it is read into the picture's frame the way the engine reads its own map.
    const lam = mapF32(measured.alpha, (a) => a / LAMBDA_TO_ALPHA);
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of lam) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const map = { width: outW, height: outH, data: mapF32(lam, (v) => (v - lo) / (hi - lo || 1)), min: lo, max: hi };
    if (hook('rasterDump')) hook('rasterDump')(lam, outW, outH, state.userDepth);
    const dbg = debugFlags();
    const tFrame = Date.now();
    const fr = engineDepthInFrame(map, state.sampler, state.lf.cam, 5, dbg.dmSimilar ?? 0.8, dbg.dmLevel ?? D5_LEVEL, true);
    state.frameMs = Date.now() - tFrame;
    const n = state.sampler.outW * state.sampler.outH;
    return { alpha: fr.plain, confidence: new Float32Array(n).fill(1), range: [DEPTH_SEARCH.min, DEPTH_SEARCH.max], engineMap: map };
  }
  return finishDepth(measured, outW, outH, null, { refine: false, min: DEPTH_SEARCH.min, max: DEPTH_SEARCH.max });
}


// The measured depth, smoothed by the Depth > Smoothing setting (edge-aware,
// guided by the picture). Re-run when the setting changes.
// The depth map moved to meet the camera's ray correction (core/raywarp.js).
function rayWarpShift() {
  const warp = activeRayWarp();
  if (warp && !state.depthRaw.fromLytro && FOCUS_FIELD.own && hook('ownShift') === undefined) return (hook('extraOffset') || 0) * LAMBDA_TO_ALPHA;
  if (warp && !state.depthRaw.fromLytro && hook('ownShift') !== undefined) return hook('ownShift') * LAMBDA_TO_ALPHA + (hook('extraOffset') || 0) * LAMBDA_TO_ALPHA;
  return (warp ? warp.alphaShift(state.lf.grid, state.lf.cam.width, state.lf.cam.height) : 0) + (hook('extraOffset') || 0) * LAMBDA_TO_ALPHA;
}

// The camera's ray correction, for depth maps that came with Lytro Desktop's
// pictures: they were measured with it in. A depth map measured here is
// consistent with the plain rays.
function activeRayWarp() {
  if (hook('noRayWarp')) return null;
  return state.rayWarp && state.depthRaw && (state.depthRaw.fromLytro || FOCUS_FIELD.own) && state.lf && state.lf.grid ? state.rayWarp : null;
}

// The depth map's change for the rays' field curvature (core/raywarp.js
// focusAt), per depth map pixel, in focus units; null when there is none.
function rayWarpField(outW, outH) {
  const warp = activeRayWarp();
  const own = !!warp && !state.depthRaw.fromLytro && FOCUS_FIELD.own;
  if (!warp || !(own || (FOCUS_FIELD.on && FOCUS_FIELD.gain))) return null;
  const gain = own ? -1 : FOCUS_FIELD.gain;
  const key = `${outW}x${outH}:${gain}:${own}:${FOCUS_FIELD.across}x${FOCUS_FIELD.down}:${gridTag() || ''}`;
  if (state.rayField && state.rayField.key === key && state.rayField.warp === warp) return state.rayField.values;
  const { width, height } = state.lf.cam;
  const kx = state.lf.grid.pitch / width;
  const ky = state.lf.grid.pitch / height;
  const nx = FOCUS_FIELD.across;
  const ny = FOCUS_FIELD.down;
  // A depth measured here is in the frame of the plain rays; the corrected rays
  // meet at that depth plus their own offset (-e: the whole offset), so it moves by it.
  const e0 = own ? 0 : warp.focusAt(0, 0, kx, ky);
  const coarse = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      coarse[j * nx + i] = gain * LAMBDA_TO_ALPHA * (warp.focusAt(-0.49 + (0.98 * i) / (nx - 1), -0.49 + (0.98 * j) / (ny - 1), kx, ky) - e0);
    }
  }
  const values = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const fy = Math.min(ny - 1.001, Math.max(0, (((y + 0.5) / outH - 0.5) / 0.98 + 0.5) * (ny - 1)));
    const j = Math.floor(fy);
    for (let x = 0; x < outW; x++) {
      const fx = Math.min(nx - 1.001, Math.max(0, (((x + 0.5) / outW - 0.5) / 0.98 + 0.5) * (nx - 1)));
      const i = Math.floor(fx);
      const a = fx - i;
      const b = fy - j;
      values[y * outW + x] = (coarse[j * nx + i] * (1 - a) + coarse[j * nx + i + 1] * a) * (1 - b) + (coarse[(j + 1) * nx + i] * (1 - a) + coarse[(j + 1) * nx + i + 1] * a) * b;
    }
  }
  state.rayField = { key, warp, values };
  return values;
}

// Runs `fn` with the depth map placement `p` (userdepth.js DEPTH_MAP_PLACE), back to the plain one afterwards.
function withPlace(p, fn) {
  Object.assign(DEPTH_MAP_PLACE, p);
  try {
    return fn();
  } finally {
    Object.assign(DEPTH_MAP_PLACE, { kx: 1, ky: 1, dx: 0, dy: 0 });
  }
}

// A depth map on the sampler's grid moved through the ray table's origin field (where each lens's rays start in the engine's picture, at the lens center): out(p) = alpha(p - sign * origin(p)).
function fieldPlacedGrid(alpha, w, h, sign, exact = false) {
  const rw = state.rayWarpEdof || (state.rayWarpEdof = parseRayWarp(state.lf.rayWarpBytes, state.lf.cam.width, state.lf.cam.height, { tilt: false, chief: true }));
  const { cam, grid: g } = state.lf;
  const unit = g.rowStep;
  const { xMin, yMin } = state.sampler;
  const out4 = new Float64Array(4);
  const gOut = [0, 0];
  const geo = exact && state.lf.geometryBytes && state.lf.metadata ? (state.geoTableExact ||= parseGeometryTable(state.lf.geometryBytes)) : null;
  if (geo) state.engineLattice = engineLatticeIdx(state.lf);
  const out = new Float32Array(alpha.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // sensor position of this output pixel's lens-plane point (grid axes -> sensor)
      const sx = xMin + x * unit;
      const sy = yMin + y * unit;
      const cell = rw.lens(sx / cam.width - 0.5, sy / cam.height - 0.5);
      rw.fromLens(cell, 0, 0, out4);
      let dxp = out4[0] * cam.width;
      let dyp = out4[1] * cam.height;
      if (geo) {
        // The engine's rays start at the lattice's disk centre, which is the physical lens centre less the geometry table's cell offset (G, lens pitches): a depth seen
        // through the lens centre sits at (table origin - G) in the engine's picture.
        geometryAt(geo, (sx + 0.5) / cam.width - 0.5, (sy + 0.5) / cam.height - 0.5, gOut);
        const ex = state.engineLattice;
        const gx = gOut[0] * ex.pitch;
        const gy = gOut[1] * (ex.rowStep / 0.8660254037844386);
        dxp -= Math.cos(ex.rotation) * gx - Math.sin(ex.rotation) * gy;
        dyp -= Math.sin(ex.rotation) * gx + Math.cos(ex.rotation) * gy;
        // the depth of this texel was seen from the lens's physical centre, which sits offset from the grid's by the exact lens offsets
        const off = state.exactOffsets;
        if (off) {
          const [lx, ly] = toLocal(g, sx, sy);
          const li = lensIndex(off, g, lx, ly);
          if (li >= 0) {
            dxp += off.dx[li];
            dyp += off.dy[li];
          }
        }
      }
      // the picture's frame is the sensor's
      const ox = dxp / unit;
      const oy = dyp / unit;
      const X = Math.min(w - 1.001, Math.max(0, x - sign * ox));
      const Y = Math.min(h - 1.001, Math.max(0, y - sign * oy));
      const x0 = Math.floor(X);
      const y0 = Math.floor(Y);
      const fx = X - x0;
      const fy = Y - y0;
      const q = y0 * w + x0;
      out[y * w + x] = (alpha[q] * (1 - fx) + alpha[q + 1] * fx) * (1 - fy) + (alpha[q + w] * (1 - fx) + alpha[q + w + 1] * fx) * fy;
    }
  }
  return out;
}

// The ray table's estimate of how far Lytro's lambda sits from the plain rays' (alpha; negative on these photos), whatever the depth source.
function activeRayWarpForShift() {
  const warp = state.rayWarp;
  return warp && state.lf && state.lf.grid ? warp.alphaShift(state.lf.grid, state.lf.cam.width, state.lf.cam.height) : 0;
}

// The last steps of a measured depth map: edges snapped to the picture's, then the smoothing.
function settleDepth(outW, outH, lap = {}) {
  const t0 = Date.now();
  if (EDGE_SNAP_DEPTH.on && state.depthRaw) state.depthRaw = { ...state.depthRaw, alpha: snapDepthEdges(state.depthRaw.alpha, depthColorGuide(centerView()), outW, outH) };
  // Object edges for the depth methods that do not clean up regions themselves (the engine style): depth snapped to the objects' outlines, as the classic method's
  // region cleanup does (the softening of those edges is a setting, applied with the smoothing).
  if (state.settings.depthObjects && state.depthRaw && !state.depthRaw.flat && state.objects && state.objects.w === outW && state.objects.h === outH) {
    const labels = state.objects.labels;
    const gpuSnap = DEPTH_REGIONS.gpu && DEPTH_REGIONS.gpu.snapToObjects;
    const snapped = (gpuSnap ? DEPTH_REGIONS.gpu.snapToObjects(state.depthRaw.alpha, labels, outW, outH) : null) || snapToObjects(state.depthRaw.alpha, labels, outW, outH);
    state.depthRaw = { ...state.depthRaw, alpha: snapped, objectSnapped: true };
  }
  lap.snap = Date.now() - t0;
  if (hook('finalDepthDump')) hook('finalDepthDump')(state.depthRaw.alpha, centerView(), outW, outH);
  applyDepthSmoothing();
}

// The center view equalized, as the depth filters take it as their guide: the same for every change of a depth setting, so kept for the center view.
function equalizedCenter() {
  const center = centerView();
  if (!state.equalizedCenterFor || state.equalizedCenterFor.center !== center) state.equalizedCenterFor = { center, guide: equalize(new Float32Array(center)) };
  return state.equalizedCenterFor.guide;
}

// The widest softening of object edges (pixels of the depth map; the slider's top).
const OBJECT_SOFT_MAX = 8;

// A processed photo's depth smoothing (ProcessedPicture.setSmoothing), on the graphics card where there is one.
function ppSmoothing(amount) {
  setProcessedSmoother(state.gpu && !debugFlags().noGpuProcessedSmooth ? state.gpu.smoothDepth.bind(state.gpu) : null);
  state.pp.setSmoothing(amount);
}

function applyDepthSmoothing() {
  const amount = state.settings.depthSmoothing ?? 0.3;
  if (state.pp) {
    ppSmoothing(amount);
    return;
  }
  if (!state.depthRaw) return;
  const { outW, outH } = state.sampler;
  // For the speed report: what the depth looked like at each step (dots in the depth view show there as spikes or values that are not numbers).
  const report = { style: resolveDepthStyle(state.settings.depthStyle), quality: state.settings.depthQuality ?? 'normal', smoothing: state.gpu ? tr('graphics_card') : tr('processor'), stages: [] };
  // (the stages' statistics are worked out only when the speed report asks for them: they look at every pixel's neighbors, three times, which slowed every change of a depth setting)
  const note = (stage, a) => report.stages.push({ stage, alpha: a, w: outW, h: outH });
  note('measured', state.depthRaw.alpha);
  // Values that are not numbers are filled from their neighbors first: each smoothing pass would spread one over its neighbors (core/depth.js fillNonFinite).
  const rawAlpha = fillNonFinite(state.depthRaw.alpha, outW, outH);
  const rawConf = state.depthRaw.confidence ? fillNonFinite(state.depthRaw.confidence, outW, outH) : null;
  if (rawAlpha !== state.depthRaw.alpha || rawConf !== state.depthRaw.confidence) state.depthRaw = { ...state.depthRaw, alpha: rawAlpha, confidence: rawConf };
  const raw = state.depthRaw;
  const guide = equalizedCenter();
  const smooth = state.gpu ? state.gpu.smoothDepth.bind(state.gpu) : smoothDepth;
  const smoothedRaw = smooth(raw.alpha, outW, outH, guide, { amount, confidence: raw.confidence, step: raw.flat ? DEPTH_STEP : 0 });
  note('smoothed', smoothedRaw);
  let smoothed = fillNonFinite(smoothedRaw, outW, outH);
  // Object edges: the steps at the outlines made a ramp (Camera > Depth > Object edges, Smooth edges).
  const soft = (state.settings.depthObjectSoft ?? 0.3) * OBJECT_SOFT_MAX;
  if (state.settings.depthObjects && soft > 0 && state.objects && state.objects.w === outW && state.objects.h === outH) {
    // (on the graphics card where there is one, gpu/softedges.js; here if it fails)
    let done = null;
    if (state.gpu && !debugFlags().noGpuSoftEdges) {
      try {
        if (!state.softEdges || state.softEdges.gpu !== state.gpu) state.softEdges = { gpu: state.gpu, run: softEdgesGpu(state.gpu) };
        done = state.softEdges.run(smoothed, state.objects.labels, outW, outH, soft);
      } catch (e) {
        console.warn('Smoothing the object edges on the graphics card failed; smoothing here', e);
      }
    }
    smoothed = done || softenObjectEdges(smoothed, state.objects.labels, outW, outH, soft);
  }
  const model = methodDepthModel(state.settings.depthStyle);
  if (model && state.modelDepth && state.modelDepth.id === model.id && state.modelDepth.sampler === state.sampler) {
    const shaped = shapedModelDepth();
    smoothed = fuseModelDepth(smoothed, shaped.rel, shaped.fit, state.settings.depthModelBlend ?? 1);
  }
  // Moved by the focus offset found for this photo (see superRes).
  const shift = (state.focusOffset || 0) * LAMBDA_TO_ALPHA + rayWarpShift();
  const field = rayWarpField(outW, outH);
  // Kept without the shift as well: the engine's own picture reads Lytro's depth as it is (lytroEdof).
  state.depthPlain = smoothed;
  const placed = shift || field ? mapF32(smoothed, (x, i) => x + shift + (field ? field[i] : 0)) : smoothed;
  state.depth = { ...raw, alpha: fillNonFinite(shapeDepthContrast(placed, state.settings.depthContrast ?? 0), outW, outH) };
  note('final', state.depth.alpha);
  // Local Adjustments' Depth effect on top (the parallax below follows the depth as measured and shaped, not the edit)
  const shaped = state.depth.alpha;
  applyDepthEdits({ upload: false, notify: false });
  state.depthReport = report;
  // With "Apply to perspective shift": how much farther the reshaped depth is from the measured one at each pixel (the viewpoint's parallax is changed by that).
  state.depthParallax = state.settings.depthContrastPersp && shaped !== placed ? mapF32(shaped, (x, i) => x - placed[i]) : null;
  state.depthSmoothingApplied = amount;
  state.gen++;
  if (state.gpu) {
    state.gpu.setDepth(state.depth.alpha, outW, outH);
    state.gpu.setParallax(state.depthParallax, outW, outH);
  }
}

// The depth edits (core/depthedit.js): the masks with a depth effect change the depth the blur reads (and the focus click, the depth ruler, the depth view, the depth masks
// and a processed photo's viewpoint with it). A raw photo's depth as measured and shaped is kept (state.depthEdit.base) and the edit added to a copy; a processed photo's goes through
// ProcessedPicture.setDepthEdit. Done again only when those masks change. `notify`: tell the page the depth changed (its depth ruler). Returns whether it changed.
function applyDepthEdits({ upload = true, notify = true } = {}) {
  const masks = state.depthEdits || [];
  const key = depthEditKey(masks);
  const pp = state.pp;
  if (pp) {
    if (!pp.depth || (pp.depthEditKey || '') === key) return false;
    pp.setDepthEdit(key ? depthEditFor(masks, null) : null, key);
    pp.alpha = null;
    state.ppDepthOnGpu = null;
    state.ppMaskDepth = null;
  } else {
    if (!state.depth || !state.sampler) return false;
    // (a depth made again since the last edit is the new base)
    if (!state.depthEdit || state.depth.alpha !== state.depthEdit.out) state.depthEdit = { base: state.depth.alpha, key: '', out: state.depth.alpha };
    if (state.depthEdit.key === key) return false;
    const { outW, outH } = state.sampler;
    const base = state.depthEdit.base;
    const out = key ? editedDepth(masks, base, outW, outH, { move: sceneMoveScale() }) : base;
    state.depthEdit = { base, key, out };
    state.depth = { ...state.depth, alpha: out };
    if (upload && state.gpu) state.gpu.setDepth(out, outW, outH);
  }
  state.gen++;
  if (notify) post({ type: 'depthReady', openSeq: state.openSeq });
  return true;
}

// The edit of a processed photo's depth (lambda) for ProcessedPicture.setDepthEdit: `frame`, where a tile sits in the whole picture (null for the whole picture).
function depthEditFor(masks, frame) {
  // (a tile whose masks look around, Fill and Smooth, takes its change from the whole picture's: worked out once per edit, on the photo's depth)
  let whole;
  const wholeOf = () => {
    if (whole !== undefined) return whole;
    const pp = state.pp;
    const key = depthEditKey(masks);
    if (pp && pp.depth && state.wholeDepthEdit && state.wholeDepthEdit.key === key && state.wholeDepthEdit.of === pp.depth) return (whole = state.wholeDepthEdit.change);
    whole = pp && pp.depth ? wholeDepthChange(masks, pp.depth.lambda, pp.depth.width, pp.depth.height, { move: sceneMoveScale(pp), toFocus: (l) => pp.toAlpha(l) }) : null;
    if (pp && pp.depth) state.wholeDepthEdit = { key, of: pp.depth, change: whole };
    return whole;
  };
  return (d, pic) => editedDepth(masks, d.lambda, d.width, d.height, { frame, move: sceneMoveScale(pic), scale: (pic.lambdaRange[1] - pic.lambdaRange[0]) / 2 / FOCUS_RANGE, toFocus: (l) => pic.toAlpha(l), whole: frame ? wholeOf() : null });
}

// Color-coded depth map: near is warm, far is cool.
// Depth in camera focus units for the depth view and spread overlay:
// measured for raw photos, from the file for processed ones.
async function depthSource(id) {
  if (state.pp) {
    if (!state.pp.hasDepth) throw new Error(tr('this_file_has_no_depth_map'));
    if (!state.pp.alpha) state.pp.alpha = state.pp.alphaMap();
    return { alpha: state.pp.alpha, w: state.pp.width, h: state.pp.height };
  }
  requireRaw();
  if (!(await ensureDepth(id))) return null;
  return { alpha: state.depth.alpha, w: state.sampler.outW, h: state.sampler.outH };
}

// The depth map shown: the quick measurement the live view uses comes first (a frame, at once), then the full one (the result) when it is measured.
async function depthMap({ id, grey = false, contrast = 0 }) {
  if (!state.pp && !(state.depth && !state.depthFast)) {
    const samplerJob = makeJobGuard(() => state.sampler);
    if ((await ensureViewDepth(id)) && !samplerJob.stale() && state.depth && state.depthFast) {
      const { outW, outH } = state.sampler;
      const quick = depthPixels(state.depth.alpha, grey, 0);
      post({ id, type: 'frame', preview: true, width: outW, height: outH, pixels: quick.pixels.buffer }, [quick.pixels.buffer]);
    }
  }
  const src = await depthSource(id);
  if (!src) return { cancelled: true };
  const { alpha } = src;
  if (hook('depthDump')) hook('depthDump')(alpha, src.w, src.h); // debugging aid: the depth values behind the picture
  // Raw photos: the contrast is already in the depth (shapeDepth); a processed file's depth map is shaped here.
  const { pixels, lo, hi } = depthPixels(alpha, grey, state.pp ? contrast : 0);
  post({ id, type: 'result', width: src.w, height: src.h, pixels: pixels.buffer, near: lo, far: hi }, [pixels.buffer]);
  return undefined;
}

// A depth map as colors (warm near, cool far) or gray. Contrast pulls the ends of the range in (2% and 98% of the picture, up to 30% and 70%) and adds an S curve,
// so a narrow span of depth fills the colors.
function depthPixels(alpha, grey, contrast) {
  const cut = 0.02 + 0.28 * Math.max(0, Math.min(1, contrast));
  const [lo, hi] = nthSmallestPair(alpha, Math.floor((alpha.length - 1) * cut), Math.floor((alpha.length - 1) * (1 - cut)));
  const pixels = new Uint8ClampedArray(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) {
    // alpha < 0 is nearer than the camera's focus plane.
    // 1 is nearest. The colors are the ones the depth maps on the Lytro
    // comparison page use: warm near, cool far.
    let t = 1 - Math.max(0, Math.min(1, (alpha[i] - lo) / Math.max(1e-6, hi - lo)));
    t += contrast * (t * t * (3 - 2 * t) - t);
    if (grey) {
      const v = Math.round(255 * t);
      pixels[4 * i] = v;
      pixels[4 * i + 1] = v;
      pixels[4 * i + 2] = v;
    } else {
      const ramp = (a, b) => Math.round(255 * Math.max(0, Math.min(1, Math.min(4 * t + a, -4 * t + b))));
      pixels[4 * i] = ramp(-1.5, 4.5);
      pixels[4 * i + 1] = ramp(-0.5, 3.5);
      pixels[4 * i + 2] = ramp(0.5, 2.5);
    }
    pixels[4 * i + 3] = 255;
  }
  return { pixels, lo, hi };
}

// Eyedropper: temperature and tint that make the area around view pixel
// (x, y) neutral. The area is averaged (5 x 5) so noise does not decide.
async function whiteBalanceAt({ x, y }) {
  let rgb;
  let w;
  let h;
  let matrix;
  if (state.pp) {
    const pp = state.pp;
    rgb = pp.linear(pp.images[0]);
    w = pp.width;
    h = pp.height;
    matrix = colorMatrix({ ccm: null }, { ...state.settings, useCcm: false, ccm: null });
  } else {
    requireRaw();
    rgb = centerView();
    w = state.sampler.outW;
    h = state.sampler.outH;
    matrix = colorMatrix(state.lf.cam, state.settings);
  }
  const sum = [0, 0, 0];
  let n = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const px = Math.round(x) + dx;
      const py = Math.round(y) + dy;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      for (let c = 0; c < 3; c++) sum[c] += rgb[3 * (py * w + px) + c];
      n++;
    }
  }
  if (!n || !(sum[1] > 0)) return null;
  return solveWhiteBalance(sum.map((s) => s / n), matrix, asShotKelvin());
}

// Show spread overlay: pixels outside the sharp depth range around the
// focus (with spread and tilt) in blue when nearer, orange when farther.
// Tints what lies outside the sharp range: blue nearer, orange farther,
// fading in over the Smoothing width the way the blur builds up there.
async function spreadMask({ id, alpha = 0, spread = 0, smooth = 0, blur = 0, tilt = [0, 0], point = [0.5, 0.5] }) {
  const src = await depthSource(id);
  if (!src) return { cancelled: true };
  const { w, h } = src;
  const depth = src.alpha;
  // How far past the sharp range each pixel is (negative: nearer than the focus), then, as the depth of field does with Blur under Focus Spread,
  // smoothed over the picture (core/dof.js smoothMap; the feather in pixels of this map, which is the view's size).
  let past = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const rowFocus = alpha + tilt[1] * ((y + 0.5) / h - point[1]);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // alpha < 0 is nearer than the focus.
      const d = depth[i] - (rowFocus + tilt[0] * ((x + 0.5) / w - point[0]));
      const excess = Math.abs(d) - spread;
      past[i] = excess > 0 ? Math.sign(d) * excess : 0;
    }
  }
  const feather = blur * (state.pp ? 14 : viewPxPerUnit());
  if (feather > 0) past = smoothMap(past, w, h, feather);
  // A feathered edge fades over about a tenth of a unit when there is no Smooth to show it.
  const fade = smooth > 0 ? smooth : feather > 0 ? 0.1 : 0;
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = past[i];
    if (!(Math.abs(p) > 1e-6)) continue;
    const o = i * 4;
    if (p < 0) {
      pixels[o] = 40;
      pixels[o + 1] = 120;
      pixels[o + 2] = 255;
    } else {
      pixels[o] = 255;
      pixels[o + 1] = 140;
      pixels[o + 2] = 20;
    }
    pixels[o + 3] = fade > 0 ? Math.round(255 * Math.min(1, Math.abs(p) / fade)) : 255;
  }
  post({ id, type: 'result', width: w, height: h, pixels: pixels.buffer }, [pixels.buffer]);
  return undefined;
}

// How much of the picture lies at each depth, for the depth ruler: counts
// of the depth map's values in `bins` equal steps across the range the map
// uses (all but the outermost 0.25% each side, padded a little, within
// -1.6..1.6 and at least 0.4 wide). Only reads a depth map that exists
// already (null counts otherwise), so it never holds up the picture.
let depthHistogramKept = null;
function depthHistogram({ bins = 96 }) {
  let alpha = null;
  if (state.pp) {
    if (state.pp.hasDepth) {
      if (!state.pp.alpha) state.pp.alpha = state.pp.alphaMap();
      alpha = state.pp.alpha;
    }
  } else if (state.depth && state.depth.alpha) {
    alpha = state.depth.alpha;
  }
  if (!alpha) return { counts: null, lo: -1.6, hi: 1.6 };
  // (asked after every picture shown: counted once for each depth map)
  if (depthHistogramKept && depthHistogramKept.alpha === alpha && depthHistogramKept.bins === bins) return depthHistogramKept.result;
  const MIN = -1.6;
  const MAX = 1.6;
  const fine = 640;
  const fineCounts = new Uint32Array(fine);
  const fk = fine / (MAX - MIN);
  for (let i = 0; i < alpha.length; i++) {
    const t = Math.floor((alpha[i] - MIN) * fk);
    fineCounts[t < 0 ? 0 : t >= fine ? fine - 1 : t]++;
  }
  const cut = alpha.length * 0.0025;
  let lo = 0;
  for (let c = 0; lo < fine - 1 && c + fineCounts[lo] <= cut; lo++) c += fineCounts[lo];
  let hi = fine - 1;
  for (let c = 0; hi > lo && c + fineCounts[hi] <= cut; hi--) c += fineCounts[hi];
  let a = MIN + lo / fk;
  let b = MIN + (hi + 1) / fk;
  const pad = 0.08 * (b - a);
  a = Math.max(MIN, a - pad);
  b = Math.min(MAX, b + pad);
  if (b - a < 0.4) {
    const mid = (a + b) / 2;
    a = Math.max(MIN, mid - 0.2);
    b = Math.min(MAX, a + 0.4);
    a = Math.max(MIN, b - 0.4);
  }
  const counts = new Array(bins).fill(0);
  const k = bins / (b - a);
  for (let i = 0; i < alpha.length; i++) {
    const t = Math.floor((alpha[i] - a) * k);
    counts[t < 0 ? 0 : t >= bins ? bins - 1 : t]++;
  }
  depthHistogramKept = { alpha, bins, result: { counts, lo: a, hi: b } };
  return depthHistogramKept.result;
}

// Focus value (alpha) that makes the picture sharp at output pixel (x, y)
// of the camera view. Measured at the point itself; where the spot has no
// texture to judge by, the (filled-in) depth map is used instead. The point
// is shifted back by the parallax of the current viewpoint, since the views
// are centered.
async function focusAt({ id, x, y, u = 0, v = 0, depth = false }) {
  if (state.pp) {
    // A moved viewpoint shows the point at depth lambda that is at (x, y) in its picture from (x, y) + lambda * (u, v) * pxPerLambda (processed.js warp): its depth is looked up there.
    const pp = state.pp;
    const clampX = (q) => Math.max(0, Math.min(pp.width - 1, q));
    const clampY = (q) => Math.max(0, Math.min(pp.height - 1, q));
    // (`exact`: the depth not held to the focus range, which ends at the nearest and farthest 1% of the picture: Pick on picture keeps a spot there still too)
    const [lo, hi] = pp.lambdaRange || [0, 0];
    const exactAt = (px, py) => (pp.depth && hi > lo ? ((pp.lambdaAt(px, py) - (lo + hi) / 2) / ((hi - lo) / 2)) * 1.6 : pp.focusAt(px, py));
    let exact = exactAt(x, y);
    if (pp.depth && (u || v)) {
      for (let k = 0; k < 2; k++) {
        const l = pp.toLambda(exact);
        exact = exactAt(clampX(x + l * u * pp.pxPerLambda), clampY(y + l * v * pp.pxPerLambda));
      }
    }
    return { alpha: Math.max(-1.6, Math.min(1.6, exact)), exact, confidence: 1 };
  }
  requireRaw();
  // The click is a place on the finished picture, which has the lens correction applied; the depth map and the views are in the uncorrected frame, so the click is where the lens correction
  // took that place from (about 10 px off at the edges of a 625 px wide view, none at the center).
  const place = lensWarp(state.lens, state.sampler.outW, state.sampler.outH);
  if (place) [x, y] = place.source(x, y);
  // When the blur is drawn from the depth map, what is in focus is what the depth map says is at the focus value: the depth at
  // the click, so the clicked spot is exactly what the picture then shows sharp. (The estimate below is a separate measure from the
  // views, over a limited range: it cannot place a thing nearer than that, a wire close to the lens comes out as the scene behind it.)
  if (depth) {
    // The depth the interactive picture is drawn from (the quick measurement for a raw photo until the full one exists), so the click and the blur agree and the click is not held up for minutes.
    if (!(await ensureViewDepth(id))) return { cancelled: true };
    const { outW: dw, outH: dh } = state.sampler;
    const d = state.settings.detail;
    const at = (px, py) => {
      const xi = Math.floor(px);
      const yi = Math.floor(py);
      const list = [];
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const xx = Math.max(0, Math.min(dw - 1, xi + i));
          const yy = Math.max(0, Math.min(dh - 1, yi + j));
          list.push(state.depth.alpha[yy * dw + xx]);
        }
      }
      return list.sort((a, b) => a - b)[4];
    };
    let alpha = at(x, y);
    // A viewpoint away from the center sees a point at depth alpha displaced by -alpha * (u, v).
    if (u || v) for (let k = 0; k < 2; k++) alpha = at(x - alpha * u * d, y - alpha * v * d);
    // The quick measurement misses what is near the lens (a fence wire): with a graphics card the full one follows in the background, and the click is made again on it (main.js engine.onDepthReady).
    const final = !state.depthFast;
    if (!final && hardwareGpu() && !(state.cpuFallbacks && state.cpuFallbacks.size)) {
      ensureDepth(id).catch(() => {});
    }
    return { alpha, confidence: 1, final };
  }
  if (!(await ensureRefocusViews(id))) return { cancelled: true };
  const { outW, outH } = state.sampler;
  const d = state.settings.detail;
  const measure = (px, py, opts) => {
    if (!state.gpu) return focusAtPoint(state.refocusViews, outW, outH, px, py, opts);
    // On the GPU only the views around the point are read back: the window,
    // plus the largest shift a trial depth makes, plus the detail filter.
    const reach = Math.ceil(Math.max(Math.abs(opts.min), Math.abs(opts.max)) * apertureRadius() * d);
    const m = opts.radius + reach + 6;
    const x0 = Math.max(0, Math.round(px) - m);
    const y0 = Math.max(0, Math.round(py) - m);
    const x1 = Math.min(outW, Math.round(px) + m + 1);
    const y1 = Math.min(outH, Math.round(py) + m + 1);
    if (!(x1 > x0 && y1 > y0)) return { alpha: 0, confidence: 0 };
    if (state.focusFloorOf !== state.center) {
      state.focusFloor = brightnessFloor(luminance(centerView()));
      state.focusFloorOf = state.center;
    }
    const views = state.gpu.readViewsRect(x0, y0, x1 - x0, y1 - y0);
    return focusAtPoint(views, x1 - x0, y1 - y0, px - x0, py - y0, { ...opts, floor: state.focusFloor });
  };
  // Grow the window until it contains enough texture to judge by.
  let est = null;
  for (const radius of [5, 10, 20]) {
    const opts = { radius, min: -2.6, max: 1.6 };
    est = measure(x, y, opts);
    // A viewpoint away from the center sees a point at depth alpha displaced
    // by -alpha * (u, v): measure again at the matching centered position.
    if (u || v) est = measure(x - est.alpha * u * d, y - est.alpha * v * d, opts);
    if (est.confidence >= 0.15) return { alpha: est.alpha, confidence: est.confidence };
  }
  if (!(await ensureDepth(id))) return { cancelled: true };
  const xi = Math.max(0, Math.min(outW - 1, Math.round(x)));
  const yi = Math.max(0, Math.min(outH - 1, Math.round(y)));
  return { alpha: state.depth.alpha[yi * outW + xi], confidence: est.confidence };
}

// Builds the views used by refocusing and click-to-focus in the background
// after a photo opens, so the first click or aperture change is quick. The
// build yields between views, so other requests are served meanwhile.
async function prepare({ id }) {
  if (state.pp) return { done: true };
  if (!state.lf || !state.lf.raw) return { done: false };
  return { done: await ensureRefocusViews(id) };
}

async function readSection({ ref }) {
  return state.lf ? state.lf.readSection(ref) : null;
}

// ---------------------------------------------------------------- processed .lfp files

// RGBA pixels of a JPEG or PNG, optionally scaled to w x h.
async function decodeImage(bytes, mime, w, h) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
  const width = w || bitmap.width;
  const height = h || bitmap.height;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

async function loadDepth(desc) {
  if (!desc || !desc.bytes) return null;
  const image = desc.mime ? await decodeImage(desc.bytes, desc.mime) : null;
  return decodeDepth({ ...desc, width: desc.width || (image && image.width), height: desc.height || (image && image.height) }, image);
}

// Picks the most capable content of the file: images with a depth map
// first (viewpoint and focus both work), then perspective, then focus
// stacks, then a single image.
// An 8 bit RGBA picture at half the size (the mean of each 2 x 2 block).
function halvePicture({ width: w, height: h, data }) {
  const w2 = w >> 1;
  const h2 = h >> 1;
  const out = new Uint8ClampedArray(w2 * h2 * 4);
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      const a = 4 * (2 * y * w + 2 * x);
      const b = a + 4 * w;
      const o = 4 * (y * w2 + x);
      for (let c = 0; c < 4; c++) out[o + c] = (data[a + c] + data[a + 4 + c] + data[b + c] + data[b + 4 + c] + 2) >> 2;
    }
  }
  return { width: w2, height: h2, data: out };
}

// Hot and dead pixels in a developed picture (RGBA, 8 bit), in place: per channel, a pixel more than 48 levels above every one of its 8 neighbours (or below every one of them)
// takes the median of the 8.
function removeHotPixelsRgba(d, w, h) {
  const fix = [];
  const nb = new Array(8);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      for (let c = 0; c < 3; c++) {
        const i = 4 * (y * w + x) + c;
        const v = d[i];
        let k = 0;
        let hi = 0;
        let lo = 255;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const n = d[i + 4 * (dy * w + dx)];
            nb[k++] = n;
            if (n > hi) hi = n;
            if (n < lo) lo = n;
          }
        }
        if (v > hi + 48 || v < lo - 48) {
          nb.sort((a, b) => a - b);
          fix.push(i, (nb[3] + nb[4]) >> 1);
        }
      }
    }
  }
  for (let j = 0; j < fix.length; j += 2) d[fix[j]] = fix[j + 1];
}

// Puts the L16 photo's depth for the chosen Depth method in place (lf.l16.depth, in lambda about the same pivot as the one it opened with). True when it changed.
async function l16DepthMethod(id) {
  const l16 = state.lf.l16;
  const want = state.settings.depthStyle === 'classic' ? 'illuminator' : 'classic';
  if ((l16.depthMethod || 'classic') === want) return false;
  let measured = l16.measured;
  if (want === 'illuminator') {
    if (!l16.illuminatorDepth) {
      const progress = (stage, p) => post({ id, type: 'progress', stage, progress: p });
      await tick();
      // (its depth steps on the graphics card where there is one, gpu/l16cost.js, as an opening's; the processor's where it fails)
      const gpu = state.gpu && !debugFlags().noGpuL16Depth ? state.gpu : null;
      const pool = gpu
        ? {
            async run(job, steps, onSlice) {
              const onCard = l16CostGpu(gpu, job);
              if (!onCard) throw new Error('no depth steps on the graphics card');
              try {
                await onCard.run(job, steps, onSlice);
              } finally {
                onCard.close();
              }
            },
          }
        : null;
      setL16IlluminatorSmoothGpu(state.gpu && !debugFlags().noGpuL16IlluminatorSmooth ? state.gpu.smoothDepth.bind(state.gpu) : null);
      setL16IlluminatorWinnersGpu(state.gpu && !debugFlags().noGpuL16IlluminatorWinners ? l16WinnerGpu(state.gpu) : null);
      l16.illuminatorDepth = await measureL16DepthPooled(l16.bytes, l16.parsed, { ref: l16.ref, style: 'illuminator' }, progress, pool);
    }
    measured = l16.illuminatorDepth;
  }
  const lambda = new Float32Array(measured.invZ.length);
  for (let i = 0; i < lambda.length; i++) lambda[i] = l16.k * (measured.invZ[i] - l16.inv0);
  l16.depth = { width: measured.width, height: measured.height, lambda };
  l16.depthMethod = want;
  return true;
}

async function buildProcessed(lf, onProgress = () => {}) {
  // a photo app/js/extra.js opens (its picture and a depth of its own making)
  if (lf.photo && EXTRA) return EXTRA.buildProcessed(lf, onProgress, { ProcessedPicture, halvePicture, runDepthModel, readDepthModel, DEPTH_MODELS, debugFlags, post, APERTURE_RADIUS });
  // a Light L16 photo: the developed picture and the depth map measured between its cameras
  if (lf.l16) {
    // the full size picture and, for the quick views, half and quarter size ones (the depth in lambda scales with the picture's size)
    const { depth } = lf.l16;
    let picture = lf.l16.picture;
    let lambda = depth.lambda;
    const levels = [];
    for (let n = 0; n < 3; n++) {
      levels.push(new ProcessedPicture({ kind: 'single', source: 'l16', images: [{ width: picture.width, height: picture.height, data: picture.data }], depth: { width: depth.width, height: depth.height, lambda }, pitchRatio: { x: 1, y: 1 } }));
      picture = halvePicture(picture);
      lambda = lambda.map((v) => v / 2);
    }
    levels[0].levels = levels;
    return levels[0];
  }
  const rank = (s) => {
    const depth = !!(s.depth || lf.frameDepth);
    if (s.block) return -1; // H.264 blocks are not decoded yet
    if ((s.kind === 'warp' || s.kind === 'single') && depth) return 5;
    if (s.kind === 'perspective') return 4;
    if (s.kind === 'focus') return 3;
    return 1;
  };
  const stacks = [...lf.stacks].sort((a, b) => rank(b) - rank(a));
  const stack = stacks[0];
  if (!stack || rank(stack) < 0) {
    throw new Error(tr('this_lfp_file_stores_its_pictures'));
  }
  const first = await decodeImage(stack.images[0].bytes, stack.images[0].mime);
  const images = [];
  for (const img of stack.images) {
    const px = img === stack.images[0] ? first : await decodeImage(img.bytes, img.mime, first.width, first.height);
    // (Remove hot pixels: on a developed picture, a pixel far brighter or darker than all its neighbours in a channel takes their median)
    if (state.settings.hotPixels !== false && px.data) removeHotPixelsRgba(px.data, px.width, px.height);
    images.push({ ...px, lambda: img.lambda, u: img.coord ? img.coord.x : 0, v: img.coord ? img.coord.y : 0 });
  }
  const depth = await loadDepth(stack.depth || lf.frameDepth);
  return new ProcessedPicture({ kind: stack.kind, source: stack.source, images, depth, pitchRatio: stack.pitchRatio });
}

// Dehaze needs the haze's color (core/localtone.js airlight): measured on the middle view, once per picture (kept with the array it came from).
let airlightOf = { src: null, air: null };
function withAirlight(p, center) {
  if (!p || !p.dehaze || !center) return p;
  if (airlightOf.src !== center) airlightOf = { src: center, air: airlight(center) };
  return { ...p, air: airlightOf.air };
}

// Processed images are already developed (sRGB): only the color sliders
// apply, with white balance relative to how the picture was rendered.
// Local adjustments (the masks that change something, or the one shown) and the retouching spots that are on (kept as the text too, for the cache keys): for every kind of
// photo, raw or processed.
function setLocalAndSpots(s) {
  const masks = parseMasks(s.local && s.local.masks);
  const show = s.local && s.local.show >= 0 && masks[s.local.show] ? s.local.show : -1;
  state.masks = masks.filter((m, i) => i === show || activeMasks([m]).length);
  state.maskShow = show >= 0 ? state.masks.indexOf(masks[show]) : -1;
  state.spots = parseSpots(s.local && s.local.spots).filter((x) => x.on);
  state.spotsKey = state.spots.length ? s.local.spots : null;
  state.depthEdits = depthEditMasks(masks);
  applyDepthEdits();
}

function updateProcessedColor() {
  const s = state.settings;
  const pp = state.pp;
  const center = pp.linear(pp.images[0]);
  state.centerMeans = channelMeans(center);
  const asShot = asShotKelvin();
  const awb = s.autoWb ? autoWhiteBalance(state.centerMeans, null) : null;
  const auto = awb ? awb.auto : [1, 1, 1];
  const manual = awb ? awb.manual : whiteBalanceGains(s.wb.kelvin || asShot, asShot, s.wb.tint);
  const sat = colorMatrix({ ccm: null }, { ...s, useCcm: false, ccm: null });
  state.matrix = sat.map((v, i) => v * auto[i % 3] * manual[i % 3]);
  state.baseExposure = 1;
  // Processed pictures were finished by Lytro Desktop already.
  state.lytro = null;
  state.look = makeLook(s);
  state.detail = makeDetail({ ...s, engineSharpen: s.engineSharpen ?? !!(state.lf && state.lf.raw && !state.pp) });
  state.localTone = withAirlight(makeLocalTone(s), center);
  // Lens correction (vignetting, distortion: set by hand, these photos have no lens model) and Reduce flare, as for raw photos.
  state.lens = lensParams(s.lens, null);
  if (!(s.flare && s.flare.on)) state.veil = null;
  // (a photo may bring its veil, measured another way: app/js/extra.js)
  else if (!state.veil || state.veilOf !== pp.images[0]) state.veil = pp.veil || estimateVeil(center, pp.width, pp.height);
  state.veilOf = state.veil ? pp.images[0] : null;
  state.veilAmount = state.veil ? s.flare.amount : 0;
  if (state.gpu) state.gpu.setVeil(state.veil);
  setLocalAndSpots(s);
  applyAutoDefringe(center, pp.width, pp.height);
}

// Auto defringe: finds the fringe colors in the center view (in output
// colors, as defringing judges them) and uses them in place of the sliders.
function applyAutoDefringe(center, w, h) {
  const f = state.settings.defringe;
  state.fringeAuto = null;
  if (!f || !f.auto) return;
  const m = state.matrix;
  const k = state.baseExposure * Math.pow(2, state.settings.ev);
  const out = new Float32Array(center.length);
  for (let i = 0; i < center.length; i += 3) {
    const r = center[i];
    const g = center[i + 1];
    const b = center[i + 2];
    out[i] = (m[0] * r + m[1] * g + m[2] * b) * k;
    out[i + 1] = (m[3] * r + m[4] * g + m[5] * b) * k;
    out[i + 2] = (m[6] * r + m[7] * g + m[8] * b) * k;
  }
  state.fringeAuto = autoDefringe(out, w, h, f);
  state.settings.defringe = { ...f, colors: state.fringeAuto.map(([amount, hue]) => [amount, (hue + 360) % 360]) };
}

// Camera parameters -> blur for the processed picture: 1 is the camera's
// own f/2 blur (aperture 1), synthetic depth of field adds to it.
function processedBlur({ aperture = 0, dof = 0 }) {
  const r = state.pp.radius || 0.5;
  return aperture + (dof * 14) / Math.max(1e-6, r);
}

// The last picture the main view built (before its color pass), kept so a change to the color settings alone, such as a grading wheel, only runs the color pass again.
// Nothing after it writes into it (each stage makes its own output). Keyed by the photo and by everything the picture depends on.
let processedBuilt = null;

// The picture a view or frame is made from: at the Resolution (Render Settings > Quality; below 1 a reduced copy, ProcessedPicture.scaledTo), then the kept smaller
// copy that the zoom needs (`maxWidth`). `fit` (an animation's frames): the share of that size the video needs, below 1 a smaller picture still.
// (a Light L16 photo has a Resolution of its own, for its final render: its views are not reduced, but its frames are made from the smallest kept copy the video fits)
function processedLevel(maxWidth, fit = 1) {
  const f = fit > 0 && fit < 1 ? fit : 1;
  if (state.pp.source === 'l16') return state.pp.levelFor(f < 1 ? Math.ceil(state.pp.width * f) : maxWidth);
  const pp = state.pp.scaledTo(Math.min(1, state.settings.detail || 1) * f);
  return pp === state.pp ? pp.levelFor(maxWidth) : pp;
}

function processedPixels(params, { reuse = false } = {}) {
  // (a Light L16 photo: the size that the zoom needs, params.maxWidth)
  const pp = processedLevel(params.maxWidth, params.fit);
  let rgb;
  const key = reuse ? JSON.stringify(params) : null;
  if (reuse && processedBuilt && processedBuilt.pp === pp && processedBuilt.key === key) rgb = processedBuilt.rgb;
  else {
    rgb = pp.render({ ...params, blur: processedBlur(params) });
    processedBuilt = reuse ? { pp, key, rgb } : null;
  }
  const pixels = toPixels(rgb, pp.width, pp.height, { focus: params.alpha || 0, view: { u: params.u || 0, v: params.v || 0 } }, colorState(params.color));
  pixels.level = pp;
  return pixels;
}

// A processed photo (a Light L16 photo or a finished .lfp) on the graphics card: the picture for the viewpoint and focus is made here (pp.base), then the blur from the
// depth map, the lens effects, detail, local tone, retouching, local adjustments and the color pass run on the card, as for a raw photo (presentGpu). Posts
// `message` with the picture and returns true; false (nothing posted) where the card cannot, and the processor path makes it.
let processedBase = null;
// The saved pictures of a focus stack or a set of viewpoints mixed on the card (gpu/blendviews.js), or null where it fails (the processor mixes them then).
function blendViewsOnGpu(pp, u, v, lambda) {
  try {
    if (!state.blendViews || state.blendViews.gpu !== state.gpu) state.blendViews = { gpu: state.gpu, run: blendViewsGpu(state.gpu) };
    return state.blendViews.run.base(pp, u, v, lambda);
  } catch (e) {
    console.warn('Mixing the saved pictures on the graphics card failed; mixing here', e);
    return null;
  }
}
async function processedGpu(params, message) {
  const gpu = state.gpu;
  if (!gpu || !state.pp || debugFlags().noProcessedGpu) return false;
  const pp = processedLevel(params.maxWidth, params.fit);
  // The sharpening model (before the blur) on the finished picture at the photo's render size only (Render Settings > Quality > Size): not on a smaller level made for
  // the screen, nor while dragging; a quicker picture says it is still to come.
  let sharp = params.draft ? null : sharpenSettings(params.sharpen);
  if (sharp && pp.width !== processedLevel(0, params.fit).width) sharp = null;
  if (sharp && !params.final) {
    message.sharpenDeferred = true;
    sharp = null;
  }
  const { width: w, height: h } = pp;
  const [u, v] = pp.inView(params.u || 0, params.v || 0);
  const alpha = params.alpha || 0;
  const lambda = pp.toLambda(alpha);
  let tex;
  // A photo with a depth and its viewpoint moved (a Light L16 photo, a camera raw or picture, a set of views past its nearest view, a row of saved viewpoints off the row):
  // the picture moved on by the depth on the card (EXTEND, gpu/renderer.js extendView; the processor's is core/viewextend.js withExtension, ProcessedPicture.base, which
  // it matches), from the nearest picture kept on the card, or the saved viewpoints mixed on the card at the nearest point among them (ProcessedPicture.anchorOf).
  const from = pp.movesByDepth() ? pp.anchorOf(u, v) : null;
  const moved = from ? Math.abs(u - from.u) > 1e-6 || Math.abs(v - from.v) > 1e-6 : Math.abs(u) > 1e-6 || Math.abs(v) > 1e-6;
  if (from && moved && !debugFlags().noGpuExtend) {
    let src = null;
    if (from.img) {
      const img = from.img;
      if (!state.ppSrcTex || state.ppSrcTex.img !== img) {
        if (state.ppSrcTex) gpu.gl.deleteTexture(state.ppSrcTex.tex);
        state.ppSrcTex = { img, tex: gpu.holdCopy(gpu.uploadSRGB8(img.data, w, h), w, h) };
      }
      src = state.ppSrcTex.tex;
    } else src = blendViewsOnGpu(pp, from.u, from.v, lambda);
    if (src) {
      const e = pp.extension();
      const du = u - from.u;
      const dv = v - from.v;
      gpu.setDepth(e.neg, pp.depth.width, pp.depth.height);
      state.ppDepthOnGpu = null;
      tex = gpu.extendView(src, w, h, [0, 0], [du, dv], 0, e.detail, e.range, searchSteps(e.range, 0, [du, dv], e.detail));
    }
  }
  if (tex) {
    // (moved on by the depth, above)
  } else if (pp.kind === 'single' && pp.images.length === 1 && !moved && !debugFlags().noGpuKeptPicture) {
    // (one picture, the viewpoint where it was taken: the picture itself, kept on the card, whatever the focus; it was copied and sent to the card again at each focus change)
    const img = pp.images[0];
    if (!state.ppSrcTex || state.ppSrcTex.img !== img) {
      if (state.ppSrcTex) gpu.gl.deleteTexture(state.ppSrcTex.tex);
      state.ppSrcTex = { img, tex: gpu.holdCopy(gpu.uploadSRGB8(img.data, w, h), w, h) };
    }
    tex = state.ppSrcTex.tex;
  } else if ((pp.kind === 'focus' || (pp.kind === 'perspective' && !(pp.source === 'views' && pp.depth))) && pp.images.length > 1 && !debugFlags().noGpuKeptPicture && (tex = blendViewsOnGpu(pp, u, v, lambda))) {
    // (a focus stack or a set of viewpoints: the saved pictures kept on the card and mixed there, gpu/blendviews.js)
  } else {
    // (the picture for the viewpoint and focus, kept while only the blur or the colors change)
    const baseKey = `${u},${v},${alpha}`;
    if (!processedBase || processedBase.pp !== pp || processedBase.key !== baseKey) processedBase = { pp, key: baseKey, rgb: pp.base(u, v, lambda) };
    tex = gpu.uploadRGB(processedBase.rgb, w, h);
  }
  // (a processed photo's picture is a finished picture made linear: its white is 1)
  if (sharp) tex = await sharpenedTex(params.id, tex, w, h, sharp, message, 1);
  const bokeh = params.bokeh || {};
  const blur = processedBlur(params);
  // The blur from the depth map, in the picture's own units (as ProcessedPicture.render: lambda, the aperture's reach in pixels per lambda, the spread and tilt scaled)
  if ((blur > 0 || bokeh.blur > 0) && pp.depth && pp.kind !== 'focus') {
    const grid = pp.depthGrid();
    if (state.ppDepthOnGpu !== grid) {
      gpu.setDepth(grid.lambda, grid.width, grid.height);
      state.ppDepthOnGpu = grid;
    }
    const scale = (pp.lambdaRange[1] - pp.lambdaRange[0]) / 2 / FOCUS_RANGE;
    const pxPer = APERTURE_RADIUS * pp.pxPerLambda;
    tex = gpu.depthOfField(tex, w, h, {
      focus: lambda,
      strength: cardStrength(bokeh) * blur * (bokeh.size ?? 1) * pxPer,
      ...shapeOptions(bokeh),
      highlights: bokeh.highlights,
      tilt: (bokeh.tilt || [0, 0]).map((t) => t * scale),
      point: bokeh.point || [0.5, 0.5],
      spread: (bokeh.spread || 0) * scale,
      smooth: (bokeh.smooth || 0) * scale,
      feather: (bokeh.blur || 0) * scale * pxPer,
      clip: 1,
    });
  }
  const lensFx = fxOptions(bokeh);
  if (lensFx) tex = gpu.bokehFx(tex, w, h, lensFx, 1);
  if (state.detail) tex = gpu.details(tex, w, h, detailForSize(state.detail, w, lensColumns()));
  if (state.localTone) tex = gpu.localTone(tex, w, h, localToneForSize(state.localTone, w, lensColumns()));
  const ctx = { focus: alpha, view: { u, v } };
  const spots = spotsFor(ctx, w, h);
  if (spots && spots.length) tex = gpu.retouch(tex, w, h, packSpots(spots));
  const packed = packedMasks(ctx);
  if (packed && packed.spatial) tex = gpu.localSpatial(tex, w, h, packed);
  finishGpu(tex, w, h, packed, message, colorState(params.color), false, ctx);
  return true;
}

// The graphics card's path, or the processor's where the card cannot (or fails: the processor makes the picture, and the card is not tried again for the photo).
async function processedOnGpu(params, message) {
  if (state.ppGpuFailed) return false;
  try {
    return await processedGpu(params, message);
  } catch (e) {
    console.warn('Processed photo on the graphics card failed; using the processor', e);
    state.ppGpuFailed = true;
    return false;
  }
}

async function processedView({ id, holes, ...params }) {
  {
    const level = processedLevel(params.maxWidth);
    const unseen = holes ? level.holes(params.u || 0, params.v || 0) : null;
    if (await processedOnGpu({ ...params, id }, { id, type: 'result', ...(unseen ? { holes: unseen } : {}) })) return undefined;
  }
  const pixels = processedPixels(params, { reuse: true });
  const pp = pixels.level;
  const unseen = holes ? pp.holes(params.u || 0, params.v || 0) : null;
  post({ id, type: 'result', width: pp.width, height: pp.height, pixels: pixels.buffer, ...(unseen ? { holes: unseen } : {}) }, [pixels.buffer]);
  return undefined;
}

async function processedFrames({ id, job, list: asked, kind, holes = false, fit = 1 }) {
  state.jobs[kind] = job;
  // (each frame at the size the video needs, processedLevel)
  const list = fit < 1 ? asked.map((f) => ({ ...f, fit })) : asked;
  for (let i = 0; i < list.length; i++) {
    if (state.jobs[kind] !== job) return { cancelled: true };
    {
      const level = processedLevel(list[i].maxWidth, list[i].fit);
      const unseen = holes ? level.holes(list[i].u || 0, list[i].v || 0) : null;
      if (await processedOnGpu(list[i], { id, type: 'frame', index: i, ...(unseen ? { holes: unseen } : {}) })) {
        await tick();
        continue;
      }
    }
    const pixels = processedPixels(list[i]);
    const pp = pixels.level;
    const unseen = holes ? pp.holes(list[i].u || 0, list[i].v || 0) : null;
    post({ id, type: 'frame', index: i, width: pp.width, height: pp.height, pixels: pixels.buffer, ...(unseen ? { holes: unseen } : {}) }, [pixels.buffer]);
    await tick();
  }
  return { done: true };
}

// The photo's LUT, sent once when it changes (it is large).
async function setLut({ lut }) {
  state.lut = lut && lut.data ? lut : null;
  if (state.gpu) state.gpu.setLut(state.lut);
  return null;
}

// The browser can take the graphics context away (a driver reset, memory pressure, many tabs or windows). A renderer on a lost context only throws ("WebGL context is
// lost"), so a request that finds it lost builds a new renderer on a fresh context and uploads the photo's data again (raw, sampler, LUT, veil, depth); where no context
// can be made, the CPU does the work. A request that fails because the context was lost during it runs once more after that.
function gpuContextLost() {
  try {
    return !!state.gpu && state.gpu.gl.isContextLost();
  } catch {
    return true;
  }
}

// Returns true when the photo's refocus views were on the old renderer: they are built again on the new one by the caller (they take a moment).
function recoverGpu({ keepPhoto = true } = {}) {
  console.warn('The graphics context was lost: making a new one.');
  const hadViews = !!state.refocusViews;
  state.gpu = null;
  state.kept = null;
  state.refocusViews = null;
  DEPTH_REGIONS.gpu = null;
  setL16PrepGpu(null);
  setL16FiltersGpu(null);
  setL16NccGpu(null);
  setL16LookupGpu(null);
  setL16RegionGpu(null);
  setL16FuseGpu(null);
  setL16ReduceGpu(null);
  setL16DepthFinishGpu(null);
  setUncoveredGpu(null);
  setL16DevelopGpu(null);
  setL16SgmGpu(null);
  setL16ClassicGpu(null);
  setL16ClassicSmoothGpu(null);
  setL16SpecksGpu(null);
  dropKeptStills();
  if (!keepPhoto || !state.lf) return false; // a photo opened next makes its own renderer
  state.gpu = GpuRenderer.create(state.lf.cam) || false;
  state.cpuFallbacks = new Map(state.cpuFallbacks || []);
  if (!state.gpu) {
    state.cpuFallbacks.set('The graphics card', 'its context was lost and no new one could be made');
    return false;
  }
  DEPTH_REGIONS.gpu = !debugFlags().noGpuRegions ? regionsGpu(state.gpu, gpuFellBack) : null;
  if (state.lut) state.gpu.setLut(state.lut);
  if (state.veil) state.gpu.setVeil(state.veil);
  if (state.lf.raw) state.gpu.setRaw(state.lf.raw, state.lf.cam, state.dev);
  if (state.sampler) {
    const vg = state.vignetting;
    state.gpu.setSampler(state.sampler, (u, v) => vignettingGainAt(vg, u, v));
  }
  if (state.depth && state.sampler) {
    state.gpu.setDepth(state.depth.alpha, state.sampler.outW, state.sampler.outH);
    state.gpu.setParallax(state.depthParallax, state.sampler.outW, state.sampler.outH);
  }
  return hadViews;
}

async function recoverGpuFor(msg) {
  if (recoverGpu({ keepPhoto: msg.type !== 'open' }) && state.gpu) await ensureRefocusViews(msg.id);
}

// For tests: loses the graphics context, as a driver reset would.
async function loseGpu() {
  const ext = state.gpu && state.gpu.gl.getExtension('WEBGL_lose_context');
  if (ext) ext.loseContext();
  return { lost: !!ext };
}

const handlers = { setSubjectModel, releaseSubjectModel: () => { releaseSubjectModel(); return {}; }, setBackdrop, subjectCover: ({ id, mask }) => subjectCover(id, parseMasks(JSON.stringify([mask]))[0]), trackSpot, releaseTrackModel: async () => { await releaseTrackModel(); return {}; }, l16Holes, l16Detail, release, releaseDepthModel: async ({ model }) => { await releaseDepthSession(model); return {}; }, measurePhotoDepth, viewEdges, loseGpu, stillStore, stillData, memoryLimits: (limits) => { setMemoryLimits(limits); return {}; }, setLut, setCalibrations, measureWhite: measureWhiteImage, open, frames, refocusFrames, superRes, lytroEdof, superResPreview, view, focusAt, depthMap, spreadMask, depthHistogram, speedFacts, whiteBalanceAt, prepare, settings, setGrid, rawCrop, outputToSensor, readSection,
  cancel: async ({ kind }) => { state.jobs[kind] = null; return {}; } };

self.onmessage = async (event) => {
  const msg = event.data;
  const handler = handlers[msg.type];
  if (msg.bits16) bits16Ids.add(msg.id);
  if (msg.hdr) hdrIds.add(msg.id);
  try {
    if (!handler) throw new Error(`Unknown request ${msg.type}`);
    if (gpuContextLost()) await recoverGpuFor(msg);
    let result;
    const started = performance.now();
    try {
      result = await handler(msg);
    } catch (err) {
      if (!gpuContextLost() && !/context.{0,12}lost/i.test(String(err && err.message))) throw err;
      await recoverGpuFor(msg);
      result = await handler(msg);
    }
    if (result !== undefined) post({ id: msg.id, type: 'result', result });
    // The speed report (Info panel) keeps how long each stage took.
    if (STAGE_NAMES[msg.type] && !(result && result.cancelled)) postTiming(msg.type, performance.now() - started);
  } catch (err) {
    post({ id: msg.id, type: 'error', message: err && err.message ? err.message : String(err) });
  } finally {
    bits16Ids.delete(msg.id);
    hdrIds.delete(msg.id);
  }
};
