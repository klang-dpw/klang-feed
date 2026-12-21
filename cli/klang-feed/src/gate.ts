/**
 * The gate of a feed that others send packages to: one proposal, held against the feed as it is without it, by the feed's
 * own tool. Everything the proposal is judged by (who may change what, what was approved, what the feed says of itself)
 * is read from the commit it starts from. What it sends is read out of git as data: nothing of it is checked out, and
 * nothing of it runs.
 */
import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { saysOtherwise } from './changes.ts';
import { check } from './check.ts';
import { checkout } from './commit.ts';
import type { Publisher } from './documents.ts';
import { type FeedFolder, Wrong } from './folder.ts';
import { bytesOf, type Change, changesIn, gitIn } from './git.ts';
import type { TestHost } from './host.ts';
import { type Made, make } from './made.ts';
import { approvedOf, policyOf } from './offer.ts';
import { isPart, type Judged, judge } from './proposal.ts';
import { howMuch } from './review.ts';
import { validate } from './validate/index.ts';
import { isWrong, TOOL, timeOf, toldOf } from './validate/report.ts';
import type { Web } from './validate/web.ts';
import type { Verdict } from './verdict.ts';

/** More files than a plugin and its publisher have, or a bigger one, is no proposal of one. */
const MOST = { files: 400, bytes: 2_000_000 };

export interface Proposal {
  /** Where it left the feed's own line, or any later commit of that. */
  readonly base: string;
  readonly head: string;
  /** Who sends it, on GitHub. */
  readonly author: string;
}
export async function gate(
  folder: FeedFolder,
  { base, head, author }: Proposal,
  o: {
    /** Null: nobody is asked, and only what the proposal itself tells is looked at. */
    readonly web: Web | null;
    readonly now: Date;
    readonly token?: string | undefined;
    /** Its files are opened too (level 4). */
    readonly open?: boolean | undefined;
    /** And run (level 5). */
    readonly host?: TestHost | undefined;
  },
): Promise<Verdict> {
  const changes = await changesIn(folder, base, head);
  const at = await checkout(folder, base);
  try {
    const said: Verdict = {
      ...{ format: 'klang-verdict/1', tool: TOOL, at: timeOf(o.now), base, head, author },
      ...{ id: null, revision: null, needs: 'owner', review: null, levels: [] },
      ...{ stops: [], warns: [], unasked: [], notes: [], changes: [] },
    };
    if (!changes.length) return { ...said, stops: ['it changes nothing'] };
    if (changes.length > MOST.files)
      return {
        ...said,
        stops: [`it changes ${changes.length} files, and may change ${MOST.files}`],
      };
    return await judged(folder, at.folder, changes, said, o).catch((error: unknown) => {
      // What it sends can't be taken for a feed's at all.
      if (!(error instanceof Wrong)) throw error;
      return { ...said, stops: [error.message.replaceAll(`${at.folder.path}/`, '')] };
    });
  } finally {
    await at.close();
  }
}

async function judged(
  folder: FeedFolder,
  /** The feed as it is without the proposal, for this alone: what is sent is laid over it. */
  feed: FeedFolder,
  changes: readonly Change[],
  said: Verdict,
  o: Parameters<typeof gate>[2],
): Promise<Verdict> {
  const [settings, approvals, before] = await Promise.all([
    feed.settings(),
    feed.approvals(),
    feed.revisions(),
  ]);
  const below = await gitIn(folder)('rev-parse', '--show-prefix');
  const its = changes.map((each) => ({
    ...each,
    path: each.path.startsWith(below) ? each.path.slice(below.length) : `../${each.path}`,
  }));
  const publishers = await publishersOf(feed);
  const last = approvals.at(-1);
  const offered = new Map(
    Object.entries(last ? policyOf(last).packages : {}).map(([id, one]) => [id, one.offered]),
  );
  const wasWrong = new Set((await check(feed, offered)).wrong.map(({ line }) => line));

  const standing = {
    ...{ author: said.author, publishers },
    keeps: settings.accounts.some((one) => one.toLowerCase() === said.author.toLowerCase()),
    files: await filesOf(feed),
    approved: new Map(
      [...new Set(before.map(({ id }) => id))]
        .map((id) => [id, approvedOf(approvals, id)] as const)
        .filter(([, revision]) => revision > 0),
    ),
  };
  const packages = its.filter(({ path }) => isPart(path));
  await lay(folder, feed, packages);
  const proposed = await publishersOf(feed);
  const { id, needs, refused, rules, removed }: Judged = judge(its, { ...standing, proposed });
  const stops = [...refused];
  // What the feed says of itself changes for itself alone: a package is never held against it.
  if (rules && !id && !refused.length)
    await lay(
      folder,
      feed,
      its.filter(({ path }) => /^(?:feed|publishers)\//.test(path)),
    );
  const notes = removed.map((one) => `${one} would leave the feed`);

  const warns: string[] = [];
  for (const { stops: stopping, line } of await wrongIn(feed, offered))
    if (!wasWrong.has(line)) (stopping ? stops : warns).push(line);
  const newest = (await feed.revisions()).filter((one) => one.id === id).at(-1);
  const made = newest && (await make(feed, newest).catch(() => null));
  if (!made) return { ...said, id, needs, stops, warns, notes };

  const was = await beforeOf(feed, made, before, offered);
  const { reports, failed } = await validate({
    ...{ folder: feed, offered, reports: null, web: o.web, now: o.now, token: o.token },
    ...{ open: o.open, host: o.host, only: [made] },
  });
  const [report] = reports;
  const all = report?.checks ?? [];
  const lines = (outcome: string) =>
    toldOf(
      all.filter(
        (one) =>
          one.outcome === outcome && (outcome === 'notes' || isWrong(one) || outcome === 'not-run'),
      ),
    );
  const publisher = proposed.get(made.id.split('/')[0] as string) ?? null;
  // The offline checks said some of it already, with the package's name before it.
  const known = new Set([...stops, ...warns]);
  const fresh = (some: readonly string[]) =>
    some.filter((line) => !known.has(`${made.id}: ${line}`));
  return {
    ...{ ...said, id: made.id, revision: made.revision, needs },
    review: howMuch(made, was, {
      publisher,
      keeps: standing.keeps,
      isNew: !publishers.has(made.id.split('/')[0] as string),
    }),
    levels: [...(report?.levels ?? [])],
    stops: [...stops, ...fresh(lines('stops'))],
    warns: [...warns, ...fresh(lines('warns'))],
    unasked: [...lines('not-run'), ...failed],
    notes: [...notes, ...lines('notes')],
    changes: was ? saysOtherwise(made, was) : [],
  };
}

const wrongIn = async (feed: FeedFolder, offered: ReadonlyMap<string, number>) => {
  try {
    return (await check(feed, offered)).wrong;
  } catch (error) {
    if (!(error instanceof Wrong)) throw error;
    return [{ stops: true, line: error.message.replaceAll(`${feed.path}/`, '') }];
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
/** What people have of it now, or the revision before: what this one is held against. */
async function beforeOf(
  feed: FeedFolder,
  { id, revision }: Made,
  before: readonly { readonly id: string; readonly revision: number }[],
  offered: ReadonlyMap<string, number>,
): Promise<Made | null> {
  const its = before.filter((one) => one.id === id && one.revision < revision);
  const was = its.find((one) => one.revision === offered.get(id)) ?? its.at(-1);
  if (!was) return null;
  return make(feed, { ...was, folder: feed.folderOf(id, was.revision) }).catch(() => null);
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
