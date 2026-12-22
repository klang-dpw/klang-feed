/**
 * What Macs found of a package, which its report keeps: levels 4 and 5 take one, and most runs have none. The one owner of
 * what of it still counts, and of how what two kinds of Mac found makes one report. It is true of the very package it was
 * found of, by its digest; and where it was held against the version before, of those two alone.
 */
import type { Architecture, KlangPackage } from '@klang-feed/package';
import { type Check, levelOnMac } from './checks.ts';
import type { Report, Result } from './report.ts';

/** What a person calls the two kinds of Mac. A result of level 5 ends with the one it was found on. */
export const MAC = { arm64: 'Apple silicon', x86_64: 'Intel' } as const;
const MACS = ['arm64', 'x86_64'] as const;
/** What is asked of a plug-in and the one before it together. */
export const COMPARED = [
  ...(['works.state', 'works.controls', 'works.channels', 'works.delay'] as const),
  'works.same-sound',
] as const satisfies readonly Check[];
export const isCompared = (check: string): boolean => COMPARED.some((each) => each === check);

const isOn = (mac: Architecture, { about }: Pick<Result, 'about'>) =>
  about?.endsWith(MAC[mac]) ?? false;
/** The kinds of Mac that a package has files for. */
export function runsOn({ install }: KlangPackage): Architecture[] {
  const files = install.flatMap((way) => (way.how === 'ready-made' ? way.files : []));
  return MACS.filter((each) => files.some((file) => file.for.includes(each)));
}
/** Those that these say it was tried on, however that went. */
export const triedOn = (checks: readonly Pick<Result, 'check' | 'about'>[]): Architecture[] =>
  MACS.filter((mac) => checks.some((one) => one.check === 'works.loads' && isOn(mac, one)));

/** Whether both were held against the same version before: by its digest, as a number may be given twice. */
export const isOverTheSame = (one: Pick<Report, 'before'>, other: Pick<Report, 'before'>) =>
  one.before?.digest === other.before?.digest;

/** When it was last tried on a kind of Mac; none: never. */
const lastOn = (mac: Architecture, { checks }: Report): string =>
  checks
    .filter((one) => one.check === 'works.loads' && isOn(mac, one))
    .reduce((last, { at }) => (at > last ? at : last), '');
/** A report without what a kind of Mac said of the package before it tried it again for the other one. */
export function withoutOlder(report: Report, other: Report): Report {
  if (other.digest !== report.digest || !isOverTheSame(report, other)) return report;
  const again = MACS.filter((mac) => lastOn(mac, other) > lastOn(mac, report));
  const isOlder = (one: Result) =>
    levelOnMac(one.check) === 5 &&
    one.check !== 'works.untried' &&
    again.some((mac) => isOn(mac, one));
  return { ...report, checks: report.checks.filter((one) => !isOlder(one)) };
}
/** A report with what another one of the same package knows besides: what no Mac looked at for the first. */
export function joined(report: Report, other: Report | null): Report {
  if (!other || other.digest !== report.digest) return report;
  const of = (level: 4 | 5) =>
    other.levels.includes(level)
      ? other.checks.filter(({ check }) => levelOnMac(check) === level)
      : [];
  const opened = report.levels.includes(4) ? [] : of(4);
  const own = triedOn(report.checks);
  const tried = isOverTheSame(report, other)
    ? of(5).filter((one) => one.check !== 'works.untried' && !own.some((mac) => isOn(mac, one)))
    : [];
  if (!opened.length && !tried.length) return report;
  const levels = [...report.levels, ...(opened.length ? [4] : []), ...(tried.length ? [5] : [])];
  const checks = [...report.checks, ...opened, ...tried];
  // One that says who hasn't tried it is right again for whom the other tried it on.
  const known = triedOn(checks);
  const untried = report.checks.some(({ check }) => check === 'works.untried') ? [] : of(5);
  return {
    ...report,
    levels: [...new Set(levels)].sort(),
    checks: [...checks, ...untried.filter(({ check }) => check === 'works.untried')].map((one) =>
      one.check === 'works.untried' && known.some((mac) => isOn(mac, one))
        ? { ...one, outcome: 'passes', found: null, since: null, tries: 0, accepted: null }
        : one,
    ),
  };
}
