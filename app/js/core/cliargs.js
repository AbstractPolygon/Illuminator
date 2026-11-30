// The command line (desktop app: `Illuminator --cli ...`, see wiki/Command-Line.md): turns the arguments into a job. Pure, so it can be tested.

import { COLOR_SPACE_IDS } from './colorspace.js';
import { tr } from '../i18n.js';

export const COMMANDS = ['render', 'info', 'controls', 'version', 'help'];
const FORMATS = ['png', 'png16', 'jpeg', 'jpeghdr', 'tiffhdr'];
const EXT = { png: 'png', png16: 'png', jpeg: 'jpg', jpeghdr: 'jpg', tiffhdr: 'tif' };
const SIZES = ['1', '1.5', '2', '3', '4'];

export const USAGE = tr('illuminator_command_line_illuminator_cli_render');

// Options whose value is a number: the next argument may start with '-' there (a negative number). The others take a path or a word, where a leading '-' means the value is missing
// and the next argument is another option ('--out --quiet' used to save to a file called "--quiet").
const numericOptions = new Set(['--quality', '--size', '--f-number', '--focus', '--view', '--scale', '--passes', '--timeout']);
const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
// Number() takes '' as 0 and ' ' too, and 'Infinity'; only a plain decimal counts.
const isNum = (s) => NUMBER.test(String(s).trim());
const IMAGE_EXT = /\.(png|jpe?g|tiff?)$/i;

const needsValue = new Set(['-o', '--out', '--format', '--quality', '--color-space', '--size', '--f-number', '--focus', '--view', '--set', '--edits', '--scale', '--passes', '--script', '--timeout', '--exit-file']);

// args: what follows --cli. Returns { command, files, options, sets, errors }.
export function parseCli(args) {
  const out = { command: null, files: [], options: {}, sets: {}, errors: [] };
  const rest = [...args];
  if (!rest.length) {
    out.command = 'help';
    return out;
  }
  const first = rest.shift();
  if (first === '-h' || first === '--help') out.command = 'help';
  else if (first === '-v' || first === '--version') out.command = 'version';
  else if (COMMANDS.includes(first)) out.command = first;
  else {
    out.errors.push(tr('unknown_command_first_try_value', { first, value: COMMANDS.join(', ') }));
    return out;
  }
  while (rest.length) {
    const a = rest.shift();
    if (a === '-h' || a === '--help') {
      out.command = 'help';
      continue;
    }
    if (a === '--quiet') {
      out.options.quiet = true;
      continue;
    }
    if (a === '--full-sensor') {
      out.options.fullSensor = true;
      continue;
    }
    if (a === '--') {
      // Everything after the terminator is a photo, even a file name that starts with '-'.
      out.files.push(...rest);
      rest.length = 0;
      break;
    }
    if (a.startsWith('-') && a.length > 1) {
      let name = a;
      let value;
      const eq = a.indexOf('=');
      if (eq > 0) {
        name = a.slice(0, eq);
        value = a.slice(eq + 1);
      }
      if (!needsValue.has(name)) {
        out.errors.push(tr('unknown_option_name', { name }));
        continue;
      }
      if (value === undefined) {
        if (!rest.length) {
          out.errors.push(tr('name_needs_a_value', { name }));
          continue;
        }
        if (rest[0].startsWith('-') && rest[0].length > 1 && !(numericOptions.has(name) && /^-\.?\d/.test(rest[0]))) {
          out.errors.push(tr('name_needs_a_value_not_the', { name, value: rest[0] }));
          continue;
        }
        value = rest.shift();
      }
      if (value === '') {
        out.errors.push(tr('name_needs_a_value', { name }));
        continue;
      }
      if (name === '--set') {
        const at = value.indexOf('=');
        if (at < 1) out.errors.push(tr('set_needs_setting_value_not_value', { value }));
        else out.sets[value.slice(0, at)] = value.slice(at + 1);
      } else {
        out.options[{ '-o': 'out', '--out': 'out', '--format': 'format', '--quality': 'quality', '--color-space': 'colorSpace', '--size': 'size', '--f-number': 'fNumber', '--focus': 'focus', '--view': 'view', '--edits': 'edits', '--scale': 'scale', '--passes': 'passes', '--script': 'script', '--timeout': 'timeout', '--exit-file': 'exitFile' }[name]] = value;
      }
      continue;
    }
    out.files.push(a);
  }
  if (!out.errors.length) validate(out);
  return out;
}

