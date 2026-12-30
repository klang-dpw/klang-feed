/**
 * Validation: every package of a feed's folder looked at, held against its last report, and written down. One set of
 * checks, whoever asks: a person, a pull request, the daily job, an approval. It only reads and compares; what is
 * downloaded is opened only where somebody says so (`open`), and never run.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Place } from '@klang-feed/feed';
import { hold } from '@klang-feed/feed/write';
import type { KlangPackage, PackageFile } from '@klang-feed/package';
import * as z from 'zod/mini';
import { bring } from '../bring.ts';
import { type FeedFolder, place as put, type Revision, Wrong } from '../folder.ts';
import type { TestHost } from '../host.ts';
import { digestsOf, type Made, make } from '../made.ts';
import { beforeOf } from '../offer.ts';
import type { Validators } from '../validators.ts';
import { leaveFolder, workFolder } from '../work.ts';
import { CHECKS, levelOnMac } from './checks.ts';
import { contents } from './contents.ts';
import { files } from './files.ts';
import { form, owners, unshaped } from './form.ts';
import { createGitHub } from './github.ts';
import { links, project } from './links.ts';
import { isCompared, isOverTheSame, joined, MAC, runsOn, triedOn, withoutOlder } from './macs.ts';
import type { Bringing } from './opened.ts';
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
import { sounds } from './sounds.ts';
import { NotNow, reason, type Web } from './web.ts';
import { works } from './works.ts';

const said = z.nullable(z.string());
/** As much of a report as is counted with (spec/report). */
const remembered = z.looseObject({
  format: z.literal('klang-report/1'),
  ...{ package: z.string(), revision: z.number(), digest: z.string(), at: z.string() },
  before: z._default(z.nullable(z.object({ revision: z.number(), digest: z.string() })), null),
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
    const read = await reportIn(join(this.path, id, `${revision}.json`));
    // One that is damaged, or for another package, is no memory: everything is looked at again.
    return read?.package === id && read.revision === revision ? read : null;
  }
  /**
   * Takes over what Macs elsewhere found: level 5, of what this folder has as they had it. What was in the files, an approval
   * looks at itself. Answers with a line for each.
   */
  async take(folder: FeedFolder, paths: readonly string[]): Promise<string[]> {
    const said: string[] = [];
    for (const path of paths) {
      const read = await reportIn(path);
      if (!read) throw new Wrong(`${path} is no report.`);
      const { package: id, revision } = read;
      const its = (await folder.revisions()).find(
        (one) => one.id === id && one.revision === revision,
      );
      if (!its || (await make(folder, its)).digest !== read.digest)
        throw new Wrong(`${path} is of a ${id} ${revision} that this feed hasn’t.`);
      const checks = read.checks.filter(({ check }) => levelOnMac(check) === 5);
      const levels = read.levels.includes(5) ? [5] : [];
      // Beside what is known of it already, or alone until it is validated here.
      const own = await this.of(id, revision);
      const mine = own?.digest === read.digest ? own : { ...read, levels, checks };
      const macs = triedOn(checks).map((each) => MAC[each]);
      const theirs = { ...read, levels, checks };
      await this.keep(joined(withoutOlder(mine, theirs), theirs));
      said.push(`${id} ${revision}: tried on ${macs.join(' and ') || 'no Mac'}`);
    }
    return said;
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
  /** With what another Mac wrote down meanwhile, which may take this one's minutes to say. */
  async keep(report: Report): Promise<void> {
    const at = join(this.path, report.package, `${report.revision}.json`);
    const release = await hold(
      join(this.path, report.package, '.lock'),
      AbortSignal.timeout(60_000),
    );
    try {
      const whole = joined(report, await this.of(report.package, report.revision));
      await put(at, `${JSON.stringify(whole, null, 2)}\n`);
    } finally {
      await release();
    }
  }
}

async function reportIn(path: string): Promise<Report | null> {
  try {
    const read = remembered.safeParse(JSON.parse(await readFile(path, 'utf8')));
    return read.success ? (read.data as unknown as Report) : null;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT')
      return null;
    throw error;
  }
}

const keyOf = ({ check, about }: Pick<Result, 'check' | 'about'>) => `${check} ${about}`;

/** One revision of a package, with what is known of it and what was seen of it now. */
interface Subject extends Revision {
  /** Null: it can't be read, so nothing else about it can be asked. */
  readonly made: Made | null;
  readonly last: Report | null;
  /** The one kept of it, as it is. */
  readonly own: Report | null;
  /** This very revision was looked at before, not only one before it. */
  readonly known: boolean;
  readonly looks: Look[];
  /** What people have of it, or the revision before: what an update would take the place of. */
  readonly before: Made | null;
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
/** How far it is: the web is asked about all of them at once, and files are opened one package after the other. */
export type Step =
  | { readonly at: 'web' }
  | { readonly at: 'files'; readonly id: string; readonly nth: number; readonly of: number };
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
  /** The files are brought and opened too, on a Mac (level 4). It takes the web, but for what the feed's folder has. */
  readonly open?: boolean | undefined;
  /** What was opened, and nothing speaks against, is run in it too, as whoever asks (level 5). */
  readonly host?: TestHost | undefined;
  /** The makers' own validators, asked beside it. They put Audio Units among this Mac's own for as long as they look. */
  readonly validators?: Validators | undefined;
  /** Everything is looked at now, and nothing passes for having passed before. */
  readonly anew?: boolean;
  readonly token?: string | undefined;
  readonly step?: ((at: Step) => void) | undefined;
}): Promise<Validated> {
  const { folder, now, web, reports: kept } = o;
  const [{ accepted, paused }, { licences }] = [await folder.decisions(), await folder.settings()];
  const [revisions, approvals] = [await folder.revisions(), await folder.approvals()];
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
      const was = beforeOf(each, { revisions, approvals, offered: o.offered });
      const before = was ? await make(folder, was).catch(() => null) : null;
      return { ...each, made, before, own, known, last, looks, failed: new Map() };
    }),
  );
  // Two revisions of one package may well be alike.
  const others = owners(
    all.flatMap(({ made }) => made ?? []),
    o.offered,
  );
  for (const { made, before, looks } of all)
    if (made) looks.push(...form(made, others, before?.manifest ?? null));
  const unknown = o.ids?.filter((id) => !all.some((each) => each.id === id)) ?? [];
  if (unknown.length) throw new Wrong(`This feed has no ${unknown.join(', ')}.`);
  const subjects = all.filter(
    ({ id, revision }) =>
      (!o.ids || o.ids.includes(id)) && (!o.only || isOne(o.only, { id, revision })),
  );

  /** What goes wrong with one is that one's alone. */
  const run = async (each: Subject, level: number, look: () => Promise<Look[]>) => {
    try {
      each.looks.push(...(await look()));
    } catch (error) {
      each.failed.set(level, reason(error));
    }
  };
  if (web) {
    o.step?.({ at: 'web' });
    const github = createGitHub(web, o.token);
    const askOf = ({ last }: Subject) => ({ web, github, now, last, licences });
    const whole = subjects.flatMap((each) => (each.made ? [{ each, made: each.made }] : []));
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

  // One after the other: a plugin can take gigabytes, and what was opened is gone before the next is.
  const { open, host } = o;
  const mac = host && (await host.mac());
  if (open || host)
    for (const [index, each] of subjects.entries()) {
      const { made, before } = each;
      if (!made) continue;
      o.step?.({ at: 'files', id: each.id, nth: index + 1, of: subjects.length });
      await onThisMac(folder, web, async (bringing) => {
        const of = async (one: Made) => ({ manifest: one.manifest, ...(await bringing(one)) });
        await run(each, 4, async () => {
          const from = await of(made);
          return [...(await contents(from)), ...(await sounds(made, from.work))];
        });
        if (!host || !mac) return;
        await run(each, 5, async () => {
          if (each.failed.has(4) || each.looks.some(isRefused))
            throw new NotNow('nothing of it was run, as its files are not what it says');
          const looks = await works(await of(made), before && (await of(before)), {
            ...{ host, mac, validators: o.validators },
          });
          return [...looks, ...untried(made.manifest, looks)];
        });
      });
    }

  const ran = subjects.map((each) => {
    const { id, revision, made, known, own, last, looks, failed } = each;
    const against = each.before && { revision: each.before.revision, digest: each.before.digest };
    const offered = o.offered.get(id) === revision;
    const seen = looks.map((look) => settled(look, memoryOf(look, each, against), now, offered));
    const rest = (made ? notDue(made.manifest, last, looks) : []).filter(
      ({ outcome }) => !o.anew || outcome !== 'passes',
    );
    // A level counts as run where there was something to look at, and somebody did.
    const had = {
      4: Boolean((open || host) && made?.manifest.install.some(({ how }) => how === 'ready-made')),
      5: triedOn(looks).length > 0,
    };
    const levels = [
      ...(!made ? [1] : web ? LEVELS.filter((level) => !failed.has(level)) : [1]),
      ...([4, 5] as const).filter((level) => had[level] && !failed.has(level)),
    ].sort();
    const mine: Report = {
      ...{ format: 'klang-report/1', package: id, revision, digest: made?.digest ?? NONE },
      before: against,
      ...{ at: timeOf(now), tool: TOOL, held: false, levels, checks: [...seen, ...rest] },
    };
    // What Macs found before, or another kind of Mac did, stands: but where everything is asked anew, and that failed now.
    const other = known
      ? own && { ...own, levels: own.levels.filter((level) => !(o.anew && failed.has(level))) }
      : null;
    const whole = joined(mine, other);
    const report: Report = {
      ...whole,
      checks: accepting(id, whole.checks, accepted, now).toSorted((a, b) =>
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
/** A place to work on makers' files, and the way to them, gone with what was opened there. */
async function onThisMac(
  folder: FeedFolder,
  web: Web | null,
  look: (bringing: (made: Made) => Promise<Bringing>) => Promise<void>,
): Promise<void> {
  const work = await workFolder('open');
  try {
    await look(async (made) => {
      const hosted = await folder.hosted(made);
      const from = ({ sha256, url }: PackageFile) =>
        url ?? hosted.find((each) => each.sha256 === sha256)?.from ?? null;
      return { work, bring: (file) => bring(folder, { ...file, from: from(file) }, { web, work }) };
    });
  } finally {
    await leaveFolder(work);
  }
}
/**
 * What a look is held against. What a Mac says now is its whole answer: one that can't compare has not found it the same,
 * whatever another version before gave.
 */
function memoryOf(look: Look, { known, last }: Subject, against: Report['before']): Result | null {
  const was = before(last, look.check, look.about);
  if (levelOnMac(look.check) === null) return was;
  const isOfThis =
    known && last && (!isCompared(look.check) || isOverTheSame(last, { before: against }));
  return isOfThis && look.saw !== 'nothing' ? was : null;
}
/** What level 4 found that keeps everybody from running it, a signature that nobody could confirm among it. */
const isRefused = ({ check, saw }: Look) =>
  saw === 'wrong' && levelOnMac(check) === 4 && CHECKS[check] === 'stops';
/** The kinds of Mac a package is for, and whether this is one it was tried on. */
const untried = (manifest: KlangPackage, looks: readonly Look[]): Look[] =>
  runsOn(manifest).map((each): Look => {
    const [check, about] = ['works.untried', MAC[each]] as const;
    if (triedOn(looks).includes(each)) return { check, about, saw: 'right' };
    return { check, about, saw: 'wrong', found: 'nobody has tried it on one' };
  });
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

const isOfForm = (check: string) =>
  check.startsWith('form.') || check === 'id.lost' || check === 'signer.changed';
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
      // What the package says is asked every time, and what Macs found is another's to keep (macs.ts).
      !isOfForm(each.check) &&
      levelOnMac(each.check) === null &&
      (each.about === null ||
        (each.check === 'tag.moved'
          ? each.about.endsWith(` ${manifest.release?.tag}`)
          : whole.includes(JSON.stringify(each.about)))),
  );
}
