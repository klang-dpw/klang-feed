/** From a signed approval, its owner's decisions and validation's reports, to the feed that Macs read. */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  type FeedSource,
  type FeedStore,
  folderSource,
  largeName,
  type Status,
} from '@klang-feed/feed';
import {
  type ApprovedFeed,
  bodyOf,
  Damaged,
  folderStore,
  type History,
  type Published,
  type PublishedNow,
  publish,
  publishedIn,
  putBack,
  type Signer,
  statusLeftIn,
  storedAt,
} from '@klang-feed/feed/write';
import { again, notWithdrawnIn } from './approve.ts';
import { bring } from './bring.ts';
import { BY_VALIDATION, type Decisions } from './documents.ts';
import { type Approval, type FeedFolder, Wrong } from './folder.ts';
import { digestsOf, type Made, make } from './made.ts';
import { policyOf, signedSoFar } from './offer.ts';
import {
  isByValidation,
  isResumed,
  isSame,
  oncePerPause,
  oncePerPlace,
  unknownIn,
} from './pauses.ts';
import type { Reports } from './validate/index.ts';
import { pagesGone, pausesOf, staysPaused } from './validate/report.ts';
import type { Web } from './validate/web.ts';
import { leaveFolder, workFolder } from './work.ts';

/** The most pages a status calls gone (klang-feed/1 §3.3). */
/** How many dead pages a status names, and how much of its 1 MB they take: a pause or a withdrawal always has room. */
const MOST_GONE = 2000;
const GONE_BYTES = 256 * 1024;
const streamOf = (bytes: Uint8Array<ArrayBuffer>) => async () => new Blob([bytes]).stream();

/** Where a feed's large files lie, if not with it: each by its own name alone. Whoever publishes only asks for them. */
export interface FilesApart {
  holds(name: string, sha256: string): Promise<boolean>;
}
/** What is out, as far as it still says: a place that is damaged may say less than was ever said there. */
interface Out {
  /** Null: nothing that can be read. */
  readonly status: Status | null;
  /** All of it, where it is whole. */
  readonly whole: PublishedNow | null;
}
async function outAt(
  o: Pick<Parameters<typeof publishTo>[1], 'store' | 'source' | 'repair' | 'sure'>,
  of: {
    readonly roots: readonly Uint8Array[];
    readonly approval: number;
    readonly signal: AbortSignal;
  },
): Promise<Out | null> {
  try {
    const whole = await publishedIn(o, of);
    // This approval was only ever published with the key that counts: whoever has the old one wrote there since, and may
    // have taken our last word away.
    const isTheirs =
      whole?.former && bodyOf(whole.roles.get('targets') as Uint8Array).version === of.approval;
    if (isTheirs && o.repair && !(await o.sure?.(whole.isOurs ? whole.status.at : null)))
      throw new Wrong('Nothing was published.');
    if (!whole) return null;
    const once = whole.isOurs ? oncePerPause : oncePerPlace;
    return { status: { ...whole.status, paused: once(whole.status.paused) }, whole };
  } catch (error) {
    if (!o.repair || !(error instanceof Damaged)) throw error;
  }
  const status = await statusLeftIn(o, of);
  if (!(await o.sure?.(status?.at ?? null))) throw new Wrong('Nothing was published.');
  return { status, whole: null };
}

/**
 * What the status takes away: by the owner's word, and by what validation found. Only ever less is offered for it. What
 * validation paused before (`was`) stays until it looked again.
 */
export async function statusOf(
  folder: FeedFolder,
  approval: Approval,
  reports: Reports | null,
  was: Status['paused'] = [],
  /** Of this moment: a page is said to be gone once it has been for a week. */
  at: Date = new Date(),
): Promise<Omit<Status, 'format' | 'at'>> {
  const { paused, withdrawn, unfit, resumed } = await folder.decisions();
  const { packages, withdrawn: approved } = policyOf(approval);
  const known = new Set(approved.map(({ sha256 }) => sha256));
  const found: Status['paused'] = [];
  const gone = new Map<string, string>();
  for (const [id, { offered: revision }] of Object.entries(packages)) {
    const report = (await reports?.of(id, revision)) ?? null;
    const before = was.filter(
      (each) => each.id === id && each.revision === revision && isByValidation(each),
    );
    for (const { url, since } of pagesGone(report, at))
      if (since < (gone.get(url) ?? '~')) gone.set(url, since);
    const now = pausesOf(report).map(({ place: way, why }) => ({
      ...{ id, revision, way, reason: `${BY_VALIDATION}${why}` },
      // By the report that said so first: one from before it doesn't end it.
      since: before.find((each) => each.way === way)?.since ?? (report?.at as string),
    }));
    const stay = before.filter(
      (each) =>
        !now.some(({ way }) => way === each.way) &&
        staysPaused(report, each.since) &&
        !isResumed({ resumed }, each),
    );
    for (const each of [...now, ...stay])
      if (!paused.some((one) => one.id === id && one.revision === revision && one.way === each.way))
        found.push(each);
  }
  return {
    paused: [...paused, ...found],
    withdrawn: withdrawn
      .filter(({ sha256 }) => !known.has(sha256))
      .map(({ sha256, say, at }) => ({ sha256, reason: say, since: at })),
    unfit,
    ...(gone.size ? { gone: longest(gone) } : {}),
  };
}
/** Those that were gone first, where there are more than a status holds, by their address. */
function longest(gone: ReadonlyMap<string, string>): NonNullable<Status['gone']> {
  const all = [...gone]
    .map(([url, since]) => ({ url, since }))
    .sort((a, b) => (a.since < b.since ? -1 : 1))
    .slice(0, MOST_GONE);
  let [most, room] = [0, GONE_BYTES];
  for (const each of all) {
    room -= Buffer.byteLength(JSON.stringify(each)) + 1;
    if (room < 0) break;
    most += 1;
  }
  return all.slice(0, most).sort((a, b) => (a.url < b.url ? -1 : 1));
}

