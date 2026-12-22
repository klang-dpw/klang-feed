/** What a FLAC says of itself in its first bytes. Nothing is decoded. */
export interface Sound {
  readonly rate: number;
  readonly channels: number;
  /** Of one channel. */
  readonly frames: number;
}
/** As many of a file's first bytes as say it: `fLaC`, one header, and the description of the stream. */
export const FLAC_HEAD = 42;

/** What the head of a FLAC says, or null where it is none, or doesn't know its own length. */
export function flacSound(head: Uint8Array): (Sound & { bits: number; alone: boolean }) | null {
  if (head.length < FLAC_HEAD) return null;
  const view = new DataView(head.buffer, head.byteOffset, FLAC_HEAD);
  // The first part describes the stream, and is 34 bytes long. Its top bit says that no other part follows.
  if (view.getUint32(0) !== 0x664c6143 || (view.getUint32(4) & 0x7fffffff) !== 34) return null;
  // 20 bits of rate, 3 of channels, 5 of depth, 36 of length.
  const packed = view.getUint32(18);
  const frames = (packed & 0xf) * 2 ** 32 + view.getUint32(22);
  if (!frames) return null;
  return {
    rate: packed >>> 12,
    channels: ((packed >>> 9) & 7) + 1,
    bits: ((packed >>> 4) & 31) + 1,
    frames,
    alone: view.getUint8(4) >>> 7 === 1,
  };
}
/** Whether a FLAC is sound of 16 bits and nothing beside it: tags and pictures tell of the Mac it was made on. */
export const isOnlySound = (head: Uint8Array): boolean => {
  const sound = flacSound(head);
  return !!sound?.alone && sound.bits === 16;
};
