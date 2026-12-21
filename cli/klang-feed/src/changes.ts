/**
 * What a signature says yes to, against what was signed before: everything it signs, in lines a person reads. Nothing is
 * left out for being thought harmless; what changes whose code runs, or where, is marked.
 */
import type { Policy } from '@klang-feed/feed';
import {
  bodyOf,
  type Holders,
  isBy,
  type Keepers,
  type PluginFile,
  readRoot,
} from '@klang-feed/feed/write';
import type { KlangPackage } from '@klang-feed/package';
import { facts } from './facts.ts';
import type { Made } from './made.ts';
import { filesOf, type Offer } from './offer.ts';

const list = (values: readonly string[]) => [...new Set(values)].sort().join(', ') || 'none';
/** Whoever changes one of these changes what runs, whose it is, or what a project finds. */
const MARKED =
  /^(?:product\.(?:name|maker)|licence\.|links\.|install|updates|release\.askFirst|contents\.(?:plugins|data)|contents\.bundles.*(?:components|name|format)|provenance\.origin)/;
const factsOf = ({ format: _, id: _id, revision: _revision, ...says }: KlangPackage) => facts(says);

/** Everything a package's manifest says, or what it says otherwise than the one before. */
export function saysOtherwise(one: Made, before: Made | null): string[] {
  const lines: string[] = [];
  const says = factsOf(one.manifest);
  const said = before && factsOf(before.manifest);
  for (const [what, value] of says) {
    const last = said?.get(what);
    const mark = said && MARKED.test(what) ? '!' : ' ';
    if (!said) lines.push(`    ${what}: ${value}`);
    else if (last === undefined) lines.push(`  ${mark} ${what}: ${value} (new)`);
    else if (last !== value) lines.push(`  ${mark} ${what}: ${last}`, `        now: ${value}`);
  }
  for (const [what, value] of said ?? [])
    if (!says.has(what)) lines.push(`  ${MARKED.test(what) ? '!' : ' '} ${what}: ${value} (gone)`);
  for (const { sha256, bytes, from } of one.served.values())
    lines.push(
      `    served by this feed: ${sha256}, ${bytes} bytes, ${from ? `fetched from ${from}` : 'out of files/'}`,
    );
  return lines;
}

