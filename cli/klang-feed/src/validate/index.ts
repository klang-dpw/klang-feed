/**
 * Validation: every package of a feed's folder looked at, held against its last report, and written down. One set of
 * checks, whoever asks: a person, a pull request, the daily job, an approval. It only reads and compares; nothing that
 * is downloaded is opened here.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Place } from '@klang-feed/feed';
import type { KlangPackage } from '@klang-feed/package';
import * as z from 'zod/mini';
import { type FeedFolder, place as put, type Revision, Wrong } from '../folder.ts';
import { digestsOf, type Made, make } from '../made.ts';
import { files } from './files.ts';
import { form, owners, unshaped } from './form.ts';
import { createGitHub } from './github.ts';
import { links, project } from './links.ts';
import {
  accepting,
  before,
  braked,
  LEVELS,
  type Look,
  news,
  type Report,
  type Result,
  settled,
  TOOL,
  timeOf,
} from './report.ts';
import { rights } from './rights.ts';
import { NotNow, reason, type Web } from './web.ts';

const said = z.nullable(z.string());
/** As much of a report as is counted with (spec/report). */
const remembered = z.looseObject({
  format: z.literal('klang-report/1'),
  ...{ package: z.string(), revision: z.number(), digest: z.string(), at: z.string() },
  ...{ levels: z.array(z.number()), held: z.boolean() },
  checks: z.array(
    z.looseObject({
      ...{
        check: z.string(),
        about: said,
        expected: said,
        found: said,
        since: said,
        at: z.string(),
      },
      outcome: z.enum(['passes', 'notes', 'warns', 'stops', 'not-run']),
      ...{ tries: z.number(), mark: said, compared: said },
    }),
  ),
});

/** The reports of a feed, one per revision: `<reports>/<publisher>/<plugin>/<revision>.json`. */
export class Reports {
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }
  async of(id: string, revision: number): Promise<Report | null> {
    try {
      const text = await readFile(join(this.path, id, `${revision}.json`), 'utf8');
      const read = remembered.safeParse(JSON.parse(text));
      // One that is damaged, or for another package, is no memory: everything is looked at again.
      if (!read.success || read.data.package !== id || read.data.revision !== revision) return null;
      return read.data as unknown as Report;
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT')
        return null;
      throw error;
    }
  }
  /** The last of the revisions before: what is remembered of an address still counts. */
  async beforeOf(id: string, revision: number): Promise<Report | null> {
    const names = await readdir(join(this.path, id)).catch(() => []);
    const last = names
      .map((name) => Number(/^(\d+)\.json$/.exec(name)?.[1] ?? 0))
      .filter((each) => each && each < revision)
      .sort((a, b) => b - a)[0];
    return last ? this.of(id, last) : null;
  }
  keep = (report: Report): Promise<void> =>
    put(
      join(this.path, report.package, `${report.revision}.json`),
      `${JSON.stringify(report, null, 2)}\n`,
    );
}

const keyOf = ({ check, about }: Pick<Result, 'check' | 'about'>) => `${check} ${about}`;

/** One revision of a package, with what is known of it and what was seen of it now. */
interface Subject extends Revision {
  /** Null: it can't be read, so nothing else about it can be asked. */
  readonly made: Made | null;
  readonly last: Report | null;
  /** This very revision was looked at before, not only one before it. */
  readonly known: boolean;
  readonly looks: Look[];
  /** Levels that could not be run to their end, each with why. Their last results stand, and it isn't published. */
  readonly failed: Map<number, string>;
}

interface Named {
  readonly id: string;
  readonly revision: number;
}
const isOne = (all: readonly Named[], { id, revision }: Named) =>
  all.some((each) => each.id === id && each.revision === revision);

