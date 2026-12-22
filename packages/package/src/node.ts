/**
 * Package files on a Mac's disk, for Node alone: read part by part, and written whole or not at all. The format itself
 * is file.ts's, which knows no disk.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { type FileHandle, open, rename, rm } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import type { Source, Sums } from './archive.ts';
import { type Contents, type OpenedPackage, openPackage, pack } from './file.ts';
import { readManifest } from './manifest.ts';

const ENDING = '.klang-package';

export const SUMS: Sums = {
  sha256: () => {
    const hash = createHash('sha256');
    return { update: (bytes) => void hash.update(bytes), hex: () => hash.digest('hex') };
  },
  crc32,
};

async function sourceOf(file: FileHandle): Promise<Source> {
  const { size } = await file.stat();
  return {
    size,
    read: async (offset, length) => {
      const bytes = new Uint8Array(length);
      const { bytesRead } = await file.read(bytes, 0, length, offset);
      return bytesRead === length ? bytes : bytes.slice(0, bytesRead);
    },
  };
}

/** `work` with a package open: its manifest and pictures checked, the plugin it carries still in the file. */
export async function withPackage<T>(
  path: string,
  work: (opened: OpenedPackage) => Promise<T>,
): Promise<T> {
  const file = await open(path);
  try {
    return await work(await openPackage(await sourceOf(file), SUMS));
  } finally {
    await file.close();
  }
}

/** Reads a package whole, its plugin too, and answers with what it holds. Throws where it is wrong. */
export const checkPackage = (path: string): Promise<OpenedPackage> =>
  withPackage(path, async (read) => {
    for (const each of read.carried) for await (const _ of each.parts());
    return read;
  });

/**
 * A file out of an open package, one of the plugin's or a sound, onto the disk. `into` never holds other bytes than the manifest
 * names: they are compared before it has its name.
 */
export async function takeOut(
  file: Pick<OpenedPackage['sounds'][number], 'parts'>,
  into: string,
  signal?: AbortSignal,
): Promise<void> {
  const part = `${into}.${randomUUID()}.part`;
  try {
    await pipeline(Readable.from(file.parts()), createWriteStream(part, { flags: 'wx' }), {
      ...(signal ? { signal } : {}),
    });
    await rename(part, into);
  } finally {
    await rm(part, { force: true });
  }
}

/**
 * Pictures and sounds of the package file at `path`, onto the disk: `wanted` says where each goes, with its digest. Answers
 * with the places that have theirs now. All in one reading, as a file is looked through whole each time. Like `takeOut`,
 * no place ever holds other bytes.
 */
export const takeMedia = (
  path: string,
  wanted: ReadonlyMap<string, string>,
): Promise<ReadonlySet<string>> =>
  withPackage(path, async ({ pictures, sounds }) => {
    const taken = new Set<string>();
    for (const [into, sha256] of wanted) {
      const picture = pictures.get(sha256);
      const found = picture
        ? {
            async *parts() {
              yield picture;
            },
          }
        : sounds.find((each) => each.sha256 === sha256);
      if (!found) continue;
      await takeOut(found, into);
      taken.add(into);
    }
    return taken;
  });

/** Makes a package file, and answers with its digest. One that can't be made leaves none, and no half of one. */
export async function writePackage(
  into: string,
  manifest: Uint8Array<ArrayBuffer>,
  contents: Omit<Contents, 'files'> & { readonly files?: readonly string[] },
): Promise<string> {
  if (extname(into) !== ENDING) throw new Error(`A package’s name ends in ${ENDING}`);
  const { files = [], ...rest } = contents;
  const opened: FileHandle[] = [];
  // Beside its place, so the last step is one rename.
  const part = `${into}.${randomUUID()}.part`;
  try {
    for (const file of files) opened.push(await open(file));
    const sources = await Promise.all(opened.map(sourceOf));
    await pipeline(
      Readable.from(pack(manifest, { ...rest, files: sources }, SUMS)),
      createWriteStream(part, { flags: 'wx' }),
    );
    // Whoever gets it will read it: nothing takes a good file's place before it has been.
    await checkPackage(part);
    await rename(part, into);
  } finally {
    await rm(part, { force: true });
    for (const file of opened) await file.close();
  }
  return (await readManifest(manifest)).digest;
}
