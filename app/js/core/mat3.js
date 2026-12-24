// 3 x 3 matrices, as nested rows ([[a, b, c], [d, e, f], [g, h, i]]) or flat in row order ([a, b, c, d, e, f, g, h, i]). The sums are taken in the same order as the
// copies these replace, so every result is the same to the last bit.

// The inverse by cofactors (the adjugate over the determinant), flat; null when there is none (determinant 0).
export function invert3Flat(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!det) return null;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

// The same, nested.
export function invert3(m) {
  const r = invert3Flat(m.flat());
  return r && [r.slice(0, 3), r.slice(3, 6), r.slice(6, 9)];
}

// A B, nested (any sizes that fit).
export const mul3 = (A, B) => A.map((row) => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));

// M v, nested.
export const apply3 = (M, v) => M.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

// A B, flat.
export function mul3Flat(a, b) {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j];
  return o;
}

// M v, flat.
export const apply3Flat = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

export const transpose3Flat = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
