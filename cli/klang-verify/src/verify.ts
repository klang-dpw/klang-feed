/**
 * Whether the plugins an installer placed on this Mac are the ones a feed offers and their makers made
 * (klang-receipt/4 §4). It reads: the receipts, the plug-ins, the feed, and the makers' files. It changes nothing.
 */
import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, realpath, rm, stat } from 'node:fs/promises';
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
import { onDisk, type PackageFile, withPackage } from '@klang-feed/package';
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
  /** What its feed says of it that isn't found wrong yet. */
  readonly paused: readonly string[];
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
        return { file, receipt: readReceipt(await wordsAt(join(folder, file))) };
      } catch (error) {
        return { file, receipt: null, why: words(error) };
      }
    }),
  );
}

/** A receipt's text. Anybody may have put something there: a pipe would be waited on for ever. */
async function wordsAt(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const is = await file.stat();
    if (!is.isFile()) throw new Error('it is no file.');
    if (is.size > MOST_RECEIPT) throw new Error('it is longer than any receipt.');
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}
const MOST_RECEIPT = 16 * 1024 * 1024;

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
        verdicts.push(
          await one(receipt, view, why, { ...o, signal }).catch((error: unknown) => {
            if (signal.aborted) throw error;
            const { name, version, from } = receipt;
            const unchecked = [`It can’t be checked: ${words(error)}`];
            return {
              name,
              version,
              from: `${from.id} ${from.revision}`,
              wrong: [],
              unchecked,
              paused: [],
              inFeed: null,
            };
          }),
        );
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
      // A stranger's feed: nobody built an approval of it in, or knows when this was made.
      ...{ floor: null, built: null },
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
  const paused: string[] = [];
  const { id, revision } = receipt.from;
  const said = { name: receipt.name, version: receipt.version, from: `${id} ${revision}` };
  if (!receipt.items.length) wrong.push('Its receipt names nothing that was placed.');
  for (const { item, state } of await checkItems(receipt, o.places)) {
    if (state === 'gone') wrong.push(`${item.place} is gone.`);
    if (state === 'changed') wrong.push(`${item.place} is not what was placed.`);
    if (state === 'unreadable') unchecked.push(`${item.place} can’t be read.`);
  }
  if (!view) return { ...said, wrong, unchecked, paused, inFeed: null };

  if (!view.status)
    unchecked.push(`Whether it was withdrawn since can’t be said: ${words(view.statusFault)}`);
  const inFeed = (await checkFeed(receipt, view)).state;
  const withdrawnBy = async (all: readonly string[]) => {
    const { withdrawn } = await view.policy();
    const why =
      view.status?.withdrawn.find(({ sha256 }) => all.includes(sha256))?.reason ??
      withdrawn.find(({ sha256 }) => all.includes(sha256))?.say;
    wrong.push(`It was withdrawn: remove it, or update it.${why ? ` Its feed says: ${why}` : ''}`);
  };
  if (inFeed === 'withdrawn')
    await withdrawnBy([receipt.from.digest, ...receipt.of, ...receipt.named]);
  // Nothing is known to be wrong with it, and somebody is looking into it: that is for whoever has it to know.
  // What was paused first, and then withdrawn, isn't being looked into any more.
  const its =
    inFeed === 'withdrawn'
      ? []
      : view.status?.paused.filter((one) => one.id === id && one.revision === revision);
  for (const reason of new Set(its?.map((one) => one.reason)))
    paused.push(`Its feed has paused it for now, and says: ${reason}`);
  if (inFeed === 'unknown') {
    wrong.push(
      (await view.lookup(packagePath(id, revision)))
        ? `Its feed offers another ${id} ${revision} than the one that was placed, or no longer this one.`
        : `Its feed has no ${id} ${revision}.`,
    );
    return { ...said, wrong, unchecked, paused, inFeed };
  }
  const work = await mkdtemp(join(tmpdir(), 'klang-verify-'));
  try {
    const file = join(work, 'plugin.klang-package');
    await view.fetchToLookInto(packagePath(id, revision), file);
    const { manifest, named } = await withPackage(file, async (opened) => opened);
    // What it is called, and which files it names, is the package's to say: a receipt is anybody's file.
    if (inFeed !== 'withdrawn' && (await view.isWithdrawn(named.digests)))
      await withdrawnBy(named.digests);
    const { name, maker } = manifest.product;
    const version = manifest.release?.version ?? '';
    for (const [what, is, says] of [
      ['name', name, receipt.name],
      ['maker', maker, receipt.maker],
      ['version', version, receipt.version],
    ] as const)
      if (is !== says) wrong.push(`Its receipt says its ${what} is “${says}”: it is “${is}”.`);
    Object.assign(said, { name, version });
    if (!o.made) unchecked.push('The maker’s files weren’t opened (--quick).');
    else await againstItsFiles(receipt, view, { ...o, file, work, wrong, unchecked });
  } catch (error) {
    if (o.signal.aborted) throw error;
    unchecked.push(`The maker’s files can’t be compared: ${words(error)}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return { ...said, wrong, unchecked, paused, inFeed };
}

async function againstItsFiles(
  receipt: Receipt,
  view: View,
  o: {
    readonly places: Places;
    readonly signal: AbortSignal;
    readonly file: string;
    readonly work: string;
    readonly wrong: string[];
    readonly unchecked: string[];
  },
): Promise<void> {
  const { signal, wrong, unchecked } = o;
  const bring = async (of: PackageFile): Promise<string> => {
    const into = join(o.work, `${of.sha256}.${of.archive}`);
    const own = filePath(receipt.from.id, of.sha256, of.archive);
    if (await view.lookup(own)) await view.fetchToLookInto(own, into);
    else {
      if (!of.url) throw new Error('nobody offers them any more');
      const answer = await fetch(of.url, { signal });
      if (!answer.ok || !answer.body) throw new Error(`${of.url} answered ${answer.status}`);
      await fetchInto(answer.body, into, of, signal);
    }
    return into;
  };
  const inside = join(o.work, 'opened');
  await mkdir(inside);
  const { items, untold } = await checkMade(receipt, o.places, {
    ...{ package: o.file, bring, work: inside, signal },
  });
  for (const { item, state, differs } of items) {
    const [first = '', ...more] = differs ?? [];
    if (state === 'not of its files' && differs?.length === 0)
      wrong.push(
        `${item.place} is as its maker made it, and its receipt says that something else was placed.`,
      );
    else if (first)
      wrong.push(
        `${item.place} is not as its maker made it: ${[first, ...more.slice(0, 2)].join(', ')}${more.length > 2 ? `, and ${more.length - 2} more` : ''}.`,
      );
    else if (state === 'not of its files') wrong.push(`${item.place} is not in the maker’s files.`);
    if (state === 'built here')
      unchecked.push(
        `${item.place}: its receipt says it was built on this Mac, which nobody else can check.`,
      );
  }
  // One that was left out is fine, and one that lies there without a word is not.
  for (const { item, state } of await checkItems({ ...receipt, items: [...untold] }, o.places))
    if (state !== 'gone') wrong.push(`${item.place} lies there, and its receipt doesn’t name it.`);
}

/** Plug-ins in these folders, and in folders in them, that no receipt names: most Macs have some, and nothing here speaks for them. */
export async function unnamedIn(
  { plugins }: Places,
  receipts: readonly Receipt[],
): Promise<{ readonly unnamed: string[]; readonly unsearched: string[] }> {
  const real = (path: string) => realpath(path).catch(() => null);
  const items = receipts.flatMap((each) => each.items);
  const told = new Set(items.map(({ place }) => onDisk(place)));
  // One that a link leads to is the same one.
  const named = new Set(await Promise.all(items.map(({ place }) => real(join(plugins, place)))));
  const found: string[] = [];
  // A music program looks into folders, and through links; one that leads back would be gone round for ever, and one
  // that leads to the whole disk for very long.
  const seen = new Set<string>();
  let left = 0;
  const look = async (place: string): Promise<void> => {
    const at = await real(join(plugins, place));
    if (at === null || seen.has(at)) return;
    seen.add(at);
    const names = await readdir(at).catch(() => []);
    for (const name of names.sort()) {
      const its = `${place}/${name}`;
      left -= 1;
      if (left < 0) return;
      if (/\.(?:component|vst3|clap)$/i.test(name)) {
        if (!named.has(await real(join(at, name)))) found.push(its);
      } else if ((await stat(join(at, name)).catch(() => null))?.isDirectory()) await look(its);
    }
  };
  const unsearched: string[] = [];
  for (const folder of ['Components', 'VST3', 'CLAP']) {
    left = 20_000;
    await look(folder);
    if (left < 0) unsearched.push(folder);
  }
  return { unnamed: found.filter((place) => !told.has(onDisk(place))), unsearched };
}
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));
