/**
 * Reading a feed (klang-feed/1 §5): one owner, from what a Mac trusts, through a refresh, to a view of what the feed
 * says now, and the one decision that matters, whether a revision may be installed. Everything is answered inside
 * `read`, which holds the feed's trust for as long as it runs and keeps what it learnt, also when it refuses.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  canonical,
  type KlangPackage,
  type OpenedPackage,
  PackageProblem,
  type ReadyMade,
  withPackage,
} from '@klang-feed/package';
import { type BinIndex, type Catalog, type Policy, read, type Status } from './documents.ts';
import { fetchInto } from './fetch.ts';
import {
  bodyDigest,
  catalogPath,
  checkApproval,
  feedId,
  filePath,
  ID,
  INDEX,
  mostOfTarget,
  POLICY,
  packagePath,
  pluginPath,
  STATUS_PATH,
  sha256,
  storedAt,
} from './form.ts';
import type { FeedId, FeedSource, Trusted, TrustStore } from './interfaces.ts';
import { FeedProblem } from './problem.ts';
import { Session, type TargetInfo } from './tuf.ts';

/** An approval a reader was built with: nothing older is ever believed (§5.2). */
export interface Floor {
  readonly version: number;
  /** The digest of its signed body. */
  readonly signed: string;
}
export interface FeedOptions {
  /** The feed's `1.root.json`: its SHA-256 is the feed's identity. */
  readonly root: Uint8Array;
  readonly source: FeedSource;
  readonly trust: TrustStore;
  readonly floor?: Floor | null;
  /** When this reader was built: an earlier clock is wrong (§5). */
  readonly built?: number;
  readonly clock?: () => number;
}

/** Where an install's files come from (§5.6). */
export const PLACES = ['maker', 'feed', 'package', 'source'] as const;
export type Place = (typeof PLACES)[number];
export interface Ask {
  readonly id: string;
  readonly revision: number;
  readonly place: Place;
  readonly processor: 'arm64' | 'x86_64';
  /** The revision installed from this feed; null: none. */
  readonly installed?: number | null;
  /** A person chose to go back to an older revision. */
  readonly goingBack?: boolean;
  /** Nobody asked for it: an update on its own. */
  readonly byItself?: boolean;
}
/** What may be installed: the package as it lies on this disk, the way, and every file it needs with where it is. */
export interface Allowed {
  readonly package: string;
  readonly digest: string;
  readonly manifest: KlangPackage;
  readonly way: KlangPackage['install'][number];
  readonly files: readonly (ReadyMade['files'][number] & { readonly at: string | null })[];
}
/** A package the feed offers, to show. */
export interface Offered {
  readonly digest: string;
  readonly manifest: Catalog['packages'][number]['manifest'];
  readonly paused: Status['paused'];
  readonly unfit: Status['unfit'];
}

/** What a feed says after one refresh. Good only inside the `read` that gave it. */
export interface View {
  readonly id: FeedId;
  /** The feed's own name for itself, for a person. */
  readonly name: string | null;
  /** The approval in use: its version and digest, as a floor names one. */
  readonly approval: Floor;
  /** Whether what validation found last is known; null: why it isn't. Nothing installs then. */
  readonly status: { readonly at: string } | null;
  /** Why its status can’t be used; null: it can. */
  readonly statusFault: unknown;
  offered(): Promise<readonly Offered[]>;
  policy(): Promise<Policy>;
  /** Whether the policy, or any status since this approval, withdraws one of these digests. */
  isWithdrawn(digests: readonly string[]): Promise<boolean>;
  /** What is signed of a plugin's file; null: nothing. */
  lookup(path: string): Promise<TargetInfo | null>;
  /** A plugin's file onto the disk, checked. */
  fetch(path: string, into: string): Promise<void>;
  /** Every step of §5.6. Throws a FeedProblem where it may not. The package is left in `folder`. */
  allow(ask: Ask, folder: string): Promise<Allowed>;
}

