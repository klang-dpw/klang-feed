/** Where a feed is read from (spec/interfaces/README.md): over https, or out of a folder. Neither is trusted. */
import { constants, createReadStream } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { FeedSource } from './interfaces.ts';
import { FeedProblem } from './problem.ts';

const tooLarge = (path: string) =>
  new FeedProblem('too-large', `${path} is larger than it may be, or than was signed.`);
/** Paths come from signed names, but a signer can be wrong: none leads out of the feed. */
function checked(path: string): string {
  if (!/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(path) || /(?:^|\/)\.\.?(?:\/|$)/.test(path))
    throw new FeedProblem('malformed', 'It names a file by no path a feed has.');
  return path;
}

/** A feed in a folder: another Mac's shared folder, a stick, a test. */
export function folderSource(folder: string): FeedSource {
  /** The open file, or null where there is none: another fault is the disk's, and is thrown as it is. */
  const opened = async (path: string): Promise<FileHandle | null> => {
    try {
      // Not through a link at the end: what is read is the feed's own file.
      return await open(join(folder, checked(path)), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if (/^(ENOENT|ENOTDIR)$/.test((error as NodeJS.ErrnoException).code ?? '')) return null;
      throw error;
    }
  };
  return {
    async get(path, { etag, most, signal }) {
      const file = await opened(path);
      if (!file) return 'missing';
      try {
        const { size, mtimeNs } = await file.stat({ bigint: true });
        const tag = `${size}-${mtimeNs}`;
        if (tag === etag) return 'unchanged';
        if (size > BigInt(most)) throw tooLarge(path);
        signal.throwIfAborted();
        const bytes = new Uint8Array(await file.readFile({ signal }));
        if (bytes.length > most) throw tooLarge(path);
        return { bytes, etag: tag };
      } finally {
        await file.close();
      }
    },
    async stream(path, { from = 0, most, signal }) {
      const file = await opened(path);
      if (!file) return 'missing';
      return limited(
        Readable.toWeb(
          createReadStream('', { fd: file, start: from, signal }),
        ) as ReadableStream<Uint8Array>,
        { path, left: most - from },
      );
    },
  };
}

export interface HttpsOptions {
  /** Sent with every request: a private feed's token, by the person who has it. Never sent past the feed's address. */
  readonly headers?: Readonly<Record<string, string>>;
  /** How long one answer may be quiet. */
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}
/** A feed at an https address, which its paths follow. Plain http is for a test on this machine alone. */
export function httpsSource(address: string, o: HttpsOptions = {}): FeedSource {
  const base = new URL(address.endsWith('/') ? address : `${address}/`);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && local))
    throw new Error('A feed is read over https.');
  if (base.username || base.password || base.search || base.hash)
    throw new Error('A feed’s address has no name, password, question or fragment in it.');
  const { headers = {}, timeoutMs = 30_000 } = o;
  const ask = async (path: string, more: Record<string, string>, signal: AbortSignal) => {
    const url = new URL(checked(path), base);
    const quiet = AbortSignal.timeout(timeoutMs);
    const answer = await (o.fetch ?? fetch)(url, {
      headers: { ...headers, ...more },
      // A redirect could carry the person's token elsewhere.
      redirect: Object.keys(headers).length ? 'error' : 'follow',
      signal: AbortSignal.any([signal, quiet]),
    }).catch((error: unknown) => {
      if (signal.aborted) throw error;
      const why = quiet.aborted ? 'it was quiet for too long' : reasonOf(error);
      throw new Error(`${base.host} can’t be reached: ${why}.`, { cause: error });
    });
    if (answer.url && new URL(answer.url).protocol !== base.protocol)
      throw new Error(`${path} was sent on to an address that isn’t https.`);
    return answer;
  };
  const failed = async (path: string, answer: Response) => {
    await answer.body?.cancel();
    return new Error(`${base.host} answered ${answer.status} for ${path}.`);
  };
  return {
    async get(path, { etag, most, signal }) {
      const answer = await ask(path, etag ? { 'if-none-match': etag } : {}, signal);
      if (answer.status === 304) return 'unchanged';
      if (answer.status === 404 || answer.status === 410) {
        await answer.body?.cancel();
        return 'missing';
      }
      if (answer.status !== 200 || !answer.body) throw await failed(path, answer);
      const parts: Uint8Array[] = [];
      for await (const part of limited(answer.body, { path, left: most })) parts.push(part);
      return { bytes: new Uint8Array(Buffer.concat(parts)), etag: answer.headers.get('etag') };
    },
    async stream(path, { from = 0, most, signal }) {
      const answer = await ask(path, from ? { range: `bytes=${from}-` } : {}, signal);
      if (answer.status === 404 || answer.status === 410) {
        await answer.body?.cancel();
        return 'missing';
      }
      if (answer.status !== (from ? 206 : 200) || !answer.body) throw await failed(path, answer);
      return limited(answer.body, { path, left: most - from });
    },
  };
}

/** `fetch` says only that it failed. Why is in what caused it. */
const reasonOf = (error: unknown): string => {
  const { cause } = error as { cause?: { code?: string; message?: string } };
  return cause?.code ?? cause?.message ?? (error as Error).message;
};
/** The stream, ending in a refusal where it is longer than it may be. */
function limited(
  body: ReadableStream<Uint8Array>,
  o: { path: string; left: number },
): ReadableStream<Uint8Array> {
  let { left } = o;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        left -= chunk.length;
        if (left < 0) throw tooLarge(o.path);
        out.enqueue(chunk);
      },
    }),
  );
}
