/** Where a feed is read from (spec/interfaces/README.md): over https, or out of a folder. Neither is trusted. */
import { constants, createReadStream } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import { largeName } from './form.ts';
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
      // Not through a link at the end: what is read is the feed's own file. Nor is a pipe waited for.
      const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
      const file = await open(join(folder, checked(path)), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      if ((await file.stat()).isFile()) return file;
      await file.close();
      throw new FeedProblem('malformed', `${path} is no file.`);
    } catch (error) {
      const { code = '' } = error as NodeJS.ErrnoException;
      if (/^(ENOENT|ENOTDIR)$/.test(code)) return null;
      if (code === 'ELOOP') throw new FeedProblem('malformed', `${path} is a link.`);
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
        const parts = file.createReadStream({ end: most, autoClose: false, signal });
        const bytes = new Uint8Array(Buffer.concat(await Array.fromAsync(parts)));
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

/** A feed whose large files lie at another address, each by its own name alone. */
export function filesApart(feed: FeedSource, files: FeedSource): FeedSource {
  const place = (path: string): [FeedSource, string] => {
    const name = largeName(path);
    return name === null ? [feed, path] : [files, name];
  };
  return {
    get(path, o) {
      const [source, at] = place(path);
      return source.get(at, o);
    },
    stream(path, o) {
      const [source, at] = place(path);
      return source.stream(at, o);
    },
  };
}

export interface HttpsOptions {
  /** Sent with every request: a private feed's token, by the person who has it. Never sent past the feed's address. */
  readonly headers?: Readonly<Record<string, string>>;
  /** How long an answer may be quiet, or take over its next 64 KiB: one that never ends would hold a feed for ever. */
  readonly timeoutMs?: number;
  /** How long to wait before asking again a server that says it can't answer just now, for each time it is asked again. */
  readonly pauses?: readonly number[];
  readonly fetch?: typeof fetch;
}
/** Too many questions, or a fault of the server's own: a moment later it may well answer. */
const BUSY = new Set([429, 500, 502, 503, 504]);
/** A feed at an https address, which its paths follow. Plain http is for a test on this machine alone. */
export function httpsSource(address: string, o: HttpsOptions = {}): FeedSource {
  const base = new URL(address.endsWith('/') ? address : `${address}/`);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && local))
    throw new Error('A feed is read over https.');
  if (base.username || base.password || base.search || base.hash)
    throw new Error('A feed’s address has no name, password, question or fragment in it.');
  const { headers = {}, timeoutMs = 30_000, pauses = [500, 2000] } = o;
  const once = async (path: string, more: Record<string, string>, signal: AbortSignal) => {
    const url = new URL(checked(path), base);
    const quiet = new AbortController();
    const waits = setTimeout(() => quiet.abort(), timeoutMs);
    const answer = await (o.fetch ?? fetch)(url, {
      headers: { ...headers, ...more },
      // A redirect could carry the person's token elsewhere.
      redirect: Object.keys(headers).length ? 'error' : 'follow',
      signal: AbortSignal.any([signal, quiet.signal]),
    })
      .catch((error: unknown) => {
        if (signal.aborted) throw error;
        const why = quiet.signal.aborted ? 'it was quiet for too long' : reasonOf(error);
        throw new Error(`${base.host} can’t be reached: ${why}.`, { cause: error });
      })
      .finally(() => clearTimeout(waits));
    if (answer.url && new URL(answer.url).protocol !== base.protocol)
      throw new Error(`${path} was sent on to an address that isn’t https.`);
    return answer;
  };
  /** A feed is hundreds of small files, and one that isn't there leaves all of it unread. So a moment's fault of the server's
      is no answer yet. One that can't be reached at all is said at once: the person may just be offline. */
  const ask: typeof once = async (path, more, signal) => {
    for (const ms of pauses) {
      const answer = await once(path, more, signal);
      if (!BUSY.has(answer.status)) return answer;
      await answer.body?.cancel();
      await pause(ms, undefined, { signal });
    }
    return once(path, more, signal);
  };
  const waiting = { host: base.host, timeoutMs };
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
      for await (const part of limited(lively(answer.body, waiting), { path, left: most }))
        parts.push(part);
      return { bytes: new Uint8Array(Buffer.concat(parts)), etag: answer.headers.get('etag') };
    },
    async stream(path, { from = 0, most, signal }) {
      const answer = await ask(path, from ? { range: `bytes=${from}-` } : {}, signal);
      if (answer.status === 404 || answer.status === 410) {
        await answer.body?.cancel();
        return 'missing';
      }
      if (answer.status !== (from ? 206 : 200) || !answer.body) throw await failed(path, answer);
      return limited(lively(answer.body, waiting), { path, left: most - from });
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
/** The stream, ending in a fault where its sender goes quiet, or gives so little that it would never end. */
function lively(
  body: ReadableStream<Uint8Array>,
  o: { host: string; timeoutMs: number },
): ReadableStream<Uint8Array> {
  const from = body.getReader();
  // Only time spent waiting for the sender counts, and never what whoever reads does in between.
  let waited = 0;
  let got = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(into) {
        const since = performance.now();
        let timer: NodeJS.Timeout | undefined;
        const late = new Promise<never>((_, fail) => {
          const left = Math.max(0, o.timeoutMs - waited);
          timer = setTimeout(() => fail(new Error(`${o.host} was quiet for too long.`)), left);
        });
        try {
          const { done, value } = await Promise.race([from.read(), late]);
          if (done) return into.close();
          waited += performance.now() - since;
          got += value.length;
          if (got >= ENOUGH) [got, waited] = [0, 0];
          into.enqueue(value);
        } catch (error) {
          await from.cancel(error).catch(() => undefined);
          throw error;
        } finally {
          clearTimeout(timer);
        }
      },
      cancel: (why) => from.cancel(why),
    },
    { highWaterMark: 0 },
  );
}
const ENOUGH = 64 * 1024;
