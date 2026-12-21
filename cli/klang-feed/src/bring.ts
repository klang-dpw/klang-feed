/** A plugin's file, brought to this Mac's disk. The one owner of where it comes from: the feed's folder, or its address. */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileDigest } from '@klang-feed/verify';
import { type FeedFolder, Wrong } from './folder.ts';
import { reason, type Web } from './validate/web.ts';

export interface Wanted {
  readonly sha256: string;
  readonly bytes: number;
  readonly archive: string;
  /** Its maker's address, or where publishing takes it from; null: `files/` of the feed's folder. */
  readonly from: string | null;
}
/** Where it lies then: the very file that is named. */
export async function bring(
  folder: FeedFolder,
  { sha256, bytes, archive, from }: Wanted,
  { web, work }: { readonly web: Web | null; readonly work: string },
): Promise<string> {
  const path = folder.fileAt(sha256, archive);
  if (await stat(path).catch(() => null)) {
    if ((await fileDigest(path)) === sha256) return path;
    throw new Wrong(`files/${sha256}.${archive} is another file than its name says.`);
  }
  if (!from || !web)
    throw new Wrong(`The feed is to serve ${sha256}.${archive}, and files/ hasn’t it.`);
  const into = join(work, `${sha256}.${archive}`);
  if (await stat(into).catch(() => null)) return into;
  // As validation asks: never on the publisher's own network, and no byte more than was approved.
  const digest = await web.digest(from, bytes, into).catch((error: unknown) => {
    throw new Wrong(`${from} can’t be had: ${reason(error)}`);
  });
  if (digest !== sha256) throw new Wrong(`${from} is another file than the package names.`);
  return into;
}
