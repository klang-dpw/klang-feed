/**
 * Level 4: whether a package's sound examples are what they are said to be. Klang tells people that both sides are equally
 * loud, and the louder of two always sounds better, so that isn't taken from the package's own word.
 */
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mediaPath } from '@klang-feed/feed';
import { examplesOf } from '@klang-feed/package';
import { loudness } from '../examples/loudness.ts';
import { readSound } from '../examples/sound.ts';
import { Wrong } from '../folder.ts';
import type { Made } from '../made.ts';
import type { Look } from './report.ts';

/** Nobody hears less, in LU. What is made with the tool is within a tenth. */
const APART = 0.5;
type Heard = ReturnType<typeof examplesOf>[number];

export async function sounds({ manifest, media }: Made, work: string): Promise<Look[]> {
  const loudnessOf = async (side: { sha256: string; frames: number; rate: number }) => {
    const path = join(work, `${randomUUID()}.flac`);
    try {
      await writeFile(path, media.get(mediaPath(manifest.id, side.sha256, 'flac')) ?? '');
      // To the millisecond below: another rate becomes 48 kHz, and may lose a frame.
      const seconds = Math.floor((side.frames / side.rate) * 1000) / 1000;
      return loudness(await readSound(path, { from: 0, seconds }, work));
    } finally {
      await rm(path, { force: true });
    }
  };
  const wrongIn = async ({ example, before }: Heard): Promise<string | null> => {
    const is = await loudnessOf(example);
    const was = before && (await loudnessOf(before));
    if (is === null || (before && was === null)) return 'nothing can be heard of it';
    const apart = is - (was ?? is);
    if (!example.matched || Math.abs(apart) <= APART) return null;
    return `it says both sides are equally loud, and it is ${Math.abs(apart).toFixed(1)} dB ${apart > 0 ? 'louder' : 'quieter'} than what it is heard against`;
  };
  const looks: Look[] = [];
  for (const each of examplesOf(manifest)) {
    const found = await wrongIn(each).catch((error: unknown) => {
      if (error instanceof Wrong) return `it can’t be played whole: ${error.message}`;
      throw error;
    });
    const look = {
      check: 'sound.level',
      about: `media ${each.example.sha256.slice(0, 12)}`,
    } as const;
    looks.push(found === null ? { ...look, saw: 'right' } : { ...look, saw: 'wrong', found });
  }
  return looks;
}
