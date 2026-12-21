/**
 * Where a feed's keys are found. They never lie in the feed's folder, which is shared: by default in the person's own
 * `~/.klang-feed/<feed>/`, each in a file that they alone may read, or wherever they say. A key on a hardware token or
 * behind another program is a small JSON file instead: its public half, and the program that signs with it.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import {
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
  if (given) return pemSigner(given);
  const path = said ?? keyFile(feed, role);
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
  if (!text.includes('ENCRYPTED')) return pemSigner(text);
  const passphrase = await ask(`Passphrase for ${path}: `, true);
  try {
    return pemSigner(text, passphrase);
  } catch {
    throw new Wrong('That passphrase doesn’t open it.');
  }
}
/** The public half of whatever lies there: a public key, a private one without a passphrase, or a program's. */
export async function publicAt(path: string): Promise<PublicKey> {
  const text = await readFile(path, 'utf8');
  if (!text.trimStart().startsWith('{')) return publicKeyOf(text);
  return publicKeyOf(behind.parse(JSON.parse(text)).public);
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

/** An answer from the person. `hidden`: not shown as they type. */
export async function ask(question: string, hidden = false): Promise<string> {
  if (!process.stdin.isTTY) throw new Wrong(`Nobody is there to answer: ${question.trim()}`);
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
