/** A package into a feed's folder: from a `.klang-package` somebody made, or a folder with a manifest and its media. */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  checkPackage,
  ENDINGS,
  type KlangPackage,
  readManifest,
  SUMS,
  takeOut,
  withPackage,
  writeManifest,
} from '@klang-feed/package';
import type { Hosted, Recipe } from './documents.ts';
import {
  type FeedFolder,
  type MediaFile,
  manifestAt,
  mediaAt,
  type Revision,
  recipesAt,
  Wrong,
} from './folder.ts';
import { make, servable } from './made.ts';
import { approvedOf } from './offer.ts';
import { keepPage } from './open.ts';
import { leaveFolder, workFolder } from './work.ts';

export interface AddOptions {
  /** Plugins' files the feed is to serve itself. */
  readonly files?: readonly string[];
}
interface Given {
  readonly manifest: KlangPackage;
  readonly media: readonly MediaFile[];
  readonly recipes: readonly Recipe[];
}

export type Added = Revision & { readonly how: 'new' | 'next' | 'replaced' };
export async function add(folder: FeedFolder, from: string, o: AddOptions = {}): Promise<Added> {
  await folder.settings();
  const work = await workFolder('add');
  try {
    const is = await stat(from).catch(() => null);
    if (!is) throw new Wrong(`There is nothing at ${from}.`);
    const { manifest, media, recipes, carried } = is.isDirectory()
      ? { ...(await outOfFolder(from)), carried: [] }
      : await outOfPackage(from, work);
    const { id, revision } = manifest;
    const approved = approvedOf(await folder.approvals(), id);
    if (approved >= revision)
      throw new Wrong(`${id} is approved at revision ${approved}: give this one ${approved + 1}.`);

    const may = servable(manifest);
    const hosted: Hosted['files'] = [];
    const files: Parameters<FeedFolder['addFile']>[] = [];
    for (const path of [...carried, ...(o.files ?? [])]) {
      const digest = await fileDigest(path);
      const file = may.find((each) => each.sha256 === digest);
      if (!file)
        throw new Wrong(`${path} is not a file of ${id} that its manifest lets anyone pass on.`);
      if (hosted.some(({ sha256 }) => sha256 === digest)) continue;
      files.push([path, digest, file.archive]);
      hosted.push({ sha256: digest, from: null });
    }
    const its = (await folder.revisions()).filter((each) => each.id === id);
    // What the feed serves of it already, it goes on serving where the package has no address for it.
    const last = its.at(-1);
    for (const each of last ? await folder.hosted(last) : []) {
      const file = may.find(({ sha256, url }) => sha256 === each.sha256 && !url);
      if (!file || hosted.some(({ sha256 }) => sha256 === each.sha256)) continue;
      const isHad =
        each.from ?? (await stat(folder.fileAt(file.sha256, file.archive)).catch(() => null));
      if (isHad) hosted.push(each);
    }
    const how = its.some((each) => each.revision === revision)
      ? 'replaced'
      : its.length
        ? 'next'
        : 'new';
    const added = await folder.addRevision(id, revision, {
      ...{ manifest, media, recipes, hosted },
      // Nothing half right stays: whoever adds it mends it where it came from.
      right: async (of) => {
        await make(folder, of);
        for (const each of files) await folder.addFile(...each);
      },
    });
    await keepPage(folder, added);
    return { ...added, how };
  } finally {
    await leaveFolder(work);
  }
}

async function outOfFolder(from: string): Promise<Given> {
  const { manifest } = await readManifest(await writeManifest(await manifestAt(from)));
  return { manifest, media: await mediaAt(from), recipes: await recipesAt(from) };
}
export async function outOfPackage(
  path: string,
  work: string,
): Promise<Given & { readonly carried: readonly string[] }> {
  // The whole of it before any of it is used.
  await checkPackage(path);
  return withPackage(path, async ({ manifest, pictures, notes, sounds, carried }) => {
    const files: string[] = [];
    for (const each of carried) {
      const into = join(work, `${each.sha256}.${each.archive}`);
      await takeOut(each, into);
      files.push(into);
    }
    const all = new Map([...pictures, ...notes]);
    for (const { sha256, parts } of sounds)
      all.set(sha256, new Uint8Array(Buffer.concat(await Array.fromAsync(parts()))));
    const media = manifest.media.map(({ sha256, role, type }, index) => ({
      name: `${index + 1}-${role}.${ENDINGS[type]}`,
      bytes: all.get(sha256) as Uint8Array<ArrayBuffer>,
    }));
    // How its examples were made lies beside a package, and never in it.
    return { manifest, media, recipes: [], carried: files };
  });
}
async function fileDigest(path: string): Promise<string> {
  const hash = SUMS.sha256();
  for await (const part of createReadStream(path)) hash.update(part as Uint8Array);
  return hash.hex();
}
