/**
 * Publishing (klang-feed/1 §4): one owner, from an approval somebody signed to a feed a Mac reads. Nothing is made
 * visible before the whole of it was read as a reader reads it, over what is out already.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Policy, read, type Status } from '../documents.ts';
import { openFeed, type View } from '../feed.ts';
import { POLICY, packagePath, STATUS_PATH, sha256, storedAt } from '../form.ts';
import type { FeedSource, FeedStore, TrustStore } from '../interfaces.ts';
import type { Signer } from './keys.ts';
import { fileOf, type Roles, renew } from './online.ts';
import { Damaged, NotWritten } from './problem.ts';
import { lastWordIn, lyingIn, type PublishedNow, publishedIn, whoCounts } from './published.ts';
import { type Body, bodyOf, isBy, isSame } from './roles.ts';
import { readRoot } from './root.ts';

/** Every signed file an approval needs, and what it names. */
export interface ApprovedFeed {
  /** In order, from the first. */
  readonly roots: readonly Uint8Array[];
  /** The `targets` of every approval there was, with this one's: the next follows the one that is out. */
  readonly approvals: readonly Uint8Array[];
  /** `targets`, `plugins` and every bin, as signed. */
  readonly roles: Roles;
  /** What `targets` names, by path. */
  readonly documents: ReadonlyMap<string, Uint8Array>;
  /** The plugins' files to see to, by path: each is opened only where the store hasn't it. */
  readonly files: ReadonlyMap<
    string,
    { sha256: string; open(): Promise<ReadableStream<Uint8Array>> }
  >;
}
export interface PublishOptions {
  readonly feed: ApprovedFeed;
  readonly status: Omit<Status, 'format' | 'at'>;
  readonly online: Signer;
  readonly store: FeedStore;
  /** The same place, read: what is out now. */
  readonly source: FeedSource;
  /**
   * Every digest that a revision of this feed ever had. A replaced online key's withdrawal of any other is no word about
   * this feed: a thief could fill the status with them until no later one fits.
   */
  readonly had?: ReadonlySet<string>;
  /** Goes on where what lies there isn't as this feed published it, or a replaced key signed it, as if nothing did. */
  readonly anew?: boolean;
  readonly at?: number;
  readonly signal?: AbortSignal;
}
export interface Published {
  readonly approval: number;
  readonly expires: string;
  readonly offered: number;
  /** Withdrawn there, and neither by this approval nor by the status that was asked for: it goes on. */
  readonly kept: Status['withdrawn'];
}

export async function publish(o: PublishOptions): Promise<Published> {
  const signal = o.signal ?? new AbortController().signal;
  const at = o.at ?? Date.now();
  const { roots, roles, documents, files } = o.feed;
  const [first] = roots;
  const targets = roles.get('targets');
  const policyBytes = documents.get(POLICY);
  if (!first || !targets || !policyBytes) throw new NotWritten('There is no approval to publish.');
  signedBy(o.online, roots.at(-1) as Uint8Array, targets);

  const release = await o.store.hold(signal);
  try {
    await clear(o, roots, signal);
    const out = await publishedIn(o, { roots, signal }).catch((error: unknown) => {
      if (o.anew && error instanceof Damaged) return null;
      throw error;
    });
    const { status, kept } = out
      ? after(out, {
          ...{ targets, policy: read('policy', policyBytes), status: o.status },
          ...{ approvals: o.feed.approvals, anew: o.anew ?? false, had: o.had },
        })
      : { status: o.status, kept: [] };
    // Counted on from our own last word also where what is in use is damaged or a thief's: else the next one, by a clock
    // that is right again, would come before it, and be taken for the older.
    const last = await lastWordIn(o, { by: whoCounts(roots), signal });
    const before = out && !out.former ? out.roles : new Map(last ? [['status', last.role]] : []);
    const online = await renew({
      ...{ at, approved: roles, status, online: o.online },
      before,
    });
    const metadata = new Map([
      ...roots.map((root) => [`${bodyOf(root).version}.root.json`, root] as const),
      ...[...roles, ...online.roles].map(([role, file]) => [fileOf(role, file), file] as const),
    ]);
    // Targets first: metadata never names what isn't there.
    for (const [path, bytes] of [...documents, [STATUS_PATH, online.document] as const]) {
      const digest = sha256(bytes);
      const stored = storedAt(path, digest);
      if (!(await o.store.holds(stored, digest))) await o.store.put(stored, bytes, digest);
    }
    for (const [path, file] of files) {
      const stored = storedAt(path, file.sha256);
      if (!(await o.store.holds(stored, file.sha256)))
        await o.store.put(stored, await file.open(), file.sha256);
    }
    const { offered } = await readBack({
      ...{ root: first, source: over(o.source, metadata), at, signal },
      paths: [...files.keys()],
      withdrawn: status.withdrawn.map(({ sha256: digest }) => digest),
    });
    await o.store.commit(metadata);
    const { version: approval, expires } = bodyOf(targets);
    return { approval, expires, offered, kept };
  } finally {
    await release();
  }
}

