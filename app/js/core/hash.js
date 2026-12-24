// Checksums of bytes, as lowercase hex text (the browser's and Node's Web Crypto).

export const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(bytes) {
  return toHex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

export async function sha1Hex(bytes) {
  return toHex(await globalThis.crypto.subtle.digest('SHA-1', bytes));
}
