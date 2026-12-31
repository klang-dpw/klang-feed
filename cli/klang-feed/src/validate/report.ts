/**
 * What validation knows of one package, as klang-report/1 writes it: every check with what came of it, and since when. The
 * last report is the next run's memory, so it alone says whether a finding is new, how often a link was tried, and which
 * commit a tag named. What follows from a report (may it be published, what is paused) is decided here and nowhere else.
 */
import type { Place } from '@klang-feed/feed';
import type { Decisions } from '../documents.ts';
import { shorter } from '../words.ts';
import { CHECKS, type Check, type Outcome } from './checks.ts';
import { isCompared } from './macs.ts';

export const TOOL = { name: 'klang-feed', version: '0.4.0' };

/** What a level saw, before it is held against what was seen before. */
export interface Look {
  readonly check: Check;
  /** Which of the package's things it is about, by its field or address. Null: the package. */
  readonly about: string | null;
  readonly saw: 'right' | 'wrong' | 'nothing';
  readonly expected?: string | undefined;
  readonly found?: string | undefined;
  /** It may be the weather: only the third try, over most of a day, makes it news. */
  readonly mayPass?: boolean;
  /** Less than the check would make of it: a person has to look, or it is only worth knowing. */
  readonly outcome?: 'warns' | 'notes';
  /** What to hold the next look against. */
  readonly mark?: string | undefined;
  /** When the thing itself was last compared whole. */
  readonly compared?: string | undefined;
}

export interface Result {
  readonly check: Check;
  readonly about: string | null;
  /** `not-run` is never read as a pass. With `tries`: it was wrong, and not yet often enough to say so. */
  readonly outcome: 'passes' | 'not-run' | Outcome;
  readonly expected: string | null;
  readonly found: string | null;
  /** When what is wrong began. */
  readonly since: string | null;
  /** When it was last looked at. */
  readonly at: string;
  readonly tries: number;
  readonly mark: string | null;
  readonly compared: string | null;
  /** Who took it as it is, why, and until when. */
  readonly accepted: { readonly by: string; readonly why: string; readonly until: string } | null;
}
export interface Report {
  readonly format: 'klang-report/1';
  readonly tool: { readonly name: string; readonly version: string };
  readonly package: string;
  /** The report counts for this revision alone, which is why one can be kept of what is out and one of what is next. */
  readonly revision: number;
  readonly digest: string;
  /** The revision it was held against, which an update would take the place of; null: it is the first. */
  readonly before: { readonly revision: number; readonly digest: string } | null;
  readonly at: string;
  /** Which of the levels ran. */
  readonly levels: readonly number[];
  /** Too many broke at once to be believed: nothing is paused for it until a person has looked. */
  readonly held: boolean;
  readonly checks: readonly Result[];
}

const HOUR = 3_600_000;
/** To the second. */
export const timeOf = (now: Date): string => `${now.toISOString().slice(0, 19)}Z`;
/** Wrong, and tried again before anybody is told. */
export const isUnsure = ({ outcome, tries }: Result): boolean => outcome === 'not-run' && tries > 0;
const TRIES = 3;
const OVER = 12 * HOUR;
/** An answer that can't be had today stands for this long. One that stops stands until another is had. */
const STANDS = 14 * 24 * HOUR;

/** Text from someone's server, made fit for a line of a report or a message. */
const line = (text: string | undefined): string | null =>
  text === undefined ? null : shorter(text.replace(/[\p{C}\s<>]+/gu, ' ').trim(), 300);

export const before = (last: Report | null, check: Check, about: string | null): Result | null =>
  last?.checks.find((each) => each.check === check && each.about === about) ?? null;

/** Whether it is time to look again. What was wrong, or was never seen, is looked at every time. */
export const isDue = (was: Result | null, hours: number, now: Date): boolean =>
  !(was?.outcome === 'passes' || was?.outcome === 'notes') ||
  now.getTime() - Date.parse(was.at) >= hours * HOUR ||
  // By a clock that was wrong, or by nobody's.
  Date.parse(was.at) > now.getTime();

