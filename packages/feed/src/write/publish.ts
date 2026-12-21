/**
 * Publishing (klang-feed/1 §4): one owner, from an approval somebody signed to a feed a Mac reads. Nothing is made
 * visible before the whole of it was read as a reader reads it, over what is out already.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Policy, read, type Status } from '../documents.ts';
import { openFeed, type View } from '../feed.ts';
import { mostOfRole, POLICY, packagePath, STATUS_PATH, sha256, storedAt } from '../form.ts';
import type { FeedSource, FeedStore, TrustStore } from '../interfaces.ts';
import type { Signer } from './keys.ts';
import { fileOf, type Roles, renew } from './online.ts';
import { bodyOf } from './roles.ts';

/** Every signed file an approval needs, and what it names. */
export interface ApprovedFeed {
  /** In order, from the first. */
  readonly roots: readonly Uint8Array[];
  /** `targets`, `plugins` and every bin, as signed. */
  readonly roles: Roles;
  /** What `targets` names, by path. */
  readonly documents: ReadonlyMap<string, Uint8Array>;
  /** Every plugin's file its bins name, by path; opened only where the store hasn't it. */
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
  /** Withdrawals of the status that is out, which the person approving says were wrong (§4). */
  readonly notWithdrawn?: readonly string[];
  readonly at?: number;
  readonly signal?: AbortSignal;
}
export interface Published {
  readonly approval: number;
  readonly expires: string;
  readonly offered: number;
}

/** What is out now: null before the first time. */
export async function publishedRoles(
  source: FeedSource,
  signal: AbortSignal,
): Promise<{ readonly roles: Roles; readonly status: Status | null } | null> {
  const get = async (path: string, most: number) => {
    const got = await source.get(path, { most, signal });
    return typeof got === 'string' ? null : got.bytes;
  };
  const role = async (name: string, version?: number) => {
    const bytes = await get(
      `metadata/${version === undefined ? '' : `${version}.`}${name}.json`,
      mostOfRole(name),
    );
    if (!bytes) throw new Error(`What is published has no ${name}. Is this the feed’s folder?`);
    return bytes;
  };
  const timestamp = await get('metadata/timestamp.json', mostOfRole('timestamp'));
  if (!timestamp) return null;
  type Meta = { meta: Record<string, { version: number }> };
  const meta = (file: Uint8Array) => (bodyOf(file) as unknown as Meta).meta;
  const snapshot = await role('snapshot', meta(timestamp)['snapshot.json']?.version);
  const roles = new Map([
    ['timestamp', timestamp],
    ['snapshot', snapshot],
  ]);
  for (const name of ['targets', 'status'])
    roles.set(name, await role(name, meta(snapshot)[`${name}.json`]?.version));
  const { targets } = bodyOf(roles.get('status') as Uint8Array) as unknown as {
    targets: Record<string, { hashes: { sha256: string } }>;
  };
  const digest = targets[STATUS_PATH]?.hashes.sha256;
  const status = digest && (await get(storedAt(STATUS_PATH, digest), mostOfRole('status')));
  return { roles, status: status ? read('status', status) : null };
}

export async function publish(o: PublishOptions): Promise<Published> {
  const signal = o.signal ?? new AbortController().signal;
  const at = o.at ?? Date.now();
  const { roots, roles, documents, files } = o.feed;
  const [first] = roots;
  const targets = roles.get('targets');
  const policyBytes = documents.get(POLICY);
  if (!first || !targets || !policyBytes) throw new Error('There is no approval to publish.');
  const approval = bodyOf(targets).version;
  const policy = read('policy', policyBytes);

  const out = await publishedRoles(o.source, signal);
  if (out) refuse(out, { targets, policy, notWithdrawn: o.notWithdrawn ?? [] });

  const online = await renew({
    ...{ at, approved: roles, before: out?.roles ?? new Map(), status: o.status, online: o.online },
  });
  const metadata = new Map([
    ...roots.map((root) => [`${bodyOf(root).version}.root.json`, root] as const),
    ...[...roles, ...online.roles].map(([role, file]) => [fileOf(role, file), file] as const),
  ]);
  // Targets first: metadata never names what isn't there.
  for (const [path, bytes] of [...documents, [STATUS_PATH, online.document] as const])
    await o.store.put(storedAt(path, sha256(bytes)), bytes, sha256(bytes));
  const there = new Set<string>();
  for await (const { path } of o.store.list()) there.add(path);
  for (const [path, file] of files) {
    const stored = storedAt(path, file.sha256);
    if (!there.has(stored)) await o.store.put(stored, await file.open(), file.sha256);
  }
  const { offered } = await readBack({
    ...{ root: first, source: over(o.source, metadata), at, signal },
    paths: [...files.keys()],
    withdrawn: o.status.withdrawn.map(({ sha256: digest }) => digest),
  });
  await o.store.commit(metadata);
  return { approval, expires: bodyOf(targets).expires, offered };
}

/** What may not follow what is out (§4). */
function refuse(
  out: { readonly roles: Roles; readonly status: Status | null },
  next: { targets: Uint8Array; policy: Policy; notWithdrawn: readonly string[] },
): void {
  const was = out.roles.get('targets');
  const [before, now] = [was ? bodyOf(was).version : 0, bodyOf(next.targets).version];
  if (now < before)
    throw new Error(
      `Approval ${before} is published already: every Mac that saw it refuses ${now}.`,
    );
  // The approval that is out may still lack them: the status goes on saying so.
  if (now === before) return;
  const kept = new Set([
    ...next.policy.withdrawn.map(({ sha256: digest }) => digest),
    ...next.notWithdrawn,
  ]);
  const lost = out.status?.withdrawn.filter(({ sha256: digest }) => !kept.has(digest)) ?? [];
  if (lost.length)
    throw new Error(
      `The approval forgets what was withdrawn meanwhile: ${lost.map((each) => `${each.sha256} (${each.reason})`).join(', ')}.`,
    );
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
    clock: () => o.at,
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
