/**
 * The notes an example plays: read from any MIDI file, written as the feed has them (a tempo, the notes and their end, and
 * nothing else), and as text, which people and agents write and change more easily than a file.
 *
 *     bpm 96
 *     beats 16
 *     0    C2          1.5  100        where it begins, its key or keys, how long, how hard (1 to 127)
 *     1.5  C3 Eb3 G3   0.5  70         all in quarters, from 0; C4 is the C in the middle, key 60
 *     2    @10 C2      0.25 110        on channel 10, for a plugin that has its drums there
 */
import { midiDivision } from '@klang-feed/package';
import { Wrong } from '../folder.ts';

export interface Played {
  /** In quarters, from the beginning. */
  readonly at: number;
  readonly length: number;
  readonly key: number;
  /** 1 to 127. */
  readonly velocity: number;
  /** 1 to 16, as people count them. */
  readonly channel: number;
}
export interface Score {
  readonly bpm: number;
  /** How long it is, in quarters: where it ends, and begins again. */
  readonly beats: number;
  /** In the order they begin, and of those that begin together the lowest first. */
  readonly notes: readonly Played[];
}
/** Of a quarter, in what is written. */
const DIVISION = 960;
/** Of a tempo that a MIDI file can say: microseconds of a quarter, in three bytes. */
const [SLOWEST, FASTEST] = [20, 400];
const MOST_NOTES = 2000;

/** One key sounds once at a time: a note that begins in another ends it. */
function inOrder(bpm: number, beats: number, all: readonly Played[]): Score {
  if (!(bpm >= SLOWEST && bpm <= FASTEST))
    throw new Wrong(`A tempo is from ${SLOWEST} to ${FASTEST}, and not ${bpm}.`);
  if (!all.length) throw new Wrong('There is no note in it.');
  if (all.length > MOST_NOTES) throw new Wrong(`It has more than ${MOST_NOTES} notes.`);
  const sorted = [...all].sort((a, b) => a.at - b.at || a.channel - b.channel || a.key - b.key);
  const notes = sorted.flatMap((note, index) => {
    const again = sorted
      .slice(index + 1)
      .find(({ key, channel }) => key === note.key && channel === note.channel);
    const end = Math.min(note.at + note.length, beats, again?.at ?? beats);
    return end > note.at ? [{ ...note, length: end - note.at }] : [];
  });
  if (!notes.length) throw new Wrong(`Every note lies behind its end, at ${beats} beats.`);
  return { bpm, beats, notes };
}

