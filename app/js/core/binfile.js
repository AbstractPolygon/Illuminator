// The layout of the app's binary cache files (core/processed-cache.js, core/l16-cache.js): a magic number, the format version and the header's length (each a
// uint32, little endian), the header (JSON, UTF-8, padded to 4 bytes), then the data.

// A new file with `header` (any JSON) and room for `dataBytes` of data after it: { out (the file's bytes), at (where the next data goes), put(Float32Array) }.
export function startBinFile(magic, format, header, dataBytes) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const start = 12 + Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(start + dataBytes);
  const view = new DataView(out.buffer);
  view.setUint32(0, magic, true);
  view.setUint32(4, format, true);
  view.setUint32(8, json.length, true);
  out.set(json, 12);
  const file = {
    out,
    at: start,
    put(a) {
      out.set(new Uint8Array(a.buffer, a.byteOffset, a.length * 4), file.at);
      file.at += a.length * 4;
    },
  };
  return file;
}

// ArrayBuffer -> { header, at (where the data starts) }, or null when it is not a file with this magic number and format, or its header cannot be read.
export function readBinFile(buf, magic, format) {
  if (!buf || buf.byteLength < 12) return null;
  const view = new DataView(buf);
  if (view.getUint32(0, true) !== magic || view.getUint32(4, true) !== format) return null;
  const length = view.getUint32(8, true);
  try {
    return { header: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, length))), at: 12 + Math.ceil(length / 4) * 4 };
  } catch {
    return null;
  }
}
