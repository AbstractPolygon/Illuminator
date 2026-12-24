// What a Lytro camera's answers hold, read the same way by the browser (camera/webusb.js) and the desktop app (electron/lytro-protocol.cjs): its hardware info
// and its list of pictures.

// Text up to the first zero byte, one character a byte.
export function cString(bytes) {
  const end = bytes.indexOf(0);
  return String.fromCharCode(...bytes.subarray(0, end < 0 ? bytes.length : end));
}

// The hardware info item: { vendor, serial, build, version }.
export function parseHardwareInfo(d) {
  return { vendor: cString(d.subarray(0, 256)), serial: cString(d.subarray(256, 384)), build: cString(d.subarray(384, 512)), version: cString(d.subarray(512, 640)) };
}

const ROTATION = { 1: 0, 8: 90, 3: 180, 6: 270 };

// The picture list item: [{ id, folder, folderNumber, prefix, number, starred, date, rotation, name }], or null when it is not a picture list.
export function parsePictureList(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 12 || v.getUint32(0, true) !== 1) return null;
  const recordsPerItem = v.getUint32(8, true);
  // The header gives the record length; 128 bytes is what the cameras seen so far use.
  const declared = v.getUint32(4, true);
  const RECORD = declared >= 124 && declared <= 512 ? declared : 128;
  const pictures = [];
  for (let o = 12 + 8 * recordsPerItem; o + RECORD <= b.length; o += RECORD) {
    const folderPostfix = cString(b.subarray(o, o + 8));
    const prefix = cString(b.subarray(o + 8, o + 16));
    const folderNumber = v.getUint32(o + 16, true);
    const number = v.getUint32(o + 20, true);
    // 16 bytes not used here, then starred (uint32) and focus (float32).
    pictures.push({
      id: cString(b.subarray(o + 48, o + 96)),
      folder: `${String(folderNumber).padStart(3, '0')}${folderPostfix}`,
      folderNumber,
      prefix,
      number,
      starred: !!v.getUint32(o + 40, true),
      date: cString(b.subarray(o + 96, o + 124)),
      rotation: RECORD >= 128 ? ROTATION[v.getUint32(o + 124, true)] ?? 0 : 0,
      name: `${prefix}${String(number).padStart(4, '0')}`,
    });
  }
  return pictures;
}
