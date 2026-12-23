/**
 * Large files as the assets of one GitHub release: each by its digest and name, so none is ever another's. GitHub says the
 * digest of what it has, so nothing is fetched to know that it is there, and what it took is compared with what was sent.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, openAsBlob } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { filesApart, httpsSource } from '@klang-feed/feed';
import { type FileStore, storedApart } from '@klang-feed/feed/write';
import { Wrong } from './folder.ts';
import type { folderPlace } from './publish.ts';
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
  readonly token: string;
  readonly fetch?: typeof fetch;
}
const PAGE = 100;
/** A large file over a slow line; and a question, which is short. */
const [SENDING, ASKING] = [30 * 60_000, 60_000];

/** Where a Mac reads them: each name after this address. */
export const readAt = ({ repository, tag }: Pick<ReleaseAt, 'repository' | 'tag'>) =>
  `https://github.com/${repository}/releases/download/${tag}/`;

/** A served folder whose large files go to a release, `owner/name@tag`, and are read back from where Macs read them. */
export function inRelease<P extends ReturnType<typeof folderPlace>>(served: P, where: string): P {
  const [, repository = '', tag = ''] =
    /^([\w-]+\/(?!\.+@)[\w.-]+)@([\w-][\w.-]*)$/.exec(where) ?? [];
  if (!repository) throw new Wrong(`${where} is no release: --files <owner>/<name>@<tag>.`);
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Wrong('Putting files into a release takes GITHUB_TOKEN.');
  return {
    ...served,
    store: storedApart(served.store, releaseStore({ repository, tag, token })),
    source: filesApart(served.source, httpsSource(readAt({ repository, tag }))),
  };
}

export function releaseStore(o: ReleaseAt): FileStore {
  const asked = async (
    url: string,
    { most = ASKING, ...init }: RequestInit & { most?: number } = {},
  ): Promise<Response> => {
    const answer = await (o.fetch ?? fetch)(url, {
      ...init,
      headers: {
        ...{ accept: 'application/vnd.github+json', authorization: `Bearer ${o.token}` },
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
