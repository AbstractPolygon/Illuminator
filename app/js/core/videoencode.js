// Video files made with WebCodecs (ui/export.js exportVideo): each frame is turned into standard video YUV here (BT.709, video range 16-235, tagged so), encoded
// by the browser's VideoEncoder and put in an MP4 or WebM file (app/vendor/mp4-muxer, app/vendor/webm-muxer, MIT). The browser's recorder (MediaRecorder) writes
// full-range video (0-255) with an sRGB tag, which most players (QuickTime, Windows, phones, TVs) read as video range: shadows crushed, the picture much darker.
// Frames are encoded one after another with exact timestamps, not recorded in real time, so none is dropped. Where WebCodecs cannot encode the chosen codec,
// openVideoEncoder returns null and the recorder is used as before.

// Codec strings to try for each codec, most capable first (levels high enough for 4K first, then smaller ones).
export const ENCODER_CODECS = {
  h264: ['avc1.640034', 'avc1.640033', 'avc1.640028', 'avc1.4d0034', 'avc1.4d0033', 'avc1.4d0028', 'avc1.42e034', 'avc1.42e033', 'avc1.42e028', 'avc1.42e01f'],
  h265: ['hvc1.1.6.L156.B0', 'hvc1.1.6.L153.B0', 'hvc1.1.6.L123.B0', 'hev1.1.6.L153.B0'],
  vp9: ['vp09.00.51.08', 'vp09.00.41.08', 'vp09.00.31.08', 'vp09.00.10.08'],
  av1: ['av01.0.12M.08', 'av01.0.08M.08', 'av01.0.05M.08'],
  vp8: ['vp8'],
};
// The muxers' names for them.
const MP4_CODEC = { h264: 'avc', h265: 'hevc', vp9: 'vp9', av1: 'av1' };
const WEBM_CODEC = { vp9: 'V_VP9', vp8: 'V_VP8', av1: 'V_AV1' };
// The color the frames are tagged with: BT.709 primaries, curve and matrix, video range.
export const VIDEO_COLOR = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false };

// RGBA bytes (w x h, both even) as I420 (planes Y, U, V) in BT.709 video range: Y 16-235, U and V 16-240 around 128, each U and V the average of a 2 x 2 block.
// `out`: a buffer of w * h * 3 / 2 bytes to fill (one is made when not given).
export function rgbaToI420(rgba, w, h, out = new Uint8Array((w * h * 3) / 2)) {
  const KR = 0.2126;
  const KB = 0.0722;
  const KG = 1 - KR - KB;
  const cw = w >> 1;
  const uAt = w * h;
  const vAt = uAt + cw * (h >> 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const k = 4 * (row + x);
      out[row + x] = Math.round(16 + (219 / 255) * (KR * rgba[k] + KG * rgba[k + 1] + KB * rgba[k + 2]));
    }
  }
  for (let y = 0; y < h >> 1; y++) {
    for (let x = 0; x < cw; x++) {
      let cb = 0;
      let cr = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const k = 4 * ((2 * y + dy) * w + 2 * x + dx);
          const r = rgba[k];
          const g = rgba[k + 1];
          const b = rgba[k + 2];
          const luma = KR * r + KG * g + KB * b;
          cb += (b - luma) / (2 * (1 - KB));
          cr += (r - luma) / (2 * (1 - KR));
        }
      }
      out[uAt + y * cw + x] = Math.min(255, Math.max(0, Math.round(128 + (224 / 255) * (cb / 4))));
      out[vAt + y * cw + x] = Math.min(255, Math.max(0, Math.round(128 + (224 / 255) * (cr / 4))));
    }
  }
  return out;
}

// The encoder settings (Render Settings > Video): `rate` 'vbr' (variable bitrate), 'cbr' (constant) or 'cq' (constant quality: `quality` 1 to 100, the bitrate unused),
// `profile` (H.264: 'high', 'main', 'baseline' or 'auto'), `keyframes` (seconds between key frames; 0: every frame), `encoder` 'auto', 'hardware' or 'software'.
export const ENCODER_DEFAULTS = { rate: 'vbr', quality: 70, profile: 'auto', keyframes: 2, encoder: 'auto' };
const PROFILE_PREFIX = { high: 'avc1.64', main: 'avc1.4d', baseline: 'avc1.42' };
const HARDWARE = { auto: 'no-preference', hardware: 'prefer-hardware', software: 'prefer-software' };
// The highest quantizer of each codec (H.264 and H.265 0 to 51, VP9 and AV1 0 to 63; lower is better).
const QUANTIZER_MAX = { h264: 51, h265: 51, vp9: 63, av1: 63, vp8: 63 };
// The quantizer for a Constant quality (1 to 100, higher is better): 100 is the codec's best, 1 its worst.
export function quantizerFor(codec, quality) {
  const max = QUANTIZER_MAX[codec] || 51;
  const q = Math.min(100, Math.max(1, +quality || ENCODER_DEFAULTS.quality));
  return Math.round(max * (1 - q / 100));
}
// The per-frame encode options a Constant quality needs (WebCodecs' quantizer mode), or none.
export function frameOptions(codec, settings) {
  if (!settings || settings.rate !== 'cq') return {};
  const quantizer = quantizerFor(codec, settings.quality);
  const key = { h264: 'avc', h265: 'hevc', vp9: 'vp9', av1: 'av1' }[codec];
  return key ? { [key]: { quantizer } } : {};
}