/** What a MIDI file plays, whoever wrote it. Of all it may hold, the notes, the tempo and the end count. */
export function readMidi(file: Uint8Array): Score {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const wrong = (why: string) => new Wrong(`It is no MIDI file that can be read: ${why}.`);
  if (file.length < 14 || view.getUint32(0) !== 0x4d546864) throw wrong('it doesn’t begin as one');
  const division = view.getUint16(12);
  if (!division || division >= 0x8000) throw wrong('it tells time in frames of film');
  const open = new Map<number, { at: number; velocity: number }>();
  const notes: Played[] = [];
  const tempos = new Map<number, number>();
  let end = 0;
  let at = 8 + view.getUint32(4);
  while (at + 8 <= file.length) {
    const [name, length] = [view.getUint32(at), view.getUint32(at + 4)];
    const [from, to] = [at + 8, at + 8 + length];
    if (to > file.length) throw wrong('it breaks off');
    at = to;
    if (name !== 0x4d54726b) continue;
    let [now, tick, running] = [from, 0, 0];
    const byte = () => {
      if (now >= to) throw wrong('a track breaks off');
      return file[now++] as number;
    };
    const many = () => {
      let value = 0;
      for (let count = 0; count < 4; count++) {
        const next = byte();
        value = value * 128 + (next & 127);
        if (next < 128) return value;
      }
      throw wrong('a number in it has no end');
    };
    const ends = (one: number) => {
      const begun = open.get(one);
      if (!begun) return;
      open.delete(one);
      const [key, channel] = [one & 127, (one >> 7) + 1];
      notes.push({
        ...{ at: begun.at / division, length: (tick - begun.at) / division },
        ...{ key, channel, velocity: begun.velocity },
      });
    };
    while (now < to) {
      tick += many();
      let status = byte();
      if (status < 128) {
        if (!running) throw wrong('an event has no kind');
        now -= 1;
        status = running;
      }
      if (status === 0xff) {
        const kind = byte();
        const size = many();
        if (now + size > to) throw wrong('a track breaks off');
        if (kind === 0x51 && size === 3)
          tempos.set(tick, 60_000_000 / (view.getUint32(now - 1) & 0xffffff));
        now += size;
        if (kind === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) now += many();
      else {
        running = status;
        const kind = status >> 4;
        const first = byte();
        const second = kind === 0xc || kind === 0xd ? 0 : byte();
        const one = ((status & 15) << 7) | (first & 127);
        if (kind === 9 || kind === 8) ends(one);
        if (kind === 9 && second) open.set(one, { at: tick, velocity: second & 127 });
      }
    }
    for (const one of [...open.keys()]) ends(one);
    end = Math.max(end, tick);
  }
  const all = new Set([...tempos].map(([, bpm]) => Math.round(bpm * 100) / 100));
  if (all.size > 1) throw new Wrong('Its tempo changes: an example has one.');
  return inOrder([...all][0] ?? 120, end / division, notes);
}

/** As the feed has it: the same notes always give the same bytes. */
export function writeMidi({ bpm, beats, notes }: Score): Uint8Array<ArrayBuffer> {
  const ticks = (quarters: number) => Math.round(quarters * DIVISION);
  const events = notes.flatMap(({ at, length, key, velocity, channel }) => [
    { tick: ticks(at), ends: 1, bytes: [0x90 | (channel - 1), key, velocity] },
    { tick: ticks(at + length), ends: 0, bytes: [0x80 | (channel - 1), key, 0] },
  ]);
  // What ends comes before what begins there.
  events.sort(
    (a, b) => a.tick - b.tick || a.ends - b.ends || (a.bytes[1] as number) - (b.bytes[1] as number),
  );
  const tempo = Math.round(60_000_000 / bpm);
  const track = [0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255];
  let last = 0;
  for (const { tick, bytes } of [...events, { tick: ticks(beats), bytes: [0xff, 0x2f, 0] }]) {
    const wait = tick - last;
    for (const shift of [21, 14, 7]) if (wait >> shift) track.push(((wait >> shift) & 127) | 128);
    track.push(wait & 127, ...bytes);
    last = tick;
  }
  const file = new Uint8Array(22 + track.length);
  const view = new DataView(file.buffer);
  view.setUint32(0, 0x4d546864);
  view.setUint32(4, 6);
  view.setUint16(10, 1);
  view.setUint16(12, DIVISION);
  view.setUint32(14, 0x4d54726b);
  view.setUint32(18, track.length);
  file.set(track, 22);
  if (midiDivision(file) !== DIVISION) throw new Error('What was written is no MIDI file.');
  return file;
}

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const STEPS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const nameOf = (key: number) => `${NAMES[key % 12]}${Math.floor(key / 12) - 1}`;
function keyOf(name: string): number {
  const [, letter = '', sign = '', octave] = /^([A-G])(#|b)?(-?\d)$/.exec(name) ?? [];
  const key =
    12 * (Number(octave) + 1) + (STEPS[letter] ?? Number.NaN) + (sign === '#' ? 1 : sign ? -1 : 0);
  if (!(key >= 0 && key < 128))
    throw new Wrong(`“${name}” is no key: C4 is the one in the middle, F#2 and Eb3 are others.`);
  return key;
}
const tidy = (value: number) => String(Math.round(value * 10_000) / 10_000);

export function textOf({ bpm, beats, notes }: Score): string {
  const lines = new Map<string, number[]>();
  for (const { at, length, key, velocity, channel } of notes) {
    const as = JSON.stringify([tidy(at), channel, tidy(length), velocity]);
    lines.set(as, [...(lines.get(as) ?? []), key]);
  }
  return [
    `bpm ${tidy(bpm)}`,
    `beats ${tidy(beats)}`,
    ...[...lines].map(([as, keys]) => {
      const [at, channel, length, velocity] = JSON.parse(as) as [string, number, string, number];
      return `${at} ${channel === 1 ? '' : `@${channel} `}${keys.map(nameOf).join(' ')} ${length} ${velocity}`;
    }),
    '',
  ].join('\n');
}
export function scoreOf(text: string): Score {
  let [bpm, beats] = [Number.NaN, Number.NaN];
  const notes: Played[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    const words = line
      .replace(/\s#\s.*$|^#\s.*$/, '')
      .trim()
      .split(/\s+/);
    const no = (why: string) => new Wrong(`Line ${index + 1}, “${line.trim()}”: ${why}`);
    if (!words[0]) continue;
    if (words[0] === 'bpm' && words.length === 2) bpm = Number(words[1]);
    else if (words[0] === 'beats' && words.length === 2) beats = Number(words[1]);
    else {
      const at = Number(words[0]);
      const channel = words[1]?.startsWith('@') ? Number(words[1].slice(1)) : 1;
      const keys = words.slice(words[1]?.startsWith('@') ? 2 : 1, -2);
      const [length, velocity] = words.slice(-2).map(Number) as [number, number];
      if (!(at >= 0) || !(length > 0) || !keys.length)
        throw no('a note is “0 C3 Eb3 1.5 90”: where, its keys, how long, how hard.');
      if (!(Number.isInteger(velocity) && velocity >= 1 && velocity <= 127))
        throw no('how hard is from 1 to 127.');
      if (!(Number.isInteger(channel) && channel >= 1 && channel <= 16))
        throw no('a channel is from @1 to @16.');
      if (at >= beats) throw no(`it begins after the end, at ${beats} beats.`);
      for (const key of keys) notes.push({ at, length, key: keyOf(key), velocity, channel });
    }
  }
  if (!(beats > 0)) throw new Wrong('Say how long it is, first: “bpm 96” and “beats 16”.');
  return inOrder(bpm, beats, notes);
}

/** As the test host has it: the tempo and the length, then each note as it begins and ends, in frames. */
export function forHost(
  { bpm, notes }: Pick<Score, 'bpm' | 'notes'>,
  frames: number,
  rate: number,
): string {
  const at = (quarters: number) => Math.round((quarters * 60 * rate) / bpm);
  const events = notes.flatMap(({ at: from, length, key, velocity, channel }) => [
    { frame: at(from), on: 1, channel: channel - 1, key, velocity: velocity / 127 },
    {
      frame: Math.min(at(from + length), frames - 1),
      on: 0,
      channel: channel - 1,
      key,
      velocity: 0,
    },
  ]);
  events.sort((a, b) => a.frame - b.frame || a.on - b.on);
  return [
    `${bpm} ${frames}`,
    ...events.map((one) => `${one.frame} ${one.on} ${one.channel} ${one.key} ${one.velocity}`),
    '',
  ].join('\n');
}