export interface Feed {
  readonly id: FeedId;
  /** Holds the feed's trust, refreshes, and gives `work` what the feed says now. */
  read<T>(work: (view: View) => Promise<T>, signal?: AbortSignal): Promise<T>;
}

type Remembered = Trusted['remembered'];
const nothing = (approval: number): Remembered => ({ approval, withdrawn: [], unfit: [] });

export function openFeed(o: FeedOptions): Feed {
  const id = feedId(o.root);
  const clock = o.clock ?? Date.now;
  return {
    id,
    async read(work, signal = new AbortController().signal) {
      const now = clock();
      if (now < (o.built ?? 0))
        throw new FeedProblem('clock', 'The clock is earlier than this was made. Check it.');
      const release = await o.trust.hold(id, signal);
      try {
        const before = await o.trust.load(id);
        const files = new Map(
          [...(before?.files ?? [])].map(([role, { bytes }]) => [role, bytes] as const),
        );
        if (!files.has('root')) files.set('root', o.root);
        const session = await Session.open(files, { source: o.source, now, signal });
        const memory = { remembered: before?.remembered ?? nothing(0) };
        try {
          return await work(await refreshed(session, memory, id, { ...o, clock }, signal));
        } finally {
          // As far as it held: what was believed once is what refuses an older one next time.
          const trusted = [...(await session.files())].map(
            ([role, bytes]) => [role, { role, bytes }] as const,
          );
          await o.trust.save(id, { files: new Map(trusted), remembered: memory.remembered });
          await session.close();
        }
      } finally {
        await release();
      }
    },
  };
}

