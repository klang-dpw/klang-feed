/**
 * What a feed's folder offers: from its packages, its owner's decisions and the approvals before, to the plan of the
 * next approval. It reads no clock and no key, so the same folder gives the same plan, and an approval can be made again.
 */
import type { Policy } from '@klang-feed/feed';
import { type ApprovalPlan, bodyOf, type Keepers } from '@klang-feed/feed/write';
import type { Decisions, Settings } from './documents.ts';
import { type Approval, type FeedFolder, Wrong } from './folder.ts';
import { digestsOf, type Made, make } from './made.ts';

export interface Offer {
  /** Every revision in the feed, offered or still good. */
  readonly made: readonly Made[];
  /** Those of them that no approval has signed yet. */
  readonly unsigned: ReadonlySet<Made>;
  readonly policy: Policy;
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
const PACKAGE = /^packages\/(.+)\/(\d+)\.klang-package$/;
/** The highest revision of a package that was ever approved; 0: none was. */
export const approvedOf = (approvals: readonly Approval[], id: string): number =>
  [...everSigned(approvals).keys()].reduce((most, path) => {
    const [, of, revision] = PACKAGE.exec(path) ?? [];
    return of === id ? Math.max(most, Number(revision)) : most;
  }, 0);
/** The digest each package file was ever signed with, by its path. */
function everSigned(approvals: readonly Approval[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const { roles } of approvals)
    for (const [role, bytes] of roles) {
      if (!role.startsWith('bin-')) continue;
      const { targets } = bodyOf(bytes) as unknown as {
        targets: Record<string, { hashes: { sha256: string } }>;
      };
      for (const [path, { hashes }] of Object.entries(targets)) found.set(path, hashes.sha256);
    }
  return found;
}
export const policyOf = ({ policy }: Approval): Policy =>
  JSON.parse(new TextDecoder().decode(policy)) as Policy;

export async function offerOf(
  folder: FeedFolder,
  o: { readonly approvals: readonly Approval[]; readonly at: string },
): Promise<Offer> {
  const { withdrawn, floors, byItself }: Decisions = await folder.decisions();
  const last = o.approvals.at(-1);
  const before = last ? policyOf(last) : null;
  const known = everSigned(o.approvals);
  const highest = new Map<string, number>();
  for (const path of known.keys()) {
    const [, id, revision] = PACKAGE.exec(path) ?? [];
    if (id) highest.set(id, Math.max(highest.get(id) ?? 0, Number(revision)));
  }

  const gone = new Set(withdrawn.map(({ sha256 }) => sha256));
  for (const each of before?.withdrawn ?? [])
    if (!gone.has(each.sha256))
      throw new Wrong(`${each.sha256} was withdrawn for ever, and decisions.json lacks it now.`);
  const made: Made[] = [];
  const unsigned = new Set<Made>();
  for (const of of await folder.revisions()) {
    const one = await make(folder, of);
    const [file] = one.files;
    const was = file && known.get(file.path);
    const most = highest.get(of.id) ?? 0;
    if (was && was !== file.sha256)
      throw new Wrong(
        `${of.id} ${of.revision} was changed since it was approved: give it revision ${most + 1}.`,
      );
    if (!was && of.revision <= most)
      throw new Wrong(`${of.id} ${of.revision} is not above ${most}, which was approved.`);
    if (digestsOf(one).some((digest) => gone.has(digest))) continue;
    made.push(one);
    if (!was) unsigned.add(one);
  }

  const packages: Policy['packages'] = {};
  for (const [id, all] of Map.groupBy(made, (each) => each.id)) {
    const was = before?.packages[id];
    const floor = floors[id] ?? 1;
    if (was && floor < was.floor)
      throw new Wrong(`The floor of ${id} was ${was.floor}, and never goes down.`);
    const good = all.map((each) => each.revision).filter((revision) => revision >= floor);
    const offered = good.at(-1);
    if (!offered) continue;
    packages[id] = {
      ...{ offered, earlier: good.slice(0, -1), floor },
      since: was?.offered === offered ? was.since : o.at,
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
  return {
    unsigned,
    made: made.filter(({ id, revision }) => {
      const its = packages[id];
      return its && (its.offered === revision || its.earlier.includes(revision));
    }),
    policy: { format: 'klang-policy/1', packages, withdrawn },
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
  ...{ at: o.at, before: o.before, keepers: o.keepers, bits: o.settings.bits },
  ...{ policy: offer.policy, source: o.source, tool: o.tool, notWithdrawn: o.notWithdrawn },
  packages: offer.made
    .filter(({ id, revision }) => offer.policy.packages[id]?.offered === revision)
    .map(({ digest, manifest }) => ({ digest, manifest })),
  files: filesOf(offer.made),
});
/** Every file once: two revisions can have one picture. */
function filesOf(made: readonly Made[]): ApprovalPlan['files'] {
  const all = new Map(made.flatMap(({ files }) => files.map((file) => [file.path, file] as const)));
  return [...all.values()];
}
