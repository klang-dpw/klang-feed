/** A package into a feed's folder: from a `.klang-package` somebody made, or a folder with a manifest and pictures. */
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkPackage,
  type KlangPackage,
  readManifest,
  SUMS,
  takeOut,
  withPackage,
  writeManifest,
} from '@klang-feed/package';
import type { Hosted } from './documents.ts';
import { type FeedFolder, type Revision, Wrong } from './folder.ts';
import { make, servable } from './made.ts';

export interface AddOptions {
  /** Plugins' files the feed is to serve itself. */
  readonly files?: readonly string[];
}
type Pictures = readonly { readonly name: string; readonly bytes: Uint8Array }[];

export async function add(folder: FeedFolder, from: string, o: AddOptions = {}): Promise<Revision> {
  await folder.settings();
  const work = await mkdtemp(join(tmpdir(), 'klang-feed-add-'));
  try {
    const is = await stat(from).catch(() => null);
    if (!is) throw new Wrong(`There is nothing at ${from}.`);
    const { manifest, pictures, carried } = is.isDirectory()
      ? { ...(await outOfFolder(from)), carried: [] }
      : await outOfPackage(from, work);
    const { id, revision } = manifest;
    const last = (await folder.revisions()).filter((each) => each.id === id).at(-1);
    if (last && last.revision >= revision)
      throw new Wrong(`${id} is at revision ${last.revision}: give this one ${last.revision + 1}.`);

    const may = servable(manifest);
    const hosted: Hosted['files'] = [];
    for (const path of [...carried, ...(o.files ?? [])]) {
      const digest = await fileDigest(path);
      const file = may.find((each) => each.sha256 === digest);
      if (!file)
        throw new Wrong(`${path} is not a file of ${id} that its manifest lets anyone pass on.`);
      if (hosted.some(({ sha256 }) => sha256 === digest)) continue;
      await folder.addFile(path, digest, file.archive);
      hosted.push({ sha256: digest, from: null });
    }
    const at = await folder.addRevision(id, revision, { manifest, pictures, hosted });
    const added = { id, revision, folder: at };
    try {
      await make(folder, added);
    } catch (error) {
      // Nothing half right stays: whoever adds it mends it where it came from.
      await rm(at, { recursive: true, force: true });
      throw error;
    }
    return added;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function outOfFolder(from: string): Promise<{ manifest: KlangPackage; pictures: Pictures }> {
  const text = await readFile(join(from, 'manifest.json'), 'utf8').catch(() => {
    throw new Wrong(`${from} has no manifest.json.`);
  });
  const { manifest } = await readManifest(await writeManifest(JSON.parse(text)));
  const names = await readdir(join(from, 'media')).catch(() => []);
  const pictures = await Promise.all(
    names
      .filter((name) => !name.startsWith('.'))
      .map(async (name) => ({ name, bytes: await readFile(join(from, 'media', name)) })),
  );
  return { manifest, pictures };
}
async function outOfPackage(path: string, work: string) {
  // The whole of it before any of it is used.
  await checkPackage(path);
  return withPackage(path, async ({ manifest, pictures, carried }) => {
    const files: string[] = [];
    for (const each of carried) {
      const into = join(work, `${each.sha256}.${each.archive}`);
      await takeOut(each, into);
      files.push(into);
    }
    const named = manifest.media.map(({ sha256, role }, index) => ({
      name: `${index + 1}-${role}.webp`,
      bytes: pictures.get(sha256) as Uint8Array,
    }));
    return { manifest, pictures: named, carried: files };
  });
}
async function fileDigest(path: string): Promise<string> {
  const hash = SUMS.sha256();
  for await (const part of createReadStream(path)) hash.update(part as Uint8Array);
  return hash.hex();
}
