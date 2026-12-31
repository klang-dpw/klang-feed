/** What is published, read as a Mac that never saw it reads it, and what waits in the folder. */
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  FeedProblem,
  type FeedSource,
  filePath,
  filesApart,
  mediaPath,
  openFeed,
  type Policy,
  packagePath,
  type Status,
  storedAt,
  type TargetInfo,
  type View,
} from '@klang-feed/feed';
import { bodyOf, memoryTrust, publishedIn } from '@klang-feed/feed/write';
import { ENDINGS, withPackage } from '@klang-feed/package';
import type { FeedFolder } from './folder.ts';
import { digestsOf, make, servable } from './made.ts';
import { leaveFolder, workFolder } from './work.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The roles that end, and how many days before it is time to say so. */
const ENDS = {
  /** Renewed daily, so publishing has stopped. */
  daily: { roles: ['timestamp', 'snapshot', 'status'], days: 3 },
  /** By a person, who has the time. */
  signed: { roles: ['targets', 'plugins', 'root'], days: 30 },
} as const;
export interface Look {
  readonly name: string | null;
  readonly id: string;
  readonly approval: number;
  /** What a Mac is offered: without what was withdrawn since the approval. */
  readonly offered: readonly string[];
  /** What can't be had from somewhere now, and why. */
  readonly paused: readonly string[];
  /** Approved, and withdrawn since. */
  readonly withdrawn: readonly string[];
  /** Withdrawn by the approval itself, for ever. */
  readonly forEver: readonly string[];
  /** Until when what is out lasts: the day's word, the approval, and the root. */
  readonly until: { readonly online: string; readonly approval: string; readonly root: string };
  /** What somebody has to do something about. */
  readonly problems: readonly string[];
  /** What somebody has to do within some weeks. */
  readonly soon: readonly string[];
  /** In the folder, and in no approval that is out. */
  readonly waiting: readonly string[];
  /** Decided in the folder, and not published yet. */
  readonly unpublished: readonly string[];
}
export async function look(o: {
  readonly root: Uint8Array;
  readonly source: FeedSource;
  /** Where its large files lie, if not there. */
  readonly apart?: FeedSource | null;
  readonly folder: FeedFolder | null;
  readonly now: number;
  /** Fetches everything a Mac could, not only what is signed of it. */
  readonly whole: boolean;
  /**
   * In hours: published longer ago than that, or without what the folder says for as long, is a problem. Who watches comes
   * every hour, so of a file that lies apart only its end is asked for: publishing knows its digest.
   */
  readonly within?: number | undefined;
  /** How long to wait before a file is asked for again, each time, where its address was only busy. */
  readonly waitsMs?: readonly number[];
}): Promise<Look> {
  const patient = patience(o.waitsMs ?? [1_000, 5_000, 20_000]);
  const source = o.apart ? filesApart(o.source, o.apart) : o.source;
  const trust = memoryTrust();
  const feed = openFeed({
    ...{ root: o.root, source, trust, clock: () => o.now },
    // As a Mac sees it that knows nothing of it but its first root.
    ...{ floor: null, built: null },
  });
  const work = await workFolder('look');
  try {
    const roots = (await o.folder?.roots()) ?? [o.root];
    // What a Mac that never saw it finds is said first: this only tells why something is missing.
    const out = await publishedIn(
      { source: o.source },
      { roots, signal: AbortSignal.timeout(60_000) },
    ).catch(() => null);
    const seen = await feed.read(async (view) => {
      const problems: string[] = [];
      const [paused, withdrawn, gives]: string[][] = [[], [], []];
      if (o.within !== undefined) problems.push(...(await behind(view, o.within, o)));
      if (!view.status) problems.push(`Its status can’t be used: ${words(view.statusFault)}`);
      const offered = await view.offered();
      const policy = await view.policy();
      // By what a Mac reads; and where it can't use that, by what lies there.
      const status = view.status ?? out?.status ?? null;
      for (const [id, { offered: newest, earlier }] of Object.entries(policy.packages))
        for (const revision of [newest, ...earlier]) {
          const is = `${id} ${revision}`;
          const { digests, faults } = await lookInto(view, id, revision, {
            into: join(work, 'got'),
            whole: o.whole,
            ends: o.within !== undefined && o.apart ? source : null,
            patient,
          });
          const why = status?.withdrawn.find(({ sha256 }) => digests.includes(sha256))?.reason;
          if (why !== undefined) {
            withdrawn?.push(`${is}: ${why}`);
            continue;
          }
          if (revision === newest) gives?.push(is);
          if (revision === newest && !offered.some(({ manifest }) => manifest.id === id))
            problems.push(`${is} is not offered, though its policy says so.`);
          const its = status?.paused.filter((one) => one.id === id && one.revision === revision);
          for (const [reason, ways] of Map.groupBy(its ?? [], (one) => one.reason))
            paused?.push(
              `${is}, from ${ways.map(({ way }) => way).join(', ')}, since ${[...new Set(ways.map(({ since }) => since))].join(' and ')}: ${reason}`,
            );
          problems.push(...faults);
        }
      return {
        ...{ name: view.name, approval: view.approval.version, policy },
        ...{ paused: paused ?? [], withdrawn: withdrawn ?? [], offered: gives ?? [], problems },
      };
    });
    const { problems } = seen;
    const kept = await trust.load(feed.id);
    const endOf = (role: string) => {
      const file = kept?.files.get(role);
      return file ? bodyOf(file.bytes).expires : '';
    };
    // Each role lasts its own time: said while there is still time to renew it.
    const ending = ({ roles, days }: (typeof ENDS)[keyof typeof ENDS]) =>
      roles
        .filter((role) => Date.parse(endOf(role)) - o.now < days * DAY)
        .map((role) => `Its ${role} ends on ${endOf(role)}.`);
    problems.push(...ending(ENDS.daily));
    const waits = o.folder
      ? await unpublishedIn(o.folder, out?.status ?? null, seen.policy.withdrawn)
      : [];
    // Whoever has the online key alone can go on without what was decided since: they hold it back.
    for (const { line, since } of waits)
      if (o.within !== undefined && o.now - Date.parse(since) > o.within * HOUR)
        problems.push(`${line} since ${since}, and that isn’t published.`);
    const ends = (roles: readonly string[]) => roles.map(endOf).filter(Boolean).sort()[0] ?? '';
    return {
      ...{ name: seen.name, id: feed.id, approval: seen.approval, problems },
      soon: ending(ENDS.signed),
      ...{ paused: seen.paused, withdrawn: seen.withdrawn, offered: seen.offered },
      forEver: goneIn(seen.policy.withdrawn),
      until: {
        online: ends(['timestamp', 'snapshot', 'status']),
        approval: ends(['targets', 'plugins']),
        root: endOf('root'),
      },
      waiting: o.folder ? await waitingIn(o.folder, seen.policy.packages) : [],
      unpublished: [...new Set(waits.map(({ line }) => line))],
    };
  } finally {
    await leaveFolder(work);
  }
}
/**
 * Whether publishing goes on. A feed lasts a week, so one that nobody publishes any more looks well for days; and whoever
 * stole the online key can go on with the approval before, which only a copy of the folder can tell.
 */
