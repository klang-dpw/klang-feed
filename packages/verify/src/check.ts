/**
 * Checking a Mac (klang-receipt/4 §4): what an installer placed, against the disk, the feed it came from, and the
 * maker's own files. It places, changes and removes nothing.
 */
import { randomUUID } from 'node:crypto';
import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { packagePath, type View } from '@klang-feed/feed';
import {
  type Architecture,
  type OpenedPackage,
  type PackageFile,
  placingOf,
  withPackage,
} from '@klang-feed/package';
import { bundleDigest, differsIn, fileDigest, MOST_BYTES } from './bundle.ts';
import { takeContents } from './contents.ts';
import { openFiles } from './open.ts';
import { ContentsProblem } from './problem.ts';
import type { Item, Receipt } from './receipt.ts';

/** The person's folders the items lie below. */
export interface Places {
  /** `Library/Audio/Plug-Ins` */
  readonly plugins: string;
  /** `Library` */
  readonly library: string;
}
/** One item where it lies now. */
export interface OnDisk {
  readonly item: Item;
  /** `unreadable`: the disk wouldn't say, which is no answer about the item. */
  readonly state: 'same' | 'changed' | 'gone' | 'unreadable';
}
/** Step 1: whether everything is still what was placed. */
export async function checkItems(receipt: Receipt, places: Places): Promise<OnDisk[]> {
  return inTurns(receipt.items, async (item): Promise<OnDisk> => {
    const at = join(places[item.root], item.place);
    try {
      const is = await lstat(at);
      // Only a folder or a file has a digest: a pipe would be waited on for ever, and so would a file of any length.
      const digest =
        is.isDirectory() || (is.isFile() && is.size <= MOST_BYTES)
          ? await digestAt(item, at, is.isDirectory())
          : null;
      return { item, state: digest === item.sha256 ? 'same' : 'changed' };
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      return { item, state: code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : 'unreadable' };
    }
  });
}
/** A few at a time: a package may place more files than a program may have open. */
async function inTurns<T, R>(all: readonly T[], work: (each: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  const next = all.entries();
  const one = async () => {
    for (const [index, each] of next) done[index] = await work(each);
  };
  await Promise.all(Array.from({ length: 16 }, one));
  return done;
}
async function digestAt(item: Item, at: string, folder: boolean): Promise<string | null> {
  if (folder !== (item.root === 'plugins')) return null;
  try {
    return await (folder ? bundleDigest(at) : fileDigest(at));
  } catch (error) {
    // What has no digest is not what was placed, which had one.
    if (error instanceof ContentsProblem) return null;
    throw error;
  }
}

/** Step 2: what the feed says of it today. */
export interface InFeed {
  /** `unknown`: the feed names another package there, or none. */
  readonly state: 'offered' | 'earlier' | 'withdrawn' | 'unknown';
  /** Whether its status could be read: if not, one that was withdrawn since is still said to be offered. */
  readonly current: boolean;
}
export async function checkFeed(receipt: Receipt, view: View): Promise<InFeed> {
  const { id, revision, digest } = receipt.from;
  const { packages } = await view.policy();
  const current = view.status !== null;
  const info = await view.lookup(packagePath(id, revision));
  if (
    await view.isWithdrawn([
      digest,
      ...(info ? [info.sha256] : []),
      ...receipt.of,
      ...receipt.named,
    ])
  )
    return { state: 'withdrawn', current };
  const says = (info?.custom.klang ?? {}) as { manifest?: unknown };
  const entry = Object.hasOwn(packages, id) ? packages[id] : undefined;
  if (says.manifest !== digest || !entry) return { state: 'unknown', current };
  if (entry.offered === revision) return { state: 'offered', current };
  return { state: entry.earlier.includes(revision) ? 'earlier' : 'unknown', current };
}

/** Step 3: whether each item is one the package's own files give for that place. */
export interface FromMaker {
  readonly items: readonly {
    readonly item: Item;
    readonly state: 'made of its files' | 'not of its files' | 'built here';
    /**
     * Where the bundle that lies there now is another than its maker's, by the paths in it; none: it is the same.
     * Null: they can't be held against each other, as one of them isn't there.
     */
    readonly differs: readonly string[] | null;
  }[];
  /** Bundles the package's files give and the receipt doesn't name: a kind left out, or one placed and not told. */
  readonly untold: readonly Item[];
}
export async function checkMade(
  receipt: Receipt,
  places: Places,
  o: {
    /** The package file, on disk. */
    readonly package: string;
    /** A file the package names, brought and checked by its digest. */
    readonly bring: (file: PackageFile) => Promise<string>;
    /** An empty folder to work in. */
    readonly work: string;
    readonly signal?: AbortSignal;
  },
): Promise<FromMaker> {
  return withPackage(o.package, async (opened) => {
    if (opened.digest !== receipt.from.digest)
      throw new Error('This is not the package the receipt names.');
    const { manifest } = opened;
    const all = (state: FromMaker['items'][number]['state']): FromMaker => ({
      ...{ items: receipt.items.map((item) => ({ item, state, differs: null })), untold: [] },
    });
    const placing = usedBy(receipt, opened);
    if (!placing)
      return all(
        manifest.install.some(({ how }) => how === 'source') ? 'built here' : 'not of its files',
      );
    const into = join(o.work, randomUUID());
    try {
      const files = await Promise.all(
        placing.files.map(async (file) => ({ path: await o.bring(file), archive: file.archive })),
      );
      const { signal } = o;
      const folders = await openFiles(files, into, {
        signal,
        licence: manifest.licence.mustAccept,
      });
      const ready = await takeContents(placing, manifest.contents, folders);
      const made = new Map(ready.map((each) => [`${each.root}/${each.place}`, each]));
      const told = new Set(receipt.items.map(({ root, place }) => `${root}/${place}`));
      return {
        items: await inTurns(receipt.items, async (item) => {
          const its = made.get(`${item.root}/${item.place}`);
          const state = its?.sha256 === item.sha256 ? 'made of its files' : 'not of its files';
          const there = join(places[item.root], item.place);
          // One that is gone, or has no digest, is told by step 1.
          const differs =
            its && item.root === 'plugins'
              ? await differsIn(there, its.from).catch(() => null)
              : null;
          return { item, state, differs };
        }),
        untold: ready
          .filter(({ root, place }) => root === 'plugins' && !told.has(`${root}/${place}`))
          .map(({ root, place, sha256 }) => ({ root, place, sha256 })),
      };
    } finally {
      await rm(into, { recursive: true, force: true });
    }
  });
}
/** The way whose files the receipt says it was placed from. */
function usedBy(receipt: Receipt, { manifest }: OpenedPackage) {
  for (const way of manifest.install)
    for (const architecture of ['arm64', 'x86_64'] satisfies Architecture[]) {
      const placing = placingOf(manifest, way, architecture, null);
      if (
        placing &&
        same(
          placing.files.map(({ sha256 }) => sha256),
          receipt.of,
        )
      )
        return placing;
    }
  return null;
}
const same = (a: readonly string[], b: readonly string[]) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
