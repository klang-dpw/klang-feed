/**
 * The gate of a feed that others send packages to: one proposal, held against the feed as it is without it, by the feed's
 * own tool. Everything the proposal is judged by (who may change what, what was approved, what the feed says of itself)
 * is read from the commit it starts from. What it sends is read out of git as data: nothing of it is checked out, and
 * nothing of it runs.
 */
import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { goesWith, NotWritten } from '@klang-feed/feed/write';
import { PackageProblem } from '@klang-feed/package';
import { again, notWithdrawnIn, sourceIn } from './approve.ts';
import { saysOtherwise } from './changes.ts';
import { check } from './check.ts';
import { checkout, isBefore } from './commit.ts';
import type { Account, Publisher } from './documents.ts';
import { facts } from './facts.ts';
import { type Approval, digestOf, type FeedFolder, type Revision, Wrong } from './folder.ts';
import { bytesOf, type Change, changesIn, gitIn } from './git.ts';
import type { TestHost } from './host.ts';
import { type Made, make } from './made.ts';
import { approvedOf, beforeOf, policyOf } from './offer.ts';
import { isPart, isTheirs, type Judged, judge, spelledTwice } from './proposal.ts';
import { howMuch } from './review.ts';
import { levelOnMac } from './validate/checks.ts';
import { validate } from './validate/index.ts';
import { runsOn, triedOn } from './validate/macs.ts';
import { isWrong, type Report, TOOL, timeOf, toldOf } from './validate/report.ts';
import { reason, type Web } from './validate/web.ts';
import type { Validators } from './validators.ts';
import type { Verdict } from './verdict.ts';

/** More files than a plugin and its publisher have, or a bigger one, is no proposal of one. */
const MOST = { files: 400, bytes: 2_000_000 };

export interface Proposal {
  /** Any commit of the feed's own line that it could be merged into. */
  readonly base: string;
  readonly head: string;
  /** Who sends it, on GitHub. */
  readonly author: Account;
}
interface Options {
  /** Null: nobody is asked, and only what the proposal itself tells is looked at. */
  readonly web: Web | null;
  readonly now: Date;
  readonly token?: string | undefined;
  /** Its files are opened too (level 4). */
  readonly open?: boolean | undefined;
  /** And run (level 5). */
  readonly host?: TestHost | undefined;
  /** The makers' own validators, asked beside it. They put Audio Units among this Mac's own for as long as they look. */
  readonly validators?: Validators | undefined;
  /** Given the whole report of what it proposes, where it could be looked at. */
  readonly keep?: ((report: Report) => void) | undefined;
}
/**
 * Always answers, as nobody hears of a gate that broke: what it can't take is what stops it. On a Mac it says only what
 * takes a Mac: a proposal may be sent by several, and who may is for the gate alone to say, as it is now.
 */
export async function gate(
  folder: FeedFolder,
  { base, head, author }: Proposal,
  o: Options,
): Promise<Verdict> {
  const git = gitIn(folder);
  const from = await git('merge-base', base, head);
  const changes = await changesIn(folder, from, head);
  const said: Verdict = {
    ...{ format: 'klang-verdict/1', tool: TOOL, at: timeOf(o.now), base, head },
    ...{ proposes: digestOf(JSON.stringify(changes)), author: author.name },
    ...{
      id: null,
      revision: null,
      needs: 'owner',
      review: null,
      levels: [],
      runsOn: [],
      tried: [],
    },
    ...{ stops: [], warns: [], unasked: [], notes: [], changes: [] },
  };
  const onMac = Boolean(o.open || o.host);
  const stopped = (...stops: string[]) => ({ ...said, stops });
  if (!changes.length) return stopped('it changes nothing');
  if (changes.length > MOST.files)
    return stopped(`it changes ${changes.length} files, and may change ${MOST.files}`);
  const at = await checkout(folder, base);
  try {
    const all = (await git('ls-tree', '-r', '-z', '--name-only', '--full-tree', base)).split('\0');
    const stops = [
      ...spelledTwice(changes, all.filter(Boolean)),
      ...(await unsigned(folder, { from, head })),
    ];
    const begun = { ...said, stops: onMac ? [] : stops };
    return await judged(folder, at.folder, changes, begun, { ...o, author });
  } catch (error) {
    return stopped(wordsOf(error, at.folder));
  } finally {
    await at.close();
  }
}
/** Why the tool couldn't take what was sent for a feed's. */
const wordsOf = (error: unknown, feed: FeedFolder): string =>
  [Wrong, NotWritten, PackageProblem].some((kind) => error instanceof kind)
    ? (error as Error).message.replaceAll(`${feed.path}/`, '')
    : `the tool broke on it, which is ours to mend: ${reason(error)}`;