/** The newest revision of each package, and the one that is offered where that is another: what people install. */
export async function subjectsOf(
  folder: FeedFolder,
  offered: ReadonlyMap<string, number>,
  only: readonly Named[] = [],
): Promise<Revision[]> {
  const { withdrawn } = await folder.decisions();
  const gone = new Set(withdrawn.map(({ sha256 }) => sha256));
  const found: Revision[] = [];
  for (const [id, all] of Map.groupBy(await folder.revisions(), (each) => each.id)) {
    const newest = all.at(-1);
    const its = all.filter(
      (each) => each === newest || each.revision === offered.get(id) || isOne(only, each),
    );
    for (const each of its) {
      const made = await make(folder, each).catch(() => null);
      if (!made || !digestsOf(made).some((digest) => gone.has(digest))) found.push(each);
    }
  }
  return found;
}

export interface Validated {
  readonly reports: readonly Report[];
  /** What a person should hear of, in lines. */
  readonly news: readonly string[];
  /** Packages nothing was paused for, because too many broke at once. */
  readonly held: readonly string[];
  /** What could not be looked at to the end, and why. */
  readonly failed: readonly string[];
}
export async function validate(o: {
  readonly folder: FeedFolder;
  /** What the last approval offers, by id. */
  readonly offered: ReadonlyMap<string, number>;
  /** Kept from one run to the next; null: nothing is remembered, or kept. */
  readonly reports: Reports | null;
  /** Null: nobody is asked, and only what the folder itself tells is looked at. */
  readonly web: Web | null;
  readonly now: Date;
  /** Told before the reports are written, so that nothing new is ever written down and not told. */
  readonly tell?: ((lines: readonly string[]) => void) | undefined;
  /** Only these. The brake needs all of them to judge, so it is off then. */
  readonly ids?: readonly string[] | undefined;
  /** Only these revisions, also where they are neither the newest nor offered. */
  readonly only?: readonly Named[] | undefined;
  /** Everything is looked at now, and nothing passes for having passed before. */
  readonly anew?: boolean;
  readonly token?: string | undefined;
}): Promise<Validated> {
  const { folder, now, web, reports: kept } = o;
  const [{ accepted, paused }, { licences }] = [await folder.decisions(), await folder.settings()];
  const all = await Promise.all(
    (await subjectsOf(folder, o.offered, o.only)).map(async (each): Promise<Subject> => {
      const looks: Look[] = [];
      const made = await make(folder, each).catch((error: unknown) => {
        looks.push(unshaped(error));
        return null;
      });
      const own = (await kept?.of(each.id, each.revision)) ?? null;
      const known = own !== null && own.digest === made?.digest;
      const last =
        known && !o.anew
          ? own
          : aged(own ?? (await kept?.beforeOf(each.id, each.revision)) ?? null);
      return { ...each, made, known, last, looks, failed: new Map() };
    }),
  );
  // Two revisions of one package may well be alike.
  const others = owners(
    all.flatMap(({ made }) => made ?? []),
    o.offered,
  );
  for (const { made, looks } of all) if (made) looks.push(...form(made, others));
  const unknown = o.ids?.filter((id) => !all.some((each) => each.id === id)) ?? [];
  if (unknown.length) throw new Wrong(`This feed has no ${unknown.join(', ')}.`);
  const subjects = all.filter(
    ({ id, revision }) =>
      (!o.ids || o.ids.includes(id)) && (!o.only || isOne(o.only, { id, revision })),
  );

  if (web) {
    const github = createGitHub(web, o.token);
    const askOf = ({ last }: Subject) => ({ web, github, now, last, licences });
    const whole = subjects.flatMap((each) => (each.made ? [{ each, made: each.made }] : []));
    /** What goes wrong with one is that one's alone. */
    const run = async (each: Subject, level: number, look: () => Promise<Look[]>) => {
      try {
        each.looks.push(...(await look()));
      } catch (error) {
        each.failed.set(level, reason(error));
      }
    };
    await Promise.all(
      whole.map(async ({ each, made }) => {
        await run(each, 2, () => links(made, askOf(each)));
        await run(each, 3, () => files(made, askOf(each)));
      }),
    );
    // Last, and whoever waited longest first: these are left out when GitHub has had enough of us for an hour.
    const waited = ({ last }: Subject) =>
      last?.checks.find(({ check }) => check === 'repository.archived')?.at ?? '';
    for (const { each, made } of whole.toSorted((a, b) =>
      waited(a.each).localeCompare(waited(b.each)),
    )) {
      await run(each, 2, () => project(made, askOf(each)));
      await run(each, 6, () => rights(made, askOf(each)));
    }
  }

  if (!web)
    for (const { made, last, looks } of subjects)
      if (made) looks.push(...(await rights(made, { github: NOBODY, last, now, licences })));

  const ran = subjects.map((each) => {
    const { id, revision, made, known, last, looks, failed } = each;
    const offered = o.offered.get(id) === revision;
    const seen = looks.map((look) =>
      settled(look, before(last, look.check, look.about), now, offered),
    );
    const rest = (made ? notDue(made.manifest, last, looks) : []).filter(
      ({ outcome }) => !o.anew || outcome !== 'passes',
    );
    const levels = !made ? [1] : web ? LEVELS.filter((level) => !failed.has(level)) : [1];
    const report: Report = {
      ...{ format: 'klang-report/1', package: id, revision, digest: made?.digest ?? NONE },
      ...{ at: timeOf(now), tool: TOOL, held: false, levels },
      checks: accepting(id, [...seen, ...rest], accepted, now).toSorted((a, b) =>
        keyOf(a).localeCompare(keyOf(b)),
      ),
    };
    const its = paused.filter((one) => one.id === id && one.revision === revision);
    const places = made ? placesOf(made.manifest) : [];
    return { report, last: known ? last : null, offered, places, paused: its };
  });
  const { reports, held } =
    o.ids || o.only ? { reports: ran.map(({ report }) => report), held: [] } : braked(ran);
  const told = new Set<string>();
  const unasked = subjects.flatMap(({ id, failed }) =>
    [...failed].map(([level, why]) => `${id}: level ${level} could not be run: ${why}`),
  );
  for (const [index, report] of reports.entries()) {
    const { last } = subjects[index] as Subject;
    // What is wrong with both revisions is said once.
    for (const line of news(report, last)) told.add(line);
  }
  const began = reports.some((each, index) => each.held && !subjects[index]?.last?.held);
  const lines = [...(began ? [brake(held)] : []), ...told, ...unasked];
  o.tell?.(lines);
  for (const report of reports) await kept?.keep(report);
  return { reports, held, news: lines, failed: unasked };
}
export const brake = (held: readonly string[]): string =>
  `${held.length} packages broke at once, so none of them is paused: look at your line and at GitHub first. Who is sure that they did break pauses them.`;
