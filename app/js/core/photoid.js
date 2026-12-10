// The id of a photo that is not a Lytro or L16 light field (a light field kept as a set of views, viewset/; and in builds with app/js/extra.js, its photos): a hash
// of its first and last megabyte and its size, which tells photos apart without reading the whole file (as a light field's photo id).
export function ordinaryPhotoId(bytes, size = bytes.length, hash) {
  const edge = 1 << 20;
  const head = bytes.subarray(0, Math.min(edge, bytes.length));
  const tail = bytes.subarray(Math.max(0, bytes.length - edge));
  return `photo-${hash(head)}${hash(tail)}-${size.toString(16)}`;
}
