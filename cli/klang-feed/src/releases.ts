/**
 * Large files as the assets of one GitHub release: each by its digest and name, so none is ever another's. GitHub says the
 * digest of what it has, so nothing is fetched to know that it is there, and what it took is compared with what was sent.
 *
 * Its owner puts them there, after an approval that names them and before that is published (`upload`). Publishing, which runs
 * by itself, only looks: it needs no right to that repository, and can change nothing in it.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, openAsBlob } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { filesApart, httpsSource, largeName, storedAt } from '@klang-feed/feed';
import { type FileStore, storedApart } from '@klang-feed/feed/write';
import { again } from './approve.ts';
import { bring } from './bring.ts';
import { type FeedFolder, Wrong } from './folder.ts';
import type { folderPlace } from './publish.ts';
import type { Web } from './validate/web.ts';
import { leaveFolder, workFolder } from './work.ts';

interface Asset {
  readonly id: number;
  readonly name: string;
  readonly size: number;
  /** `uploaded`; another where the sending broke off. */
  readonly state: string;
  readonly digest: string | null;
}
export interface ReleaseAt {
  /** `owner/name`. */
  readonly repository: string;
  readonly tag: string;
  /** Null: only to look, where everybody may. */
  readonly token: string | null;
  readonly fetch?: typeof fetch;
}
const PAGE = 100;
/** A large file over a slow line; and a question, which is short. */
const [SENDING, ASKING] = [30 * 60_000, 60_000];

/** Where a Mac reads them: each name after this address. */
export const readAt = ({ repository, tag }: Pick<ReleaseAt, 'repository' | 'tag'>) =>
  `https://github.com/${repository}/releases/download/${tag}/`;

/** `owner/name@tag`. */
export function releaseNamed(where: string): Pick<ReleaseAt, 'repository' | 'tag'> {
  const [, repository = '', tag = ''] =
    /^([\w-]+\/(?!\.+@)[\w.-]+)@([\w-][\w.-]*)$/.exec(where) ?? [];
  if (!repository) throw new Wrong(`${where} is no release: --files <owner>/<name>@<tag>.`);
  return { repository, tag };
}
/** A served folder whose large files lie in a release already, and are read back from where Macs read them. */
export function inRelease<P extends ReturnType<typeof folderPlace>>(served: P, of: ReleaseAt): P {
  return {
    ...served,
    store: storedApart(served.store, onlyLooked(releaseStore(of))),
    source: filesApart(served.source, httpsSource(readAt(of))),
  };
}
/** What isn't there stops the publishing, and what else is there is nobody's to take away. */
export const onlyLooked = (store: FileStore): FileStore => ({
  ...store,
  put: (name) =>
    Promise.reject(
      new Wrong(`${name} doesn’t lie with the large files yet: “klang-feed upload” puts it there.`),
    ),
  remove: async () => {},
});

/** Puts every file there that the last approval has the feed serve, and that isn't there yet. Their names, as they lie there. */
export async function upload(
  folder: FeedFolder,
  o: {
    readonly to: FileStore;
    readonly web: Web | null;
    readonly tell?: (name: string, bytes: number) => void;
  },
): Promise<string[]> {
  const approval = (await folder.approvals()).at(-1);
  if (!approval) throw new Wrong('Nobody has approved this feed yet: “klang-feed approve”.');
  const { made } = await again(folder, approval);
  const put: string[] = [];
  for (const each of made)
    for (const [path, file] of each.served) {
      const name = largeName(storedAt(path, file.sha256));
      if (name === null || put.includes(name) || (await o.to.holds(name, file.sha256))) continue;
      o.tell?.(name, file.bytes);
      const work = await workFolder('upload');
      try {
        const from = await bring(folder, file, { web: o.web, work });
        const bytes = Readable.toWeb(createReadStream(from)) as ReadableStream<Uint8Array>;
        await o.to.put(name, bytes, file.sha256);
      } finally {
        await leaveFolder(work);
      }
      put.push(name);
    }
  return put;
}

export function releaseStore(o: ReleaseAt): FileStore {
  const asked = async (
    url: string,
    { most = ASKING, ...init }: RequestInit & { most?: number } = {},
  ): Promise<Response> => {
    const answer = await (o.fetch ?? fetch)(url, {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
      // One that is sent on would take the token along.
      redirect: 'error',
      signal: AbortSignal.timeout(most),
    });
    if (answer.ok) return answer;
    await answer.body?.cancel();
    const what = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
    throw new Wrong(
      answer.status === 404 && what.endsWith(`/releases/tags/${o.tag}`)
        ? `${o.repository} has no release ${o.tag}, where the feed’s large files lie: make it first.`
        : `GitHub answered ${answer.status} to ${what}.`,
    );
  };
  const api = `https://api.github.com/repos/${o.repository}/releases`;
  let release: Promise<number> | null = null;
  const its = () => {
    release ??= asked(`${api}/tags/${o.tag}`)
      .then((answer) => answer.json() as Promise<{ id: number }>)
      .then(({ id }) => id);
    return release;
  };
  let known: Promise<Map<string, Asset>> | null = null;
  const assets = () => {
    known ??= (async () => {
      const all = new Map<string, Asset>();
      for (let page = 1; ; page += 1) {
        const answer = await asked(`${api}/${await its()}/assets?per_page=${PAGE}&page=${page}`);
        const some = (await answer.json()) as Asset[];
        for (const each of some) all.set(each.name, each);
        if (some.length < PAGE) return all;
      }
    })();
    return known;
  };
  const isIt = (asset: Asset | undefined, sha256: string) =>
    asset?.state === 'uploaded' && asset.digest === `sha256:${sha256}`;
  const remove = async (name: string) => {
    const asset = (await assets()).get(name);
    if (!asset) return;
    await asked(`${api}/assets/${asset.id}`, { method: 'DELETE' });
    (await assets()).delete(name);
  };
  return {
    holds: async (name, sha256) => isIt((await assets()).get(name), sha256),
    async put(name, bytes, sha256) {
      const work = await workFolder('release');
      const path = join(work, randomUUID());
      const hash = createHash('sha256');
      try {
        await pipeline(
          bytes instanceof Uint8Array ? Readable.from([bytes]) : bytes,
          async function* (chunks: AsyncIterable<Uint8Array>) {
            for await (const chunk of chunks) {
              hash.update(chunk);
              yield chunk;
            }
          },
          createWriteStream(path, { flags: 'wx' }),
        );
        if (hash.digest('hex') !== sha256) throw new Wrong(`${name} is not the file it names.`);
        // What broke off once, or is another file, keeps its name until it is taken away.
        await remove(name);
        const to = `https://uploads.github.com/repos/${o.repository}/releases/${await its()}/assets?name=${encodeURIComponent(name)}`;
        const answer = await asked(to, {
          ...{ method: 'POST', most: SENDING, body: await openAsBlob(path) },
          headers: { 'content-type': 'application/octet-stream' },
        });
        const asset = (await answer.json()) as Asset;
        (await assets()).set(asset.name, asset);
        if (asset.name !== name || !isIt(asset, sha256))
          throw new Wrong(`GitHub has another file than ${name} that was sent.`);
      } finally {
        await rm(path, { force: true });
        await leaveFolder(work);
      }
    },
    remove,
    async *list() {
      for (const each of (await assets()).values())
        if (each.state === 'uploaded') yield { path: each.name, bytes: each.size };
    },
  };
}
