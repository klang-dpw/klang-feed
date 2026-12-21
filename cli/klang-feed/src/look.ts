/** What is published, read as a Mac that never saw it reads it, and what waits in the folder. */
import { join } from 'node:path';
import {
  type FeedSource,
  filePath,
  mediaPath,
  openFeed,
  type Policy,
  packagePath,
  type Status,
  type View,
} from '@klang-feed/feed';
import { bodyOf, memoryTrust, publishedIn } from '@klang-feed/feed/write';
import { withPackage } from '@klang-feed/package';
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
  readonly folder: FeedFolder | null;
  readonly now: number;
  /** Fetches everything a Mac could, not only what is signed of it. */
  readonly whole: boolean;
  /** In hours: published longer ago than that, or without what the folder says for as long, is a problem. */
  readonly within?: number | undefined;
}): Promise<Look> {
  const trust = memoryTrust();
  const feed = openFeed({
    ...{ root: o.root, source: o.source, trust, clock: () => o.now },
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
      for (const [id, { offered: revision, earlier }] of Object.entries(policy.packages)) {
        const is = `${id} ${revision}`;
        const found = offered.find(({ manifest }) => manifest.id === id);
        const why = found ? null : await withdrawal(view, out?.status ?? null, id, revision);
        if (why) withdrawn?.push(`${is}: ${why}`);
        else gives?.push(is);
        if (!why && !found) problems.push(`${is} is not offered, though its policy says so.`);
        const reasons = Map.groupBy(found?.paused ?? [], ({ reason }) => reason);
        for (const [reason, ways] of reasons)
          paused?.push(`${is}, from ${ways.map(({ way }) => way).join(', ')}: ${reason}`);
        if (!o.whole || !found) continue;
        for (const each of [revision, ...earlier])
          problems.push(...(await faultsOf(view, id, each, join(work, 'got'))));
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
/** What a Mac couldn't have of a package: itself, a picture, or a file the feed serves. */
async function faultsOf(view: View, id: string, revision: number, into: string) {
  const faults: string[] = [];
  const has = async (path: string, at: string): Promise<boolean> => {
    try {
      await view.fetchToLookInto(path, at);
      return true;
    } catch (error) {
      faults.push(`${id} ${revision}, ${path}: ${words(error)}`);
      return false;
    }
  };
  if (!(await has(packagePath(id, revision), into))) return faults;
  const { manifest } = await withPackage(into, async (opened) => opened);
  const files = servable(manifest).map((file) => filePath(id, file.sha256, file.archive));
  for (const path of manifest.media.map(({ sha256 }) => mediaPath(id, sha256, 'webp')))
    await has(path, `${into}-file`);
  // One that has an address of its own needn't be served.
  for (const path of files) if (await view.lookup(path)) await has(path, `${into}-file`);
  return faults;
}
/** Why the status took a package away; null: it didn't. */
async function withdrawal(view: View, status: Status | null, id: string, revision: number) {
  const info = await view.lookup(packagePath(id, revision));
  const { manifest } = (info?.custom.klang ?? {}) as { manifest?: string };
  return (
    status?.withdrawn.find(({ sha256 }) => sha256 === info?.sha256 || sha256 === manifest)
      ?.reason ?? null
  );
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
