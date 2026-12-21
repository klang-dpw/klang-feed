/** A file onto the disk, of exactly the size and digest it should have, or none. */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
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
