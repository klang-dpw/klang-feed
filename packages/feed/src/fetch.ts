/** A file onto the disk, of exactly the size and digest it should have, or none. */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { KlangPackage } from '@klang-feed/package';
import { mediaPath, storedAt } from './form.ts';
import type { FeedSource } from './interfaces.ts';
import { FeedProblem } from './problem.ts';

export interface Expected {
  readonly bytes: number;
  readonly sha256: string;
}
/** `into` never holds other bytes than expected: they are compared before the file has its name. */
export async function fetchInto(
  stream: ReadableStream<Uint8Array>,
  into: string,
  want: Expected,
  signal: AbortSignal,
): Promise<void> {
  const part = `${into}.${randomUUID()}.part`;
  const hash = createHash('sha256');
  let size = 0;
  const other = () => new FeedProblem('digest', 'A file is not the one its signer names.');
  try {
    await pipeline(
      stream,
      async function* (chunks: AsyncIterable<Uint8Array>) {
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > want.bytes) throw other();
          hash.update(chunk);
          yield chunk;
        }
        if (size !== want.bytes || hash.digest('hex') !== want.sha256) throw other();
      },
      createWriteStream(part, { flags: 'wx' }),
      { signal },
    );
    await rename(part, into);
  } finally {
    await rm(part, { force: true });
  }
}

/**
 * A picture or sound a package names, without another read of the feed: whoever read its manifest out of the feed, or
 * out of a package, knows its digest, which is all there is to check.
 */
export async function fetchPicture(
  source: FeedSource,
  { id, media }: { readonly id: string; readonly media: KlangPackage['media'][number] },
  into: string,
  signal: AbortSignal,
): Promise<void> {
  const { sha256, bytes } = media;
  const path = mediaPath(id, sha256, media.type.split('/')[1] as string);
  const stream = await source.stream(storedAt(path, sha256), { most: bytes, signal });
  if (stream === 'missing') throw new FeedProblem('missing', `It has no ${path}.`);
  await fetchInto(stream, into, { bytes, sha256 }, signal);
}
