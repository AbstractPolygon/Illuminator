// One-click starting points for the Tilt controls (Camera > Tilt > Preset). Each is a set of control values (ids of the page's controls, as the scripting
// interface takes them); `fNumber` picks the aperture. The look depends on the photo's depth: a miniature needs a scene that recedes (a street seen from
// above, a table), where the sharp band then follows the ground.
import { tr } from '../i18n.js';

export const TILT_PRESETS = {
  miniature: {
    get name() { return tr('miniature_horizontal_band'); },
    get help() { return tr('a_sharp_band_across_the_picture'); },
    values: { 'tilt-on': true, tilt: 55, 'tilt-rotation': 0, spread: 6, 'spread-smooth': 40, 'spread-blur': 30, fNumber: 1.4, 'dof-depth': -40, saturation: 25 },
  },
  miniatureVertical: {
    get name() { return tr('miniature_vertical_band'); },
    get help() { return tr('the_same_look_with_the_sharp'); },
    values: { 'tilt-on': true, tilt: 55, 'tilt-rotation': 90, spread: 6, 'spread-smooth': 40, 'spread-blur': 30, fNumber: 1.4, 'dof-depth': -40, saturation: 25 },
  },
  landscape: {
    get name() { return tr('landscape_tilt'); },
    get help() { return tr('a_gentle_tilt_that_keeps_the'); },
    values: { 'tilt-on': true, tilt: 25, 'tilt-rotation': 0, spread: 20, 'spread-smooth': 50, 'spread-blur': 20, fNumber: 2.8, 'dof-depth': 0 },
  },
  diagonal: {
    get name() { return tr('diagonal_tilt'); },
    get help() { return tr('a_sharp_plane_running_across_the'); },
    values: { 'tilt-on': true, tilt: 40, 'tilt-rotation': 45, spread: 10, 'spread-smooth': 50, 'spread-blur': 25, fNumber: 2, 'dof-depth': -20 },
  },
  off: {
    get name() { return tr('tilt_off'); },
    get help() { return tr('turns_the_tilt_off_and_brings'); },
    values: { 'tilt-on': false, tilt: 0, 'tilt-rotation': 0 },
  },
};

export const TILT_PRESET_IDS = Object.keys(TILT_PRESETS);

export function tiltPreset(id) {
  return TILT_PRESETS[id] || null;
}
