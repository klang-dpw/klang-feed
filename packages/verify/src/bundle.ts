/**
 * The bundle digest (klang-receipt/4 §2): one digest of a plug-in's folder, the same on every Mac, before and after
 * macOS has looked at it.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { ContentsProblem } from './problem.ts';

const no = (says: string) => new ContentsProblem('no-digest', says);
function utf8(bytes: Uint8Array, what: string): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw no(`${what} is not written in UTF-8.`);
  }
  // A line of the digest's text would become two.
  if (text.includes('\n')) throw no(`${what} holds a line feed.`);
  return text;
}

/** As much as is opened of a plugin's files, and so as much as a bundle may take: a file may be said to be any length. */
export const MOST_BYTES = 32 * 1024 ** 3;

export async function fileDigest(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest('hex');
}

/** An entry as the disk has it, by the name it is told by: composed, as disks differ in how they keep one. */
export async function entriesByName(folder: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const entry of await readdir(folder, { encoding: 'buffer' })) {
    const name = utf8(entry, 'A name in it');
    const composed = name.normalize('NFC');
    if (found.has(composed)) throw no(`${composed} is in it twice.`);
    found.set(composed, name);
  }
  return found;
}

export async function bundleDigest(folder: string): Promise<string> {
  const hash = createHash('sha256');
  for (const { says } of await linesOf(folder)) hash.update(`${says}\n`, 'utf8');
  return hash.digest('hex');
}
/** What two bundles don't have alike, by its path in them: what one lacks, too. */
export async function differsIn(one: string, other: string): Promise<string[]> {
  const [mine, theirs] = await Promise.all(
    [one, other].map(
      async (at) => new Map((await linesOf(at)).map(({ of, says }) => [of, says] as const)),
    ),
  );
  return [...new Set([...(mine?.keys() ?? []), ...(theirs?.keys() ?? [])])]
    .filter((of) => mine?.get(of) !== theirs?.get(of))
    .sort();
}
/** The digest's lines in order, each with the path it is about. */
async function linesOf(folder: string): Promise<{ readonly of: string; readonly says: string }[]> {
  const lines: { of: string; says: string }[] = [];
  let bytes = 0;
  const walk = async (at: string, below: string): Promise<void> => {
    const entries = await entriesByName(at);
    // JavaScript's own order is the specification's: by UTF-16 code units.
    for (const name of [...entries.keys()].sort()) {
      const path = join(at, entries.get(name) as string);
      const told = below ? `${below}/${name}` : name;
      const is = await lstat(path);
      if (name === '.DS_Store' && is.isFile()) continue;
      if (is.isSymbolicLink()) {
        lines.push({
          of: told,
          says: `L ${told} ${utf8(await readlink(path, { encoding: 'buffer' }), 'A link in it')}`,
        });
      } else if (is.isDirectory()) {
        lines.push({ of: told, says: `D ${told}` });
        await walk(path, told);
      } else if (!is.isFile()) {
        throw no(`${told} is no file, folder or link.`);
      } else if (told !== 'Contents/CodeResources') {
        bytes += is.size;
        if (bytes > MOST_BYTES) throw no('It is larger than any plugin’s files.');
        // That one is a stapled ticket: it changes no code, and macOS or the maker may add it later.
        const runs = is.mode & 0o111 ? 'x' : '-';
        lines.push({ of: told, says: `F ${told} ${runs} ${await fileDigest(path)}` });
      }
    }
  };
  await walk(folder, '');
  return lines;
}
