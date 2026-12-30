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
const closing = new Set<() => unknown>();
/** What has to be ended or put back too, where somebody stops the work. Answers with how to say that it is done. */
export function whileOpen(close: () => unknown): () => void {
  closing.add(close);
  return () => void closing.delete(close);
}
/** All that are there still, with the disk images that are open in them, which would keep them there. */
export async function leaveAll(): Promise<void> {
  await Promise.allSettled([...closing].map(async (close) => close()));
  for (const at of open) {
    if (process.platform === 'darwin') await closeImages(at).catch(() => undefined);
    await leaveFolder(at).catch(() => undefined);
  }
}