/** The online key is the one that this root, and this approval, name: said before anything is made with it. */
function signedBy(online: Signer, root: Uint8Array, targets: Uint8Array): void {
  if (readRoot(root).keepers.online.id !== online.public.id)
    throw new NotWritten('That is not the online key this feed’s newest root names.');
  goesWith(root, targets);
}
/** Refuses an approval (its `targets`) that can't be published under this root, as a key it goes by was replaced. */
export function goesWith(root: Uint8Array, targets: Uint8Array): void {
  const { approval, online } = readRoot(root).keepers;
  if (!isBy(targets, approval))
    throw new NotWritten('The last approval is signed by the approval key before: approve again.');
  const { delegations } = bodyOf(targets) as unknown as {
    delegations: { roles: { name: string; keyids: string[] }[] };
  };
  if (!delegations.roles.find(({ name }) => name === 'status')?.keyids.includes(online.id))
    throw new NotWritten('The last approval still names the online key before: approve again.');
}

const oldCopy = (what: string) =>
  new NotWritten(
    `${what} is published, and this folder hasn’t it: it is an older copy, or another one. Bring it up to date before anything is approved here, or “klang-feed recover”.`,
  );
/**
 * Before anything goes there, also where what is out can't be read any more: nothing that this feed's keys signed later
 * than the folder knows of, and no root that a Mac would stumble over.
 */
async function clear(
  { feed, store, source, anew }: PublishOptions,
  roots: readonly Uint8Array[],
  signal: AbortSignal,
): Promise<void> {
  const there = await lyingIn({ store, source }, { roots, signal });
  const [root] = there.roots;
  if (root) throw oldCopy(`Root ${bodyOf(root).version}`);
  const known = feed.approvals.map(bodyOf);
  const later = there.approvals
    .map(bodyOf)
    .filter((each) => !known.some((one) => isSame(one, each)));
  const [newest] = later.sort((a, b) => b.version - a.version);
  if (newest) throw oldCopy(`Approval ${newest.version}`);
  if (there.strays.length && !anew)
    throw new Damaged(`What lies there is no root of this feed: ${there.strays.join(', ')}.`);
  for (const path of there.strays) await store.remove(path);
}