export async function publishTo(
  folder: FeedFolder,
  o: {
    readonly store: FeedStore;
    readonly source: FeedSource;
    readonly online: Signer;
    readonly reports: Reports | null;
    /** Where the files that `hosted.json` names elsewhere are had from; null: from nowhere. */
    readonly web: Web | null;
    /**
     * Where the plugins and sources lie that the feed serves itself, if not in `store`. An approval goes out only once all
     * of its are there. One that is out is renewed without them: nothing keeps a pause from people, least of all a file
     * that was taken away because it does harm.
     */
    readonly apart?: FilesApart | undefined;
    /** Every status file that place ever had, from its own history, by whomever: what is ours of it is put back. */
    readonly history?: History | undefined;
    /** Compares every file that is out by its digest, and begins again where what lies there isn't this feed. */
    readonly repair?: boolean | undefined;
    /**
     * Asked where what lies there is so damaged that nobody can tell the last word on what is paused and withdrawn:
     * from when the last is that is left, or null. A yes goes on with that, and with what the folder says.
     */
    readonly sure?: (left: string | null) => Promise<boolean>;
    readonly at?: number;
    readonly signal?: AbortSignal;
  },
): Promise<
  Published & {
    /** What this folder says is paused, and withdrawn since the approval: out with this. */
    readonly taken: {
      readonly paused: Status['paused'];
      readonly withdrawn: Decisions['withdrawn'];
    };
    /** Paused by the last word, and not by this one. */
    readonly ended: Status['paused'];
    /** Paused once by an online key that was replaced since, and not by its last word, nor by this one: a person decides. */
    readonly doubted: Status['paused'];
    /** How many of our own words were gone from there, and are put back. */
    readonly mended: number;
    /** Paused there, and not in this folder. */
    readonly carried: Status['paused'];
    /** The last word there was of an online key that was replaced. */
    readonly former: boolean;
    /** Another one than the last word was in use there. */
    readonly isPutBack: boolean;
    /** What is wrong with the files that lie apart, a sentence each. */
    readonly amiss: readonly string[];
  }
