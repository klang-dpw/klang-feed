/** From a signed approval, its owner's decisions and validation's reports, to the feed that Macs read. */
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { type FeedSource, type FeedStore, folderSource, type Status } from '@klang-feed/feed';
import {
  type ApprovedFeed,
  bodyOf,
  Damaged,
  folderStore,
  type Published,
  type PublishedNow,
  publish,
  publishedIn,
  type Signer,
  statusLeftIn,
  storedAt,
} from '@klang-feed/feed/write';
import { again } from './approve.ts';
import { BY_VALIDATION } from './documents.ts';
import { type Approval, type FeedFolder, Wrong } from './folder.ts';
import { type Made, picturesOf } from './made.ts';
import { policyOf, signedSoFar } from './offer.ts';
import { begunBy, unknownIn } from './pauses.ts';
import type { Reports } from './validate/index.ts';
import { pausesOf } from './validate/report.ts';
import { reason, type Web } from './validate/web.ts';

const streamOf = (bytes: Uint8Array<ArrayBuffer>) => async () => new Blob([bytes]).stream();

/** What is out, as far as it still says: a place that is damaged may say less than was ever said there. */
interface Out {
  /** Null: nothing that a key which still counts has said. */
  readonly status: Status | null;
  /** All of it, where it is whole. */
  readonly whole: PublishedNow | null;
}
async function outAt(
  o: Pick<Parameters<typeof publishTo>[1], 'store' | 'source' | 'repair' | 'sure'>,
  of: { readonly roots: readonly Uint8Array[]; readonly signal: AbortSignal },
): Promise<Out | null> {
  try {
    const whole = await publishedIn(o.source, of);
    // What a key said that was replaced may be a thief's.
    return whole && { status: whole.former ? null : whole.status, whole };
  } catch (error) {
    if (!o.repair || !(error instanceof Damaged)) throw error;
  }
  const status = await statusLeftIn(o, of);
  if (!(await o.sure?.(status?.at ?? null))) throw new Wrong('Nothing was published.');
  return { status, whole: null };
}

