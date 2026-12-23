/** Where a feed is written (spec/interfaces/README.md, "FeedStore"): a folder, which any static host or git can serve. */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { largeName } from '../form.ts';
import { hold } from '../hold.ts';
import type { FeedStore } from '../interfaces.ts';
import { Damaged } from './problem.ts';

/** Where large files lie apart from the feed: each by its own name alone, as nothing there is signed or made visible. */
export type FileStore = Pick<FeedStore, 'holds' | 'put' | 'remove' | 'list'>;
/** A feed's store with its large files in another. One who publishes holds the feed's, and with it both. */
export function storedApart(feed: FeedStore, files: FileStore): FeedStore {
  const place = (path: string): [FileStore, string] => {
    const name = largeName(path);
    return name === null ? [feed, path] : [files, name];
  };
  return {
    hold: (signal) => feed.hold(signal),
    commit: (metadata) => feed.commit(metadata),
    holds(path, sha256) {
      const [store, at] = place(path);
      return store.holds(at, sha256);
    },
    put(path, bytes, sha256) {
      const [store, at] = place(path);
      return store.put(at, bytes, sha256);
    },
    remove(path) {
      const [store, at] = place(path);
      return store.remove(at);
    },
    async *list() {
      yield* feed.list();
      yield* files.list();
    },
  };
}

export function folderStore(folder: string): FeedStore {
  /** Below the folder itself: whoever may write there could have put a link that leads out in place of a folder. */
  const inside = async (at: string) => {
    await mkdir(folder, { recursive: true });
    let below = '';
    for (const part of relative(folder, dirname(at)).split('/')) {
      below = join(below, part);
      const is = await lstat(join(folder, below)).catch(() => null);
      if (is?.isDirectory()) continue;
      if (is) throw new Damaged(`${below} is no folder there: take it away.`);
      await mkdir(join(folder, below)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
  };
  /** A file its name, whatever goes by that now: a folder there is nothing of the feed's. */
  const named = async (part: string, at: string) => {
    if ((await lstat(at).catch(() => null))?.isDirectory()) await rm(at, { recursive: true });
    await rename(part, at);
  };
  /** Whole and on the disk before it has its name. */
  const place = async (path: string, bytes: Uint8Array) => {
    const at = join(folder, path);
    const part = `${at}.${randomUUID()}.part`;
    await inside(at);
    try {
      const file = await open(part, 'wx');
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      await named(part, at);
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
      await inside(at);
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
          // On the disk before it has its name: a power cut would else leave a name with nothing in it.
          createWriteStream(part, { flags: 'wx', flush: true }),
        );
        await named(part, at);
      } finally {
        await rm(part, { force: true });
      }
    },
    async commit(metadata) {
      // Every file but the timestamp has its version in its name, so nobody reads one before the timestamp says so.
      // A new root alone is read at once: it comes just before the timestamp that its keys signed.
      const turn = (name: string) =>
        name === 'timestamp.json' ? 2 : name.endsWith('.root.json') ? 1 : 0;
      for (const [name, bytes] of [...metadata].sort(([a], [b]) => turn(a) - turn(b))) {
        const path = `metadata/${name}`;
        const digest = createHash('sha256').update(bytes).digest('hex');
        if ((await digestAt(join(folder, path))) !== digest) await place(path, bytes);
      }
    },
    remove: (path) => rm(join(folder, path), { recursive: true, force: true }),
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
/** Null: no file lies there, or a link, which a reader doesn't follow either. */
async function digestAt(path: string): Promise<string | null> {
  if (!(await lstat(path).catch(() => null))?.isFile()) return null;
  const hash = createHash('sha256');
  try {
    for await (const part of createReadStream(path)) hash.update(part as Uint8Array);
    return hash.digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
