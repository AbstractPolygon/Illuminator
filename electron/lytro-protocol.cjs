// The command protocol of Lytro cameras, as worked out by others for the
// first generation camera (Lyli, pyly, "Lytro protocol" by L. Jirkovsky): a
// handful of vendor specific 16 byte SCSI style commands, carried in the
// bulk-only wrappers of USB mass storage (or over TCP).
//
//   C6 00 <query>             read: 0 size of the loaded item (uint32), 3 time
//                             (7 x uint16), 6 battery (float32, percent)
//   C2 00 <type> + path\0     write: load an item: 0 hardware info, 1 file (by
//                             camera path), 2 picture list, 5 picture (by id
//                             and a format digit), 6 calibration, 7 compressed
//                             raw picture
//   C4 00 01 <offset u32>     read: the loaded item, from the offset
//
// A transport gives read(cdb, size) -> Buffer and write(cdb, buffer); one
// that says `sequential` (the first generation over Wi-Fi) is read part after
// part from the start; `packet` sets the size of each read by offset.
//
// The ILLUM over Wi-Fi (its firmware's remote command server, worked out from
// camera software 2.0) takes the same commands, with these differences: load
// type 2 lists the pictures in the first generation's layout (each picture's
// id is "sha1-" and 40 hex digits); a picture's parts are loaded together with
// type 5, a batch: for each part 46 bytes, the picture's 45 character id and
// the part's kind as an ASCII digit (1 the sensor's raw rows, 2 the picture's
// metadata, 5 a JPEG thumbnail), answered by a uint32 size per part, then the
// parts one after another; reads are by offset (C4 00 01 <offset>). Load
// types 3, 4, 7, 8 and 9 do nothing there, and files by path are not served.
const { tr } = require('./i18n.cjs');

const LOAD_TYPES = { hardware_info: 0, file: 1, picture_list: 2, picture: 5, calibration: 6, rawcompressedpicture: 7 };
// The parts of an ILLUM picture a batch (load type 5) hands out.
const ILLUM_PARTS = { raw: 1, metadata: 2, thumbnail: 5 };
const ILLUM_ID_LENGTH = 45;
const PACKET = 65536;
const MAX_EMPTY_READS = 3;
const CALIBRATION_FILES = 62;
const PICTURE_FORMATS = ['jpg', 'raw', 'txt', '128', 'stk'];

function command(code, ...params) {
  const cdb = Buffer.alloc(16);
  cdb[0] = code;
  params.forEach((p, i) => { if (p !== undefined) cdb[2 + i] = p; });
  return cdb;
}

function cString(buf) {
  const end = buf.indexOf(0);
  return buf.subarray(0, end < 0 ? buf.length : end).toString('latin1');
}

class LytroCamera {
  // `log(line)` receives a line per command, for diagnostics.
  constructor(transport, log = () => {}) {
    this.t = transport;
    this.log = log;
  }

  async query(id, size) {
    const data = await this.t.read(command(0xc6, id), size);
    this.log(`query ${id}: ${data.length} bytes`);
    return data;
  }

  async battery() {
    return (await this.query(6, 4)).readFloatLE(0);
  }

  async time() {
    const d = await this.query(3, 14);
    const v = Array.from({ length: 7 }, (_, i) => d.readUInt16LE(2 * i));
    return new Date(Date.UTC(v[0], v[1] - 1, v[2], v[3], v[4], v[5], v[6]));
  }

  // Loads an item on the camera, then reads all of it.
  async download(type, name = null) {
    const cdb = command(0xc2, LOAD_TYPES[type]);
    if (name === null) {
      await this.t.read(cdb, 0);
    } else {
      await this.t.write(cdb, Buffer.concat([Buffer.from(name, 'latin1'), Buffer.from([0])]));
    }
    return this.readLoaded(name || type);
  }

  // The ILLUM's parts of pictures, loaded together (see above): [{ id, part }] -> [Buffer] in the same order, empty where the camera had none.
  async batch(items) {
    const request = Buffer.alloc(items.length * (ILLUM_ID_LENGTH + 1));
    items.forEach(({ id, part }, i) => {
      if (String(id).length !== ILLUM_ID_LENGTH) throw new Error(tr('unexpected_picture_list_from_the_camera'));
      request.write(String(id), i * (ILLUM_ID_LENGTH + 1), 'latin1');
      request[i * (ILLUM_ID_LENGTH + 1) + ILLUM_ID_LENGTH] = 0x30 + ILLUM_PARTS[part];
    });
    await this.t.write(command(0xc2, LOAD_TYPES.picture), request);
    const all = await this.readLoaded(`${items.length} part${items.length === 1 ? '' : 's'}`);
    if (all.length < 4 * items.length) throw new Error(tr('the_camera_sent_only_total_of', { total: all.length, size: 4 * items.length, value: 'parts' }));
    const out = [];
    let at = 4 * items.length;
    for (let i = 0; i < items.length; i++) {
      const size = all.readUInt32LE(4 * i);
      if (at + size > all.length) throw new Error(tr('the_camera_sent_only_total_of', { total: all.length - at, size, value: `${items[i].id} ${items[i].part}` }));
      out.push(all.subarray(at, at + size));
      at += size;
    }
    return out;
  }

