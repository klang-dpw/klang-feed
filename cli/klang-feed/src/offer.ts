/**
 * What a feed's folder offers: from its packages, its owner's decisions and the approvals before, to the plan of the
 * next approval. It reads no clock and no key, so the same folder gives the same plan, and an approval can be made again.
 */
import type { Policy } from '@klang-feed/feed';
import {
  type ApprovalPlan,
  bodyOf,
  filesSigned,
  type Holders,
  highestOf,
  isBy,
  type Keepers,
  mustFollow,
  type PluginFile,
  type SignedBefore,
} from '@klang-feed/feed/write';
import type { Decisions, Settings } from './documents.ts';
import { type Approval, type FeedFolder, Wrong } from './folder.ts';
import { digestsOf, type Made, make } from './made.ts';

export interface Offer {
  /** Every revision in the feed, offered or still good. */
  readonly made: readonly Made[];
  /** Those of them with anything that nobody who holds the approval now has signed yet. */
  readonly unsigned: ReadonlySet<Made>;
  readonly policy: Policy;
  /** What the approvals before said, which the next may not take back. */
  readonly followed: SignedBefore;
}
/** The newest of each role that was ever signed, by name. */
export function signedSoFar(approvals: readonly Approval[]): Map<string, Uint8Array> {
  const newest = new Map<string, Uint8Array>();
  for (const { roles } of approvals)
    for (const [role, bytes] of roles) {
      const was = newest.get(role);
      if (!was || bodyOf(was).version < bodyOf(bytes).version) newest.set(role, bytes);
    }
  return newest;
}
/** The highest revision of a package that was ever approved; 0: none was. */
export const approvedOf = (approvals: readonly Approval[], id: string): number =>
  highestOf(everSigned(approvals), id);
/**
 * Which revision a package's next one is. Where others send packages one waits at a time, so what nobody approved yet is
 * replaced; in a feed of one's own nothing is.
 */
export async function nextOf(folder: FeedFolder, id: string): Promise<number> {
  const { open } = await folder.settings();
  if (open) return approvedOf(await folder.approvals(), id) + 1;
  return ((await folder.revisions()).filter((each) => each.id === id).at(-1)?.revision ?? 0) + 1;
}
/** The digest each file of a plugin was ever signed with, by its path. */
export const everSigned = (approvals: readonly Approval[]): Map<string, string> =>
  new Map(
    approvals.flatMap(({ roles }) =>
      filesSigned(roles).map(({ path, sha256 }) => [path, sha256] as const),
    ),
  );
export const policyOf = ({ policy }: Approval): Policy =>
  JSON.parse(new TextDecoder().decode(policy)) as Policy;
/**
 * What an update to a revision would take the place of: what people have, or had last. One that was never offered nobody
 * has, whatever lies in the folder; only in a feed that approved nothing yet it is the one before.
 */
export function beforeOf<T extends { readonly id: string; readonly revision: number }>(
  { id, revision }: { readonly id: string; readonly revision: number },
  of: {
    readonly revisions: readonly T[];
    readonly approvals: readonly Approval[];
    readonly offered: ReadonlyMap<string, number>;
  },
): T | null {
  const earlier = of.revisions.filter((each) => each.id === id && each.revision < revision);
  const had = [
    of.offered.get(id),
    ...of.approvals.map((one) => policyOf(one).packages[id]?.offered).reverse(),
  ].find((each) => each !== undefined && each < revision);
  if (had !== undefined) return earlier.find((each) => each.revision === had) ?? null;
  return of.approvals.length ? null : (earlier.at(-1) ?? null);
}

export async function offerOf(
  folder: FeedFolder,
  o: {
    readonly approvals: readonly Approval[];
    readonly at: string;
    /** Who holds the approval now: what others signed before them, they never saw. */
    readonly holders: Holders;
  },
): Promise<Offer> {
  const { withdrawn, floors, byItself }: Decisions = await folder.decisions();
  const policies = o.approvals.map(policyOf);
  const before = policies.at(-1) ?? null;
  const known = everSigned(o.approvals);
  const seen = everSigned(
    o.approvals.map((each) => ({
      ...each,
      roles: new Map([...each.roles].filter(([, bytes]) => isBy(bytes, o.holders))),
    })),
  );
  const gone = new Set(withdrawn.map(({ sha256 }) => sha256));
  const made: Made[] = [];
  const files: PluginFile[] = [];
  const unsigned = new Set<Made>();
  for (const of of await folder.revisions()) {
    const one = await make(folder, of);
    files.push(...one.files);
    if (digestsOf(one).some((digest) => gone.has(digest))) continue;
    made.push(one);
    if (one.files.some(({ path, sha256 }) => seen.get(path) !== sha256)) unsigned.add(one);
  }

  const packages: Policy['packages'] = {};
  for (const [id, all] of Map.groupBy(made, (each) => each.id)) {
    const was = before?.packages[id];
    const floor = floors[id] ?? 1;
    const good = all.map((each) => each.revision).filter((revision) => revision >= floor);
    const offered = good.at(-1);
    if (!offered) continue;
    packages[id] = {
      ...{ offered, earlier: good.slice(0, -1), floor },
      since: was?.offered === offered ? was.since : o.at,
      first: policies.find((each) => each.packages[id])?.packages[id]?.since ?? o.at,
      byItself: byItself
        .filter((each) => each.id === id && good.includes(each.revision))
        .map(({ revision, from, for: processors }) => ({
          ...{ revision, from: [...from].sort((a, b) => a - b), for: [...processors].sort() },
        })),
    };
  }
  // One that leaves the feed takes its floor with it, unless the folder goes on saying it.
  for (const [id, was] of Object.entries(before?.packages ?? {}))
    if (!packages[id] && was.floor > 1 && floors[id] === undefined)
      throw new Wrong(`${id} leaves the feed: keep its floor, ${was.floor}, in decisions.json.`);
  const policy: Policy = { format: 'klang-policy/1', packages, withdrawn };
  // Also of what isn't offered any more: a revision is one package for ever.
  const followed = { files: known, policy: before };
  mustFollow(followed, { files, policy });
  return {
    ...{ unsigned, policy, followed },
    made: made.filter(({ id, revision }) => {
      const its = packages[id];
      return its && (its.offered === revision || its.earlier.includes(revision));
    }),
  };
}

export const planOf = (
  offer: Offer,
  o: {
    readonly at: number;
    readonly before: ReadonlyMap<string, Uint8Array>;
    readonly keepers: Keepers;
    readonly settings: Settings;
    readonly source: ApprovalPlan['source'];
    readonly tool: ApprovalPlan['tool'];
    readonly notWithdrawn: readonly string[];
  },
): ApprovalPlan => ({
  ...{
    at: o.at,
    before: o.before,
    followed: offer.followed,
    keepers: o.keepers,
    bits: o.settings.bits,
  },
  ...{ policy: offer.policy, source: o.source, tool: o.tool, notWithdrawn: o.notWithdrawn },
  packages: offer.made
    .filter(({ id, revision }) => offer.policy.packages[id]?.offered === revision)
    .map(({ digest, manifest }) => ({ digest, manifest })),
  files: filesOf(offer.made),
});
/** Every file once: two revisions can have one picture. */
export function filesOf(made: readonly Made[]): ApprovalPlan['files'] {
  const all = new Map(made.flatMap(({ files }) => files.map((file) => [file.path, file] as const)));
  return [...all.values()];
}
