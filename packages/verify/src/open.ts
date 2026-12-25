/**
 * A maker's file opened (klang-receipt/4 §3), with the platform's own tools. Nothing inside is ever run: an installer
 * package is only expanded, and what an archive says about where it wants to go is not followed.
 */
import { chmod, lstat, mkdir, readdir, realpath, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { onDisk, type PackageFile } from '@klang-feed/package';
import { MOST_BYTES } from './bundle.ts';
import { ContentsProblem } from './problem.ts';
import { must, run } from './run.ts';

type Archive = PackageFile['archive'];
/** How deep an archive in an archive is still opened. */
const DEEPEST = 2;
/** All that is opened for one way together: a small file can hold archives enough to keep a Mac busy for a day. */
export const MOST = { bytes: MOST_BYTES, entries: 500_000, archives: 64, minutes: 60 };

export interface Opening {
  readonly signal?: AbortSignal | undefined;
  /**
   * The person said yes to the maker's licence, which a disk image may ask for when it opens. Without it nothing
   * answers the image, which then stays shut.
   */
  readonly licence?: boolean;
  /**
   * A stranger's file, opened before anybody is asked: a disk image would have macOS read a stranger's file system,
   * an installer package a stranger's archive format, also one found inside a ZIP.
   */
  readonly zipOnly?: boolean;
  /** For a test. */
  readonly most?: Partial<typeof MOST>;
}

const isBundle = (name: string) =>
  /\.(component|vst3|clap|app|framework|bundle|plugin)$/i.test(name);

/**
 * Opens these files below `into`, which must be new, and answers with a folder for each archive, those found in one
 * among them. Never opened where an archive's own files lie: one could have put a link there that leads out.
 */
export async function openFiles(
  files: readonly { readonly path: string; readonly archive: Archive }[],
  into: string,
  o: Opening = {},
): Promise<string[]> {
  const most = { ...MOST, ...o.most };
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, ...(o.signal ? [o.signal] : [])]);
  await mkdir(dirname(into), { recursive: true });
  await mkdir(into);
  // Watched while it is opened: a small file can hold more than a disk does.
  const watching = watch(into, most, stop);
  try {
    const folders: string[] = [];
    const open = async (path: string, archive: Archive, depth: number): Promise<void> => {
      if (folders.length === most.archives) throw tooLarge();
      const own = join(into, String(folders.length));
      const folder = join(own, 'files');
      folders.push(folder);
      await mkdir(own);
      await openInto(path, archive, folder, { ...o, signal });
      if (depth === DEEPEST) return;
      for (const inner of await archivesIn(folder)) await open(inner.path, inner.kind, depth + 1);
    };
    for (const { path, archive } of files) await open(path, archive, 0);
    await within(into, most);
    return folders;
  } finally {
    stop.abort(new Error('Done'));
    await watching;
  }
}
const tooLarge = () => new ContentsProblem('too-large', 'It holds more than a plugin may.');
async function watch(folder: string, most: typeof MOST, stop: AbortController): Promise<void> {
  const until = performance.now() + most.minutes * 60_000;
  for (;;) {
    await sleep(500, undefined, { signal: stop.signal }).catch(() => undefined);
    if (stop.signal.aborted) return;
    if (performance.now() > until)
      return stop.abort(new ContentsProblem('unopened', 'It takes too long to open.'));
    // A file can come and go while it is looked at; the last look, after all is opened, is the one that counts.
    const fault = await within(folder, most).catch((error: unknown) => error);
    if (fault instanceof ContentsProblem) stop.abort(fault);
  }
}
async function within(folder: string, most: typeof MOST): Promise<void> {
  let bytes = 0;
  let entries = 0;
  const walk = async (at: string): Promise<void> => {
    for (const each of await readdir(at, { withFileTypes: true })) {
      entries += 1;
      if (each.isDirectory()) await walk(join(at, each.name));
      // As long as it says it is, or as much as it takes up: a file with holes in it is still that long to a reader.
      else if (each.isFile()) bytes += (await lstat(join(at, each.name))).size;
      if (entries > most.entries || bytes > most.bytes) throw tooLarge();
    }
  };
  await walk(folder);
}

async function openInto(file: string, kind: Archive, into: string, o: Opening): Promise<void> {
  if (o.zipOnly && kind !== 'zip')
    throw new ContentsProblem('unopened', 'It holds a disk image or an installer package.');
  const { signal } = o;
  try {
    if (kind === 'zip') await must('/usr/bin/ditto', ['-x', '-k', file, into], { signal });
    else if (kind === 'pkg')
      await must('/usr/sbin/pkgutil', ['--expand-full', file, into], { signal });
    else await copyImage(file, into, o);
  } catch (cause) {
    if (cause instanceof ContentsProblem || signal?.aborted) throw signal?.reason ?? cause;
    throw new ContentsProblem('unopened', 'It can’t be opened.', { cause });
  }
  // A maker's archive can hold locked files and folders nobody may write, which could be neither moved nor cleared.
  await loosen(into);
}