function validate(job) {
  const { command, files, options: o } = job;
  const bad = (msg) => job.errors.push(msg);
  if (command === 'render' && !files.length) bad(tr('render_needs_at_least_one_photo'));
  if (command === 'info' && files.length !== 1) bad(tr('info_needs_one_photo'));
  if ((command === 'controls' || command === 'version' || command === 'help') && files.length && command !== 'help') bad(tr('command_takes_no_files', { command }));
  if (o.format !== undefined && !FORMATS.includes(o.format)) bad(tr('format_must_be_one_of_value', { value: FORMATS.join(', ') }));
  if (o.colorSpace !== undefined && !COLOR_SPACE_IDS.includes(o.colorSpace)) bad(tr('color_space_must_be_one_of', { value: COLOR_SPACE_IDS.join(', ') }));
  if (o.size !== undefined && !SIZES.includes(o.size)) bad(tr('size_must_be_one_of_value', { value: SIZES.join(', ') }));
  if (o.quality !== undefined && !(isNum(o.quality) && +o.quality >= 50 && +o.quality <= 100)) bad(tr('quality_must_be_50_to_100'));
  for (const k of ['fNumber', 'focus', 'scale', 'passes', 'timeout']) if (o[k] !== undefined && !isNum(o[k])) bad(tr('replace_needs_a_number', { option: k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`) }));
  if (o.timeout !== undefined && isNum(o.timeout) && !(+o.timeout > 0)) bad(tr('timeout_must_be_more_than_0'));
  if (o.view !== undefined) {
    const parts = String(o.view).split(',');
    if (parts.length !== 2 || !parts.every(isNum)) bad(tr('view_needs_u_v_such_as'));
  }
  if (o.out && files.length > 1 && IMAGE_EXT.test(o.out)) bad(tr('out_is_a_file_name_but'));
  if (o.out && o.format && IMAGE_EXT.test(o.out) && FORMATS.includes(o.format)) {
    const ext = o.out.match(IMAGE_EXT)[1].toLowerCase().replace('jpeg', 'jpg').replace('tiff', 'tif');
    if (ext !== EXT[o.format]) bad(tr('out_out_is_a_ext_file', { out: o.out, ext, format: o.format, value: EXT[o.format] }));
  }
}

// The format for a photo: the option, else the extension of the output file, else png.
export function formatFor(options) {
  if (options.format) return options.format;
  if (options.out && /\.jpe?g$/i.test(options.out)) return 'jpeg';
  if (options.out && /\.tiff?$/i.test(options.out)) return 'tiffhdr';
  return 'png';
}

// The file to write for `photo` (no folder logic for paths here: `join` and `base` come from the caller's path module).
export function outputPath(photo, options, { join, dirname, basename, many }) {
  const format = formatFor(options);
  const stem = basename(photo).replace(/\.[^.]+$/, '');
  const ext = EXT[format];
  const out = options.out;
  if (out && !many && IMAGE_EXT.test(out)) return out;
  return join(out || dirname(photo), `${stem}.${ext}`);
}

// What the page is asked to do for a photo, as plain data: the page runs it through the scripting interface.
export function renderPlan(job) {
  const o = job.options;
  const set = { ...job.sets };
  const camera = {};
  if (o.fNumber !== undefined) camera.fNumber = +o.fNumber;
  if (o.focus !== undefined) camera.focus = +o.focus;
  if (o.view !== undefined) [camera.u, camera.v] = o.view.split(',').map(Number);
  return {
    set,
    camera: Object.keys(camera).length ? camera : null,
    fullSensor: o.fullSensor ? { scale: o.scale !== undefined ? +o.scale : undefined, passes: o.passes !== undefined ? +o.passes : undefined } : null,
    export: { format: formatFor(o), quality: o.quality !== undefined ? +o.quality : undefined, colorSpace: o.colorSpace || 'srgb', size: o.size !== undefined ? +o.size : 1 },
  };
}
