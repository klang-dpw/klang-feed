/** A revision's folder made into the package file it is served as. The same folder always gives the same bytes. */
import { createHash } from 'node:crypto';
import { filePath, mediaPath, packagePath } from '@klang-feed/feed';
import type { PluginFile } from '@klang-feed/feed/write';
import {
  type KlangPackage,
  type PackageFile,
  pack,
  readManifest,
  SUMS,
  writeManifest,
} from '@klang-feed/package';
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
  readonly pictures: readonly Uint8Array<ArrayBuffer>[];
  /** What the feed signs of it: the package, its pictures, and the files the feed serves. */
  readonly files: readonly PluginFile[];
  /** Where publishing takes each file the feed serves, by its path in the feed; null: the folder's `files/`. */
  readonly served: ReadonlyMap<string, { readonly from: string | null } & Kept>;
}
type Kept = Pick<PackageFile, 'sha256' | 'bytes'> & { readonly archive: string };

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
    const text = await writeManifest(JSON.parse(await folder.manifestText(of)));
    const { manifest, digest } = await readManifest(text);
    if (manifest.id !== of.id || manifest.revision !== of.revision)
      throw new Wrong(`its manifest says it is ${manifest.id} ${manifest.revision}`);
    const unwritten = new RegExp(`"${TO_WRITE}: ([^"]*)`).exec(new TextDecoder().decode(text))?.[1];
    if (unwritten !== undefined) throw new Wrong(`nobody has written ${unwritten}`);
    const pictures = await folder.pictures(of);
    const parts: Uint8Array[] = [];
    for await (const part of pack(text, { pictures }, SUMS)) parts.push(part);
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
    const files: PluginFile[] = [
      {
        path: packagePath(of.id, of.revision),
        ...{ length: bytes.length, sha256: sha256(bytes) },
        custom: { klang: { id: of.id, revision: of.revision, manifest: digest } },
      },
      ...manifest.media.map((each) => ({
        path: mediaPath(of.id, each.sha256, 'webp'),
        ...{ length: each.bytes, sha256: each.sha256 },
      })),
      ...[...served].map(([path, file]) => ({ path, length: file.bytes, sha256: file.sha256 })),
    ];
    return { ...of, manifest, digest, bytes, pictures, files, served };
  } catch (error) {
    throw new Wrong(`${what}: ${words(error)}`, { cause: error });
  }
}
/** What each picture is served as, with its bytes. */
export const picturesOf = ({ id, pictures }: Made): Map<string, Uint8Array<ArrayBuffer>> =>
  new Map(pictures.map((bytes) => [mediaPath(id, sha256(bytes), 'webp'), bytes]));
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