  // The item loaded on the camera, all of it.
  async readLoaded(label) {
    const size = (await this.query(0, 4)).readUInt32LE(0);
    this.log(`load ${label}: ${size} bytes`);
    if (!size) throw new Error(tr('the_camera_has_no_value', { value: label }));
    const parts = [];
    let total = 0;
    let empty = 0;
    // Over Wi-Fi (electron/lytro-wifi.cjs) the camera hands the item out from its start, a part per `C4 00 00`, as lytroctrl reads it.
    if (this.t.sequential) {
      while (total < size) {
        const part = await this.t.read(command(0xc4, 0), Math.min(0xffff, size - total));
        if (!part.length) {
          if (++empty >= MAX_EMPTY_READS) break;
          continue;
        }
        empty = 0;
        parts.push(part);
        total += part.length;
      }
      if (total < size) throw new Error(tr('the_camera_sent_only_total_of', { total, size, value: label }));
      return Buffer.concat(parts).subarray(0, size);
    }
    // In packets of 64 KB, each asked for by its offset, as Lyli does (a
    // camera answers big single reads less reliably).

    for (let offset = 0; offset < size;) {
      const want = Math.min(this.t.packet || PACKET, size - offset);
      const read = Buffer.alloc(16);
      read[0] = 0xc4;
      read[2] = 1;
      read.writeUInt32LE(offset, 3);
      const part = await this.t.read(read, want);
      if (!part.length) {
        // A camera that answers with nothing is retried a few times, then the
        // download fails: truncated data must never pass as a complete file.
        if (++empty >= MAX_EMPTY_READS) break;
        continue;
      }
      empty = 0;
      parts.push(part);
      total += part.length;
      offset += part.length;
    }
    if (total < size) throw new Error(tr('the_camera_sent_only_total_of', { total, size, value: label }));
    return Buffer.concat(parts).subarray(0, size);
  }

  // The camera's calibration data as it hands it out (a batch of named
  // files; unpacking it is not done yet), saved as it is.
  async calibration() {
    return this.download('calibration');
  }

  // The 62 calibration files the first generation camera keeps in
  // C:\\T1CALIB\\MOD_0000 .. MOD_0061 (as Lyli reads them): [{ name, data }];
  // files the camera does not have are left out.
  async calibrationFiles(onFile = () => {}) {
    const files = [];
    for (let i = 0; i < CALIBRATION_FILES; i++) {
      const name = `MOD_${String(i).padStart(4, '0')}`;
      try {
        files.push({ name, data: await this.download('file', `C:\\T1CALIB\\${name}`) });
      } catch (err) {
        this.log(`no ${name}: ${err.message}`);
      }
      onFile(name, i + 1, CALIBRATION_FILES);
    }
    return files;
  }

  async hardwareInfo() {
    const d = await this.download('hardware_info');
    return {
      vendor: cString(d.subarray(0, 256)),
      serial: cString(d.subarray(256, 384)),
      build: cString(d.subarray(384, 512)),
      version: cString(d.subarray(512, 640)),
    };
  }

  // [{ id, folder, folderNumber, prefix, number, starred, date, rotation }]
  async pictureList() {
    const b = await this.download('picture_list');
    if (b.length < 12 || b.readUInt32LE(0) !== 1) throw new Error(tr('unexpected_picture_list_from_the_camera'));
    const recordsPerItem = b.readUInt32LE(8);
    // The header gives the record length (Lyli reads it from there); 128 bytes
    // is what the cameras seen so far use.
    const declared = b.readUInt32LE(4);
    const RECORD = declared >= 124 && declared <= 512 ? declared : 8 + 8 + 4 + 4 + 16 + 4 + 4 + 48 + 28 + 4;
    const ROTATION = { 1: 0, 8: 90, 3: 180, 6: 270 };
    const pictures = [];
    for (let o = 12 + 8 * recordsPerItem; o + RECORD <= b.length; o += RECORD) {
      const folderPostfix = cString(b.subarray(o, o + 8));
      const prefix = cString(b.subarray(o + 8, o + 16));
      const folderNumber = b.readUInt32LE(o + 16);
      const number = b.readUInt32LE(o + 20);
      // 16 bytes not used here, then starred (uint32) and focus (float32).
      const starred = b.readUInt32LE(o + 40);
      const id = cString(b.subarray(o + 48, o + 96));
      const date = cString(b.subarray(o + 96, o + 124));
      const rotation = RECORD >= 128 ? b.readUInt32LE(o + 124) : 1;
      pictures.push({
        id,
        folder: `${String(folderNumber).padStart(3, '0')}${folderPostfix}`,
        folderNumber,
        prefix,
        number,
        starred: !!starred,
        date,
        rotation: ROTATION[rotation] ?? 0,
        name: `${prefix}${String(number).padStart(4, '0')}`,
      });
    }
    return pictures;
  }

  // The camera's own path for a picture's file of one kind (RAW, TXT, 128).
  static pathOf(picture, extension) {
    return `I:\\DCIM\\${picture.folder}\\${picture.name}.${extension}`;
  }
}

module.exports = { LytroCamera, LOAD_TYPES, ILLUM_PARTS, PICTURE_FORMATS, command, cString };