/** The status that may follow what is out, which forgets nothing that was withdrawn there (§4). */
function after(
  out: PublishedNow,
  next: Pick<PublishOptions, 'status'> & {
    readonly targets: Uint8Array;
    readonly policy: Policy;
    readonly approvals: ApprovedFeed['approvals'];
    readonly anew: boolean;
    readonly had: PublishOptions['had'];
  },
): { readonly status: PublishOptions['status']; readonly kept: Status['withdrawn'] } {
  const [was, now] = [out.roles.get('targets') as Uint8Array, next.targets].map(bodyOf) as [
    Body,
    Body,
  ];
  // Its number alone says nothing: a copy that never saw the one that is out can have counted as far, and would take
  // back what it never knew of.
  if (!next.approvals.some((each) => isSame(bodyOf(each), was)))
    throw oldCopy(`Approval ${was.version}`);
  if (now.version < was.version)
    throw new NotWritten(`Approval ${was.version} is published already, and is newer than this.`);
  const isNext = now.version > was.version;
  // The approval names the newest online key, so nobody ever published it with another.
  if (!isNext && out.former && !next.anew)
    throw new Damaged('What lies there was signed since, with an online key that was replaced.');
  const { status, policy } = next;
  // By every approval since the one that is out: one that never went out by itself was signed all the same.
  const notWithdrawn = next.approvals
    .map(bodyOf)
    .filter(({ version }) => version > was.version)
    .flatMap(
      (each) => (each['x-klang'] as { notWithdrawn?: readonly string[] }).notWithdrawn ?? [],
    );
  const missing = <T>(before: readonly T[], has: readonly T[], keyOf: (of: T) => string) => {
    const all = new Set(has.map(keyOf));
    return before.filter((each) => !all.has(keyOf(each)));
  };
  const said = new Set([
    ...[...status.withdrawn, ...policy.withdrawn].map(({ sha256: digest }) => digest),
    // What was withdrawn after a person had said so of it is said anew.
    ...notWithdrawn,
  ]);
  // What was withdrawn meanwhile goes on, whoever knew of it, until a person signs that it was wrong: it only takes away,
  // and refusing to publish would hold back every later word too.
  const kept = out.status.withdrawn.filter(({ sha256: digest }) => {
    const isNews = !said.has(digest) && (out.isOurs || !next.had || next.had.has(digest));
    said.add(digest);
    return isNews;
  });
  const unfit =
    isNext || !out.isOurs
      ? []
      : missing(out.status.unfit, status.unfit, ({ id, revision }) => `${id} ${revision}`);
  return {
    kept,
    status: {
      paused: status.paused,
      withdrawn: [...status.withdrawn, ...kept],
      unfit: [...status.unfit, ...unfit],
      // Said anew each time: a page that answers again is no longer named.
      ...(status.gone ? { gone: status.gone } : {}),
    },
  };
}
/** A feed as it will be: what is stored already, and the new metadata over it. */
const over = (source: FeedSource, metadata: ReadonlyMap<string, Uint8Array>): FeedSource => ({
  async get(path, o) {
    const bytes = metadata.get(path.replace(/^metadata\//, ''));
    return path.startsWith('metadata/') && bytes ? { bytes, etag: null } : source.get(path, o);
  },
  stream: (path, o) => source.stream(path, o),
});

/**
 * The feed read as a Mac that never saw it would, down to every package it offers and every file that is signed. Throws
 * at the first thing a Mac would refuse.
 */
export async function readBack(o: {
  readonly root: Uint8Array;
  readonly source: FeedSource;
  readonly at: number;
  readonly signal: AbortSignal;
  /** The paths of plugins' files that must be found. */
  readonly paths: readonly string[];
  /** What the status withdraws, by digest: left out, and rightly. */
  readonly withdrawn: readonly string[];
}): Promise<{ readonly offered: number }> {
  const feed = openFeed({
    ...{ root: o.root, source: o.source, trust: memoryTrust() },
    ...{ clock: () => o.at, floor: null, built: null },
  });
  const work = await mkdtemp(join(tmpdir(), 'klang-feed-back-'));
  try {
    return await feed.read(async (view) => {
      if (!view.status) throw view.statusFault;
      for (const path of o.paths)
        if (!(await view.lookup(path))) throw new Error(`${path} isn’t found in it.`);
      return { offered: await everything(view, o.withdrawn) };
    }, o.signal);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
/** Whether the catalog offers what the policy says it does, but for what was withdrawn since. */
async function everything(view: View, withdrawn: readonly string[]): Promise<number> {
  const offered = new Set((await view.offered()).map(({ manifest }) => manifest.id));
  const { packages } = await view.policy();
  for (const [id, { offered: revision }] of Object.entries(packages)) {
    if (offered.has(id)) continue;
    const info = await view.lookup(packagePath(id, revision));
    const { manifest } = (info?.custom.klang ?? {}) as { manifest?: string };
    if (![info?.sha256, manifest].some((digest) => digest && withdrawn.includes(digest)))
      throw new Error(`A Mac would leave out ${id} ${revision}.`);
  }
  return offered.size;
}

/** What one reading trusts, for as long as it runs. */
export function memoryTrust(): TrustStore {
  const kept = new Map<string, Awaited<ReturnType<TrustStore['load']>>>();
  return {
    load: async (feed) => kept.get(feed) ?? null,
    save: async (feed, trusted) => void kept.set(feed, trusted),
    hold: async () => async () => undefined,
  };
}
