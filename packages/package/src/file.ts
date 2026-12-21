/**
 * A `.klang-package` read and written (spec/package/klang-package-1.md §1). Over parts of a file and never a disk:
 * whoever calls has one. Pictures are held, as they are small. A carried plugin goes through in parts, and is checked as
 * it goes.
 */
import {
  directory,
  type Entry,
  entriesOf,
  localHeader,
  type Placed,
  type Source,
  type Sums,
} from './archive.ts';
import {
  type KlangPackage,
  MAX_MANIFEST_BYTES,
  type NamedFile,
  type ReadManifest,
  readManifest,
} from './manifest.ts';
import { PackageProblem } from './problem.ts';
import { webpSize } from './webp.ts';

const MANIFEST = 'manifest.json';
const SIGNATURE = 'signature.json';
const MAX_SIGNATURE_BYTES = 64 * 1024;
/** All pictures together: what a package is written with, and the most a reader ever holds. */
const PICTURES_WRITTEN = 32 * 1024 * 1024;
const PICTURES_READ = 2 * PICTURES_WRITTEN;
const PART = 1024 * 1024;

/** A file of the plugin, in the package. */
interface Carried {
  readonly sha256: string;
  readonly bytes: number;
  readonly archive: string;
  /** Its bytes in order. Throws at the end if they were not the ones the manifest names: use nothing before that. */
  parts(): AsyncGenerator<Uint8Array<ArrayBuffer>>;
}
export interface OpenedPackage extends ReadManifest {
  /** The manifest as it lies in the file, which a signature is over. */
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** By their digest, each checked. */
  readonly pictures: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  readonly carried: readonly Carried[];
  /** As it lies in the file. Whose it is, the Mac's own tools say. */
  readonly signature: Uint8Array<ArrayBuffer> | null;
}

const inMegabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;
const changed = (name: string) =>
  new PackageProblem('digest', `${name} in this package is not the file its manifest names.`);
const unnamed = (name: string) =>
  new PackageProblem('unnamed', `Its manifest says nothing of ${name}.`);

type Media = KlangPackage['media'][number];
/** A picture is what its manifest says, also before anything draws it. */
function isPicture(bytes: Uint8Array, { width, height }: Media) {
  const size = webpSize(bytes);
  if (size?.width !== width || size.height !== height)
    throw new PackageProblem('digest', 'A picture is not the WebP its manifest describes.');
}
function fits(pictures: readonly { size: number }[], most: number) {
  if (pictures.reduce((sum, { size }) => sum + size, 0) > most)
    throw new PackageProblem('too-large', `Its pictures are larger than ${inMegabytes(most)}.`);
}
function signatureFits(size: number) {
  if (size > MAX_SIGNATURE_BYTES)
    throw new PackageProblem('too-large', 'Its signature is larger than 64 KB.');
}
/** Whether a plugin's file may travel in a package, from every way that names it. Throws where it may not. */
function mayTravel(ways: readonly NamedFile[], ending?: unknown) {
  // Of a way this reader doesn't know there is nothing to say.
  const known = ways.flatMap(({ readyMade }) => readyMade ?? []);
  if (!known.length) return;
  const alike = ending === undefined ? known : known.filter(({ archive }) => archive === ending);
  if (!alike.length)
    throw new PackageProblem(
      'unnamed',
      'A file of its plugin has another ending than its manifest says.',
    );
  if (!alike.some(({ permitted }) => permitted))
    throw new PackageProblem(
      'permission',
      'This plugin may not be passed on in a package: nothing says it may.',
    );
}

export async function openPackage(file: Source, sums: Sums): Promise<OpenedPackage> {
  const entries = await entriesOf(file);
  const [first, ...rest] = entries;
  if (first?.name !== MANIFEST)
    throw new PackageProblem('not-a-package', 'This is not a Klang package.');
  if (rest.some(({ name }, index) => index > 0 && name <= (rest[index - 1]?.name ?? '')))
    throw new PackageProblem('layout', 'The files in this package are not in order.');
  if (first.size > MAX_MANIFEST_BYTES)
    throw new PackageProblem('too-large', 'The manifest is larger than 64 KB.');

  const text = await whole(file, first, sums);
  const read = await readManifest(text);
  const media = new Map(read.manifest.media.map((each) => [each.sha256, each]));
  fits(
    rest.filter(({ name }) => media.has(name.slice('media/'.length, -'.webp'.length))),
    PICTURES_READ,
  );
  const pictures = new Map<string, Uint8Array<ArrayBuffer>>();
  const seen = new Set<string>();
  const carried: Carried[] = [];
  let signature: Uint8Array<ArrayBuffer> | null = null;
  for (const entry of rest) {
    if (entry.name === SIGNATURE) {
      signatureFits(entry.size);
      signature = await whole(file, entry, sums);
      continue;
    }
    const [, folder, sha256, ending] =
      /^(media|plugin)\/([a-f0-9]{64})\.([a-z0-9]{1,8})$/.exec(entry.name) ?? [];
    if (!folder || !sha256 || !ending) throw unnamed(entry.name);
    // One file under two endings is one too many.
    if (seen.has(`${folder} ${sha256}`)) throw unnamed(entry.name);
    seen.add(`${folder} ${sha256}`);
    const names = <T extends { sha256: string; bytes: number }>(all: readonly T[]) =>
      all.filter((each) => each.sha256 === sha256 && each.bytes === entry.size);
    if (folder === 'plugin') {
      const ways = names(read.named.files);
      if (!ways.length) throw unnamed(entry.name);
      mayTravel(ways, ending);
      carried.push({
        sha256,
        bytes: entry.size,
        archive: ending,
        parts: () => parts(file, entry, sums, sha256),
      });
      continue;
    }
    const named = names(read.named.media);
    if (!named.length) throw unnamed(entry.name);
    // Its type says its ending, also where this reader doesn't know what the picture is for.
    if (ending !== 'webp' && named.some(({ type }) => type === 'image/webp'))
      throw unnamed(entry.name);
    const picture = media.get(sha256);
    if (!picture) {
      // Of a kind this reader doesn't know: checked, and never held.
      for await (const _ of parts(file, entry, sums, sha256));
      continue;
    }
    const bytes = await whole(file, entry, sums, sha256);
    isPicture(bytes, picture);
    pictures.set(sha256, bytes);
  }
  if (pictures.size !== media.size)
    throw new PackageProblem('missing', 'A picture its manifest names is not in this package.');
  return { ...read, bytes: text, pictures, carried, signature };
}