/** The approval before, and what the folder still has of the packages it offered. */
export interface Before {
  readonly policy: Policy;
  readonly made: readonly Made[];
  readonly targets: Uint8Array;
  /** Every file it signed of a plugin's. */
  readonly files: readonly PluginFile[];
}
export interface Changes {
  readonly lines: readonly string[];
  /** What nobody has signed before, or offers anew: what has to be validated for this signature. */
  readonly changed: readonly Made[];
  /** Of those, what nobody has signed before: only offered again, it was tried when it was first. */
  readonly first: ReadonlySet<Made>;
  /** What is let install by itself, otherwise than was signed before: a report has to show that it may. */
  readonly letting: readonly Made[];
}
export function changesOf(
  offer: Offer,
  last: Before | null,
  o: { readonly keepers: Keepers; readonly notWithdrawn: readonly string[] },
): Changes {
  const lines = last ? byOtherKeys(o.keepers, last.targets) : [];
  // One that another key signed is nothing this one's holder ever said yes to, nor need its holder have been honest.
  const before = last && isBy(last.targets, o.keepers.approval) ? last : null;
  if (last && !before)
    lines.push('! the approval before is signed by a key that was replaced, so all of it is shown');
  const changed: Made[] = [];
  const letting: Made[] = [];
  const was = before?.policy.packages ?? {};
  const ofId = Map.groupBy(offer.made, ({ id }) => id);
  for (const [id, now] of Object.entries(offer.policy.packages)) {
    const old = was[id];
    const its = ofId.get(id) ?? [];
    const out = before?.made.find((each) => each.id === id && each.revision === old?.offered);
    let previous = out ?? null;
    const lets = (all: typeof now.byItself = [], { revision }: Made) =>
      byItself(all.filter((each) => each.revision === revision));
    for (const one of its) {
      const [is, was] = [lets(now.byItself, one), lets(old?.byItself, one)];
      if (is !== was && is !== byItself([])) letting.push(one);
      const isOffered = one.revision === now.offered;
      const anew = isOffered && old?.offered !== now.offered;
      if (!anew && !offer.unsigned.has(one)) continue;
      changed.push(one);
      const place = isOffered ? '' : ', to be had beside the newest';
      lines.push(
        `${old ? 'changed' : 'new'}: ${id}, revision ${old && isOffered ? `${old.offered} → ` : ''}${one.revision}${place}`,
      );
      if (old && !out && !previous)
        lines.push('  ! the revision before isn’t in the folder any more, so all of it is shown');
      lines.push(...saysOtherwise(one, previous));
      previous = one;
    }
    for (const [what, a, b] of [
      ['still good', list((old?.earlier ?? []).map(String)), list(now.earlier.map(String))],
      ['floor', String(old?.floor ?? 1), String(now.floor)],
      ['installs by itself', byItself(old?.byItself), byItself(now.byItself)],
    ] as const)
      if (a !== b) lines.push(`  ${id}, ${what}: ${a} → ${b}`);
  }
  for (const id of Object.keys(was))
    if (!offer.policy.packages[id]) lines.push(`leaves the feed: ${id}`);
  const stays = new Set(filesOf(offer.made).map(({ path }) => path));
  for (const { path } of before?.files ?? [])
    if (!stays.has(path)) lines.push(`no more in the feed: ${path}`);
  type Gone = Policy['withdrawn'][number];
  const all = ({ sha256, id, revision, say, at }: Gone) =>
    JSON.stringify([sha256, id, revision, say, at]);
  const gone = new Set(before?.policy.withdrawn.map(all));
  for (const each of offer.policy.withdrawn)
    if (!gone.has(all(each)))
      lines.push(`withdrawn for ever: ${each.id ?? ''} ${each.sha256}: ${each.say}`);
  for (const digest of o.notWithdrawn)
    lines.push(`! not withdrawn any more, by your word: ${digest}`);
  const first = new Set(changed.filter((one) => offer.unsigned.has(one)));
  return { lines, changed, first, letting };
}
const byItself = (all: Policy['packages'][string]['byItself'] = []) =>
  list(
    all.map((each) => `${each.revision} over ${each.from.join(', ')} on ${each.for.join(', ')}`),
  );

const held = ({ keys, threshold }: Holders) =>
  `${threshold} of ${keys.map(({ id }) => id.slice(0, 16)).join(', ')}`;
/** Keys that count now and didn't when the approval before was signed: a new root names them. */
function byOtherKeys({ approval, online }: Keepers, targets: Uint8Array): string[] {
  const { delegations } = bodyOf(targets) as unknown as {
    delegations: { roles: { name: string; keyids: string[]; threshold: number }[] };
  };
  const was = (name: string) => {
    const role = delegations.roles.find((each) => each.name === name);
    return `${role?.threshold} of ${role?.keyids.map((id) => id.slice(0, 16)).join(', ')}`;
  };
  return [
    ['the approval key', was('plugins'), held(approval)],
    ['the online key', was('status'), held({ keys: [online], threshold: 1 })],
  ].flatMap(([what, a, b]) => (a === b ? [] : [`! ${what} is another: ${a} → ${b}`]));
}

/** What signing a root says yes to: who may sign what from then on. */
export function rootChanges(before: Uint8Array | null, next: Uint8Array): string[] {
  const says = (root: Uint8Array) => {
    const { name, keepers } = readRoot(root);
    return new Map([
      ['its name', name],
      ['the root’s keys', held(keepers.root)],
      ['the approval’s keys', held(keepers.approval)],
      ['the online key', keepers.online.id.slice(0, 16)],
      ['until', bodyOf(root).expires],
    ]);
  };
  const was = before && says(before);
  const { root, approval } = readRoot(next).keepers;
  const both = root.keys.filter(({ id }) => approval.keys.some((each) => each.id === id));
  return [
    ...[...says(next)].map(([what, now]) => {
      const old = was?.get(what);
      if (old === undefined || old === now) return `  ${what}: ${now}`;
      return `${what === 'until' ? ' ' : '!'} ${what}: ${old} → ${now}`;
    }),
    ...both.map(
      ({ id }) => `! ${id.slice(0, 16)} is a root’s key and an approval’s: who has it has the feed`,
    ),
  ];
}