async function behind(
  view: View,
  hours: number,
  { now, folder }: { readonly now: number; readonly folder: FeedFolder | null },
): Promise<string[]> {
  const at = view.status?.at;
  const last = (await folder?.approvals())?.at(-1)?.number ?? 0;
  return [
    ...(at && now - Date.parse(at) <= hours * HOUR
      ? []
      : [
          `It was last published at ${at ?? 'no time that anybody can tell'}, more than ${hours} h ago.`,
        ]),
    ...(last > view.approval.version ? [`Approval ${last} isn’t published.`] : []),
  ];
}
/**
 * Asks again where the way to a file failed: among thousands of files, an address is busy for one now and then, and that
 * says nothing of the feed. What the feed itself has wrong is never asked twice. Over a whole look it is that patient only
 * so many times: an address that is down is said at once, and not after hours.
 */
function patience(waitsMs: readonly number[], most = 30) {
  let left = most;
  return async (ask: () => Promise<void>): Promise<void> => {
    for (const wait of waitsMs)
      try {
        return await ask();
      } catch (error) {
        if (error instanceof FeedProblem || left === 0) throw error;
        left -= 1;
        await sleep(wait);
      }
    return ask();
  };
}
/** That a file lies there, as long as was signed: its last byte is had, and none after it. */
async function endsThere(source: FeedSource, { path, sha256, length }: TargetInfo): Promise<void> {
  const signal = AbortSignal.timeout(60_000);
  const end = await source.stream(storedAt(path, sha256), {
    ...{ from: length - 1, most: length, signal },
  });
  if (end === 'missing') throw new FeedProblem('missing', `It has no ${path}.`);
  let got = 0;
  for await (const part of end) got += part.length;
  if (got !== 1) throw new FeedProblem('digest', `${path} is shorter than was signed.`);
}
/**
 * What a revision may be withdrawn by, and what a Mac couldn't have of it: itself, a picture, or a file the feed serves.
 * Not whole, it goes by what is signed of it, which names no file of its maker's.
 */
