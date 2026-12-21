/**
 * An old copy of a feed's folder brought up to what is published: the roots, approvals and packages it lacks, and what
 * was taken away since. All of it is believed as far as the feed's own keys signed it, and nothing that lies in the
 * folder already is changed. For whoever lost the newer copy: what was never published is gone.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { type BinIndex, type FeedSource, fetchInto, PLACES, type Policy } from '@klang-feed/feed';
import {
  areRoots,
  bodyOf,
  filesSigned,
  type PluginFile,
  type PublishedNow,
  publishedIn,
  standsFor,
  storedAt,
} from '@klang-feed/feed/write';
import { outOfPackage } from './add.ts';
import type { Decisions } from './documents.ts';
import { type Approval, type FeedFolder, Wrong } from './folder.ts';
import { make, servable } from './made.ts';
import { policyOf, signedSoFar } from './offer.ts';
import { BY_VALIDATION } from './publish.ts';

const MOST = 16 * 1024 * 1024;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export interface Recovered {
  readonly roots: number;
  readonly approvals: readonly number[];
  readonly packages: readonly string[];
}
export async function recover(
  folder: FeedFolder,
  source: FeedSource,
  signal: AbortSignal = AbortSignal.timeout(60 * 60_000),
): Promise<Recovered> {
  const get = async (path: string): Promise<Uint8Array | null> => {
    const got = await source.get(path, { most: MOST, signal });
    return typeof got === 'string' ? null : got.bytes;
  };
  const had = (await folder.roots()).length;
  for (let next = had + 1; ; next += 1) {
    const root = await get(`metadata/${next}.root.json`);
    if (!root) break;
    if (!areRoots([...(await folder.roots()), root]))
      throw new Wrong(`Root ${next} that lies there is not this feed’s.`);
    await folder.addRoot(root);
  }
  const roots = await folder.roots();
  const out = await publishedIn(source, { roots, signal });
  if (!out) throw new Wrong('Nothing is published there.');
  const approvals = await approvalsSince(folder, get, out);
  for (const each of approvals) await folder.addApproval(each);

  const all = await folder.approvals();
  const last = all.at(-1) as Approval;
  await folder.decide((was) => withTaken(was, policyOf(last), out));
  const work = await mkdtemp(join(tmpdir(), 'klang-feed-recover-'));
  try {
    const packages = await packagesOf(folder, policyOf(last), {
      ...{ files: filesSigned(signedSoFar(all)), work },
      async take({ path, length, sha256 }) {
        const got = await source.stream(storedAt(path, sha256), { most: length, signal });
        if (got === 'missing') throw new Wrong(`What is published lacks ${path}.`);
        const into = join(work, `${sha256}${extname(path)}`);
        await fetchInto(got, into, { bytes: length, sha256 }, signal);
        return into;
      },
    });
    return {
      ...{ roots: roots.length - had, approvals: approvals.map(({ number }) => number) },
      packages,
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** The approvals after the folder's last, each with the roles that it signed. */
async function approvalsSince(
  folder: FeedFolder,
  get: (path: string) => Promise<Uint8Array | null>,
  out: PublishedNow,
): Promise<Approval[]> {
  const mine = await folder.approvals();
  const newest = bodyOf(out.roles.get('targets') as Uint8Array).version;
  const document = async (targets: Uint8Array, path: string) => {
    const named = bodyOf(targets).targets as Record<string, { hashes: { sha256: string } }>;
    return get(storedAt(path, named[path]?.hashes.sha256 ?? ''));
  };
  /** Which version of each role an approval stands on. */
  const rolesOf = async (targets: Uint8Array): Promise<Map<string, unknown> | null> => {
    const index = await document(targets, 'bins/index.json');
    if (!index) return null;
    const { plugins, bins } = JSON.parse(text(index)) as BinIndex;
    return new Map([['plugins', plugins], ...Object.entries(bins)]);
  };
  for (const { number, roles } of mine) {
    const there = await get(`metadata/${number}.targets.json`);
    if (
      there &&
      standsFor(bodyOf(there)).signed !==
        standsFor(bodyOf(roles.get('targets') as Uint8Array)).signed
    )
      throw new Wrong(
        `Approval ${number} that is published is another one than this folder’s. Take feed/approvals/${number} out of it, with every later one, and recover again.`,
      );
  }
  const found: Approval[] = [];
  let before = mine.at(-1)?.roles.get('targets') ?? null;
  for (let number = (mine.at(-1)?.number ?? 0) + 1; number <= newest; number += 1) {
    const targets = await get(`metadata/${number}.targets.json`);
    const policy = targets && (await document(targets, 'policy.json'));
    const now = targets && (await rolesOf(targets));
    if (!targets || !policy || !now) {
      // The feed moved since, and this one was never published here. Those after it stand on their own.
      if (mine.length || found.length)
        throw new Wrong(`What is published lacks approval ${number}, which the later ones follow.`);
      continue;
    }
    const was = before && (await rolesOf(before));
    const roles = new Map([['targets', targets]]);
    for (const [role, stands] of now) {
      if (JSON.stringify(was?.get(role)) === JSON.stringify(stands)) continue;
      const { version } = stands as { version: number };
      const bytes = await get(`metadata/${version}.${role}.json`);
      if (!bytes) throw new Wrong(`What is published lacks ${version}.${role}.json.`);
      roles.set(role, bytes);
    }
    found.push({ number, roles, policy });
    before = targets;
  }
  return found;
}

