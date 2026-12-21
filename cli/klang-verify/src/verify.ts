/**
 * Whether the plugins an installer placed on this Mac are the ones a feed offers and their makers made
 * (klang-receipt/4 §4). It reads: the receipts, the plug-ins, the feed, and the makers' files. It changes nothing.
 */
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type FeedSource,
  feedId,
  fetchInto,
  filePath,
  openFeed,
  packagePath,
  type View,
} from '@klang-feed/feed';
import { memoryTrust } from '@klang-feed/feed/write';
import type { PackageFile } from '@klang-feed/package';
import {
  checkFeed,
  checkItems,
  checkMade,
  type InFeed,
  type Places,
  type Receipt,
  readReceipt,
} from '@klang-feed/verify';

/** One plugin's answer: what was looked at, and what is wrong. */
export interface Verdict {
  readonly name: string;
  readonly version: string;
  readonly from: string;
  /** Everything that isn't as it should be. */
  readonly wrong: readonly string[];
  /** What couldn't be checked, and why. */
  readonly unchecked: readonly string[];
  readonly inFeed: InFeed['state'] | null;
}

/** The receipts in a folder. One that can't be read is a finding, never passed over. */
export async function receiptsIn(
  folder: string,
): Promise<
  readonly { readonly file: string; readonly receipt: Receipt | null; readonly why?: string }[]
> {
  const names = (await readdir(folder)).filter((name) => name.endsWith('.json')).sort();
  return Promise.all(
    names.map(async (file) => {
      try {
        return { file, receipt: readReceipt(await readFile(join(folder, file), 'utf8')) };
      } catch (error) {
        return { file, receipt: null, why: words(error) };
      }
    }),
  );
}

/** The feed at an address, by the identity its own first root gives it: a receipt names that, never an address. */
export async function feedAt(source: FeedSource): Promise<{ id: string; root: Uint8Array }> {
  const signal = AbortSignal.timeout(60_000);
  const got = await source.get('metadata/1.root.json', { most: 512 * 1024, signal });
  if (typeof got === 'string') throw new Error('There is no feed there.');
  return { id: feedId(got.bytes), root: got.bytes };
}

export async function verify(o: {
  readonly receipts: readonly Receipt[];
  readonly places: Places;
  readonly feeds: ReadonlyMap<string, { readonly root: Uint8Array; readonly source: FeedSource }>;
  /** Also takes every plugin out of its maker's own files again and compares. */
  readonly made: boolean;
  readonly clock?: () => number;
  readonly signal?: AbortSignal;
}): Promise<Verdict[]> {
  const signal = o.signal ?? new AbortController().signal;
  const verdicts: Verdict[] = [];
  const byFeed = Map.groupBy(o.receipts, ({ from }) => from.feed);
  for (const [id, receipts] of byFeed) {
    const at = id === null ? undefined : o.feeds.get(id);
    const all = async (view: View | null, why: string | null) => {
      for (const receipt of receipts)
        verdicts.push(await one(receipt, view, why, { ...o, signal }));
    };
    if (!at) {
      await all(
        null,
        id === null
          ? 'It came from a file, and from no feed.'
          : `Its feed, ${id}, isn’t one you named.`,
      );
      continue;
    }
    const feed = openFeed({
      ...{ root: at.root, source: at.source, trust: memoryTrust() },
      ...(o.clock ? { clock: o.clock } : {}),
    });
    await feed
      .read((view) => all(view, null), signal)
      .catch(async (error: unknown) => {
        if (signal.aborted) throw error;
        await all(null, `Its feed can’t be read: ${words(error)}`);
      });
  }
  return verdicts.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

async function one(
  receipt: Receipt,
  view: View | null,
  why: string | null,
  o: { places: Places; made: boolean; signal: AbortSignal },
): Promise<Verdict> {
  const wrong: string[] = [];
  const unchecked = why ? [why] : [];
  for (const { item, state } of await checkItems(receipt, o.places))
    if (state !== 'same')
      wrong.push(`${item.place} is ${state === 'gone' ? 'gone' : 'not what was placed'}.`);
  const inFeed = view && (await checkFeed(receipt, view)).state;
  if (inFeed === 'withdrawn') wrong.push('It was withdrawn: remove it, or update it.');
  if (inFeed === 'unknown') wrong.push('Its feed doesn’t know this package.');
  if (view && o.made && inFeed !== 'unknown') {
    try {
      for (const { item, state } of await madeOf(receipt, view, o.signal)) {
        if (state === 'not of its files') wrong.push(`${item.place} is not in the maker’s files.`);
        if (state === 'built here') unchecked.push(`${item.place} was built on this Mac.`);
      }
    } catch (error) {
      if (o.signal.aborted) throw error;
      unchecked.push(`The maker’s files can’t be compared: ${words(error)}`);
    }
  }
  const { name, version, from } = receipt;
  return { name, version, from: `${from.id} ${from.revision}`, wrong, unchecked, inFeed };
}

async function madeOf(receipt: Receipt, view: View, signal: AbortSignal) {
  const work = await mkdtemp(join(tmpdir(), 'klang-verify-'));
  try {
    const { id, revision } = receipt.from;
    const file = join(work, 'plugin.klang-package');
    await view.fetch(packagePath(id, revision), file);
    const bring = async (of: PackageFile): Promise<string> => {
      const into = join(work, `${of.sha256}.${of.archive}`);
      const own = filePath(id, of.sha256, of.archive);
      if (await view.lookup(own)) await view.fetch(own, into);
      else {
        if (!of.url) throw new Error('nobody offers them any more');
        const answer = await fetch(of.url, { signal });
        if (!answer.ok || !answer.body) throw new Error(`${of.url} answered ${answer.status}`);
        await fetchInto(answer.body, into, of, signal);
      }
      return into;
    };
    const inside = join(work, 'opened');
    await mkdir(inside);
    return await checkMade(receipt, { package: file, bring, work: inside, signal });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));
