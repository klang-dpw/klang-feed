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

/** The key for a role: what the person said, or the feed's own file. */
export async function signerOf(feed: string, role: Role, said?: string): Promise<Signer> {
  // For a machine that publishes: its secret store hands the key over without a file.
  const given = role === 'online' && said === undefined && process.env.KLANG_FEED_ONLINE_KEY;
  if (given) return opened(given, 'KLANG_FEED_ONLINE_KEY');
  return signerAt(said ?? keyFile(feed, role), role);
}
/** The key that lies there: a private one, whose passphrase is asked for, or the program that signs with it. */
export async function signerAt(path: string, role: Role): Promise<Signer> {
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
  if ((await stat(path)).mode & 0o077)
    throw new Wrong(`Others on this Mac can read ${path}. “chmod 600” keeps it yours alone.`);
  if (!text.includes('ENCRYPTED')) return opened(text, path);
  const passphrase = await ask(`Passphrase for ${path}: `, { hidden: true });
  try {
    return pemSigner(text, passphrase);
  } catch {
    throw new Wrong('That passphrase doesn’t open it.');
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

/** Puts a key in the place of the one before, which is kept beside it under the number of the last root that named it. */
export async function replaceKey(path: string, by: string, last: number): Promise<void> {
  await rename(path, path.replace(/\.pem$/, `.root-${last}.pem`)).catch((error: unknown) => {
    // It may lie elsewhere: on hardware, or in a machine's secret store.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
  await rename(by, path);
}

/** A passphrase for a new key; empty: none. Typed twice, as a slip would lock the key for ever. */
export async function askNew(question: string, instead: string): Promise<string | undefined> {
  const first = await ask(question, { hidden: true, instead });
  if (!first) return undefined;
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
  process.stderr.write(question);
  const output = new Writable({
    write: (chunk, _, done) => {
      if (!hidden) process.stderr.write(chunk);
      done();
    },
  });
  const lines = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await lines.question('');
  } finally {
    lines.close();
    if (hidden) process.stderr.write('\n');
  }
}