async function* parts(file: Source, entry: Placed, sums: Sums, sha256?: string) {
  const hash = sums.sha256();
  let crc = 0;
  for (let at = 0; at < entry.size; at += PART) {
    const length = Math.min(PART, entry.size - at);
    const bytes = await file.read(entry.start + at, length);
    if (bytes.length !== length) throw changed(entry.name);
    hash.update(bytes);
    crc = sums.crc32(bytes, crc);
    yield bytes;
  }
  if (crc !== entry.crc || (sha256 !== undefined && hash.hex() !== sha256))
    throw changed(entry.name);
}
async function whole(file: Source, entry: Placed, sums: Sums, sha256?: string) {
  const bytes = new Uint8Array(entry.size);
  let at = 0;
  for await (const part of parts(file, entry, sums, sha256)) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** Bytes that are held already, as a file is read. */
export const inMemory = (bytes: Uint8Array<ArrayBuffer>): Source => ({
  size: bytes.length,
  read: async (offset, length) => bytes.slice(offset, offset + length),
});

/** What goes into a package beside its manifest. Nothing is taken that the manifest doesn't name. */
export interface Contents {
  readonly pictures: readonly Uint8Array<ArrayBuffer>[];
  /** The plugin's own files, to carry along. */
  readonly files?: readonly Source[];
  readonly signature?: Uint8Array<ArrayBuffer>;
}

/** The package's bytes in order. The same contents always give the same bytes. `manifest` is `writeManifest`'s. */
export async function* pack(
  manifest: Uint8Array<ArrayBuffer>,
  contents: Contents,
  sums: Sums,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const read = await readManifest(manifest);
  const measured = async (source: Source) => {
    const hash = sums.sha256();
    let crc = 0;
    for (let at = 0; at < source.size; at += PART) {
      const bytes = await source.read(at, Math.min(PART, source.size - at));
      hash.update(bytes);
      crc = sums.crc32(bytes, crc);
    }
    return { source, sha256: hash.hex(), size: source.size, crc };
  };
  type Packed = Entry & { source: Source; sha256: string };
  /** By name, so that a file given twice goes in once. */
  const inside = new Map<string, Packed>();
  const put = (name: string, entry: Omit<Packed, 'name'>) => inside.set(name, { ...entry, name });
  for (const bytes of contents.pictures) {
    const picture = await measured(inMemory(bytes));
    const named = read.manifest.media.find((each) => each.sha256 === picture.sha256);
    if (named?.bytes !== picture.size)
      throw new PackageProblem('unnamed', 'A picture is not one its manifest names.');
    isPicture(bytes, named);
    put(`media/${picture.sha256}.webp`, picture);
  }
  if (inside.size !== read.manifest.media.length)
    throw new PackageProblem('missing', 'A picture its manifest names was not given.');
  fits([...inside.values()], PICTURES_WRITTEN);
  for (const source of contents.files ?? []) {
    const file = await measured(source);
    const ways = read.named.files.filter(
      ({ sha256, bytes }) => sha256 === file.sha256 && bytes === file.size,
    );
    if (!ways.length)
      throw new PackageProblem('unnamed', 'A file of the plugin is not one its manifest names.');
    mayTravel(ways);
    const way = ways.find(({ readyMade }) => readyMade?.permitted);
    put(`plugin/${file.sha256}.${way?.readyMade?.archive}`, file);
  }
  if (contents.signature) {
    signatureFits(contents.signature.length);
    put(SIGNATURE, await measured(inMemory(contents.signature)));
  }
  const entries: Packed[] = [
    { ...(await measured(inMemory(manifest))), name: MANIFEST },
    ...[...inside.values()].sort((a, b) => (a.name < b.name ? -1 : 1)),
  ];
  // Refuses a package that would be too large before anything is written.
  const end = directory(entries);
  for (const entry of entries) {
    yield localHeader(entry);
    // Read again, and compared again: a file can change under us.
    yield* parts(entry.source, { ...entry, start: 0 }, sums, entry.sha256);
  }
  yield end;
}