/** Commits that nobody signed off, as CONTRIBUTING asks: who sends something says that they may. */
async function unsigned(
  folder: FeedFolder,
  { from, head }: { readonly from: string; readonly head: string },
): Promise<string[]> {
  const format = '--format=%h %(trailers:key=Signed-off-by,valueonly,separator=%x2C)';
  const said = await gitIn(folder)('log', '--no-merges', format, `${from}..${head}`);
  const none = said.split('\n').filter((line) => /^[0-9a-f]+ ?$/.test(line));
  return none.length
    ? [`${none[0]?.trim()} isn’t signed off: “git commit --amend -s”, and push it with --force`]
    : [];
}

async function judged(
  folder: FeedFolder,
  /** The feed as it is without the proposal, for this alone: what is sent is laid over it. */
  feed: FeedFolder,
  changes: readonly Change[],
  before: Verdict,
  o: Options & { readonly author: Account },
): Promise<Verdict> {
  const { author } = o;
  const [settings, approvals, revisions, publishers] = await Promise.all([
    ...[feed.settings(), feed.approvals(), feed.revisions(), publishersOf(feed)],
  ] as const);
  const below = await gitIn(folder)('rev-parse', '--show-prefix');
  const its = changes.map((each) => ({
    ...each,
    path: each.path.startsWith(below) ? each.path.slice(below.length) : `../${each.path}`,
  }));
  const last = approvals.at(-1);
  const offered = new Map(
    Object.entries(last ? policyOf(last).packages : {}).map(([id, one]) => [id, one.offered]),
  );
  const everOffered = new Set(approvals.flatMap((each) => Object.keys(policyOf(each).packages)));
  const wasWrong = new Set((await check(feed, offered)).wrong.map(({ line }) => line));
  const standing = {
    ...{ author, publishers, keeps: isTheirs(settings, author), files: await filesOf(feed) },
    approved: new Map([...everOffered].map((id) => [id, approvedOf(approvals, id)] as const)),
    // Whether it is mended then, the checks say below.
    isBroken: (id: string, revision: number) =>
      [...wasWrong].some((line) => line.startsWith(`${id} ${revision} was changed since`)),
  };
  const left = new Map(
    await Promise.all(
      [...new Set(revisions.map(({ id }) => id))].map(
        async (id) => [id, await nativesOf(feed, revisions, id)] as const,
      ),
    ),
  );
  await lay(
    folder,
    feed,
    its.filter(({ path }) => isPart(path)),
  );
  const proposed = await publishersOf(feed);
  const found: Judged = judge(its, { ...standing, proposed });
  const { id, rules, refused } = found;
  const onMac = Boolean(o.open || o.host);
  const ofIt: Verdict = { ...before, id };
  const said: Verdict = {
    ...{ ...before, id, needs: found.needs, stops: [...before.stops, ...refused] },
    notes: found.removed.map((one) => `${one} would leave the feed`),
    warns:
      found.ids.length > 1 && standing.keeps ? ['of several, only the form was looked at'] : [],
    changes: found.publishers.flatMap((name) =>
      otherwise(name, publishers.get(name), proposed.get(name)),
    ),
  };
  for (const name of found.publishers) {
    const { domain } = proposed.get(name) ?? {};
    if (domain && domain.name !== publishers.get(name)?.domain?.name)
      said.warns.push(
        `publishers/${name} says that ${domain.name} is its own: has it shown that to anybody?`,
      );
  }
  try {
    return await looked();
  } catch (error) {
    const why = wordsOf(error, feed);
    if (onMac) return { ...ofIt, stops: [why] };
    // Where its paths say why already, what the tool then tripped over adds nothing.
    return refused.length ? said : { ...said, stops: [...said.stops, why] };
  }

  async function looked(): Promise<Verdict> {
    // What the feed says of itself changes for itself alone: a package is never held against it.
    if (rules && !id && !refused.length)
      await lay(
        folder,
        feed,
        its.filter(({ path }) => /^(?:feed|publishers)\//.test(path)),
      );
    if (rules && !refused.length) {
      const { stops, warns } = await publishable(feed, { base: before.base, last });
      said.stops.push(...stops);
      said.warns.push(...warns);
    }
    // What was wrong before is no fault of this, but where this is about the very same.
    const touched = [...found.ids, ...found.publishers.map((name) => `publishers/${name}`)];
    for (const { stops, line } of await wrongIn(feed, offered))
      if (!wasWrong.has(line) || touched.some((one) => line.includes(one)))
        (stops ? said.stops : said.warns).push(line);
    const newest = (await feed.revisions()).filter((one) => one.id === id).at(-1);
    if (!newest) return onMac ? ofIt : said;
    const made = await make(feed, newest);
    for (const gone of found.removed)
      if (standing.approved.has(gone) && !standing.keeps && !isTheirsBefore(gone))
        if (!left.get(gone)?.some((native) => nativesIn(made.manifest).includes(native)))
          said.stops.push(`${gone} is offered, and ${made.id} has none of its plug-ins`);

    const had = beforeOf(made, { revisions, approvals, offered });
    const was = had && (await make(feed, had).catch(() => null));
    const { reports, failed } = await validate({
      ...{ folder: feed, offered, reports: null, web: o.web, now: o.now, token: o.token },
      ...{ open: o.open, host: o.host, validators: o.validators, only: [made] },
    });
    const [report] = reports;
    if (report) o.keep?.(report);
    const lines = (outcome: string) =>
      toldOf(
        (report?.checks ?? []).filter(
          (one) =>
            // Whether anybody tried it, all the jobs say together (`tried`).
            one.check !== 'works.untried' &&
            (!onMac || levelOnMac(one.check) !== null) &&
            one.outcome === outcome &&
            (outcome === 'notes' || isWrong(one) || outcome === 'not-run'),
        ),
      );
    const looked = {
      ...{ revision: made.revision, levels: [...(report?.levels ?? [])] },
      ...{ runsOn: runsOn(made.manifest), tried: triedOn(report?.checks ?? []) },
    };
    if (onMac)
      return {
        ...{ ...ofIt, ...looked, stops: lines('stops'), warns: lines('warns') },
        ...{ unasked: [...lines('not-run'), ...failed], notes: lines('notes') },
      };
    // The offline checks said some of it already, with the package's name before it.
    const known = new Set([...said.stops, ...said.warns]);
    const fresh = (some: readonly string[]) =>
      some.filter((line) => !known.has(`${made.id}: ${line}`));
    const warns = [...said.warns, ...fresh(lines('warns'))];
    const name = made.id.split('/')[0] as string;
    return {
      ...{ ...said, id: made.id, ...looked },
      review: howMuch(made, was, {
        ...{ publisher: publishers.get(name) ?? null, isNew: !publishers.has(name) },
        ...{ keeps: standing.keeps, warned: warns.length > 0 },
      }),
      ...{ stops: [...said.stops, ...fresh(lines('stops'))], warns },
      unasked: [...lines('not-run'), ...failed],
      notes: [...said.notes, ...lines('notes')],
      changes: [...said.changes, ...(was ? saysOtherwise(made, was) : [])],
    };
  }
  function isTheirsBefore(gone: string): boolean {
    return isTheirs(publishers.get(gone.split('/')[0] as string), author);
  }
}
/**
 * Whether the feed goes on being published with this, pauses too: an approval that nobody can make again, or that its root
 * doesn't go with, stops all of it once it is merged.
 */
async function publishable(
  feed: FeedFolder,
  o: { readonly base: string; readonly last: Approval | undefined },
): Promise<{ readonly stops: string[]; readonly warns: string[] }> {
  const approval = (await feed.approvals()).at(-1);
  // Before the first one nothing is published, and there may be no keys yet either.
  if (!approval) return { stops: [], warns: [] };
  const root = (await feed.roots()).at(-1) as Uint8Array;
  const isNew = approval.number !== o.last?.number;
  try {
    goesWith(root, approval.roles.get('targets') as Uint8Array);
  } catch (error) {
    const why = wordsOf(error, feed);
    return isNew
      ? { stops: [`approval ${approval.number}: ${why}`], warns: [] }
      : {
          stops: [],
          warns: [`${why} Until that is merged too nothing is published, no pause either`],
        };
  }
  if (!isNew) return { stops: [], warns: [] };
  const source = sourceIn(approval);
  if (source && !(await isBefore(feed, source.commit, o.base)))
    return {
      stops: [
        `approval ${approval.number} was made from commit ${source.commit}, which isn’t merged: merge what it is made from first, pull, and approve then`,
      ],
      warns: [],
    };
  await again(feed, approval);
  const settled = new Set([
    ...policyOf(approval).withdrawn.map(({ sha256 }) => sha256),
    ...notWithdrawnIn(approval),
  ]);
  const later = (await feed.decisions()).withdrawn.filter(({ sha256 }) => !settled.has(sha256));
  return {
    stops: [],
    warns: later.map(
      ({ id, revision, sha256 }) =>
        `${id ? `${id} ${revision}` : sha256} was withdrawn after approval ${approval.number} was made: it stays so, and is for ever with the next one`,
    ),
  };
}
const nativesIn = ({ contents }: Made['manifest']) =>
  contents.bundles.flatMap(({ components }) => components.map(({ nativeId }) => nativeId));
async function nativesOf(
  feed: FeedFolder,
  all: readonly Revision[],
  id: string,
): Promise<readonly string[]> {
  const newest = all.filter((one) => one.id === id).at(-1);
  const made = newest && (await make(feed, newest).catch(() => null));
  return made ? nativesIn(made.manifest) : [];
}
/** What a publisher says of itself otherwise than before. */
function otherwise(name: string, was: Publisher | undefined, is: Publisher | undefined): string[] {
  const [says, said] = [facts(is ?? {}), facts(was ?? {})];
  return [...new Set([...said.keys(), ...says.keys()])]
    .filter((what) => says.get(what) !== said.get(what))
    .map((what) => {
      const [a, b] = [said.get(what) ?? 'nothing', says.get(what) ?? 'nothing'];
      return `  ! publisher ${name}, ${what}: ${was ? `${a} → ${b}` : b}`;
    });
}

const wrongIn = async (feed: FeedFolder, offered: ReadonlyMap<string, number>) => {
  try {
    return (await check(feed, offered)).wrong;
  } catch (error) {
    return [{ stops: true, line: wordsOf(error, feed) }];
  }
};
async function publishersOf(feed: FeedFolder): Promise<Map<string, Publisher>> {
  const names = new Set((await feed.revisions()).map(({ id }) => id.split('/')[0] as string));
  for (const name of await feed.publishers()) names.add(name);
  const all = await Promise.all(
    // One that isn't as it should be says nothing here, and is told of by the checks.
    [...names].map(async (name) => [name, await feed.publisher(name).catch(() => null)] as const),
  );
  return new Map(all.flatMap(([name, who]) => (who ? [[name, who] as const] : [])));
}
/** Every file the feed has of each package. */
async function filesOf(feed: FeedFolder): Promise<Map<string, string[]>> {
  const files = (await gitIn(feed)('ls-files', '-z', '--', 'publishers'))
    .split('\0')
    .filter(Boolean);
  return Map.groupBy(files.filter(isPart), (path) => path.split('/').slice(1, 3).join('/'));
}

/** Writes what a proposal has of these files over the feed's own. Their paths are known to be a feed's. */
async function lay(
  folder: FeedFolder,
  feed: FeedFolder,
  changes: readonly Change[],
): Promise<void> {
  for (const { path, how, mode, blob } of changes) {
    const at = join(feed.path, path);
    if (relative(feed.path, at) !== path) throw new Wrong(`${path} is no path of a feed’s.`);
    if (how === 'gone' || blob === null) {
      await rm(at, { force: true });
      // Git has no empty folders.
      for (let up = dirname(at); up !== feed.path; up = dirname(up))
        if (
          !(await rmdir(up).then(
            () => true,
            () => false,
          ))
        )
          break;
    } else if (mode === '100644') {
      const bytes = await bytesOf(folder, blob, MOST.bytes).catch((error: unknown) => {
        throw error instanceof Wrong ? new Wrong(`${path}: ${error.message}`) : error;
      });
      await rm(at, { force: true });
      await mkdir(dirname(at), { recursive: true });
      await writeFile(at, bytes);
    }
  }
}
