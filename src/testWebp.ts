import { expect } from 'vitest';

/**
 * Width and height from a WebP header: lossy (VP8) or extended (VP8X).
 *
 * Shared by the welcome page's tests and the rules pages' (the Wolf video's
 * poster), which both hold each picture's declared size to its file. It takes
 * the bytes rather than a path because this file is typechecked with the app,
 * which has no Node types; the callers read the file.
 */
export function webpSize(bytes: Uint8Array, name = 'WebP'): [number, number] {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(ascii(0, 4), name).toBe('RIFF');
  expect(ascii(8, 12), name).toBe('WEBP');
  const chunk = ascii(12, 16);
  if (chunk === 'VP8X') {
    // 24-bit canvas width and height, each stored minus one.
    const u24 = (at: number) => view.getUint16(at, true) + (view.getUint8(at + 2) << 16);
    return [u24(24) + 1, u24(27) + 1];
  }
  if (chunk === 'VP8 ') {
    // Frame tag (3 bytes) and start code 9d 01 2a, then 14-bit sizes.
    expect([...bytes.subarray(23, 26)], name).toEqual([0x9d, 0x01, 0x2a]);
    return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  }
  throw new Error(`${name}: unexpected WebP chunk ${chunk}`);
}
