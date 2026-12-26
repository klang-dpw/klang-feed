/** What a Standard MIDI File says of itself in its first bytes. Its events are for whoever plays or writes them. */

/** As many of a file's first bytes as say it: `MThd`, its form, how many tracks, and how finely time is told. */
export const MIDI_HEAD = 14;
/** The division of a file's quarters, or null where it is no MIDI file of one track, or tells time in frames of film. */
export function midiDivision(head: Uint8Array): number | null {
  if (head.length < MIDI_HEAD) return null;
  const view = new DataView(head.buffer, head.byteOffset, MIDI_HEAD);
  if (view.getUint32(0) !== 0x4d546864 || view.getUint32(4) !== 6) return null;
  if (view.getUint16(8) !== 0 || view.getUint16(10) !== 1) return null;
  const division = view.getUint16(12);
  return division > 0 && division < 0x8000 ? division : null;
}