/** The refresh of §5, and the view it gives. */
async function refreshed(
  session: Session,
  memory: { remembered: Remembered },
  id: FeedId,
  o: FeedOptions & { clock: () => number },
  signal: AbortSignal,
): Promise<View> {
  const approval = await session.refresh();
  const at = { version: approval.version as number, signed: bodyDigest(approval) };
  if (
    o.floor &&
    (at.version < o.floor.version ||
      (at.version === o.floor.version && at.signed !== o.floor.signed))
  )
    throw new FeedProblem('floor', 'It is older than what this was made with.');
  checkApproval(approval);
  const signs = Object.keys(approval.targets as object);
  for (const path of [catalogPath(1), POLICY, INDEX])
    if (!signs.includes(path)) throw new FeedProblem('missing', `Its approval signs no ${path}.`);

  /** A small target, whole and checked. */
  const small = async (info: TargetInfo): Promise<Uint8Array> => {
    const got = await o.source.get(storedAt(info.path, info.sha256), {
      ...{ most: mostOfTarget(info.path), signal },
    });
    if (typeof got === 'string') throw new FeedProblem('missing', `It has no ${info.path}.`);
    if (got.bytes.length !== info.length || sha256(got.bytes) !== info.sha256)
      throw new FeedProblem('digest', `${info.path} is not the file its signer names.`);
    return got.bytes;
  };
  const top = async (path: string) => {
    const info = await session.top(path);
    if (!info) throw new FeedProblem('missing', `Its approval signs no ${path}.`);
    return small(info);
  };
  const index: BinIndex = read('bins', await top(INDEX));
  session.bindTo(index);

  // Every refresh reads the status, so nothing it takes away passes by. What is wrong with it stops acts alone.
  if (memory.remembered.approval !== at.version) memory.remembered = nothing(at.version);
  const status = await (async () => {
    const info = await session.status(STATUS_PATH);
    if (!info) throw new FeedProblem('status', 'Its status says nothing.');
    const said = read('status', await small(info));
    const { withdrawn, unfit } = memory.remembered;
    const names = new Map(
      [...unfit, ...said.unfit].map((each) => [
        `${each.id} ${each.revision}`,
        { id: each.id, revision: each.revision },
      ]),
    );
    memory.remembered = {
      approval: at.version,
      withdrawn: [...new Set([...withdrawn, ...said.withdrawn.map((each) => each.sha256)])],
      unfit: [...names.values()],
    };
    return { said, fault: null };
  })().catch((fault: unknown) => ({ said: null, fault }));

  let policyRead: Promise<Policy> | null = null;
  const policy = () => {
    policyRead ??= top(POLICY).then((bytes) => read('policy', bytes));
    return policyRead;
  };
  const entryOf = async (plugin: string) => {
    const { packages } = await policy();
    return Object.hasOwn(packages, plugin) ? packages[plugin] : undefined;
  };
  /** Of the policy, and of every status since this approval (§5.6). */
  const isWithdrawn = async (digests: readonly string[]) => {
    const all = new Set([
      ...(await policy()).withdrawn.map((each) => each.sha256),
      ...memory.remembered.withdrawn,
    ]);
    return digests.some((digest) => all.has(digest));
  };
  const lookup = async (path: string): Promise<TargetInfo | null> => {
    const form = pluginPath(path);
    if (!form) return null;
    const info = await session.plugin(path, index);
    if (info && form.sha256 !== null && form.sha256 !== info.sha256)
      throw new FeedProblem('disagrees', `${path} is not named by its digest.`);
    return info;
  };
  const fetch = async (info: TargetInfo, into: string) => {
    const stream = await o.source.stream(storedAt(info.path, info.sha256), {
      ...{ most: info.length, signal },
    });
    if (stream === 'missing') throw new FeedProblem('missing', `It has no ${info.path}.`);
    await fetchInto(stream, into, { bytes: info.length, sha256: info.sha256 }, signal);
  };

  return {
    id,
    name: session.name,
    approval: at,
    status: status.said && { at: status.said.at },
    statusFault: status.fault,
    policy,
    isWithdrawn,
    lookup,
    async fetch(path, into) {
      const info = await lookup(path);
      if (!info) throw new FeedProblem('not-found', `It has no ${path}.`);
      await fetch(info, into);
    },
    async offered() {
      const parts = signs.filter((path) => /^catalog\/[1-9]\d*\.json$/.test(path));
      const all = await Promise.all(
        parts.map(async (path) => {
          const { part, packages } = read('catalog', await top(path));
          if (catalogPath(part) !== path)
            throw new FeedProblem('malformed', `Its ${path} calls itself part ${part}.`);
          return packages;
        }),
      );
      if (new Set(all.flat().map(({ manifest }) => manifest.id)).size !== all.flat().length)
        throw new FeedProblem('malformed', 'Its catalog holds a package twice.');
      const offered: Offered[] = [];
      for (const { digest, manifest } of all.flat()) {
        const entry = await entryOf(manifest.id);
        // They agree with each other, or the package is left out (§3.1).
        if (entry?.offered !== manifest.revision || digestOf(manifest) !== digest) continue;
        const info = await lookup(packagePath(manifest.id, manifest.revision));
        if (custom(info)?.manifest !== digest || manifest.revision < entry.floor) continue;
        if (await isWithdrawn([digest, info?.sha256 ?? ''])) continue;
        const its = (each: { id: string; revision: number }) =>
          each.id === manifest.id && each.revision === manifest.revision;
        offered.push({
          ...{ digest, manifest },
          paused: status.said?.paused.filter(its) ?? [],
          unfit: status.said?.unfit.filter(its) ?? [],
        });
      }
      return offered.sort((a, b) => (a.manifest.id < b.manifest.id ? -1 : 1));
    },

    /** The steps of §5.6 in their order. The refresh was the first. */
    async allow(ask, folder) {
      const { id: plugin, revision, place, processor } = ask;
      const what = `${plugin} ${revision}`;
      if (!status.said) throw status.fault;
      // An act can come long after its refresh.
      for (const role of ['timestamp', 'status']) session.stillGood(role, o.clock());
      if (ask.installed != null && revision < ask.installed && !ask.goingBack)
        throw new FeedProblem('older', `${plugin} ${ask.installed} is installed.`);
      const entry = ID.test(plugin) ? await entryOf(plugin) : undefined;
      if (entry && revision < entry.floor)
        throw new FeedProblem('below-floor', `${what} is no longer offered.`);
      if (revision !== entry?.offered && !entry?.earlier.includes(revision))
        throw new FeedProblem('not-offered', `This feed doesn’t offer ${what}.`);
      const path = packagePath(plugin, revision);
      const info = await lookup(path);
      if (!info) throw new FeedProblem('not-found', `This feed has no ${what}.`);
      const says = custom(info);
      if (says?.id !== plugin || says.revision !== revision)
        throw new FeedProblem('disagrees', `What is signed of ${path} names another package.`);
      await mkdir(folder, { recursive: true });
      const file = join(folder, `${info.sha256}.klang-package`);
      await fetch(info, file);
      const allowed = await withPackage(file, async (own) => {
        if (
          own.digest !== says.manifest ||
          own.manifest.id !== plugin ||
          own.manifest.revision !== revision
        )
          throw new FeedProblem('disagrees', `${what} names itself otherwise.`);
        // One harmful file withdraws the whole revision, whichever way would be used.
        if (await isWithdrawn([info.sha256, own.digest, ...own.named.digests]))
          throw new FeedProblem('withdrawn', `${what} was withdrawn.`);
        const from = await wayFrom(own, place, processor, async ({ sha256: digest, archive }) => {
          const at = filePath(plugin, digest, archive);
          return (await lookup(at)) && at;
        });
        if (!from) throw new FeedProblem('no-way', `${what} can’t be had from there.`);
        return { package: file, digest: own.digest, manifest: own.manifest, ...from };
      }).catch((error: unknown) => {
        if (!(error instanceof PackageProblem)) throw error;
        throw new FeedProblem('disagrees', `The package of ${what} doesn’t open.`, {
          cause: error,
        });
      });
      const its = (each: { id: string; revision: number }) =>
        each.id === plugin && each.revision === revision;
      const paused = status.said.paused.find((each) => its(each) && each.way === place);
      if (paused) throw new FeedProblem('paused', `${what} is paused: ${paused.reason}`);
      if (ask.byItself) {
        const { release, licence } = allowed.manifest;
        const fit = entry?.byItself.some(
          (each) =>
            each.revision === revision &&
            each.from.includes(ask.installed ?? 0) &&
            each.for.includes(processor),
        );
        if (
          !fit ||
          memory.remembered.unfit.some(its) ||
          release?.askFirst !== null ||
          licence.mustAccept ||
          place === 'source'
        )
          throw new FeedProblem('ask', `${what} installs only when a person says so.`);
      }
      return allowed;
    },
  };
}

