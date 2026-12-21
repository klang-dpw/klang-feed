/**
 * Level 4: what is in a maker's files, held against what the package says of it. They are opened with the platform's own
 * tools, on a Mac, and nothing in them is ever run.
 */
import { basename } from 'node:path';
import type { Architecture, KlangPackage, Placing } from '@klang-feed/package';
import {
  architecturesOf,
  ContentsProblem,
  foldersOfBundles,
  formatOf,
  type Measured,
  measure,
  type Ready,
  signingOf,
} from '@klang-feed/verify';
import type { Check } from './checks.ts';
import { type Bringing, eachOpened, MAC } from './opened.ts';
import type { Look } from './report.ts';

type Said = Extract<KlangPackage['install'][number], { how: 'ready-made' }>['signing'][number];

/** Which check a refused file is told by. */
const REFUSED: Record<ContentsProblem['kind'], Check> = {
  ...{ missing: 'bundle.missing', unopened: 'bundle.missing', licence: 'rights.agreement' },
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
  const more = new Set<string>();
  await eachOpened(
    manifest,
    bringing,
    async ({ placing, architectures, folders, ready }) => {
      for (const { root, from } of ready) {
        if (root !== 'plugins') continue;
        const is = await measure(from);
        measured.set(is.name, [...(measured.get(is.name) ?? []), is]);
        looks.push(...codeFor(is, architectures));
      }
      looks.push(...(await signatures(placing, ready, architectures)));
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
  return [
    ...(looks.some(({ check }) => check === 'bundle.missing')
      ? []
      : [right('bundle.missing', null)]),
    ...(looks.some(({ check }) => check === 'bundle.unsafe') ? [] : [right('bundle.unsafe', null)]),
    ...onePerThing(looks),
    ...manifest.contents.bundles.flatMap((said) => {
      // The largest, where the files for two kinds of Mac both have it: as a draft is measured.
      const [is] = (measured.get(said.name) ?? []).toSorted((a, b) => b.bytes - a.bytes);
      return is ? asMeasured(said, is) : [];
    }),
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
      // Whether Apple notarized it is asked of Apple, who may be out of reach.
      else if (said?.level === 'notarized' && is.level === 'developer-id' && is.team === said.team)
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
function asMeasured(said: KlangPackage['contents']['bundles'][number], is: Measured): Look[] {
  return [
    compared(
      'bundle.platform',
      `${said.name}, oldest macOS`,
      said.minimumMacos,
      is.minimumMacos ?? '10.13',
    ),
    compared('bundle.measured', `${said.name}, size`, said.bytes, is.bytes),
    compared('bundle.measured', `${said.name}, version`, said.reportedVersion, is.reportedVersion),
  ];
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
function onePerThing(looks: readonly Look[]): Look[] {
  const found = new Map<string, Look>();
  for (const each of looks) {
    const key = `${each.check} ${each.about}`;
    if (found.get(key)?.saw !== 'wrong') found.set(key, each);
  }
  return [...found.values()];
}