> {
  const [roots, approvals] = await Promise.all([folder.roots(), folder.approvals()]);
  const approval = approvals.at(-1);
  if (!approval) throw new Wrong('Nobody has approved this feed yet: “klang-feed approve”.');
  const signal = o.signal ?? new AbortController().signal;
  const roles = signedSoFar(approvals);
  const { mended, former: said } = o.history
    ? await putBack(o, { history: o.history, roots })
    : { mended: 0, former: [] };
  const out = await outAt(o, { roots, approval: approval.number, signal });
  const { packages } = policyOf(approval);
  const decisions = await folder.decisions();
  const isHad = ({ id, revision }: Status['paused'][number]) =>
    packages[id]?.offered === revision || !!packages[id]?.earlier.includes(revision);
  /** What somebody paused there and this folder doesn't know of, as far as it is still to be had. */
  const pausedIn = (status: Pick<Status, 'paused'>) => unknownIn(decisions, status).filter(isHad);
  // Also what a key said that was replaced: it may be ours and not merged yet, or a thief's, which only a person can tell.
  // Until one did it stays, as it only takes away; and nothing waits for them, least of all the next pause.
  const carried = out?.status ? pausedIn(out.status) : [];
  const today = o.at === undefined ? undefined : new Date(o.at);
  const status = await statusOf(folder, approval, o.reports, out?.status?.paused, today);
  const isOut =
    !!out?.whole &&
    bodyOf(out.whole.roles.get('targets') as Uint8Array).version === approval.number;
  const amiss = o.apart
    ? await amissIn(o.apart, largeIn(roles, [...decisions.withdrawn, ...status.withdrawn]), {
        must: !isOut && !o.repair,
      })
    : [];
  const same = !o.repair && isOut && (await isWhole(o.store, roles, !!o.apart));
  const work = await workFolder('publish');
  try {
    const published = await publish({
      feed: {
        ...{ roots, roles },
        approvals: approvals.map((each) => each.roles.get('targets') as Uint8Array),
        // What is out was compared when it went out, and lies there whole: it is only renewed.
        ...(same
          ? await stored(o.source, approval, signal)
          : await remade(folder, approval, {
              apart: !!o.apart,
              async open(each) {
                const path = await bring(folder, each, { web: o.web, work });
                return Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
              },
            })),
      },
      ...{ store: o.store, source: o.source, online: o.online, signal },
      status: {
        paused: [...status.paused, ...carried],
        ...withLeft(status, out && !out.whole ? out.status : null, approval),
        ...(status.gone ? { gone: status.gone } : {}),
      },
      anew: o.repair ?? false,
      ...(out?.whole?.isOurs === false ? { had: await hadIn(folder, roles) } : {}),
      ...(o.at === undefined ? {} : { at: o.at }),
    });
    const { isOurs = true, isPutBack = false } = out?.whole ?? {};
    const forEver = new Set(policyOf(approval).withdrawn.map(({ sha256 }) => sha256));
    const taken = {
      paused: status.paused,
      withdrawn: decisions.withdrawn.filter(({ sha256 }) => !forEver.has(sha256)),
    };
    const isIn = (all: Status['paused'], { id, revision, way }: Status['paused'][number]) =>
      all.some((one) => one.id === id && one.revision === revision && one.way === way);
    const gone = new Set(decisions.withdrawn.map(({ id, revision }) => `${id} ${revision}`));
    /** Of what was paused, that can be had again with this. */
    const letGo = (paused: Status['paused']) =>
      paused.filter(
        (each) =>
          !isIn([...status.paused, ...carried], each) &&
          isHad(each) &&
          !gone.has(`${each.id} ${each.revision}`),
      );
    const ended = letGo(out?.status?.paused ?? []);
    // The place's last word was of a key that was replaced, so what it lacks of that key's others may be a thief's doing.
    const inForce = [...status.paused, ...carried];
    const doubted = isOurs
      ? []
      : pausedIn({ paused: oncePerPause(said.flatMap(({ paused }) => paused)) }).filter(
          (each) =>
            !inForce.some((one) => isSame(one, each)) && !gone.has(`${each.id} ${each.revision}`),
        );
    return {
      ...published,
      taken,
      ended,
      doubted,
      mended,
      carried,
      former: !isOurs,
      isPutBack,
      amiss,
    };
  } finally {
    await leaveFolder(work);
  }
}
/**
 * With what the last status left in a damaged place took away and this one doesn't: publishing over a whole one sees to
 * that itself. What an approval says of a digest, for ever or by whose word not, stands.
 */
function withLeft(
  { withdrawn, unfit }: Pick<Status, 'withdrawn' | 'unfit'>,
  left: Status | null,
  approval: Approval,
): Pick<Status, 'withdrawn' | 'unfit'> {
  if (!left) return { withdrawn, unfit };
  const settled = new Set([
    ...[...withdrawn, ...policyOf(approval).withdrawn].map(({ sha256 }) => sha256),
    ...notWithdrawnIn(approval),
  ]);
  const known = (one: Status['unfit'][number]) =>
    unfit.some(({ id, revision }) => id === one.id && revision === one.revision);
  return {
    withdrawn: [...withdrawn, ...left.withdrawn.filter(({ sha256 }) => !settled.has(sha256))],
    unfit: [...unfit, ...left.unfit.filter((each) => !known(each))],
  };
}
/** Every digest that somebody could withdraw of what this feed has, or ever signed. */
async function hadIn(
  folder: FeedFolder,
  roles: ReadonlyMap<string, Uint8Array>,
): Promise<ReadonlySet<string>> {
  const revisions = await Promise.all(
    (await folder.revisions()).map((each) => make(folder, each).catch(() => null)),
  );
  const signed = [...roles.values()].flatMap(targetsOf).flatMap(([, { hashes, custom }]) => {
    const { manifest } = (custom?.klang ?? {}) as { readonly manifest?: string };
    return [hashes.sha256, ...(manifest ? [manifest] : [])];
  });
  return new Set([...signed, ...revisions.flatMap((made) => (made ? digestsOf(made) : []))]);
}
type Contents = Pick<ApprovedFeed, 'documents' | 'files'>;
type Targets = Record<
  string,
  { length: number; hashes: { sha256: string }; custom?: { klang?: unknown } }
