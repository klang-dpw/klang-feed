/** What a package places outside the plug-ins' folders: presets, samples, and never anything that runs. */
import { chmod, open, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Ready } from './contents.ts';

const besides = (ready: readonly Ready[]) =>
  ready.filter(({ root }) => root === 'library').map(({ from }) => from);

/**
 * The first of it that is a program or a `#!` script, by its first bytes; null: none is. Another app's folder may run what it finds
 * there. Other kinds of script an app may read are not told apart.
 */
export async function codeBeside(ready: readonly Ready[]): Promise<string | null> {
  for (const file of besides(ready)) {
    const handle = await open(file, 'r');
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0);
      if (isCode(buffer.subarray(0, bytesRead))) return basename(file);
    } finally {
      await handle.close();
    }
  }
  return null;
}
/** One file, both byte orders, and the two universal kinds. */
const MACH_O = new Set([
  ...['feedface', 'cefaedfe', 'feedfacf', 'cffaedfe'],
  ...['cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca'],
]);
const isCode = (head: Buffer) =>
  MACH_O.has(head.toString('hex')) || head.subarray(0, 2).toString('latin1') === '#!';

/** Takes away the mark that lets a file be run: a ZIP keeps it from whatever Mac it was made on. */
export async function noneRuns(ready: readonly Ready[]): Promise<void> {
  for (const file of besides(ready)) {
    const { mode } = await stat(file);
    if (mode & 0o111) await chmod(file, mode & 0o7777 & ~0o111);
  }
}
