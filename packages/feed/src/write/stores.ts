/** Where a feed is written (spec/interfaces/README.md, "FeedStore"): a folder, which any static host or git can serve. */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { hold } from '../hold.ts';
import type { FeedStore } from '../interfaces.ts';

export function folderStore(folder: string): FeedStore {
  /** Whole and on the disk before it has its name. */
  const place = async (path: string, bytes: Uint8Array) => {
    const at = join(folder, path);
    const part = `${at}.${randomUUID()}.part`;
    await mkdir(dirname(at), { recursive: true });
    try {
      const file = await open(part, 'wx');
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(part, at);
    } finally {
      await rm(part, { force: true });
    }
  };
  return {
    hold: (signal) => hold(join(folder, '.publishing'), signal),
    holds: async (path, sha256) => (await digestAt(join(folder, path))) === sha256,
    async put(path, bytes, sha256) {
      const at = join(folder, path);
      const part = `${at}.${randomUUID()}.part`;
      const hash = createHash('sha256');
      await mkdir(dirname(at), { recursive: true });
      try {
        await pipeline(
          bytes instanceof Uint8Array ? Readable.from([bytes]) : bytes,
          async function* (chunks: AsyncIterable<Uint8Array>) {
            for await (const chunk of chunks) {
              hash.update(chunk);
              yield chunk;
            }
            if (hash.digest('hex') !== sha256) throw new Error(`${path} is not the file it names.`);
          },
          createWriteStream(part, { flags: 'wx' }),
        );
        await rename(part, at);
      } finally {
        await rm(part, { force: true });
      }
    },
    async commit(metadata) {
      // Every file but the timestamp has its version in its name, so nobody reads one before the timestamp says so.
      const last = 'timestamp.json';
      for (const [name, bytes] of metadata)
        if (name !== last) await place(`metadata/${name}`, bytes);
      const timestamp = metadata.get(last);
      if (timestamp) await place(`metadata/${last}`, timestamp);
    },
    async *list() {
      const found = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
      for (const each of found) {
        if (!each.isFile()) continue;
        const at = join(each.parentPath, each.name);
        // One that another program took away meanwhile isn't there.
        const is = await stat(at).catch(() => null);
        if (is) yield { path: relative(folder, at), bytes: is.size };
      }
    },
  };
}
async function digestAt(path: string): Promise<string | null> {
  const hash = createHash('sha256');
  try {
    for await (const part of createReadStream(path)) hash.update(part as Uint8Array);
    return hash.digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