>;
const targetsOf = (role: Uint8Array) =>
  Object.entries((bodyOf(role) as unknown as { targets?: Targets }).targets ?? {});

/** What a file is called where large ones lie apart; null: it lies with the feed. */
const nameApart = (path: string, sha256: string) => largeName(storedAt(path, sha256));
/** The large files that an approval signed, but for what was withdrawn: that may be taken away at once. */
function largeIn(
  roles: ReadonlyMap<string, Uint8Array>,
  withdrawn: readonly { readonly sha256: string }[],
): ReadonlyMap<string, string> {
  const gone = new Set(withdrawn.map(({ sha256 }) => sha256));
  return new Map(
    [...roles.values()].flatMap(targetsOf).flatMap(
      ([
        path,
        {
          hashes: { sha256 },
        },
      ]) => {
        const name = nameApart(path, sha256);
        return name === null || gone.has(sha256) ? [] : [[name, sha256] as const];
      },
    ),
  );
}
/** `must`: nothing may be amiss. */
async function amissIn(
  apart: FilesApart,
  large: ReadonlyMap<string, string>,
  { must }: { readonly must: boolean },
): Promise<string[]> {
  try {
    const amiss: string[] = [];
    for (const [name, sha256] of large)
      if (!(await apart.holds(name, sha256)))
        amiss.push(
          `${name} doesn’t lie with the large files, or is another file: “klang-feed upload” puts it there.`,
        );
    if (must && amiss.length) throw new Wrong(`Nothing was published. ${amiss.join(' ')}`);
    return amiss;
  } catch (error) {
    if (must) throw error;
    const why = error instanceof Error ? error.message : String(error);
    return [`Nobody can tell now whether its large files are there: ${why}`];
  }
}

/** Whether everything an approval signed lies in the store, each as long as it should be. `apart`: but for the large files. */
async function isWhole(
  store: FeedStore,
  roles: ReadonlyMap<string, Uint8Array>,
  apart: boolean,
): Promise<boolean> {
  const there = new Map<string, number>();
  for await (const { path, bytes } of store.list()) there.set(path, bytes);
  return [...roles.values()].flatMap(targetsOf).every(
    ([
      path,
      {
        length,
        hashes: { sha256 },
      },
    ]) =>
      (apart && nameApart(path, sha256) !== null) || there.get(storedAt(path, sha256)) === length,
  );
}

type Served = Made['served'] extends ReadonlyMap<string, infer Of> ? Of : never;
type Open = (of: Served) => Promise<ReadableStream<Uint8Array>>;
async function remade(
  folder: FeedFolder,
  approval: Approval,
  { apart, open }: { readonly apart: boolean; readonly open: Open },
): Promise<Contents> {
  const { composed, made } = await again(folder, approval);
  const files = made
    .flatMap((each) => filesOf(each, open))
    .filter(([path, { sha256 }]) => !apart || nameApart(path, sha256) === null);
  return { documents: composed.documents, files: new Map(files) };
}
function filesOf(made: Made, opened: Open) {
  const [first] = made.files;
  if (!first) return [];
  return made.files.map(({ path, sha256 }) => {
    const served = made.served.get(path);
    const bytes = made.media.get(path) ?? (path === first.path ? made.bytes : null);
    const open = served ? () => opened(served) : streamOf(bytes ?? new Uint8Array());
    return [path, { sha256, open }] as const;
  });
}
/** The documents of the approval that is out, from the store. Its plugins' files are there already. */
async function stored(
  source: FeedSource,
  approval: Approval,
  signal: AbortSignal,
): Promise<Contents> {
  const documents = new Map<string, Uint8Array>();
  for (const [path, { length, hashes }] of targetsOf(approval.roles.get('targets') as Uint8Array)) {
    const got = await source.get(storedAt(path, hashes.sha256), { most: length, signal });
    if (typeof got === 'string') throw new Wrong(`What is published lacks ${path}.`);
    documents.set(path, got.bytes);
  }
  return { documents, files: new Map() };
}

/** The folder a feed is served from. Everything in it is for everybody, so it is never the one it is made in. */
export async function servedFrom(path: string) {
  const is = await stat(path).catch(() => null);
  if (is && !is.isDirectory()) throw new Wrong(`${path} is a file, and a feed is a folder.`);
  if (await stat(join(path, 'feed/feed.json')).catch(() => null))
    throw new Wrong(`${path} is the folder a feed is made in. Serve another one.`);
  return folderPlace(path);
}
export const folderPlace = (path: string) => ({
  path,
  store: folderStore(path),
  source: folderSource(path),
});
