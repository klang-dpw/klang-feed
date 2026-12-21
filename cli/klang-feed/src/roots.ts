/**
 * A feed's roots: its first, a new one each year, and one for every key that changes. A root that takes several people
 * is signed by one after another: the unfinished one lies beside the others, and counts once it has enough.
 */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  bodyOf,
  composeRoot,
  isBy,
  type Keepers,
  type PublicKey,
  readRoot,
  type Signer,
  signed,
  signMore,
} from '@klang-feed/feed/write';
import { type FeedFolder, place, Wrong } from './folder.ts';

const NEXT = 'feed/root/next.json';

export async function firstRoot(o: {
  readonly name: string;
  readonly keepers: Keepers;
  readonly signers: readonly Signer[];
  readonly at: number;
}): Promise<Uint8Array> {
  const root = await signed(composeRoot({ ...o, before: null }), o.signers);
  if (!isBy(root, o.keepers.root)) throw new Wrong('The first root needs more of its keys.');
  return root;
}
/** Begins the next root. What isn't said stays as it is. */
export async function nextRoot(
  folder: FeedFolder,
  o: {
    readonly name?: string | undefined;
    readonly root?: { keys: readonly PublicKey[]; threshold: number } | undefined;
    readonly approval?: PublicKey | undefined;
    readonly online?: PublicKey | undefined;
    readonly signer: Signer;
    readonly at: number;
  },
): Promise<Signing> {
  const before = (await folder.roots()).at(-1) as Uint8Array;
  const was = readRoot(before);
  const keepers: Keepers = {
    root: o.root ?? was.keepers.root,
    approval: o.approval ? { keys: [o.approval], threshold: 1 } : was.keepers.approval,
    online: o.online ?? was.keepers.online,
  };
  const body = composeRoot({ name: o.name ?? was.name, keepers, before, at: o.at });
  return finish(folder, before, await signed(body, [o.signer]));
}
/** One more person's signature on the root that waits. */
export async function signRoot(folder: FeedFolder, signer: Signer): Promise<Signing> {
  const waits = await readFile(join(folder.path, NEXT)).catch(() => null);
  if (!waits) throw new Wrong('No root waits to be signed.');
  const before = (await folder.roots()).at(-1) as Uint8Array;
  if (bodyOf(waits).version !== bodyOf(before).version + 1)
    throw new Wrong('The root that waits doesn’t follow the last one.');
  return finish(folder, before, await signMore(waits, signer));
}
export interface Signing {
  readonly number: number;
  /** It has enough signatures, and counts. */
  readonly done: boolean;
}
/** A root counts when enough holders of the one before it, and of itself, have signed it. */
async function finish(folder: FeedFolder, before: Uint8Array, root: Uint8Array): Promise<Signing> {
  const number = bodyOf(root).version;
  const [old, own] = [readRoot(before).keepers.root, readRoot(root).keepers.root];
  const done = isBy(root, old) && isBy(root, own);
  if (done) {
    await folder.addRoot(root);
    await rm(join(folder.path, NEXT), { force: true });
  } else await place(join(folder.path, NEXT), root);
  return { number, done };
}