// The first codec string of `codec` the encoder takes for this size (`isSupported(config)`: VideoEncoder.isConfigSupported), with its config, or null. `format`: the file
// it goes in ('mp4', 'webm'; null for a file a build writes itself, any codec). `settings`: ENCODER_DEFAULTS' fields.
export async function pickEncoderConfig(format, codec, { width, height, fps, bitrate, settings = {} }, isSupported) {
  const muxed = format === null ? codec : format === 'mp4' ? MP4_CODEC[codec] : WEBM_CODEC[codec];
  if (!muxed) return null;
  const s = { ...ENCODER_DEFAULTS, ...settings };
  const prefix = codec === 'h264' && PROFILE_PREFIX[s.profile];
  const names = (ENCODER_CODECS[codec] || []).filter((n) => !prefix || n.startsWith(prefix));
  for (const name of names) {
    const config = { codec: name, width, height, framerate: fps, latencyMode: 'quality', hardwareAcceleration: HARDWARE[s.encoder] || 'no-preference' };
    if (s.rate === 'cq' && QUANTIZER_MAX[codec] && codec !== 'vp8') config.bitrateMode = 'quantizer';
    else {
      config.bitrate = bitrate;
      config.bitrateMode = s.rate === 'cbr' ? 'constant' : 'variable';
    }
    if (codec === 'h264') config.avc = { format: 'avc' };
    if (codec === 'h265') config.hevc = { format: 'hevc' };
    try {
      const res = await isSupported(config);
      if (res && res.supported) return config;
    } catch {
      // (a codec string this browser does not know)
    }
  }
  return null;
}

// The frames between key frames for an interval in seconds (0: every frame is one).
export const keyframeEvery = (seconds, fps) => (seconds > 0 ? Math.max(1, Math.round(seconds * fps)) : 1);

// An encoder for a video of `width` x `height` (even) at `fps`, or null where this browser cannot make it. `add(rgba)` encodes the next frame (RGBA bytes, the
// size of the video); `ready()` resolves when the encoder can take more; `finish()` resolves the file as a Blob; `close()` drops it.
export async function openVideoEncoder({ format, codec, width, height, fps, bitrate, settings = {} }) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  let s = { ...ENCODER_DEFAULTS, ...settings };
  let config = await pickEncoderConfig(format, codec, { width, height, fps, bitrate, settings: s }, (c) => VideoEncoder.isConfigSupported(c));
  // (an encoder without constant quality: the bitrate set, and the caller says so, `qualityDropped`)
  let qualityDropped = false;
  if (!config && s.rate === 'cq') {
    s = { ...s, rate: 'vbr' };
    config = await pickEncoderConfig(format, codec, { width, height, fps, bitrate, settings: s }, (c) => VideoEncoder.isConfigSupported(c));
    qualityDropped = !!config;
  }
  if (!config) return null;
  const video = { width, height, ...(Number.isInteger(fps) ? { frameRate: fps } : {}) };
  let muxer;
  if (format === 'mp4') {
    const { Muxer, ArrayBufferTarget } = await import('../../vendor/mp4-muxer/mp4-muxer.mjs');
    muxer = new Muxer({ target: new ArrayBufferTarget(), video: { ...video, codec: MP4_CODEC[codec] }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
  } else {
    const { Muxer, ArrayBufferTarget } = await import('../../vendor/webm-muxer/webm-muxer.mjs');
    muxer = new Muxer({ target: new ArrayBufferTarget(), video: { ...video, codec: WEBM_CODEC[codec] }, firstTimestampBehavior: 'offset' });
  }
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      failure = e;
    },
  });
  encoder.configure(config);
  const yuv = new Uint8Array((width * height * 3) / 2);
  const frameUs = 1e6 / fps;
  // (a key frame every few seconds, so a player can seek; every frame for editing)
  const keyEvery = keyframeEvery(s.keyframes, fps);
  const perFrame = frameOptions(codec, config.bitrateMode === 'quantizer' ? s : null);
  let n = 0;
  return {
    codec: config.codec,
    qualityDropped,
    type: format === 'mp4' ? 'video/mp4' : 'video/webm',
    async ready() {
      while (encoder.encodeQueueSize > 2 && !failure) await new Promise((r) => setTimeout(r, 2));
      if (failure) throw failure;
    },
    add(rgba) {
      if (failure) throw failure;
      rgbaToI420(rgba, width, height, yuv);
      const frame = new VideoFrame(yuv, { format: 'I420', codedWidth: width, codedHeight: height, timestamp: Math.round(n * frameUs), duration: Math.round(frameUs), colorSpace: VIDEO_COLOR });
      encoder.encode(frame, { keyFrame: n % keyEvery === 0, ...perFrame });
      frame.close();
      n++;
    },
    async finish() {
      await encoder.flush();
      if (failure) throw failure;
      encoder.close();
      muxer.finalize();
      return new Blob([muxer.target.buffer], { type: format === 'mp4' ? 'video/mp4' : 'video/webm' });
    },
    close() {
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        // (already closed)
      }
    },
  };
}
