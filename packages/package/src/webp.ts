/** The size of a WebP picture in points, from its header, or null where it is none. Nothing is decoded. */
export function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const says = (at: number, text: string) =>
    [...text].every((each, index) => view.getUint8(at + index) === each.charCodeAt(0));
  // The length in the header is of all that follows it.
  if (!says(0, 'RIFF') || !says(8, 'WEBP') || view.getUint32(4, true) + 8 !== bytes.length)
    return null;
  const sized = (width: number, height: number) => ({ width, height });
  const three = (at: number) => view.getUint16(at, true) | (view.getUint8(at + 2) << 16);
  if (says(12, 'VP8X')) return sized(three(24) + 1, three(27) + 1);
  if (says(12, 'VP8L') && view.getUint8(20) === 0x2f) {
    const bits = view.getUint32(21, true);
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (says(12, 'VP8 ') && three(23) === 0x2a019d)
    return sized(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
  return null;
}
/** The parts of one still picture, in their order. */
const STILL = /^(?:VP8 |VP8L|VP8X,(?:VP8L|(?:ALPH,)?VP8 ))$/;
/**
 * Whether a WebP is one picture and nothing beside it. Other parts tell of the Mac it was taken on, or carry what nobody
 * sees; a colour profile does both.
 */
export const isOnlyPicture = (bytes: Uint8Array): boolean =>
  STILL.test(webpParts(bytes)?.join() ?? '');
/** The parts a WebP is made of, in order; null where they don't make one. */
export function webpParts(bytes: Uint8Array): string[] | null {
  if (!webpSize(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: string[] = [];
  let at = 12;
  while (at + 8 <= bytes.length) {
    parts.push(String.fromCharCode(...bytes.subarray(at, at + 4)));
    const length = view.getUint32(at + 4, true);
    at += 8 + length + (length % 2);
  }
  return at === bytes.length ? parts : null;
}