/** `isOut`: people have it, so what may be the weather is tried for a day. Where nobody does, somebody is asking now. */
export function settled(look: Look, was: Result | null, now: Date, isOut: boolean): Result {
  const at = timeOf(now);
  const { check, about, saw } = look;
  const mark = look.mark ?? was?.mark ?? null;
  const compared = look.compared ?? was?.compared ?? null;
  const said = { expected: line(look.expected), found: line(look.found) };
  const base = { check, about, ...said, at, mark, compared, accepted: null };
  if (saw === 'right') return { ...base, outcome: 'passes', since: null, tries: 0 };
  if (saw === 'nothing')
    return was &&
      (was.outcome !== 'not-run' || isUnsure(was)) &&
      // It answered another question: the licence, or the file, that the package named before.
      was.expected === said.expected &&
      (was.outcome === 'stops' || now.getTime() - Date.parse(was.at) < STANDS)
      ? was
      : { ...base, outcome: 'not-run', since: was?.since ?? at, tries: 0 };
  const same = was !== null && was.since !== null && (was.outcome !== 'not-run' || isUnsure(was));
  const since = same && was.since ? was.since : at;
  const tries = same ? was.tries + 1 : 1;
  const sure =
    !look.mayPass ||
    !isOut ||
    // Wrong in another way than before is no reason to let it go meanwhile.
    was?.outcome === 'stops' ||
    (tries >= TRIES && now.getTime() - Date.parse(since) >= OVER);
  return { ...base, outcome: sure ? (look.outcome ?? CHECKS[check]) : 'not-run', since, tries };
}

/** With what a person accepted, for as long as they did. Only a warning can be. */
export const accepting = (
  id: string,
  results: readonly Result[],
  accepted: Decisions['accepted'],
  now: Date,
): Result[] =>
  results.map((each) => {
    const yes = accepted.find(
      (one) =>
        one.id === id &&
        one.check === each.check &&
        (one.about === undefined || one.about === each.about) &&
        // To the end of that day, wherever it is.
        Date.parse(one.until) + 36 * HOUR > now.getTime(),
    );
    const { by = '', why = '', until = '' } = yes ?? {};
    // Also what isn't sure yet: who knows that a link is down needn't wait for its third try. And what can't be held
    // against the version before, as that is gone, or never worked.
    const isOpen = isUnsure(each) || (each.outcome === 'not-run' && isCompared(each.check));
    const warns = each.outcome === 'warns' || (isOpen && CHECKS[each.check] === 'warns');
    return { ...each, accepted: warns && yes ? { by, why, until } : null };
  });

const stops = (report: Report) => report.checks.filter(({ outcome }) => outcome === 'stops');
export const isWrong = (each: Result): boolean =>
  each.outcome === 'stops' || (each.outcome === 'warns' && each.accepted === null);

/** More than this many breaking in one run says that we are wrong, or our line is, and not all of them. */
const AT_ONCE = 3;
/** One revision's report, the one before it, and what the owner does about that package already. */
interface Ran {
  readonly report: Report;
  readonly last: Report | null;
  /** People can install it now, so it can be paused. */
  readonly offered: boolean;
  /** Where the package can be had from at all. */
  readonly places: readonly Place[];
  readonly paused: Decisions['paused'];
}
/** The reports of one run, with the brake on where too many would newly be paused. */
export function braked(all: readonly Ran[]): {
  reports: Report[];
  held: string[];
} {
  const newly = new Set(
    all
      .filter(({ report, last, offered, places, paused }) => {
        // Both by place: what stopped it before and paused nothing people use says nothing about now.
        const known = [
          ...pausesOf(last).map(({ place }) => place),
          ...paused.map(({ way }) => way),
        ];
        return (
          offered &&
          pausesOf(report).some(({ place }) => places.includes(place) && !known.includes(place))
        );
      })
      .map(({ report }) => report.package),
  );
  const held = newly.size > AT_ONCE ? newly : new Set<string>();
  return {
    reports: all.map(({ report }) => ({ ...report, held: held.has(report.package) })),
    held: [...held],
  };
}

export interface Pause {
  readonly place: Place;
  /** The check that stops it. */
  readonly why: string;
  readonly since: string;
}
/**
 * What changed out in the world since a revision was approved, and where it can't be had from for it. A file that is gone
 * says nothing about a copy elsewhere. Whatever else stops a package was so when it was approved, or is about the folder:
 * that is for a person, and takes nothing from the people who have it.
 */
const PAUSES: Partial<Record<Check, Place>> = {
  'file.gone': 'maker',
  'file.changed': 'maker',
  'tag.moved': 'source',
};
export function pausesOf(report: Report | null): Pause[] {
  if (!report || report.held) return [];
  const found = new Map<Place, Pause>();
  for (const { check, since } of stops(report)) {
    const place = PAUSES[check];
    if (place && !found.has(place))
      found.set(place, { place, why: check, since: since ?? report.at });
  }
  return [...found.values()];
}
/**
 * Whether what validation paused stays so. Only a later look that could look ends it: an older report that turned up
 * again, or none at all, says nothing about it.
 */
export const staysPaused = (report: Report | null, since: string): boolean =>
  !report ||
  report.held ||
  report.at <= since ||
  report.checks.some(({ check, outcome }) => PAUSES[check] && outcome === 'not-run');

