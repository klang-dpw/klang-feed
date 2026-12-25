/**
 * Whether a release may install by itself over the one before it: a question of its own beside whether it may be offered.
 * Somebody can take a warning and publish; nobody can take one for somebody else's song. So it is answered from a report
 * alone, for each kind of Mac it was tried on, and only from the revision it was held against.
 */
import { type Architecture, answersOf, type Here, type KlangPackage } from '@klang-feed/package';
import type { Decisions } from './documents.ts';
import { type FeedFolder, Wrong } from './folder.ts';
import { type Made, make } from './made.ts';
import { COMPARED, MAC, runsOn } from './validate/macs.ts';
import type { Report, Result } from './validate/report.ts';
import { namesIn, on } from './validate/works.ts';

/** What has to be found right of every plug-in, on each kind of Mac; and against the version before, of all but new ones. */
const ON_EACH = ['works.loads', 'works.sounds', 'works.keeps'] as const;
/** Not asked of every one; but where it was found, nobody takes it for somebody else's song. */
const WHERE_FOUND = ['works.silent', 'works.kind'] as const;
/** And of the package. */
const OF_IT = ['bundle.missing', 'bundle.unsafe', 'bundle.agreement', 'id.lost', 'signer.changed'];

export interface Fitness {
  /** Over which revision, and on which kinds of Mac; none: a person presses Update. */
  readonly from: number | null;
  readonly for: readonly Architecture[];
  /** Why not, where it isn't on every kind of Mac it is for. */
  readonly why: readonly string[];
}
/** `was`: the package of the revision it was held against; null: nobody has it any more, so nothing is known of it. */
export function fitnessOf(
  { manifest, digest }: Made,
  report: Report | null,
  was: KlangPackage | null,
): Fitness {
  const never = (...why: string[]): Fitness => ({ from: null, for: [], why });
  if (report?.digest !== digest) return never('nobody has tried it as it is now');
  const from = report.before?.revision ?? null;
  if (from === null) return never('it is the first, so it installs over nothing');
  if (!report.levels.includes(4)) return never('nobody has looked into its files');
  if (!report.levels.includes(5)) return never('nobody has tried it on a Mac');
  const { install } = manifest;
  // Whatever would be told somebody who has that revision, before this one comes.
  const why = answersOf({ manifest, needsNewer: false }, null, hereOf(was)).asks.map(
    ({ says }) => `the person is told first: ${says}`,
  );
  const ways = install.flatMap((way) => (way.how === 'ready-made' ? [way] : []));
  if (ways.length !== install.length) why.push('it is built from source');
  if (!ways.length || ways.some(({ signing }) => signing.some(({ team }) => team === null)))
    why.push('no Apple team signs all of it, so a changed file couldn’t be told from the maker’s');
  const of = (check: string) => report.checks.filter((each) => each.check === check);
  for (const check of OF_IT) why.push(...notRight(check, of(check)));
  if (why.length) return never(...why);

  const kinds = runsOn(manifest);
  const plugins = [...namesIn(manifest).values()];
  const found = kinds.map((kind) => {
    const its = (check: string, about: string) => {
      const all = of(check).filter((each) => each.about === on(about, kind));
      return all.length ? notRight(check, all) : [`${check}, ${on(about, kind)}: it was not run`];
    };
    const isNew = (name: string) =>
      of('works.new').some((each) => each.about === on(name, kind) && each.outcome === 'notes');
    const against = [
      ...plugins.flatMap((name) =>
        [...ON_EACH, ...(isNew(name) ? [] : COMPARED)].flatMap((check) => its(check, name)),
      ),
      ...plugins.flatMap((name) =>
        WHERE_FOUND.flatMap((check) => {
          const all = of(check).filter((each) => each.about === on(name, kind));
          return all.length ? notRight(check, all) : [];
        }),
      ),
      ...manifest.contents.bundles.flatMap(({ name }) =>
        ['bundle.signature', 'id.wrong'].flatMap((check) => its(check, name)),
      ),
    ];
    return { kind, against };
  });
  const fit = found.filter(({ against }) => !against.length).map(({ kind }) => kind);
  return {
    ...{ from: fit.length ? from : null, for: fit },
    why: found.flatMap(({ against }) => against),
  };
}
/** A revision as it is on the Mac of somebody who said yes to all it told them. */
function hereOf(manifest: KlangPackage | null): Here {
  if (!manifest) return { told: [], signing: [] };
  return {
    told: answersOf({ manifest, needsNewer: false }, null).asks.map(({ told }) => told),
    signing: manifest.install.flatMap((way) => (way.how === 'ready-made' ? way.signing : [])),
  };
}
/** The package a report held it against, as the folder has it. */
async function heldAgainst(
  folder: FeedFolder,
  id: string,
  report: Report | null,
): Promise<KlangPackage | null> {
  const before = report?.before;
  const of = (await folder.revisions()).find(
    (each) => each.id === id && each.revision === before?.revision,
  );
  const made = of && (await make(folder, of).catch(() => null));
  return made?.digest === before?.digest ? (made?.manifest ?? null) : null;
}
/** What of a check wasn't found right, in words: also what was taken as it is, and what nobody could say. */
const notRight = (check: string, all: readonly Result[]): string[] =>
  all.length
    ? all
        .filter(({ outcome }) => outcome !== 'passes')
        .map(({ about, found }) => `${check}${about ? `, ${about}` : ''}: ${found ?? 'not right'}`)
    : [`${check} was not run`];

/** Writes it into the decisions, for the next approval to sign. Answers with what it wrote, in a line. */
export async function letItself(
  folder: FeedFolder,
  id: string,
  reports: { of(id: string, revision: number): Promise<Report | null> },
): Promise<string> {
  const newest = (await folder.revisions()).filter((each) => each.id === id).at(-1);
  if (!newest) throw new Wrong(`This feed has no ${id}.`);
  const { revision } = newest;
  const report = await reports.of(id, revision);
  const was = await heldAgainst(folder, id, report);
  const fit = fitnessOf(await make(folder, newest), report, was);
  const kinds = fit.for.map((each) => MAC[each]).join(' and ');
  const mine = (each: { id: string; revision: number }) =>
    each.id === id && each.revision === revision;
  await folder.decide((was) => ({
    ...was,
    byItself: [
      ...was.byItself.filter((each) => !mine(each)),
      ...(fit.from === null
        ? []
        : [
            {
              ...{ id, revision, from: [fit.from], for: [...fit.for] },
              why: `Tried over ${fit.from} on ${kinds}: the same settings, controls, delay and sound, as it comes and with its controls moved`,
            },
          ]),
    ],
  }));
  const not = fit.why.length ? ` Not otherwise: ${fit.why.join('; ')}.` : '';
  return fit.from === null
    ? `${id} ${revision} waits for a person to press Update: ${fit.why.join('; ')}.`
    : `${id} ${revision} may install by itself over ${fit.from}, on ${kinds}, once you approve it.${not}`;
}

/** What the decisions let install by itself and no report shows to be fit for it. */
export async function unfounded(
  folder: FeedFolder,
  made: Made,
  { byItself }: Decisions,
  report: Report | null,
): Promise<string[]> {
  const fit = fitnessOf(made, report, await heldAgainst(folder, made.id, report));
  return byItself
    .filter(({ id, revision }) => id === made.id && revision === made.revision)
    .filter(
      (each) =>
        each.from.some((one) => one !== fit.from) || each.for.some((one) => !fit.for.includes(one)),
    )
    .map(
      () =>
        `decisions.json lets it install by itself, and its report doesn’t: ${fit.why.join('; ') || 'not over that, or on that kind of Mac'}`,
    );
}
