/**
 * What a proposal touches, and whether whoever sends it may: judged by the paths alone, against the feed as it is without
 * it. What is in the files is asked elsewhere (gate.ts).
 */
import type { Publisher } from './documents.ts';
import type { Change } from './git.ts';

const NAME = '[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?';
/** Every file there may be of a package; a page beside its revisions. */
const OF_PACKAGE = new RegExp(
  `^publishers/(${NAME})/(${NAME})/(?:README\\.md|([1-9]\\d{0,9})/(?:manifest\\.json|hosted\\.json|media/[A-Za-z0-9][\\w-]*\\.webp))$`,
);
const OF_PUBLISHER = new RegExp(`^publishers/(${NAME})/publisher\\.json$`);
const SIGNED = /^feed\/(?:root|approvals)\//;
const LIST = 'publishers/README.md';
/** What anybody may propose besides: a document. All else decides who may do what, what runs, or what is offered. */
const DOCUMENT = /^(?:[A-Za-z0-9_-][\w.-]*\/)*[A-Za-z0-9_-][\w.-]*\.md$/;
/** Whether a path is a package's, or says who its publisher is. */
export const isPart = (path: string): boolean => OF_PACKAGE.test(path) || OF_PUBLISHER.test(path);

export interface Standing {
  /** Who that is on GitHub. */
  readonly author: string;
  /** Somebody who may change anything: whoever keeps the feed, and the bot that looks for new releases. */
  readonly keeps: boolean;
  /** The publishers, as the feed has them without the proposal; and as the proposal would have them. */
  readonly publishers: ReadonlyMap<string, Publisher>;
  readonly proposed: ReadonlyMap<string, Publisher>;
  /** The files of each package that the feed has, by its id. */
  readonly files: ReadonlyMap<string, readonly string[]>;
  /** The highest revision of each that was ever approved. */
  readonly approved: ReadonlyMap<string, number>;
}
export interface Judged {
  /** The package it is about; null: none, or more than there may be. */
  readonly id: string | null;
  /** Packages it takes out of the feed, whole. */
  readonly removed: readonly string[];
  /** It changes what decides who may do what, or what is offered. */
  readonly rules: boolean;
  /** Who has to say yes to it, besides the checks. */
  readonly needs: 'owner' | 'reviewer';
  /** Why it can't be taken as it is. */
  readonly refused: readonly string[];
}

export function judge(changes: readonly Change[], o: Standing): Judged {
  const refused: string[] = [];
  const ids = new Map<string, Change[]>();
  const publishers = new Set<string>();
  const rules: Change[] = [];
  const seen = new Set<string>();
  for (const change of changes) {
    const { path, mode, how } = change;
    if (
      how !== 'gone' &&
      mode !== '100644' &&
      !(mode === '100755' && !path.startsWith('publishers/'))
    )
      refused.push(`${path} is ${KINDS[mode] ?? 'no plain file'}`);
    // Two that a Mac takes for one.
    if (how !== 'gone' && seen.has(path.toLowerCase()))
      refused.push(`${path} is there twice, but for its letters`);
    if (how !== 'gone') seen.add(path.toLowerCase());
    const [, publisher, plugin, revision] = OF_PACKAGE.exec(path) ?? [];
    const [, who] = OF_PUBLISHER.exec(path) ?? [];
    if (publisher && plugin) {
      const id = `${publisher}/${plugin}`;
      ids.set(id, [...(ids.get(id) ?? []), change]);
      if (revision && Number(revision) <= (o.approved.get(id) ?? 0) && how !== 'gone')
        refused.push(
          `${id} ${revision} is approved, and never changes: “klang-feed new ${id}” makes the next one`,
        );
    } else if (who) publishers.add(who);
    else if (path.startsWith('publishers/') && path !== LIST)
      refused.push(`${path} is no part of a package`);
    else {
      rules.push(change);
      if (!o.keeps && path !== LIST && !DOCUMENT.test(path))
        refused.push(`${path} is changed by who keeps this feed alone`);
    }
    if (SIGNED.test(path) && how !== 'added')
      refused.push(`${path} was signed, and stays as it is`);
  }

  // What the feed's own tool writes at an approval, and nobody proposes.
  const pagesOnly = (its: readonly Change[]) =>
    its.every(({ path }) => path.endsWith('/README.md'));
  const isGone = (id: string) => {
    const gone = new Set(
      (ids.get(id) ?? []).flatMap(({ how, path }) => (how === 'gone' ? [path] : [])),
    );
    const had = o.files.get(id) ?? [];
    return (
      had.length > 0 && had.every((path) => gone.has(path)) && gone.size === ids.get(id)?.length
    );
  };
  const removed = [...ids.keys()].filter(isGone);
  const its = [...ids].filter(
    ([id, all]) => !removed.includes(id) && !(rules.length && pagesOnly(all)),
  );
  for (const [id, all] of its)
    for (const { path, how } of all) {
      const revision = Number(OF_PACKAGE.exec(path)?.[3] ?? 0);
      if (how === 'gone' && revision && revision <= (o.approved.get(id) ?? 0))
        refused.push(`${path} is of a revision that was approved, and stays`);
    }
  if (its.length > 1)
    refused.push(
      `one pull request is for one plugin, and this changes ${its.map(([id]) => id).join(', ')}`,
    );
  if (its.length && rules.length)
    refused.push(
      `it changes ${its.map(([id]) => id).join(', ')} and ${rules
        .map(({ path }) => path)
        .slice(0, 5)
        .join(', ')}: send the two apart`,
    );

  for (const name of new Set([
    ...publishers,
    ...[...its.map(([id]) => id), ...removed].map(ownerOf),
  ]))
    refused.push(...mayChange(name, publishers.has(name), o));
  const known = its.every(([id]) => o.publishers.has(ownerOf(id)));
  const wasOffered = removed.some((id) => o.approved.has(id));
  return {
    ...{
      id: its.length === 1 ? (its[0]?.[0] ?? null) : null,
      removed,
      rules: rules.length > 0,
      refused,
    },
    needs: rules.length || publishers.size || wasOffered || !known ? 'owner' : 'reviewer',
  };
}
const KINDS: Record<string, string> = {
  ...{ '120000': 'a link', '160000': 'another repository', '100755': 'a program' },
};
const ownerOf = (id: string) => id.split('/')[0] as string;

/** Whether a folder is the author's to change: by what the feed says of it now, and not by what they send. */
function mayChange(
  name: string,
  itself: boolean,
  { author, keeps, publishers, proposed }: Standing,
): string[] {
  if (keeps) return [];
  const has = (of: Publisher) =>
    of.accounts.some((each) => each.toLowerCase() === author.toLowerCase());
  const was = publishers.get(name);
  if (was) {
    if (has(was) || (was.curates && !itself)) return [];
    return [
      itself
        ? `publishers/${name}/publisher.json is changed by its own accounts alone, and ${author} is none of them`
        : `publishers/${name} is changed by its own accounts alone (${was.accounts.join(', ') || 'none'}), and ${author} is none of them`,
    ];
  }
  const is = proposed.get(name);
  if (!is) return [`publishers/${name}/publisher.json is missing, which says who that is`];
  if (is.curates)
    return [
      `publishers/${name} would have other people’s plugins, which only this feed’s owner begins`,
    ];
  return has(is)
    ? []
    : [`publishers/${name}/publisher.json doesn’t name ${author} among its accounts`];
}