async function lookInto(
  view: View,
  id: string,
  revision: number,
  o: {
    readonly into: string;
    readonly whole: boolean;
    /** Where only the end of a file that lies apart is asked for; null: each is brought. */
    readonly ends: FeedSource | null;
    readonly patient: ReturnType<typeof patience>;
  },
): Promise<{ readonly digests: readonly string[]; readonly faults: readonly string[] }> {
  const { into, whole, ends, patient } = o;
  const faults: string[] = [];
  const info = await view.lookup(packagePath(id, revision));
  const { manifest: signed } = (info?.custom.klang ?? {}) as { manifest?: string };
  const named = [info?.sha256, signed].filter((each) => each !== undefined);
  if (!whole) return { digests: named, faults };
  const had = async (path: string, ask: () => Promise<void>): Promise<boolean> => {
    try {
      await patient(ask);
      return true;
    } catch (error) {
      faults.push(`${id} ${revision}, ${path}: ${words(error)}`);
      return false;
    }
  };
  const has = (path: string, at: string) => had(path, () => view.fetchToLookInto(path, at));
  if (!(await has(packagePath(id, revision), into))) return { digests: named, faults };
  const { manifest, named: inIt } = await withPackage(into, async (opened) => opened);
  const files = servable(manifest).map((file) => filePath(id, file.sha256, file.archive));
  for (const path of manifest.media.map(({ sha256, type }) => mediaPath(id, sha256, ENDINGS[type])))
    await has(path, `${into}-file`);
  // One that has an address of its own needn't be served.
  for (const path of files) {
    const its = await view.lookup(path);
    if (its) await (ends ? had(path, () => endsThere(ends, its)) : has(path, `${into}-file`));
  }
  return { digests: [...named, ...inIt.digests], faults };
}
/** What was withdrawn, each revision once, however many files it has; and why. */
export const goneIn = (
  withdrawn: readonly Pick<Policy['withdrawn'][number], 'id' | 'revision' | 'sha256' | 'say'>[],
): string[] => [
  ...new Set(
    withdrawn.map(
      ({ id, revision, sha256, say }) => `${id ? `${id} ${revision}` : sha256}: ${say}`,
    ),
  ),
];
/** The revisions that no approval offers yet, but for what was withdrawn and never will be. */
export async function waitingIn(
  folder: FeedFolder,
  packages: Policy['packages'],
): Promise<string[]> {
  const gone = new Set((await folder.decisions()).withdrawn.map(({ sha256 }) => sha256));
  const waiting: string[] = [];
  for (const of of await folder.revisions()) {
    const its = packages[of.id];
    if (its && (of.revision < its.floor || its.offered === of.revision)) continue;
    if (its?.earlier.includes(of.revision)) continue;
    const made = await make(folder, of).catch(() => null);
    if (!made || !digestsOf(made).some((digest) => gone.has(digest)))
      waiting.push(`${of.id} ${of.revision}`);
  }
  return waiting;
}
/** What the owner decided that the status which is out doesn't say. */
async function unpublishedIn(
  folder: FeedFolder,
  status: Status | null,
  approved: Policy['withdrawn'],
): Promise<{ readonly line: string; readonly since: string }[]> {
  const { paused, withdrawn, unfit } = await folder.decisions();
  const known = new Set([...approved, ...(status?.withdrawn ?? [])].map(({ sha256 }) => sha256));
  const same = (a: { id: string; revision: number }, b: typeof a) =>
    a.id === b.id && a.revision === b.revision;
  const lines = [
    ...paused
      .filter((one) => !status?.paused.some((each) => same(one, each) && one.way === each.way))
      .map(({ id, revision, way, since }) => ({
        ...{ line: `${id} ${revision} is paused from ${way}`, since },
      })),
    ...withdrawn
      .filter(({ sha256 }) => !known.has(sha256))
      .map(({ id, revision, sha256, at }) => ({
        line: id ? `${id} ${revision} is withdrawn` : `${sha256} is withdrawn`,
        since: at,
      })),
    ...unfit
      .filter((one) => !status?.unfit.some((each) => same(one, each)))
      .map(({ id, revision, since }) => ({
        ...{ line: `${id} ${revision} doesn’t install by itself`, since },
      })),
  ];
  return lines;
}
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));
