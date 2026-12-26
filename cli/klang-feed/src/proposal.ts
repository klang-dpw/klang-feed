/**
 * What a proposal touches, and whether whoever sends it may: judged by the paths alone, against the feed as it is without
 * it. What is in the files is asked elsewhere (gate.ts).
 */
import type { Account, Publisher } from './documents.ts';
import type { Change } from './git.ts';

const NAME = '[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?';
/** Every file there may be of a package; beside its revisions its page, and what that is made of. */
const OF_PACKAGE = new RegExp(
  `^publishers/(${NAME})/(${NAME})/(?:README\\.md|page/(?:page\\.json|[a-z0-9][a-z0-9-]*\\.(?:webp|flac|wav|mid))|([1-9]\\d{0,9})/(?:manifest\\.json|hosted\\.json|examples\\.json|media/[A-Za-z0-9][\\w-]*\\.(?:webp|flac|mid)))$`,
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
  readonly author: Account;
  /** Somebody who may change anything: whoever keeps the feed, and the bot that looks for new releases. */
  readonly keeps: boolean;
  /** The publishers, as the feed has them without the proposal; and as the proposal would have them. */
  readonly publishers: ReadonlyMap<string, Publisher>;
  readonly proposed: ReadonlyMap<string, Publisher>;
  /** The files of each package that the feed has, by its id. */
  readonly files: ReadonlyMap<string, readonly string[]>;
  /** The highest revision of each that was ever approved, those that left the feed since among them. */
  readonly approved: ReadonlyMap<string, number>;
  /** Whether a revision isn't as it was approved now, so that it takes a change to be so again. */
  readonly isBroken: (id: string, revision: number) => boolean;
}
export interface Judged {
  /** The package it is about; null: none, or several, which only whoever keeps the feed sends. */
  readonly id: string | null;
  /** Everything it touches: packages, and publishers. */
  readonly ids: readonly string[];
  readonly publishers: readonly string[];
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
  for (const change of changes) {
    const { path, mode, how } = change;
    if (
      how !== 'gone' &&
      mode !== '100644' &&
      !(mode === '100755' && !path.startsWith('publishers/'))
    )
      refused.push(`${path} is ${KINDS[mode] ?? 'no plain file'}`);
    const [, publisher, plugin, revision] = OF_PACKAGE.exec(path) ?? [];
    const [, who] = OF_PUBLISHER.exec(path) ?? [];
    if (publisher && plugin) {
      const id = `${publisher}/${plugin}`;
      ids.set(id, [...(ids.get(id) ?? []), change]);
      const isSigned = revision && Number(revision) <= (o.approved.get(id) ?? 0);
      if (isSigned && how !== 'gone' && !o.isBroken(id, Number(revision)))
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

  // Pages say what else says: they come with their publisher's own change, and with what the tool's owner makes anew.
  const isPages = ([id, its]: readonly [string, readonly Change[]]) =>
    its.every(({ path, how }) => path.endsWith('/README.md') && how !== 'gone') &&
    (publishers.has(ownerOf(id)) || (o.keeps && rules.length > 0));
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
  const its = [...ids].filter((each) => !removed.includes(each[0]) && !isPages(each));
  const names = its.map(([id]) => id);
  for (const [id, all] of its)
    for (const { path, how } of all) {
      const revision = Number(OF_PACKAGE.exec(path)?.[3] ?? 0);
      if (how === 'gone' && revision && revision <= (o.approved.get(id) ?? 0))
        refused.push(`${path} is of a revision that was approved, and stays`);
    }
  if (names.length > 1 && !o.keeps)
    refused.push(`one pull request is for one plugin, and this changes ${names.join(', ')}`);
  if (names.length && rules.length)
    refused.push(
      `it changes ${names.join(', ')} and ${rules
        .map(({ path }) => path)
        .slice(0, 5)
        .join(', ')}: send the two apart`,
    );

  for (const name of new Set([...publishers, ...[...names, ...removed].map(ownerOf)]))
    refused.push(...mayChange(name, publishers.has(name), o));
  const wasOffered = removed.filter((id) => o.approved.has(id));
  // Whoever has it keeps it and hears of nothing newer, so nobody takes one out for no better one.
  for (const id of wasOffered)
    if (!o.keeps && !names.length && !isTheirs(o.publishers.get(ownerOf(id)), o.author))
      refused.push(`${id} is offered: only its maker or who keeps this feed takes it out`);
  const known = names.every((id) => o.publishers.has(ownerOf(id)));
  return {
    id: names.length === 1 ? (names[0] ?? null) : null,
    ...{ ids: [...ids.keys()], publishers: [...publishers], removed, rules: rules.length > 0 },
    refused,
    needs:
      rules.length || publishers.size || wasOffered.length || !known || names.length > 1
        ? 'owner'
        : 'reviewer',
  };
}
const KINDS: Record<string, string> = {
  ...{ '120000': 'a link', '160000': 'another repository', '100755': 'a program' },
};
const ownerOf = (id: string) => id.split('/')[0] as string;
export const isTheirs = (of: Pick<Publisher, 'accounts'> | undefined, author: Account): boolean =>
  of?.accounts.some(({ id }) => id === author.id) ?? false;

/** Whether a folder is the author's to change: by what the feed says of it now, and not by what they send. */
function mayChange(
  name: string,
  itself: boolean,
  { author, keeps, publishers, proposed, approved }: Standing,
): string[] {
  if (keeps) return [];
  const who = `${author.name}, whose number on GitHub is ${author.id},`;
  const was = publishers.get(name);
  if (was) {
    if (isTheirs(was, author) || (was.curates && !itself)) return [];
    return [
      itself
        ? `publishers/${name}/publisher.json is changed by its own accounts alone, and ${who} is none of them`
        : `publishers/${name} is changed by its own accounts alone (${was.accounts.map((one) => one.name).join(', ') || 'none'}), and ${who} is none of them`,
    ];
  }
  if ([...approved.keys()].some((id) => ownerOf(id) === name))
    return [`${name} was somebody’s here, whose plugins people have: the name isn’t given again`];
  const is = proposed.get(name);
  if (!is) return [`publishers/${name}/publisher.json is missing, which says who that is`];
  if (is.curates)
    return [
      `publishers/${name} would have other people’s plugins, which only this feed’s owner begins`,
    ];
  return isTheirs(is, author)
    ? []
    : [
        `publishers/${name}/publisher.json has to name whoever sends it among its accounts: { "name": "${author.name}", "id": ${author.id} }`,
      ];
}

/** What a Mac takes for a path that is there already, in the feed or in the proposal: spelled the same but for its case. */
export function spelledTwice(changes: readonly Change[], base: readonly string[]): string[] {
  const alike = (path: string) => path.normalize('NFC').toLowerCase();
  const gone = new Set(changes.flatMap(({ how, path }) => (how === 'gone' ? [path] : [])));
  const known = new Map<string, string>();
  const wrong = new Set<string>();
  const see = (path: string, isNew: boolean) => {
    const parts = path.split('/');
    for (let end = 1; end <= parts.length; end += 1) {
      const its = parts.slice(0, end).join('/');
      const other = known.get(alike(its));
      if (other === undefined) known.set(alike(its), its);
      else if (isNew && other !== its) wrong.add(`${its} is ${other} to a Mac: only one can be`);
    }
  };
  for (const path of base) if (!gone.has(path)) see(path, false);
  for (const { how, path } of changes) if (how === 'added') see(path, true);
  return [...wrong];
}
