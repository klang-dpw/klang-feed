/**
 * One holder of a file at a time, across processes. On macOS the kernel decides: open(2) takes an exclusive lock as it
 * opens (`O_EXLOCK`), which goes with the process, so nothing is ever stale. Elsewhere it is a file with its holder's
 * process in it, taken over once that process is gone: good for a tool on one machine, and no more than that.
 */
import { constants } from 'node:fs';
import { type FileHandle, mkdir, open, readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Darwin's, from <sys/fcntl.h>: Node has no name for it. */
const O_EXLOCK = 0x20;
const AGAIN_MS = 50;

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? '';

async function kernel(path: string): Promise<(() => Promise<void>) | null> {
  const { O_RDWR, O_CREAT, O_NONBLOCK } = constants;
  let file: FileHandle;
  try {
    file = await open(path, O_RDWR | O_CREAT | O_NONBLOCK | O_EXLOCK, 0o600);
  } catch (error) {
    if (['EAGAIN', 'EWOULDBLOCK'].includes(codeOf(error))) return null;
    throw error;
  }
  // The file stays: one that was removed could be held twice, by its old and its new self.
  return () => file.close();
}

async function byFile(path: string): Promise<(() => Promise<void>) | null> {
  try {
    const file = await open(path, 'wx', 0o600);
    await file.writeFile(`${process.pid}`);
    await file.close();
    return () => rm(path, { force: true });
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') throw error;
  }
  const holder = Number(await readFile(path, 'utf8').catch(() => ''));
  if (!holder || holder === process.pid) return null;
  try {
    process.kill(holder, 0);
  } catch (error) {
    if (codeOf(error) === 'ESRCH') await rm(path, { force: true });
  }
  return null;
}

/** Waits for its turn; the answer lets go. */
export async function hold(path: string, signal: AbortSignal): Promise<() => Promise<void>> {
  await mkdir(dirname(path), { recursive: true });
  const take = process.platform === 'darwin' ? kernel : byFile;
  for (;;) {
    signal.throwIfAborted();
    const release = await take(path);
    if (release) return release;
    await sleep(AGAIN_MS, undefined, { signal });
  }
}
