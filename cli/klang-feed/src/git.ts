/** Git, as a clone elsewhere would see a feed's folder: without what this one replaced. */
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { History } from '@klang-feed/feed/write';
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

/**
 * All that ever lay in the branch a clone has out. Every file that any commit of it leads to is asked for, and not what `git
 * log` tells of paths: that leaves out what a merge hid, or what was a link before.
 */
export function historyIn(path: string): History {
  const git = (...args: string[]) =>
    spawn('git', ['--no-replace-objects', '-C', path, ...args], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
  const ended = async (closed: Promise<unknown[]>) => {
    const [code] = await closed;
    if (code !== 0)
      throw new Wrong(`The history of ${path} can’t be read: git ended with ${code}.`);
  };
  return {
    async *files(wants) {
      const list = git('rev-list', '--objects', '--no-object-names', 'HEAD');
      const sizes = git('cat-file', '--batch-check=%(objecttype) %(objectsize) %(objectname)');
      const closed = [list, sizes].map((each) => once(each, 'close'));
      list.stdin.end();
      list.stdout.pipe(sizes.stdin);
      const named: string[] = [];
      for await (const line of createInterface({ input: sizes.stdout })) {
        const [type, size, name] = line.split(' ');
        if (type === 'blob' && name && wants(Number(size))) named.push(name);
      }
      for (const each of closed) await ended(each);
      if (!named.length) return;
      const contents = git('cat-file', '--batch');
      const close = once(contents, 'close');
      contents.stdin.on('error', () => undefined);
      contents.stdin.end(`${named.join('\n')}\n`);
      try {
        yield* batchOf(contents.stdout);
        await ended(close);
      } finally {
        contents.kill();
      }
    },
  };
}
/** What `cat-file --batch` writes: `<name> <type> <size>`, the bytes, and an end of line, for each. */
async function* batchOf(out: AsyncIterable<Buffer>): AsyncGenerator<Uint8Array> {
  let held = Buffer.alloc(0);
  let size: number | null = null;
  const parts: Buffer[] = [];
  let have = 0;
  for await (const chunk of out) {
    let rest = chunk;
    while (rest.length) {
      if (size === null) {
        const end = rest.indexOf(10);
        held = Buffer.concat([held, end < 0 ? rest : rest.subarray(0, end)]);
        if (end < 0) break;
        size = Number(held.toString().split(' ')[2]);
        if (!Number.isSafeInteger(size)) throw new Wrong(`git said ${held.toString()}.`);
        held = Buffer.alloc(0);
        rest = rest.subarray(end + 1);
        continue;
      }
      // With the end of line behind it.
      const part = rest.subarray(0, size + 1 - have);
      parts.push(part);
      have += part.length;
      rest = rest.subarray(part.length);
      if (have <= size) continue;
      yield new Uint8Array(Buffer.concat(parts).subarray(0, size));
      parts.length = 0;
      [size, have] = [null, 0];
    }
  }
}
