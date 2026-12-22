/**
 * A feed's roots: its first, a new one each year, and one for every key that changes. A root that takes several people
 * is signed by one after another: the unfinished one lies beside the others, and counts once it has enough.
 */
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  bodyOf,
  composeRoot,
  isBy,
  isWhatItTells,
  type Keepers,
  lockKey,
  makeKey,
  type PublicKey,
  pemSigner,
  readRoot,
  type Signer,
  signed,
  signMore,
} from '@klang-feed/feed/write';
import { rootChanges } from './changes.ts';
import { type FeedFolder, place, Wrong } from './folder.ts';
import { askNew, keepKey, keyFile, type Role, replaceKey } from './keys.ts';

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
    /** Who holds a key of the root before, or of this one, and is here. */
    readonly signers: readonly Signer[];
    readonly at: number;
    readonly confirm: Confirm;
  },
): Promise<Signing> {
  if (await stat(join(folder.path, NEXT)).catch(() => null))
    throw new Wrong(`A root waits to be signed already: ${NEXT}. Sign it, or delete it.`);
  const before = (await folder.roots()).at(-1) as Uint8Array;
  const was = readRoot(before);
  const keepers: Keepers = {
    root: o.root ?? was.keepers.root,
    approval: o.approval ? { keys: [o.approval], threshold: 1 } : was.keepers.approval,
    online: o.online ?? was.keepers.online,
  };
  const body = composeRoot({ name: o.name ?? was.name, keepers, before, at: o.at });
  return finish(folder, before, await signed(body, o.signers), o.confirm);
}
/**
 * A new key for a role, and the next root that names it. The key takes the place of the old one once that root counts,
 * so that until then everything goes on being signed by the one that does.
 */
export async function newKey(
  folder: FeedFolder,
  o: {
    readonly feed: string;
    /** A new root key takes the place of the one that signs; those of other holders stay. */
    readonly role: Role;
    readonly signer: Signer;
    readonly at: number;
    /** Nobody is asked for a passphrase. */
    readonly open: boolean;
    readonly confirm: Confirm;
  },
): Promise<Signing & { readonly key: string }> {
  const { feed, role, signer, at, confirm } = o;
  const online = role === 'online';
  const pem = makeKey(online ? 'ed25519' : 'p256');
  // The online one signs with nobody there, so a passphrase would lie beside it.
  const passphrase = online || o.open ? undefined : await askNew('the new key');
  const [into, waits] = [keyFile(feed, role), keyFile(feed, role).replace(/\.pem$/, '.next.pem')];
  await keepKey(waits, passphrase === undefined ? pem : lockKey(pem, passphrase));
  let next: Signing;
  try {
    const own = pemSigner(pem);
    const { root } = readRoot((await folder.roots()).at(-1) as Uint8Array).keepers;
    const others = root.keys.filter((key) => key.id !== signer.public.id);
    if (role === 'root' && others.length === root.keys.length)
      throw new Wrong('The key that signs is none of the root’s.');
    next = await nextRoot(folder, {
      ...(role === 'root'
        ? { root: { ...root, keys: [...others, own.public] }, signers: [signer, own] }
        : { [role]: own.public, signers: [signer] }),
      ...{ at, confirm },
    });
  } catch (error) {
    await rm(waits, { force: true });
    throw error;
  }
  if (!next.done) return { ...next, key: waits };
  await replaceKey(feed, role, waits, next.number - 1);
  return { ...next, key: into };
}
/** One more person's signature on the root that waits. */
export async function signRoot(
  folder: FeedFolder,
  signer: Signer,
  confirm: Confirm,
): Promise<Signing> {
  const waits = await readFile(join(folder.path, NEXT)).catch(() => null);
  if (!waits) throw new Wrong('No root waits to be signed.');
  const before = (await folder.roots()).at(-1) as Uint8Array;
  if (bodyOf(waits).version !== bodyOf(before).version + 1)
    throw new Wrong('The root that waits doesn’t follow the last one.');
  if (!isWhatItTells(waits, before))
    throw new Wrong(
      `${NEXT} says more than can be shown, or gives a key another’s id. Don’t sign it.`,
    );
  return finish(folder, before, await signMore(waits, signer), confirm);
}
/** Shows a person what a root says, and answers whether they want it. */
export type Confirm = (lines: readonly string[]) => Promise<boolean>;
export interface Signing {
  readonly number: number;
  /** It has enough signatures, and counts. */
  readonly done: boolean;
}
/** A root counts when enough holders of the one before it, and of itself, have signed it. */
async function finish(
  folder: FeedFolder,
  before: Uint8Array,
  root: Uint8Array,
  confirm: Confirm,
): Promise<Signing> {
  // It decides who signs from now on, so its next holder sees all of it, whoever wrote it. Without a yes it is nowhere.
  if (!(await confirm(rootChanges(before, root)))) throw new Wrong('Nothing was signed.');
  const number = bodyOf(root).version;
  const [old, own] = [readRoot(before).keepers.root, readRoot(root).keepers.root];
  const done = isBy(root, old) && isBy(root, own);
  if (done) {
    await folder.addRoot(root);
    await rm(join(folder.path, NEXT), { force: true });
  } else await place(join(folder.path, NEXT), root);
  return { number, done };
}