/** The person's own again: no lock, and folders they can write. */
export async function loosen(folder: string): Promise<void> {
  await must('/usr/bin/chflags', ['-R', '-P', 'nouchg', folder]);
  const walk = async (at: string): Promise<void> => {
    const { mode } = await lstat(at);
    if ((mode & 0o700) !== 0o700) await chmod(at, (mode & 0o7777) | 0o700);
    for (const each of await readdir(at, { withFileTypes: true }))
      if (each.isDirectory()) await walk(join(at, each.name));
  };
  await walk(folder);
}

async function copyImage(file: string, into: string, o: Opening): Promise<void> {
  const { signal, licence } = o;
  const mount = join(dirname(into), 'image');
  await mkdir(mount);
  try {
    const { code, err } = await run(
      '/usr/bin/hdiutil',
      ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, file],
      { signal, ...(licence ? { input: 'Y\n' } : {}) },
    );
    if (code !== 0) {
      if (!licence && (await asksForLicence(file)))
        throw new ContentsProblem(
          'licence',
          'Its disk image asks to accept a licence that its package doesn’t mention.',
        );
      throw new Error(`hdiutil: ${err.trim().slice(-500)}`);
    }
    await mkdir(into, { recursive: true });
    for (const each of await readdir(mount, { withFileTypes: true })) {
      // The image's own links (to /Applications, to the plug-in folders) and its hidden system folders stay out.
      if (each.name.startsWith('.') || each.isSymbolicLink()) continue;
      await must('/usr/bin/ditto', [join(mount, each.name), join(into, each.name)], { signal });
    }
  } finally {
    await closeImages(mount);
    // Only the empty folder: were an image still open there, its files are not ours to take away.
    await rmdir(mount);
  }
}
/** Whether a disk image shows a licence and waits for a yes when it opens. */
async function asksForLicence(file: string): Promise<boolean> {
  const { out } = await run('/usr/bin/hdiutil', ['imageinfo', '-plist', file]);
  return /<key>Software License Agreement<\/key>\s*<true\/>/.test(out);
}
/** Closes every disk image open at `folder` or inside it: what a stopped act, or one that was killed, left. */
export async function closeImages(folder: string): Promise<void> {
  const real = await realpath(folder).catch(() => null);
  if (!real) return;
  for (const line of (await must('/sbin/mount', [])).split('\n')) {
    const at = / on (.+) \([^)]*\)$/.exec(line)?.[1];
    if (at && (at === real || at.startsWith(`${real}/`)))
      await must('/usr/bin/hdiutil', ['detach', '-force', at]);
  }
}

async function archivesIn(folder: string): Promise<{ path: string; kind: Archive }[]> {
  const found: { path: string; kind: Archive }[] = [];
  for (const each of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, each.name);
    if (each.isDirectory()) {
      if (!isBundle(each.name)) found.push(...(await archivesIn(path)));
      continue;
    }
    const kind = each.isFile() && /\.(zip|dmg|pkg)$/i.exec(each.name)?.[1]?.toLowerCase();
    if (kind) found.push({ path, kind: kind as Archive });
  }
  return found;
}
/**
 * Of copies of one bundle, those for a Mac: a maker's one download for all systems holds one for each, under one name, and
 * only a Mac's has a `Contents/MacOS`. All of them where none has.
 */
export async function macsOf(copies: readonly string[]): Promise<readonly string[]> {
  if (copies.length < 2) return copies;
  const inside = await Promise.all(
    copies.map((at) => readdir(join(at, 'Contents')).catch(() => [])),
  );
  const macs = copies.filter((_, index) => inside[index]?.some((name) => onDisk(name) === 'macos'));
  return macs.length ? macs : copies;
}
/** Every plug-in's bundle below `root`, never looking inside one. */
export async function foldersOfBundles(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const each of await readdir(root, { withFileTypes: true })) {
    if (!each.isDirectory()) continue;
    const path = join(root, each.name);
    if (/\.(component|vst3|clap)$/i.test(each.name)) found.push(path);
    else if (!isBundle(each.name)) found.push(...(await foldersOfBundles(path)));
  }
  return found;
}
/** Folders below `root` whose path is `tail` or ends in it, part for part, never looking inside a bundle. */
export async function foldersEnding(root: string, tail: string): Promise<string[]> {
  const want = tail.normalize('NFC');
  const found: string[] = [];
  const walk = async (at: string, below: string): Promise<void> => {
    for (const each of await readdir(at, { withFileTypes: true })) {
      if (!each.isDirectory()) continue;
      const path = join(at, each.name);
      const told = `${below}/${each.name.normalize('NFC')}`;
      if (told.endsWith(`/${want}`)) found.push(path);
      if (!isBundle(each.name)) await walk(path, told);
    }
  };
  await walk(root, '');
  return found;
}
