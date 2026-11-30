// Ready-made camera moves for the Animation panel: each fills the viewpoint, zoom and pan tracks of the keyframes (nothing else), so the move can be edited like any other
// keyframes and exported as a video. `radius` is the viewpoint range of the photo (state.info.radius: the Amount of the Viewpoint path is a share of it).

import { setKey, emptyAnimation } from './keyframes.js';
import { tr } from '../i18n.js';

// What the list in the Animation panel shows: id, name and what it does.
export const CAMERA_MOVES = [
  { id: 'orbit', get name() { return tr('orbit'); }, get hint() { return tr('the_viewpoint_circles_once_around_the'); } },
  { id: 'parallax', get name() { return tr('parallax_sweep'); }, get hint() { return tr('the_viewpoint_glides_left_then_right'); } },
  { id: 'push', get name() { return tr('slow_push_in'); }, get hint() { return tr('moves_toward_the_subject_a_slow'); } },
  { id: 'pull', get name() { return tr('slow_pull_out'); }, get hint() { return tr('moves_away_from_the_subject_a'); } },
  { id: 'dolly', get name() { return tr('dolly_with_parallax'); }, get hint() { return tr('zooms_in_while_the_viewpoint_slides'); } },
  { id: 'float', get name() { return tr('float_figure_eight'); }, get hint() { return tr('a_gentle_figure_eight_of_the'); } },
  { id: 'pan', get name() { return tr('pan_across'); }, get hint() { return tr('zooms_in_a_little_and_pans'); } },
];

const TRACKS_SET = ['view', 'zoom', 'panX', 'panY'];

// An animation of `length` seconds with the move `id`, or null for an unknown id. `base`: an animation whose other tracks are kept (the move's tracks replace its own).
export function cameraMove(id, { radius = 4.5, length = 4, base = null } = {}) {
  const r = radius * 0.85;
  const T = length;
  const anim = base ? { ...base, length: T, tracks: { ...base.tracks } } : emptyAnimation();
  anim.length = T;
  for (const k of TRACKS_SET) anim.tracks[k] = [];
  const key = (k, t, v) => setKey(anim, k, t, v);
  switch (id) {
    case 'orbit':
      for (let i = 0; i <= 8; i++) key('view', (T * i) / 8, [r * Math.cos((2 * Math.PI * i) / 8), r * Math.sin((2 * Math.PI * i) / 8)]);
      key('zoom', 0, 1);
      break;
    case 'parallax':
      key('view', 0, [-r, 0]);
      key('view', T / 2, [r, 0]);
      key('view', T, [-r, 0]);
      key('zoom', 0, 1);
      break;
    case 'push':
      key('view', 0, [-0.3 * r, 0]);
      key('view', T, [0.3 * r, 0]);
      key('zoom', 0, 1);
      key('zoom', T, 1.35);
      break;
    case 'pull':
      key('view', 0, [0.3 * r, 0]);
      key('view', T, [-0.3 * r, 0]);
      key('zoom', 0, 1.35);
      key('zoom', T, 1);
      break;
    case 'dolly':
      key('view', 0, [-0.8 * r, 0]);
      key('view', T, [0.8 * r, 0]);
      key('zoom', 0, 1);
      key('zoom', T, 1.4);
      break;
    case 'float':
      for (let i = 0; i <= 8; i++) key('view', (T * i) / 8, [0.5 * r * Math.sin((2 * Math.PI * i) / 8), 0.35 * r * Math.sin((4 * Math.PI * i) / 8)]);
      key('zoom', 0, 1.1);
      break;
    case 'pan':
      key('zoom', 0, 1.5);
      key('panX', 0, -0.8);
      key('panX', T, 0.8);
      key('panY', 0, 0);
      break;
    default:
      return null;
  }
  return anim;
}
