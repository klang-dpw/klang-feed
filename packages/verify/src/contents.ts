/** What is taken out of a plugin's opened files (klang-receipt/4 §3): what its package names, and nothing else. */
import { lstat, readdir, readlink } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { bundlePlace, type KlangPackage, onDisk, type Placing } from '@klang-feed/package';
import { codeBeside } from './beside.ts';
import { bundleDigest, entriesByName, fileDigest } from './bundle.ts';
import { refuseUnclear } from './measure.ts';
import { foldersEnding, macsOf } from './open.ts';
import { ContentsProblem } from './problem.ts';
import type { Item } from './receipt.ts';

/** Something to put in place: where it goes, its digest, and where it lies ready. */
export interface Ready extends Pick<Item, 'root' | 'place' | 'sha256'> {
  readonly from: string;
}

/** Every bundle and data file a way places, found in the opened files, and refused where §3 doesn't let it be placed. */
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
      (await macsOf(await find(bundle.name))).map(async (from) => ({
        from,
        sha256: await bundleDigest(from),
      })),
    );
    const { from, sha256 } = theOne(copies, ({ sha256: digest }) => digest, bundle.name);
    await refuseOutsideLinks(from);
    await refuseUnclear(from);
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
  const places = ready.map(({ root, place }) => `${root}/${onDisk(place)}`);
  if (new Set(places).size !== places.length)
    throw new ContentsProblem('differs', 'Two of its files would lie in one place.');
  const code = await codeBeside(ready);
  if (code)
    throw new ContentsProblem(
      'runs',
      `${code} is a program, and lies beside the plugin’s bundles.`,
    );
  return ready;
}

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
async function refuseOutsideLinks(folder: string): Promise<void> {
  const name = basename(folder);
  for (const each of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (!each.isSymbolicLink()) continue;
    const ends = await endOf(folder, relative(folder, join(each.parentPath, each.name)));
    if (ends !== 'inside')
      throw new ContentsProblem(
        'link',
        ends === 'nowhere'
          ? `${name} has a link that leads nowhere: ${each.name}.`
          : `${name} has a link that leaves it: ${each.name}.`,
      );
  }
}
/** As many links as macOS follows for one name. */
const MOST_LINKS = 32;
/**
 * Where a link leads, step by step from the bundle's own top. The disk is never asked where a path ends: it would go
 * through what lies around the bundle now, which its sender chose, and which is not what lies around it once placed.
 */
async function endOf(root: string, link: string): Promise<'inside' | 'outside' | 'nowhere'> {
  const at: string[] = [];
  const steps = link.split('/');
  let links = 0;
  for (let step = steps.shift(); step !== undefined; step = steps.shift()) {
    if (step === '' || step === '.') continue;
    if (step === '..') {
      if (at.pop() === undefined) return 'outside';
      continue;
    }
    at.push(step);
    const path = join(root, ...at);
    const is = await lstat(path).catch(() => null);
    if (!is) return 'nowhere';
    if (is.isSymbolicLink()) {
      links += 1;
      const target = await readlink(path);
      if (links > MOST_LINKS) return 'nowhere';
      if (target.startsWith('/')) return 'outside';
      at.pop();
      steps.unshift(...target.split('/'));
    } else if (!is.isDirectory() && steps.length) return 'nowhere';
  }
  return 'inside';
}
