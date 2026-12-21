/** What is taken out of a plugin's opened files (klang-receipt/4 §3): what its package names, and nothing else. */
import { lstat, readdir, readlink, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { bundlePlace, type KlangPackage, type Placing } from '@klang-feed/package';
import { bundleDigest, entriesByName, fileDigest } from './bundle.ts';
import { foldersEnding } from './open.ts';
import { ContentsProblem } from './problem.ts';
import type { Item } from './receipt.ts';

/** Something to put in place: where it goes, its digest, and where it lies ready. */
export interface Ready extends Pick<Item, 'root' | 'place' | 'sha256'> {
  readonly from: string;
}

/** Every bundle and data file a way places, found in the opened files. */
export async function takeContents(
  { bundles, way }: Placing,
  { data }: KlangPackage['contents'],
  opened: readonly string[],
): Promise<Ready[]> {
  const find = async (tail: string) =>
    (await Promise.all(opened.map((folder) => foldersEnding(folder, tail)))).flat();
  const ready: Ready[] = [];
  for (const bundle of bundles) {
    const copies = await Promise.all(
      (await find(bundle.name)).map(async (from) => ({ from, sha256: await bundleDigest(from) })),
    );
    const { from, sha256 } = theOne(copies, ({ sha256: digest }) => digest, bundle.name);
    await refuseOutsideLinks(from);
    ready.push({ root: 'plugins', place: bundlePlace(bundle), sha256, from });
  }
  for (const { from: inside, to } of way.data) {
    const what = data.find((each) => each.to === to)?.purpose ?? to;
    const copies = await Promise.all((await find(inside)).map(dataFiles));
    const files = theOne(
      copies,
      (each) => JSON.stringify(each.map((o) => [o.below, o.sha256])),
      what,
    );
    for (const { below, sha256, from } of files)
      ready.push({ root: 'library', place: `${to}/${below}`, sha256, from });
  }
  // Two that would lie in one place on a disk that folds names: which one won would be chance.
  const places = ready.map(({ root, place }) => `${root}/${folded(place)}`);
  if (new Set(places).size !== places.length)
    throw new ContentsProblem('differs', 'Two of its files would lie in one place.');
  return ready;
}
const folded = (name: string) =>
  name.normalize('NFD').toLowerCase().toUpperCase().normalize('NFD').toLowerCase();

/** Found more than once, all must be the same: which one is meant can't be told. */
function theOne<T>(copies: readonly T[], tells: (copy: T) => string, what: string): T {
  const [first] = copies;
  if (first === undefined)
    throw new ContentsProblem('missing', `${what} is not in the plugin’s files.`);
  if (new Set(copies.map(tells)).size > 1)
    throw new ContentsProblem('differs', `The plugin’s files hold different copies of ${what}.`);
  return first;
}

/** The regular files of a data folder, in order. A link in it is left out. */
async function dataFiles(folder: string) {
  const found: { below: string; sha256: string; from: string }[] = [];
  const walk = async (at: string, below: string): Promise<void> => {
    const entries = await entriesByName(at);
    for (const name of [...entries.keys()].sort()) {
      const from = join(at, entries.get(name) as string);
      const is = await lstat(from);
      if (is.isDirectory()) await walk(from, `${below}${name}/`);
      else if (is.isFile() && name !== '.DS_Store')
        found.push({ below: `${below}${name}`, sha256: await fileDigest(from), from });
    }
  };
  await walk(folder, '');
  return found;
}

/** A link that leaves the bundle would point into the person's own files. */
export async function refuseOutsideLinks(folder: string): Promise<void> {
  const root = await realpath(folder);
  const name = basename(folder);
  for (const each of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (!each.isSymbolicLink()) continue;
    const path = join(each.parentPath, each.name);
    // Where it ends, as the disk has it: a link can pass through another one.
    const end = await realpath(path).catch(() => null);
    const target = await readlink(path);
    const at = end ?? resolve(await realpath(each.parentPath), target);
    const inside = at === root || at.startsWith(`${root}/`);
    if (inside && end === null)
      throw new ContentsProblem('link', `${name} has a link that leads nowhere: ${each.name}.`);
    if (!inside || isAbsolute(target))
      throw new ContentsProblem('link', `${name} has a link that leaves it: ${each.name}.`);
  }
}