/** GitHub, when nobody is asked. */
const NOBODY = {
  project: async () => {
    throw new NotNow('nobody was asked');
  },
};
/** Of one that can't be read there is no digest: a report for it counts for nothing. */
const NONE = '0'.repeat(64);

/** Where a package says that its plugin can be had. */
const placesOf = ({ install }: KlangPackage): Place[] =>
  install.flatMap((way) =>
    way.how === 'source'
      ? ['source' as const]
      : way.files.flatMap(({ url }): Place[] => [
          ...(url ? ['maker' as const] : []),
          ...(way.permission ? ['feed' as const] : []),
        ]),
  );

/** The same memory, with everything due. */
const aged = (was: Report | null): Report | null =>
  was && {
    ...was,
    checks: was.checks.map((each) => ({ ...each, at: timeOf(new Date(0)) })),
  };

/** What was not looked at now because it was not time yet, and is still the package's. */
function notDue(manifest: KlangPackage, last: Report | null, looks: readonly Look[]): Result[] {
  // One look at a link, or a file, says all there is to say of it: one that is gone is not also hollow.
  const thing = ({ check, about }: Pick<Result, 'check' | 'about'>) =>
    `${/^(?:link|file)\./.exec(check)?.[0] ?? check} ${about}`;
  const seen = new Set(looks.map(thing));
  const whole = JSON.stringify(manifest);
  return (last?.checks ?? []).filter(
    (each) =>
      !seen.has(thing(each)) &&
      !each.check.startsWith('form.') &&
      (each.about === null ||
        (each.check === 'tag.moved'
          ? each.about.endsWith(` ${manifest.release?.tag}`)
          : whole.includes(JSON.stringify(each.about)))),
  );
}
