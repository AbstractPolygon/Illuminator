// Video export through WebCodecs (core/videoencode.js): the frames' colors as standard video YUV (BT.709, video range), and the codec strings tried.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rgbaToI420, pickEncoderConfig, VIDEO_COLOR } from '../app/js/core/videoencode.js';

test('RGB becomes BT.709 video-range YUV: black 16, white 235, grays without color, colors by the BT.709 matrix', () => {
  const W = 4;
  const H = 2;
  // (2 x 2 blocks: black, white; and below them the same, so each block is one color)
  const px = [[0, 0, 0], [0, 0, 0], [255, 255, 255], [255, 255, 255], [0, 0, 0], [0, 0, 0], [255, 255, 255], [255, 255, 255]];
  const rgba = new Uint8Array(px.flatMap((c) => [...c, 255]));
  const yuv = rgbaToI420(rgba, W, H);
  assert.deepEqual([...yuv.subarray(0, 8)], [16, 16, 235, 235, 16, 16, 235, 235]);
  assert.deepEqual([...yuv.subarray(8)], [128, 128, 128, 128]);
  // pure red, green and blue (each a 2 x 2 block)
  const one = (c) => rgbaToI420(new Uint8Array([...c, 255, ...c, 255, ...c, 255, ...c, 255]), 2, 2);
  const yr = Math.round(16 + 219 * 0.2126);
  assert.deepEqual([...one([255, 0, 0])], [yr, yr, yr, yr, Math.round(128 - 112 * 0.2126 / 0.9278), 240]);
  assert.deepEqual([...one([0, 0, 255])].slice(4), [240, Math.round(128 - 112 * 0.0722 / 0.7874)]);
  assert.equal(one([0, 255, 0])[0], Math.round(16 + 219 * 0.7152));
  assert.deepEqual(VIDEO_COLOR, { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false });
});

test('the encoder config: the first codec string the browser takes, the container\'s codecs only', async () => {
  const size = { width: 1920, height: 1080, fps: 30, bitrate: 16e6 };
  const tried = [];
  const only = (ok) => async (c) => (tried.push(c.codec), { supported: ok.includes(c.codec) });
  const h264 = await pickEncoderConfig('mp4', 'h264', size, only(['avc1.640028']));
  assert.equal(h264.codec, 'avc1.640028');
  assert.deepEqual(h264.avc, { format: 'avc' });
  assert.deepEqual(tried.slice(0, 3), ['avc1.640034', 'avc1.640033', 'avc1.640028']);
  assert.equal((await pickEncoderConfig('webm', 'vp9', size, only(['vp09.00.41.08']))).codec, 'vp09.00.41.08');
  assert.equal(await pickEncoderConfig('webm', 'h264', size, only(['avc1.640034'])), null, 'H.264 does not go in WebM');
  assert.equal(await pickEncoderConfig('mp4', 'vp8', size, only(['vp8'])), null, 'VP8 does not go in MP4');
  assert.equal(await pickEncoderConfig('mp4', 'h265', size, async () => { throw new Error('unknown'); }), null);
});
