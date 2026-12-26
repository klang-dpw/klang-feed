/** A revision's folder made into the package file it is served as. The same folder always gives the same bytes. */
import { createHash } from 'node:crypto';
import { filePath, mediaPath, packagePath } from '@klang-feed/feed';
import type { PluginFile } from '@klang-feed/feed/write';
import {
  ENDINGS,
  inMemory,
  isNotes,
  isRecording,
  type KlangPackage,
  type PackageFile,
  pack,
  readManifest,
  SUMS,
  writeManifest,
} from '@klang-feed/package';
import { facts } from './facts.ts';
import { type FeedFolder, type Revision, Wrong } from './folder.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** How a draft begins what a person has to write (klang-feed new). */
export const TO_WRITE = 'TO WRITE';
export interface Made extends Revision {
  readonly manifest: KlangPackage;
  /** Of its manifest: the package's identity. */
  readonly digest: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** Its pictures and sounds, by where the feed serves each. */
  readonly media: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /** What the feed signs of it: the package, its media, and the files the feed serves. */
  readonly files: readonly PluginFile[];
  /** Where publishing takes each file the feed serves, by its path in the feed; null: the folder's `files/`. */
  readonly served: ReadonlyMap<string, { readonly from: string | null } & Kept>;
}
type Kept = Pick<PackageFile, 'sha256' | 'bytes'> & {
  readonly archive: string;
  /** Its maker's address, where it has one. */
  readonly url?: string | null;
};

/** Every file a feed may serve of a package: what somebody may pass on, and the source that goes with it. */
export function servable({ install }: KlangPackage): Kept[] {
  return install.flatMap((way) =>
    way.how === 'ready-made' && way.permission
      ? [...way.files, ...(way.permission.source ? [way.permission.source] : [])]
      : [],
  );
}

export async function make(folder: FeedFolder, of: Revision): Promise<Made> {
  const what = `${of.id} ${of.revision}`;
  try {
    const text = await writeManifest(await folder.manifest(of));
    const { manifest, digest } = await readManifest(text);
    if (manifest.id !== of.id || manifest.revision !== of.revision)
      throw new Wrong(`its manifest says it is ${manifest.id} ${manifest.revision}`);
    const unwritten = [...facts(manifest)].filter(([, says]) => says.includes(`${TO_WRITE}: `));
    if (unwritten.length)
      throw new Wrong(
        `its manifest says ${TO_WRITE} still, in ${unwritten.map(([what]) => what).join(', ')}`,
      );
    const media = new Map<string, Uint8Array<ArrayBuffer>>();
    const pictures: Uint8Array<ArrayBuffer>[] = [];
    const sounds: Uint8Array<ArrayBuffer>[] = [];
    const notes: Uint8Array<ArrayBuffer>[] = [];
    for (const { name, bytes } of await folder.media(of)) {
      const its = manifest.media.find((each) => each.sha256 === sha256(bytes));
      if (!its)
        throw new Wrong(
          `media/${name} is nothing that its manifest names. Delete it, or say it in its page/page.json and build that with “klang-feed page”`,
        );
      media.set(mediaPath(of.id, its.sha256, ENDINGS[its.type]), bytes);
      (isNotes(its) ? notes : isRecording(its) ? sounds : pictures).push(bytes);
    }
    for (const { sha256: example } of await folder.recipes(of))
      if (!manifest.media.some((each) => each.role === 'example' && each.sha256 === example))
        throw new Wrong(`examples.json says how ${example} was made, which its manifest hasn’t`);
    const parts: Uint8Array[] = [];
    for await (const part of pack(text, { pictures, sounds: sounds.map(inMemory), notes }, SUMS))
      parts.push(part);
    const bytes = new Uint8Array(Buffer.concat(parts));

    const may = servable(manifest);
    const served = new Map(
      (await folder.hosted(of)).map(({ sha256: wanted, from }) => {
        const file = may.find((each) => each.sha256 === wanted);
        if (!file)
          throw new Wrong(
            `hosted.json names ${wanted}, which its manifest doesn’t let anyone pass on`,
          );
        return [filePath(of.id, wanted, file.archive), { ...file, from }] as const;
      }),
    );
    for (const way of manifest.install)
      for (const file of way.how === 'ready-made' ? way.files : [])
        if (!file.url && !served.has(filePath(of.id, file.sha256, file.archive)))
          throw new Wrong(
            `nobody could install it: its ${file.archive} ${file.sha256.slice(0, 12)}… has no address, and the feed hasn’t the file. Add the package with --file`,
          );
    // Passed on by its licence, a plugin has its source beside it, and not only named.
    const isServed = ({ sha256: one, archive }: Kept) => served.has(filePath(of.id, one, archive));
    for (const way of manifest.install) {
      const source = way.how === 'ready-made' ? way.permission?.source : undefined;
      if (way.how === 'ready-made' && source && way.files.some(isServed) && !isServed(source))
        throw new Wrong(
          `the feed is to serve it without its source, ${source.sha256.slice(0, 12)}…. Add the package with --file, for that too`,
        );
    }
    const files: PluginFile[] = [
      {
        path: packagePath(of.id, of.revision),
        ...{ length: bytes.length, sha256: sha256(bytes) },
        custom: { klang: { id: of.id, revision: of.revision, manifest: digest } },
      },
      ...manifest.media.map((each) => ({
        path: mediaPath(of.id, each.sha256, ENDINGS[each.type]),
        ...{ length: each.bytes, sha256: each.sha256 },
      })),
      ...[...served].map(([path, file]) => ({ path, length: file.bytes, sha256: file.sha256 })),
    ];
    return { ...of, manifest, digest, bytes, media, files, served };
  } catch (error) {
    throw new Wrong(`${what}: ${words(error)}`, { cause: error });
  }
}
/** Every digest a withdrawal could name of it. */
export const digestsOf = ({ digest, bytes, manifest }: Made): string[] => [
  ...[digest, sha256(bytes)],
  ...manifest.install.flatMap((way) =>
    way.how === 'ready-made'
      ? [...way.files, ...(way.permission?.source ? [way.permission.source] : [])].map(
          (each) => each.sha256,
        )
      : [],
  ),
];