/** The first way that has its files from `place`, for this processor (§5.6, step 8), and where each file is. */
async function wayFrom(
  own: OpenedPackage,
  place: Place,
  processor: Ask['processor'],
  hosted: (file: ReadyMade['files'][number]) => Promise<string | null>,
): Promise<Pick<Allowed, 'way' | 'files'> | null> {
  const carried = new Set(own.carried.map((each) => each.sha256));
  for (const way of own.manifest.install) {
    if (way.how === 'source') {
      if (place === 'source') return { way, files: [] };
      continue;
    }
    if (place === 'source') continue;
    const mine = way.files.filter((file) => file.for.includes(processor));
    const files = await Promise.all(
      mine.map(async (file) => {
        if (place === 'package') return carried.has(file.sha256) && { ...file, at: null };
        const at = place === 'maker' ? file.url : await hosted(file);
        return at !== null && { ...file, at };
      }),
    );
    const all = files.filter((file) => file !== false);
    if (all.length && all.length === files.length) return { way, files: all };
  }
  return null;
}

/** What a package's target says beside its digest (§3.2). */
const custom = (info: TargetInfo | null) =>
  info?.custom.klang as { id?: unknown; revision?: unknown; manifest?: unknown } | undefined;
/** The digest a manifest has in its package. One that has no such writing has none. */
function digestOf(manifest: unknown): string | null {
  try {
    return sha256(new TextEncoder().encode(canonical(manifest)));
  } catch {
    return null;
  }
}
