/** Git, as a clone elsewhere would see a feed's folder: without what this one replaced. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { type FeedFolder, Wrong } from './folder.ts';

const exec = promisify(execFile);
/** All the paths of a large feed, twice over. */
const MOST = 256_000_000;
export const gitIn =
  ({ path }: FeedFolder) =>
  async (...args: string[]): Promise<string> =>
    (
      await exec('git', ['--no-replace-objects', '-C', path, ...args], {
        ...{ encoding: 'utf8', maxBuffer: MOST },
      })
    ).stdout.trim();

/** One file that a commit changes, against another. */
export interface Change {
  /** From the repository's top. */
  readonly path: string;
  readonly how: 'added' | 'changed' | 'gone';
  /** `100644`, or what is no plain file: `120000` a link, `160000` another repository. */
  readonly mode: string;
  /** What is in it, by its digest; null where it is gone. */
  readonly blob: string | null;
}
/** What a proposal changes, against where it left the feed's own line (`from`). Nothing of it is checked out. */
export async function changesIn(folder: FeedFolder, from: string, head: string): Promise<Change[]> {
  const git = gitIn(folder);
  const said = await git(
    'diff-tree',
    '-r',
    '-z',
    '--raw',
    '--no-renames',
    '--no-abbrev',
    from,
    head,
  );
  const words = said.split('\0');
  const changes: Change[] = [];
  for (let at = 0; at + 1 < words.length; at += 2) {
    const [, mode = '', , blob = '', how] = (words[at] as string).split(' ');
    const gone = how === 'D';
    changes.push({
      ...{ path: words[at + 1] as string, how: how === 'A' ? 'added' : gone ? 'gone' : 'changed' },
      ...{ mode: gone ? '000000' : mode, blob: gone ? null : blob },
    });
  }
  return changes;
}
/** What is in a file of a commit, up to `most` bytes. */
export async function bytesOf(
  { path }: FeedFolder,
  blob: string,
  most: number,
): Promise<Uint8Array> {
  const git = (...args: string[]) =>
    exec('git', ['--no-replace-objects', '-C', path, 'cat-file', ...args], {
      ...{ encoding: 'buffer', maxBuffer: most + 1024 },
    });
  const size = Number((await git('-s', blob)).stdout.toString());
  if (size > most)
    throw new Wrong(`it holds a file of ${size} bytes, and may hold none over ${most}`);
  return (await git('blob', blob)).stdout;
}
