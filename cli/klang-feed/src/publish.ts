/** From a signed approval, its owner's decisions and validation's reports, to the feed that Macs read. */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { type FeedSource, type FeedStore, folderSource, type Status } from '@klang-feed/feed';
import {
  type ApprovedFeed,
  bodyOf,
  folderStore,
  type Published,
  publish,
  publishedRoles,
  type Signer,
  storedAt,
} from '@klang-feed/feed/write';
import { again } from './approve.ts';
import { type Approval, type FeedFolder, Wrong } from './folder.ts';
import { type Made, picturesOf } from './made.ts';
import { policyOf, signedSoFar } from './offer.ts';
import type { Reports } from './validate/index.ts';
import { pausesOf } from './validate/report.ts';

const streamOf = (bytes: Uint8Array<ArrayBuffer>) => async () => new Blob([bytes]).stream();

/** What the status takes away: by the owner's word, and by what validation found. Only ever less is offered for it. */
export async function statusOf(
  folder: FeedFolder,
  approval: Approval,
  reports: Reports | null,
): Promise<Omit<Status, 'format' | 'at'>> {
  const { paused, withdrawn, unfit } = await folder.decisions();
  const { packages, withdrawn: approved } = policyOf(approval);
  const known = new Set(approved.map(({ sha256 }) => sha256));
  const found: Status['paused'] = [];
  for (const [id, { offered }] of Object.entries(packages))
    for (const { place: way, why, since } of pausesOf((await reports?.of(id, offered)) ?? null))
      if (!paused.some((each) => each.id === id && each.revision === offered && each.way === way))
        found.push({ id, revision: offered, way, reason: `Validation: ${why}`, since });
  return {
    paused: [...paused, ...found],
    withdrawn: withdrawn
      .filter(({ sha256 }) => !known.has(sha256))
      .map(({ sha256, say, at }) => ({ sha256, reason: say, since: at })),
    unfit,
  };
}

export async function publishTo(
  folder: FeedFolder,
  o: {
    readonly store: FeedStore;
    readonly source: FeedSource;
    readonly online: Signer;
    readonly reports: Reports | null;
    readonly at?: number;
    readonly signal?: AbortSignal;
  },
): Promise<Published> {
  const [roots, approvals] = await Promise.all([folder.roots(), folder.approvals()]);
  const approval = approvals.at(-1);
  if (!approval) throw new Wrong('Nobody has approved this feed yet: “klang-feed approve”.');
  const signal = o.signal ?? new AbortController().signal;
  const out = await publishedRoles(o.source, signal);
  const same = (out && bodyOf(out.roles.get('targets') as Uint8Array).version) === approval.number;
  const feed: ApprovedFeed = {
    ...{ roots, roles: signedSoFar(approvals) },
    // What is out was compared when it went out, and lies in the store: it is only renewed.
    ...(same ? await stored(o.source, approval, signal) : await remade(folder, approval, signal)),
  };
  const { notWithdrawn } = await folder.decisions();
  return publish({
    ...{ feed, store: o.store, source: o.source, online: o.online, signal },
    status: await statusOf(folder, approval, o.reports),
    notWithdrawn: notWithdrawn.map(({ sha256 }) => sha256),
    ...(o.at === undefined ? {} : { at: o.at }),
  });
}
type Contents = Pick<ApprovedFeed, 'documents' | 'files'>;

async function remade(
  folder: FeedFolder,
  approval: Approval,
  signal: AbortSignal,
): Promise<Contents> {
  const { composed, made } = await again(folder, approval);
  const files = made.flatMap((each) => filesOf(folder, each, signal));
  return { documents: composed.documents, files: new Map(files) };
}
function filesOf(folder: FeedFolder, made: Made, signal: AbortSignal) {
  const [first] = made.files;
  if (!first) return [];
  const pictures = picturesOf(made);
  return made.files.map(({ path, sha256 }) => {
    const served = made.served.get(path);
    const bytes = pictures.get(path) ?? (path === first.path ? made.bytes : null);
    const open = served
      ? () => fileOf(folder, served, signal)
      : streamOf(bytes ?? new Uint8Array());
    return [path, { sha256, open }] as const;
  });
}
/** A file the feed serves: out of its folder, or from where it is. The store compares its digest. */
async function fileOf(
  folder: FeedFolder,
  { sha256, archive, from }: { sha256: string; archive: string; from: string | null },
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const path = folder.fileAt(sha256, archive);
  if (await stat(path).catch(() => null))
    return Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
  if (!from) throw new Wrong(`The feed serves ${sha256}, and files/ hasn’t it.`);
  const answer = await fetch(from, { signal });
  if (!answer.ok || !answer.body) throw new Wrong(`${from} answered ${answer.status}.`);
  return answer.body;
}

/** The documents of the approval that is out, from the store. Its plugins' files are there already. */
async function stored(
  source: FeedSource,
  approval: Approval,
  signal: AbortSignal,
): Promise<Contents> {
  const { targets } = bodyOf(approval.roles.get('targets') as Uint8Array) as unknown as {
    targets: Record<string, { length: number; hashes: { sha256: string } }>;
  };
  const documents = new Map<string, Uint8Array>();
  for (const [path, { length, hashes }] of Object.entries(targets)) {
    const got = await source.get(storedAt(path, hashes.sha256), { most: length, signal });
    if (typeof got === 'string') throw new Wrong(`What is published lacks ${path}.`);
    documents.set(path, got.bytes);
  }
  return { documents, files: new Map() };
}

export const folderPlace = (path: string) => ({
  store: folderStore(path),
  source: folderSource(path),
});
