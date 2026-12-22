/** A few seconds of sound at 48 kHz: read from a file, and written as a FLAC with nothing else in it. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FLAC_HEAD, flacSound } from '@klang-feed/package';
import { run } from '@klang-feed/verify';
import { Wrong } from '../folder.ts';

export const RATE = 48_000;
export interface Sound {
  readonly channels: number;
  /** Frame after frame, each with a sample of every channel. */
  readonly samples: Float32Array;
}
/** A file's `seconds` from `from` on, in two channels, as macOS reads it. */
export async function readSound(
  path: string,
  { from, seconds }: { readonly from: number; readonly seconds: number },
  work: string,
): Promise<Sound> {
  const into = join(work, 'material.wav');
  await convert([path, '-o', into, '-f', 'WAVE', '-d', `LEF32@${RATE}`, '-r', '127'], path);
  const file = await readFile(into);
  const channels = file.readUInt16LE(chunk(file, 'fmt ').at + 2);
  const { at, bytes } = chunk(file, 'data');
  const [first, frames] = [Math.round(from * RATE), Math.round(seconds * RATE)];
  const has = Math.floor(bytes / 4 / channels);
  if (first + frames > has)
    throw new Wrong(
      `${path} is ${(has / RATE).toFixed(2)} s long: nothing is there from ${from} s for ${seconds} s.`,
    );
  if (channels > 2) throw new Wrong(`${path} has ${channels} channels, and may have two.`);
  const samples = new Float32Array(frames * 2);
  for (let index = 0; index < samples.length; index++) {
    const frame = first + (index >> 1);
    samples[index] = file.readFloatLE(at + 4 * (frame * channels + ((index & 1) % channels)));
  }
  return { channels: 2, samples };
}
/** Where a part of a WAV begins, and how long it is. */
function chunk(file: Buffer, name: string): { at: number; bytes: number } {
  for (let at = 12; at + 8 <= file.length; ) {
    const bytes = file.readUInt32LE(at + 4);
    if (file.toString('latin1', at, at + 4) === name)
      return { at: at + 8, bytes: Math.min(bytes, file.length - at - 8) };
    at += 8 + bytes + (bytes % 2);
  }
  throw new Wrong('macOS made a file that can’t be read.');
}

/** Without a click where its end meets its beginning: a few milliseconds up, and as many down. */
export function faded({ channels, samples }: Sound): Sound {
  const [frames, length] = [samples.length / channels, Math.round(RATE * 0.004)];
  return {
    channels,
    samples: samples.map((value, index) => {
      const frame = Math.floor(index / channels);
      return value * Math.min(1, frame / length, (frames - 1 - frame) / length);
    }),
  };
}
export const peakOf = ({ samples }: Sound): number =>
  samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
export const inDecibels = (level: number): number => 20 * Math.log10(level);

/** As 32-bit numbers and nothing else, as the test host has it. */
export const leaveSound = ({ samples }: Sound, path: string): Promise<void> =>
  writeFile(path, new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
export async function takeSound(path: string, channels: number): Promise<Sound> {
  const bytes = new Uint8Array(await readFile(path));
  return { channels, samples: new Float32Array(bytes.buffer) };
}

/** Made louder by so many dB, and written in 16 bits. The same sound always gives the same bytes on one macOS. */
export async function flacOf(
  { channels, samples }: Sound,
  gain: number,
  work: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const [wav, flac] = [join(work, 'side.wav'), join(work, 'side.flac')];
  await writeFile(wav, wavOf(channels, inSixteenBits(samples, 10 ** (gain / 20))));
  await convert([wav, '-o', flac, '-f', 'flac', '-d', 'flac'], 'It');
  const alone = streamAlone(await readFile(flac));
  const is = flacSound(alone.subarray(0, FLAC_HEAD));
  if (
    is?.rate !== RATE ||
    is.channels !== channels ||
    is.bits !== 16 ||
    is.frames !== samples.length / channels
  )
    throw new Wrong('macOS made another FLAC than it was asked for.');
  return alone;
}
/** With a dither of one step to either side, which turns what rounding would add into even noise far below hearing. */
function inSixteenBits(samples: Float32Array, factor: number): Int16Array {
  let state = 1;
  const random = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
  return Int16Array.from(samples, (value) =>
    Math.max(-32_768, Math.min(32_767, Math.round(value * factor * 32_767 + random() - random()))),
  );
}
function wavOf(channels: number, samples: Int16Array): Uint8Array {
  const file = Buffer.alloc(44 + samples.byteLength);
  file.write('RIFF', 0, 'latin1');
  file.writeUInt32LE(36 + samples.byteLength, 4);
  file.write('WAVEfmt ', 8, 'latin1');
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(channels, 22);
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE * channels * 2, 28);
  file.writeUInt16LE(channels * 2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36, 'latin1');
  file.writeUInt32LE(samples.byteLength, 40);
  file.set(new Uint8Array(samples.buffer), 44);
  return file;
}
/** A FLAC without its other parts: what made it, and room for tags. */
function streamAlone(file: Uint8Array): Uint8Array<ArrayBuffer> {
  let [at, last] = [4, false];
  while (!last) {
    const head = file.subarray(at, at + 4);
    if (head.length < 4) throw new Wrong('macOS made a FLAC that can’t be read.');
    last = (head[0] as number) >= 128;
    at += 4 + (((head[1] as number) << 16) | ((head[2] as number) << 8) | (head[3] as number));
  }
  const alone = new Uint8Array(FLAC_HEAD + file.length - at);
  alone.set(file.subarray(0, FLAC_HEAD));
  alone[4] = 0x80;
  alone.set(file.subarray(at), FLAC_HEAD);
  return alone;
}
async function convert(words: readonly string[], what: string): Promise<void> {
  const { code, err } = await run('/usr/bin/afconvert', words);
  if (code !== 0) throw new Wrong(`${what} can’t be converted: ${err.trim().slice(-300)}`);
}
