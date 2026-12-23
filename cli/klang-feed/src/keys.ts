/**
 * Where a feed's keys are found. They never lie in the feed's folder, which is shared: by default in the person's own
 * `~/.klang-feed/<feed>/`, each in a file that they alone may read, or wherever they say. A key on a hardware token or
 * behind another program is a small JSON file instead: its public half, and the program that signs with it.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import {
  NotWritten,
  type PublicKey,
  pemSigner,
  programSigner,
  publicKeyOf,
  type Signer,
} from '@klang-feed/feed/write';
import * as z from 'zod/mini';
import { Wrong } from './folder.ts';

export type Role = 'root' | 'approval' | 'online';
const behind = z.strictObject({
  public: z.string(),
  sign: z.array(z.string()).check(z.minLength(1)),
});

export const keysFolder = (feed: string): string =>
  join(process.env.KLANG_FEED_KEYS ?? join(homedir(), '.klang-feed'), feed);
export const keyFile = (feed: string, role: Role): string => join(keysFolder(feed), `${role}.pem`);
/** Where a key that is behind a program is named. */
const programFile = (feed: string, role: Role) => join(keysFolder(feed), `${role}.json`);
const isThere = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
const ownKey = async (feed: string, role: Role) =>
  (await isThere(programFile(feed, role))) ? programFile(feed, role) : keyFile(feed, role);
/** Whether there is a key to sign with, before a person reads what they would sign. */
export const hasKey = async (feed: string, role: Role, said?: string): Promise<boolean> =>
  isThere(said ?? (await ownKey(feed, role)));

/** The key for a role: what the person said, or the feed's own file. */
export async function signerOf(feed: string, role: Role, said?: string): Promise<Signer> {
  // For a machine that publishes: its secret store hands the key over without a file.
  const given = role === 'online' && said === undefined && process.env.KLANG_FEED_ONLINE_KEY;
  if (given) return opened(given, 'KLANG_FEED_ONLINE_KEY');
  return signerAt(said ?? (await ownKey(feed, role)), role, said ?? `the ${role} key`);
}
/** The key that lies there: a private one, whose passphrase is asked for, or the program that signs with it. */
export async function signerAt(path: string, role: Role, called = path): Promise<Signer> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new Wrong(`There is no ${role} key at ${path}. Say where it is with --key.`);
  }
  if (text.trimStart().startsWith('{')) {
    const read = behind.safeParse(JSON.parse(text));
    if (!read.success) throw new Wrong(`${path} names no public key and program.`);
    return programSigner(read.data.public, read.data.sign);
  }
  if (text.includes('PUBLIC KEY'))
    throw new Wrong(`${path} is a public key, and only its private half can sign.`);
  if ((await stat(path)).mode & 0o077)
    throw new Wrong(`Others on this Mac can read ${path}. “chmod 600” keeps it yours alone.`);
  if (!text.includes('ENCRYPTED')) return opened(text, path);
  // A slip of the finger costs a question more, and not all that came before it.
  for (let tries = 1; ; tries += 1) {
    const passphrase = await ask(`Passphrase for ${called} (nothing shows as you type): `, {
      hidden: true,
    });
    try {
      return pemSigner(text, passphrase);
    } catch {
      if (tries === 3) throw new Wrong('That passphrase doesn’t open it.');
      process.stderr.write('That passphrase doesn’t open it. Again.\n');
    }
  }
}
/** A key nobody locked, or in a line that it is none. What it holds is never said. */
function opened(pem: string, where: string): Signer {
  try {
    return pemSigner(pem);
  } catch (error) {
    if (error instanceof NotWritten) throw error;
    throw new Wrong(`${where} holds no private key.`);
  }
}
/** The public half of whatever lies there: a public key, a private one without a passphrase, or a program's. */
export async function publicAt(path: string): Promise<PublicKey> {
  try {
    const text = await readFile(path, 'utf8');
    if (!text.trimStart().startsWith('{')) return publicKeyOf(text);
    return publicKeyOf(behind.parse(JSON.parse(text)).public);
  } catch (error) {
    if (error instanceof NotWritten) throw error;
    throw new Wrong(`${path} holds no public key.`);
  }
}

/** Keeps a new key, for its person alone. Never over another. */
export async function keepKey(path: string, pem: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const part = `${path}.${randomUUID()}`;
  const held = await open(path, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Wrong(`There is a key at ${path} already.`);
    throw error;
  });
  try {
    const file = await open(part, 'wx', 0o600);
    await file.writeFile(pem);
    await file.sync();
    await file.close();
    await rename(part, path);
  } catch (error) {
    await rm(part, { force: true });
    await rm(path, { force: true });
    throw error;
  } finally {
    await held.close();
  }
}

/** Puts what was a role's key beside it, under the number of the last root that named it. It may lie elsewhere. */
async function putAway(feed: string, role: Role, last: number): Promise<void> {
  for (const path of [keyFile(feed, role), programFile(feed, role)])
    await rename(path, path.replace(/\.(\w+)$/, `.root-${last}.$1`)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
}
/** Puts a key in the place of the one before. */
export async function replaceKey(
  feed: string,
  role: Role,
  by: string,
  last: number,
): Promise<void> {
  await putAway(feed, role, last);
  await rename(by, keyFile(feed, role));
}
/**
 * Remembers how a role signs from now on, where a program does: a copy of the file that names it, which holds nothing
 * secret. A key that is a file of its own stays where its person keeps it. Answers whether signing finds it by itself.
 */
export async function keepProgram(
  feed: string,
  role: Role,
  from: string,
  last: number | null,
): Promise<boolean> {
  const text = await readFile(from, 'utf8');
  if (last !== null) await putAway(feed, role, last);
  if (!text.trimStart().startsWith('{')) return false;
  await keepKey(programFile(feed, role), text);
  return true;
}

/** A passphrase for a new key. Typed twice, as a slip would lock the key for ever; and never none by a slip either. */
export async function askNew(what: string): Promise<string> {
  const first = await ask(`A passphrase for ${what} (12 characters or more): `, {
    ...{ hidden: true, instead: '--no-passphrase' },
  });
  if (!first)
    throw new Wrong(
      'Without a passphrase whoever has the file has the key. Nothing was made: begin again, or say so with --no-passphrase.',
    );
  // Whoever has the file can try as many as their machines can: only its length holds them up.
  if (first.length < 12) throw new Wrong('A passphrase takes 12 characters or more. Begin again.');
  if ((await ask('Once more: ', { hidden: true })) !== first)
    throw new Wrong('Those were two passphrases. Nothing was made: begin again.');
  return first;
}
/** An answer from the person. `hidden`: not shown as they type. `instead`: what to say where nobody is there. */
export async function ask(
  question: string,
  { hidden = false, instead }: { readonly hidden?: boolean; readonly instead?: string } = {},
): Promise<string> {
  if (!process.stdin.isTTY)
    throw new Wrong(
      `Nobody is there to answer: ${question.trim()}${instead ? ` (${instead} says it beforehand.)` : ''}`,
    );
  if (hidden) process.stderr.write(question);
  const output = new Writable({
    write: (chunk, _, done) => {
      if (!hidden) process.stderr.write(chunk);
      done();
    },
  });
  const lines = createInterface({ input: process.stdin, output, terminal: true });
  try {
    // Whoever reads the line clears it first, so it has to know of a question that stands in it.
    return await lines.question(hidden ? '' : question);
  } finally {
    lines.close();
    if (hidden) process.stderr.write('\n');
  }
}
