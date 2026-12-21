/**
 * What this machine trusts of each feed, in a folder (spec/interfaces/README.md, "TrustStore"): one file per feed, put
 * in place whole, so a crash leaves the old one or the new one.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import * as z from 'zod/mini';
import { hold } from './hold.ts';
import type { TrustStore } from './interfaces.ts';

const kept = z.object({
  format: z.literal('klang-trust/1'),
  files: z.record(z.string().check(z.regex(/^[a-z0-9-]{1,40}$/)), z.string()),
  remembered: z.object({
    approval: z.number(),
    withdrawn: z.array(z.string()),
    unfit: z.array(z.object({ id: z.string(), revision: z.number() })),
  }),
});

export interface FolderTrustOptions {
  /**
   * For a reader that chooses to begin again from the root and the floor it was built with, where a file is damaged: the
   * file is put aside, and this told where. A reader without it is given the damage as an error, each time.
   */
  readonly beginAgain?: (aside: string) => void;
}

export function folderTrust(folder: string, { beginAgain }: FolderTrustOptions = {}): TrustStore {
  const at = (feed: string) => {
    if (!/^[a-f0-9]{64}$/.test(feed)) throw new Error('No feed’s identity.');
    return join(folder, `${feed}.json`);
  };
  return {
    async load(feed) {
      let text: string;
      try {
        text = await readFile(at(feed), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      const read = readKept(text);
      // Damage is no reason to trust from the beginning again without a word.
      if (read instanceof Error) {
        if (!beginAgain) throw read;
        const aside = `${at(feed)}.damaged`;
        await rename(at(feed), aside);
        beginAgain(aside);
        return null;
      }
      const { files, remembered } = read;
      return {
        files: new Map(
          Object.entries(files).map(([role, bytes]) => [
            role,
            { role, bytes: new Uint8Array(Buffer.from(bytes, 'base64')) },
          ]),
        ),
        remembered,
      };
    },
    async save(feed, { files, remembered }) {
      const text = JSON.stringify({
        format: 'klang-trust/1',
        files: Object.fromEntries(
          [...files].map(([role, { bytes }]) => [role, Buffer.from(bytes).toString('base64')]),
        ),
        remembered,
      });
      const part = `${at(feed)}.${randomUUID()}.part`;
      await mkdir(folder, { recursive: true });
      try {
        const file = await open(part, 'wx', 0o600);
        try {
          await file.writeFile(text);
          // On the disk before it takes the old one's place: a lost one would let an older feed be believed.
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(part, at(feed));
      } finally {
        await rm(part, { force: true });
      }
    },
    hold: (feed, signal) => hold(`${at(feed)}.lock`, signal),
  };
}

function readKept(text: string): z.infer<typeof kept> | Error {
  try {
    return kept.parse(JSON.parse(text));
  } catch (error) {
    return new Error('What was trusted of this feed is damaged.', { cause: error });
  }
}
