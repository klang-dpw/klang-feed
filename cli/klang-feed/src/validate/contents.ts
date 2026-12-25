/**
 * Level 4: what is in a maker's files, held against what the package says of it. They are opened with the platform's own
 * tools, on a Mac, and nothing in them is ever run.
 */
import { readdir, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { type Architecture, byVersion, type KlangPackage, type Placing } from '@klang-feed/package';
import {
  architecturesOf,
  ContentsProblem,
  fallsShort,
  foldersOfBundles,
  formatOf,
  type Measured,
  measure,
  type Ready,
  signingOf,
} from '@klang-feed/verify';
import type { Check } from './checks.ts';
import { MAC } from './macs.ts';
import { type Bringing, eachOpened } from './opened.ts';
import type { Look } from './report.ts';

type Said = Extract<KlangPackage['install'][number], { how: 'ready-made' }>['signing'][number];

/** Which check a refused file is told by. */
const REFUSED: Record<ContentsProblem['kind'], Check> = {
  ...{ missing: 'bundle.missing', unopened: 'bundle.missing', licence: 'bundle.agreement' },
  ...{ differs: 'bundle.unsafe', link: 'bundle.unsafe', unclear: 'bundle.unsafe' },
  ...{ runs: 'bundle.unsafe', 'no-digest': 'bundle.unsafe', 'too-large': 'bundle.unsafe' },
  ...{ 'signed-otherwise': 'bundle.signature', unconfirmed: 'bundle.signature' },
};

export async function contents({
  manifest,
  ...bringing
}: { readonly manifest: KlangPackage } & Bringing): Promise<Look[]> {
  const looks: Look[] = [];
  const measured = new Map<string, Measured[]>();
  /** Of each data folder that says its size, what each file has for it. */
  const folderSizes = new Map<string, number[]>();
  const more = new Set<string>();
  await eachOpened(
    manifest,
    bringing,
    async ({ placing, architectures, folders, ready }) => {
      for (const { root, from } of ready) {
        if (root !== 'plugins') {
          looks.push(await dataIn(from));
          continue;
        }
        const is = await measure(from);
        measured.set(is.name, [...(measured.get(is.name) ?? []), is]);
        looks.push(...codeFor(is, architectures));
      }
      looks.push(...(await signatures(placing, ready, architectures)));
      for (const { to, bytes } of manifest.contents.data)
        if (bytes !== undefined)
          folderSizes.set(to, [...(folderSizes.get(to) ?? []), await sizeBelow(ready, to)]);
      const all = (await Promise.all(folders.map(foldersOfBundles))).flat();
      for (const each of all) more.add(basename(each).normalize('NFC'));
    },
    (error, placing) => {
      if (!(error instanceof ContentsProblem)) throw error;
      looks.push({
        ...{ check: REFUSED[error.kind], about: placing.files[0]?.url ?? null },
        ...{ saw: 'wrong', found: error.message },
      });
    },
  );
  const isRefused = looks.some(({ check, saw }) => saw === 'wrong' && check !== 'bundle.signature');
  // One that the feed only describes has nothing to open.
  if (!manifest.install.some(({ how }) => how === 'ready-made')) return [];
  return [
    ...(['bundle.missing', 'bundle.unsafe', 'bundle.agreement'] as const).flatMap((check) =>
      looks.some((one) => one.check === check && one.saw === 'wrong') ? [] : [right(check, null)],
    ),
    ...onePerThing([
      ...looks,
      ...manifest.contents.bundles.flatMap((said) =>
        asMeasured(said, measured.get(said.name) ?? [], isRefused),
      ),
      // Where a file could not be opened, that is told already.
      ...manifest.contents.data.flatMap(({ to, bytes }) => {
        const sizes = folderSizes.get(to);
        return sizes ? [compared('bundle.measured', `${to}, size`, bytes, Math.max(...sizes))] : [];
      }),
    ]),
    ...unnamed(manifest, more),
  ];
}
const right = (check: Check, about: string | null): Look => ({ check, about, saw: 'right' });
const compared = (check: Check, about: string, said: unknown, is: unknown): Look => ({
  ...{ check, about, saw: said === is ? 'right' : 'wrong' },
  ...(said === is ? {} : { expected: String(said ?? 'none'), found: String(is ?? 'none') }),
});

/** A bundle has code for every kind of Mac that its file is said to be for. */
const codeFor = ({ name, architectures }: Measured, wanted: readonly Architecture[]): Look[] => {
  const lacks = wanted.filter((each) => !architectures.includes(each));
  if (!lacks.length) return [right('bundle.platform', name)];
  const found = `no code for ${lacks.map((each) => MAC[each]).join(' and ')}`;
  return [{ check: 'bundle.platform', about: name, saw: 'wrong', found }];
};
/** Exactly as the package says: better than that is also not what was reviewed. */
async function signatures(
  { way }: Placing,
  ready: readonly Ready[],
  architectures: readonly Architecture[],
): Promise<Look[]> {
  const looks: Look[] = [];
  const words = ({ level, sealed, team }: Pick<Said, 'level' | 'sealed' | 'team'>) =>
    `${level}${sealed || level === 'none' ? '' : ', its code alone'}${team ? `, team ${team}` : ''}`;
  for (const { root, from } of ready) {
    if (root !== 'plugins') continue;
    const name = basename(from).normalize('NFC');
    const has = await architecturesOf(from);
    // That it has no code for one is told already.
    for (const each of architectures.filter((one) => has.includes(one))) {
      const about = `${name}, ${MAC[each]}`;
      const said = way.signing.find((one) => one.bundle === name && one.for.includes(each));
      const is = await signingOf(from, each);
      const [expected, found] = [said ? words(said) : 'not said', words(is)];
      if (expected === found) looks.push(right('bundle.signature', about));
      // Whether Apple notarized it is asked of Apple, who may be out of reach. That all of it is as it was signed isn't.
      else if (said && fallsShort(said, is) === 'unconfirmed')
        looks.push({
          check: 'bundle.signature',
          about,
          saw: 'wrong',
          mayPass: true,
          expected,
          found,
        });
      else looks.push({ check: 'bundle.signature', about, saw: 'wrong', expected, found });
    }
  }
  return looks;
}
/** Every copy of a bundle, as the files for two kinds of Mac each have one. Its size is the larger's, as a draft says. */
function asMeasured(
  { name, minimumMacos, bytes, reportedVersion }: KlangPackage['contents']['bundles'][number],
  copies: readonly Measured[],
  isRefused: boolean,
): Look[] {
  const [size, version] = [`${name}, size`, `${name}, version`];
  // Where a file could not be opened, that is told already.
  if (!copies.length)
    return isRefused
      ? []
      : [{ check: 'bundle.measured', about: size, saw: 'nothing', found: 'no file has it' }];
  return [
    compared('bundle.measured', size, bytes, Math.max(...copies.map((one) => one.bytes))),
    ...copies.flatMap((is) => [
      compared('bundle.measured', version, reportedVersion, is.reportedVersion),
      compared(
        'bundle.platform',
        `${name}, oldest macOS`,
        minimumMacos,
        isFirstOfItsKind(is) && byVersion(minimumMacos, FIRST) <= 0
          ? minimumMacos
          : (is.minimumMacos ?? '10.13'),
      ),
    ]),
  ];
}
/** The oldest macOS there is for Apple silicon: that code for it says so tells of no other bound. */
const FIRST = '11.0';
const isFirstOfItsKind = ({ architectures, minimumMacos }: Measured) =>
  architectures.every((each) => each === 'arm64') && byVersion(minimumMacos ?? FIRST, FIRST) <= 0;
/** What of a data folder is placed, in bytes. */
async function sizeBelow(ready: readonly Ready[], to: string): Promise<number> {
  const its = ready.filter(({ root, place }) => root === 'library' && place.startsWith(`${to}/`));
  const sizes = await Promise.all(its.map(async ({ from }) => (await stat(from)).size));
  return sizes.reduce((sum, size) => sum + size, 0);
}
/** A folder of presets, say, has a file in it at least: a link is never placed. */
async function dataIn(from: string): Promise<Look> {
  const all = await readdir(from, { recursive: true, withFileTypes: true }).catch(() => null);
  const [check, about] = ['bundle.missing', basename(from)] as const;
  if (all === null || all.some((each) => each.isFile())) return right(check, about);
  return { check, about, saw: 'wrong', found: 'there is no file in it' };
}
/** Plug-ins that the files hold and the package doesn't speak of: what is not placed, a person should know of. */
function unnamed({ contents, release }: KlangPackage, found: ReadonlySet<string>): Look[] {
  const named = new Set(contents.bundles.map(({ name }) => name));
  const offers = new Set<string>(release?.alsoOffers ?? []);
  const more = [...found].filter((name) => !named.has(name) && !offers.has(formatOf(name) ?? ''));
  if (!more.length) return [right('bundle.more', null)];
  const list = `the download also holds ${more.sort().join(', ')}`;
  return [{ check: 'bundle.more', about: null, saw: 'wrong', found: list }];
}
/** What two files say of one thing is told once, and what is wrong before what is right. */
export function onePerThing(looks: readonly Look[]): Look[] {
  const found = new Map<string, Look>();
  for (const each of looks) {
    const key = `${each.check} ${each.about}`;
    if (found.get(key)?.saw !== 'wrong') found.set(key, each);
  }
  return [...found.values()];
}
