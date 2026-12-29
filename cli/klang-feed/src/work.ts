/** Folders to work in, outside the feed's: gone when the work is, also where somebody stops it. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeImages } from '@klang-feed/verify';

const open = new Set<string>();
export async function workFolder(name: string): Promise<string> {
  const at = await mkdtemp(join(tmpdir(), `klang-feed-${name}-`));
  open.add(at);
  return at;
}
export async function leaveFolder(at: string): Promise<void> {
  await rm(at, { recursive: true, force: true });
  open.delete(at);
}
/** All that are there still, with the disk images that are open in them, which would keep them there. */
export async function leaveAll(): Promise<void> {
  for (const at of open) {
    if (process.platform === 'darwin') await closeImages(at).catch(() => undefined);
    await leaveFolder(at).catch(() => undefined);
  }
}
/**
 * The answers in the order asked, however they came, with a few asked for at a time. One that fails is thrown once none is
 * at work any more.
 */
export async function aFewAtOnce<T, R>(
  all: readonly T[],
  most: number,
  work: (each: T) => Promise<R>,
): Promise<R[]> {
  const done: R[] = [];
  const next = all.entries();
  let failed = false;
  const one = async () => {
    for (const [index, each] of next) {
      if (failed) return;
      done[index] = await work(each).catch((error: unknown) => {
        failed = true;
        throw error;
      });
    }
  };
  const ended = await Promise.allSettled(Array.from({ length: Math.min(most, all.length) }, one));
  for (const each of ended) if (each.status === 'rejected') throw each.reason;
  return done;
}