/** A report says how things stand, and not for long. */
const COUNTS = 3 * 24 * HOUR;
/** A page that somebody moved in a hurry is back within days. */
const GONE_FOR = 7 * 24 * HOUR;
/** Pages that a person shouldn't be sent to any more, as the last days' looks had it. */
export function pagesGone(report: Report | null, now: Date): { url: string; since: string }[] {
  if (!report || report.held) return [];
  return report.checks.flatMap(({ check, about, outcome, since, at, accepted }) =>
    check === 'link.gone' &&
    outcome === 'warns' &&
    !accepted &&
    about &&
    since &&
    now.getTime() - Date.parse(since) >= GONE_FOR &&
    now.getTime() - Date.parse(at) <= COUNTS
      ? [{ url: about, since }]
      : [],
  );
}

/** The levels that run without a Mac. A package is published only once all of them have. */
export const LEVELS = [1, 2, 3, 6] as const;
/** Why a package that is new, or changed, can't be published yet. Nothing: it can. `onMac`: levels it takes besides. */
export function keepsBack(
  report: Report | null,
  digest: string,
  now: Date,
  onMac: readonly (4 | 5)[] = [],
): string[] {
  if (report?.digest !== digest) return ['it was not validated as it is now'];
  if (now.getTime() - Date.parse(report.at) > COUNTS)
    return [`it was last validated on ${report.at.slice(0, 10)}`];
  const missing = [...LEVELS, ...onMac].filter((level) => !report.levels.includes(level));
  return [
    ...missing.map((level) => `level ${level} did not run`),
    ...report.checks
      .filter(
        (each) =>
          isWrong(each) ||
          // What only notes keeps nothing back, also where it couldn't be asked.
          (CHECKS[each.check] !== 'notes' && each.outcome === 'not-run' && !each.accepted),
      )
      .map(told),
  ];
}

const WORDS = {
  ...{ stops: 'stops', warns: 'warns', notes: 'notes', passes: 'is right' },
  'not-run': 'could not be checked',
};
/** One result as a line. */
export const told = (of: Result): string => {
  const { check, about, outcome, expected, found, since, accepted } = of;
  return [
    `${check} ${isUnsure(of) ? 'is tried again' : WORDS[outcome]}`,
    about ? `, ${about}` : '',
    found ? `: ${found}` : '',
    expected ? ` (expected ${expected})` : '',
    since ? `, since ${since.slice(0, 10)}` : '',
    accepted ? `. Accepted until ${accepted.until}: ${accepted.why} (${accepted.by})` : '',
  ].join('');
};

/** What one run found of a package, as a person reads it: what is alike said once, and what follows from it left out. */
export function toldOf(results: readonly Result[]): string[] {
  const gone = new Set(
    results.flatMap(({ check, about, outcome }) =>
      check === 'file.gone' && outcome === 'stops' ? [about] : [],
    ),
  );
  // That nobody could compare a file that isn't there is no news.
  const its = results.filter(({ check, about }) => !(check === 'file.changed' && gone.has(about)));
  const kindOf = (each: Result, index: number) => {
    if (each.outcome === 'not-run' && !isUnsure(each)) return `unasked ${each.found}`;
    if (each.check === 'form.duplicate' && each.outcome === 'stops') return `${each.found}`;
    return index;
  };
  return [
    ...Map.groupBy(
      its.map((each, index) => [kindOf(each, index), each] as const),
      ([kind]) => kind,
    ),
  ]
    .map(([, all]) => all.map(([, each]) => each))
    .map((all) => {
      const [first] = all as [Result];
      if (all.length < 2) return told(first);
      const what = (each: Result) => (first.outcome === 'stops' ? each.about : each.check);
      const each = [...new Set(all.map(what))].join(', ');
      return first.outcome === 'stops'
        ? `${first.check} stops: ${first.found}: ${each}`
        : `${each} could not be checked: ${first.found}`;
    });
}

/** A site that is gone is gone, whether it says 500 today or 503. */
const saying = ({ check, found }: Result) => (check.endsWith('.gone') ? null : found);
/** What a person should hear of since the last run: what began, and what is right again. */
export function news(report: Report, last: Report | null): string[] {
  const heard = (each: Result | null) =>
    each !== null && (isWrong(each) || each.outcome === 'notes');
  const lines = report.checks.flatMap((each) => {
    const was = before(last, each.check, each.about);
    if (heard(each))
      return heard(was) && was?.outcome === each.outcome && saying(was) === saying(each)
        ? []
        : [told(each)];
    return was && isWrong(was) && each.outcome === 'passes' ? [`${told(each)} again`] : [];
  });
  const now = stops(report);
  if (last?.held && !report.held && now.length)
    lines.push(
      `not held any more, so paused where ${now.map(({ check }) => check).join(', ')} says`,
    );
  return lines.map((each) => `${report.package}: ${each}`);
}