/** What the status takes away: by the owner's word, and by what validation found. Only ever less is offered for it. */
export async function statusOf(
  folder: FeedFolder,
  approval: Approval,
  reports: Reports | null,
): Promise<Omit<Status, 'format' | 'at'>> {
  const { paused, withdrawn, unfit } = await folder.decisions();
  const { packages, withdrawn: approved } = policyOf(approval);
  const known = new Set(approved.map(({ sha256 }) => sha256));
  const found: Status['paused'] = [];
  for (const [id, { offered }] of Object.entries(packages))
    for (const { place: way, why, since } of pausesOf((await reports?.of(id, offered)) ?? null))
      if (!paused.some((each) => each.id === id && each.revision === offered && each.way === way))
        found.push({ id, revision: offered, way, reason: `${BY_VALIDATION}${why}`, since });
  return {
    paused: [...paused, ...found],
    withdrawn: withdrawn
      .filter(({ sha256 }) => !known.has(sha256))
      .map(({ sha256, say, at }) => ({ sha256, reason: say, since: at })),
    unfit,
  };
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
): Promise<Published & { readonly carried: Status['paused'] }> {
  const [roots, approvals] = await Promise.all([folder.roots(), folder.approvals()]);
  const approval = approvals.at(-1);
  if (!approval) throw new Wrong('Nobody has approved this feed yet: “klang-feed approve”.');
  const signal = o.signal ?? new AbortController().signal;
  const roles = signedSoFar(approvals);
  const out = await outAt(o, { roots, signal });
  const { packages } = policyOf(approval);
  const carried = (out?.status ? unknownIn(await folder.decisions(), out.status) : []).filter(
    ({ id, revision }) =>
      packages[id]?.offered === revision || packages[id]?.earlier.includes(revision),
  );
  const status = await statusOf(folder, approval, o.reports);
  const same =
    !o.repair &&
    !!out?.whole &&
    bodyOf(out.whole.roles.get('targets') as Uint8Array).version === approval.number &&
    (await isWhole(o.store, roles));
  const now = `${new Date(o.at ?? Date.now()).toISOString().slice(0, 19)}Z`;
  const work = await mkdtemp(join(tmpdir(), 'klang-feed-publish-'));
  try {
    const published = await publish({
      feed: {
        ...{ roots, roles },
        approvals: approvals.map((each) => each.roles.get('targets') as Uint8Array),
        // What is out was compared when it went out, and lies there whole: it is only renewed.
        ...(same
          ? await stored(o.source, approval, signal)
          : await remade(folder, approval, (each) => fileOf(folder, each, { web: o.web, work }))),
      },
      ...{ store: o.store, source: o.source, online: o.online, signal },
      status: {
        ...{ paused: [...status.paused, ...carried].map((each) => begunBy(each, now)) },
        ...withLeft(status, out && !out.whole ? out.status : null, approval),
      },
      anew: o.repair ?? false,
      ...(o.at === undefined ? {} : { at: o.at }),
    });
    return { ...published, carried };
  } finally {
    await rm(work, { recursive: true, force: true });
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
  const { 'x-klang': says } = bodyOf(approval.roles.get('targets') as Uint8Array);
  const { notWithdrawn = [] } = says as { readonly notWithdrawn?: readonly string[] };
  const settled = new Set([
    ...[...withdrawn, ...policyOf(approval).withdrawn].map(({ sha256 }) => sha256),
    ...notWithdrawn,
  ]);
  const known = (one: Status['unfit'][number]) =>
    unfit.some(({ id, revision }) => id === one.id && revision === one.revision);
  return {
    withdrawn: [...withdrawn, ...left.withdrawn.filter(({ sha256 }) => !settled.has(sha256))],
    unfit: [...unfit, ...left.unfit.filter((each) => !known(each))],
  };
}
type Contents = Pick<ApprovedFeed, 'documents' | 'files'>;
type Targets = Record<string, { length: number; hashes: { sha256: string } }>;
const targetsOf = (role: Uint8Array) =>
  Object.entries((bodyOf(role) as unknown as { targets?: Targets }).targets ?? {});

/** Whether everything an approval signed lies in the store, each as long as it should be. */
async function isWhole(store: FeedStore, roles: ReadonlyMap<string, Uint8Array>): Promise<boolean> {
  const there = new Map<string, number>();
  for await (const { path, bytes } of store.list()) there.set(path, bytes);
  return [...roles.values()]
    .flatMap(targetsOf)
    .every(([path, { length, hashes }]) => there.get(storedAt(path, hashes.sha256)) === length);
}

type Served = Made['served'] extends ReadonlyMap<string, infer Of> ? Of : never;
type Open = (of: Served) => Promise<ReadableStream<Uint8Array>>;
async function remade(folder: FeedFolder, approval: Approval, opened: Open): Promise<Contents> {
  const { composed, made } = await again(folder, approval);
  const files = made.flatMap((each) => filesOf(each, opened));
  return { documents: composed.documents, files: new Map(files) };
}
function filesOf(made: Made, opened: Open) {
  const [first] = made.files;
  if (!first) return [];
  const pictures = picturesOf(made);
  return made.files.map(({ path, sha256 }) => {
    const served = made.served.get(path);
    const bytes = pictures.get(path) ?? (path === first.path ? made.bytes : null);
    const open = served ? () => opened(served) : streamOf(bytes ?? new Uint8Array());
    return [path, { sha256, open }] as const;
  });
}
/** A file the feed serves: out of its folder, or from where it is. The store compares its digest. */
async function fileOf(
  folder: FeedFolder,
  { sha256, bytes, archive, from }: Served,
  { web, work }: { readonly web: Web | null; readonly work: string },
): Promise<ReadableStream<Uint8Array>> {
  const path = folder.fileAt(sha256, archive);
  if (await stat(path).catch(() => null))
    return Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
  if (!from || !web)
    throw new Wrong(`The feed is to serve ${sha256}.${archive}, and files/ hasn’t it.`);
  const into = join(work, sha256);
  // As validation asks: never on the publisher's own network, and no byte more than was approved.
  await web.digest(from, bytes, into).catch((error: unknown) => {
    throw new Wrong(`${from} can’t be had: ${reason(error)}`);
  });
  return Readable.toWeb(createReadStream(into)) as ReadableStream<Uint8Array>;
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
  store: folderStore(path),
  source: folderSource(path),
});
