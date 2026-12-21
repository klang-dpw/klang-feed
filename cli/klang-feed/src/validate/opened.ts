/** A package's files brought, opened and taken apart as an installer would, for whoever looks at what is in them. */
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type Architecture,
  type KlangPackage,
  type PackageFile,
  type Placing,
  placingOf,
} from '@klang-feed/package';
import { openFiles, type Ready, takeContents } from '@klang-feed/verify';

/** What a person calls the two kinds of Mac. */
export const MAC = { arm64: 'Apple silicon', x86_64: 'Intel' } as const;

export interface Bringing {
  /** The file on this Mac's disk. */
  readonly bring: (file: PackageFile) => Promise<string>;
  /** A folder to work in. */
  readonly work: string;
}
export interface Opened {
  readonly placing: Placing;
  /** The kinds of Mac these files are for. */
  readonly architectures: readonly Architecture[];
  /** Every archive's folder. */
  readonly folders: readonly string[];
  /** The bundles and data files the package names. */
  readonly ready: readonly Ready[];
}
/** Each set of files a package can be placed from, once, opened for as long as `look` takes. */
export async function eachOpened(
  manifest: KlangPackage,
  { bring, work }: Bringing,
  look: (opened: Opened) => Promise<void>,
  refused: (error: unknown, placing: Placing) => void,
): Promise<void> {
  for (const way of manifest.install)
    for (const { placing, architectures } of placingsOf(manifest, way)) {
      const into = join(work, randomUUID());
      try {
        const files = await Promise.all(
          placing.files.map(async (file) => ({ path: await bring(file), archive: file.archive })),
        );
        const folders = await openFiles(files, into, { licence: manifest.licence.mustAccept });
        const ready = await takeContents(placing, manifest.contents, folders);
        await look({ placing, architectures, folders, ready });
      } catch (error) {
        refused(error, placing);
      } finally {
        await rm(into, { recursive: true, force: true });
      }
    }
}
/** Each set of files a way places from, with the kinds of Mac it is for. */
function placingsOf(manifest: KlangPackage, way: KlangPackage['install'][number]) {
  const found = new Map<string, { placing: Placing; architectures: Architecture[] }>();
  for (const architecture of ['arm64', 'x86_64'] as const) {
    const placing = placingOf(manifest, way, architecture, null);
    if (!placing) continue;
    const key = placing.files.map(({ sha256 }) => sha256).join();
    const known = found.get(key);
    if (known) known.architectures.push(architecture);
    else found.set(key, { placing, architectures: [architecture] });
  }
  return found.values();
}