/** The folder's decisions, with what the last approval and the last status take away beside them. */
function withTaken(was: Decisions, policy: Policy, { status, former }: PublishedNow): Decisions {
  const gone = new Set(was.withdrawn.map(({ sha256 }) => sha256));
  const floors = Object.entries(policy.packages).filter(
    ([id, { floor }]) => floor > (was.floors[id] ?? 1),
  );
  // What a replaced key signed since is for a person to look at.
  const { paused, unfit } = former ? { paused: [], unfit: [] } : status;
  const has = (
    all: readonly { id: string; revision: number }[],
    one: { id: string; revision: number },
  ) => all.some(({ id, revision }) => id === one.id && revision === one.revision);
  const theirs = paused.flatMap(({ way, ...each }) => {
    const place = PLACES.find((one) => one === way);
    const known = has(was.paused, each) || has(was.resumed, each);
    // What validation found it finds again, or doesn't.
    return place && !known && !each.reason.startsWith(BY_VALIDATION)
      ? [{ ...each, way: place }]
      : [];
  });
  return {
    ...was,
    withdrawn: [...was.withdrawn, ...policy.withdrawn.filter(({ sha256 }) => !gone.has(sha256))],
    floors: { ...was.floors, ...Object.fromEntries(floors.map(([id, { floor }]) => [id, floor])) },
    paused: [...was.paused, ...theirs],
    unfit: [...was.unfit, ...unfit.filter((each) => !has(was.unfit, each))],
  };
}

/** The revisions the last approval offers and the folder lacks, out of their published packages. */
async function packagesOf(
  folder: FeedFolder,
  { packages }: Policy,
  o: {
    readonly files: readonly PluginFile[];
    readonly work: string;
    readonly take: (file: PluginFile) => Promise<string>;
  },
): Promise<string[]> {
  const mine = new Set((await folder.revisions()).map(({ id, revision }) => `${id} ${revision}`));
  const signed = new Map(o.files.map((file) => [file.path, file]));
  const found: string[] = [];
  for (const [id, { offered, earlier }] of Object.entries(packages))
    for (const revision of [...earlier, offered]) {
      if (mine.has(`${id} ${revision}`)) continue;
      const file = signed.get(`packages/${id}/${revision}.klang-package`);
      if (!file) throw new Wrong(`Nothing signed names ${id} ${revision}.`);
      const { manifest, pictures } = await outOfPackage(await o.take(file), o.work);
      const served = servable(manifest).flatMap(({ sha256, archive }) => {
        const its = signed.get(`files/${id}/${sha256}.${archive}`);
        return its ? [{ sha256, archive, its }] : [];
      });
      for (const { sha256, archive, its } of served)
        await folder.addFile(await o.take(its), sha256, archive);
      await folder.addRevision(id, revision, {
        ...{ manifest, pictures },
        hosted: served.map(({ sha256 }) => ({ sha256, from: null })),
        right: async (of) => void (await make(folder, of)),
      });
      found.push(`${id} ${revision}`);
    }
  return found;
}
