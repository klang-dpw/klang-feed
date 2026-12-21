/**
 * What is published now, as far as this feed's own keys signed it. Whoever holds the place it lies in can write anything
 * there, so nothing in it counts for more than its signature: not a version, not a withdrawal, not an approval. Ends are
 * not looked at, as a feed nobody published for a month goes on from where it was.
 */
import { type BinIndex, type Policy, read, type Status } from '../documents.ts';
import { INDEX, mostOfRole, mostOfTarget, POLICY, STATUS_PATH, sha256, storedAt } from '../form.ts';
import type { FeedSource, FeedStore } from '../interfaces.ts';
import { FeedProblem } from '../problem.ts';
import type { Roles } from './online.ts';
import { Damaged, NotWritten } from './problem.ts';
import { type Body, bodyOf, type Holders, isBy, standsFor } from './roles.ts';
import { areRoots, readRoot } from './root.ts';

export interface PublishedNow {
  /** `timestamp`, `snapshot`, `targets` and `status`. */
  readonly roles: Roles;
  /**
   * The last word: the newest status that lies there by the online key that counts now, whichever is in use. Whoever can
   * write there can put an older one back, or one by a key they stole. Where there is none, the one in use.
   */
  readonly status: Status;
  /** Whose the last word is: false where it is of a replaced key alone, and so for a person to look at. */
  readonly isOurs: boolean;
  /** Another one than the last word is in use. */
  readonly isPutBack: boolean;
  /**
   * What is in use was signed by an online key that the newest root replaced. Its versions count for nothing: a key is
   * replaced because a thief may have it, and Macs forget them with the key (§5.7).
   */
  readonly former: boolean;
}
/**
 * Null: nothing is published there. Refuses another feed's place, and what this feed's keys didn't sign. Whoever writes there
 * gives the store too: metadata without its timestamp is a feed that somebody damaged, and none that is new.
 */
export async function publishedIn(
  { source, store }: { readonly source: FeedSource; readonly store?: FeedStore },
  o: { readonly roots: readonly Uint8Array[]; readonly signal: AbortSignal },
): Promise<PublishedNow | null> {
  const get = async (path: string, most: number) => {
    const got = await source.get(path, { most, signal: o.signal }).catch((error: unknown) => {
      // Too long, or no file at all: what lies there is wrong, and not the disk or the line.
      if (error instanceof FeedProblem) throw damaged(path);
      throw error;
    });
    return typeof got === 'string' ? null : got.bytes;
  };
  const first = await get('metadata/1.root.json', mostOfRole('root'));
  if (first && sha256(first) !== sha256(o.roots[0] as Uint8Array)) {
    told('first root', () => readRoot(first));
    throw new NotWritten(
      'Another feed is published there. Give this one a place of its own, or empty that one first.',
    );
  }
  if (!(await get('metadata/timestamp.json', mostOfRole('timestamp')))) {
    if (first || (store && (await hasMetadata(store)))) throw damaged('timestamp');
    return null;
  }

  // A key that was replaced since still says what it said.
  const keepers = o.roots.map((root) => readRoot(root).keepers);
  const daily = keepers.map(({ online }): Holders => ({ keys: [online], threshold: 1 }));
  const approvers = keepers.map(({ approval }) => approval);
  const role = async (name: string, by: readonly Holders[], version?: number) => {
    const path = `metadata/${version === undefined ? '' : `${version}.`}${name}.json`;
    const bytes = await get(path, mostOfRole(name));
    if (!bytes || !told(name, () => by.some((holders) => isBy(bytes, holders))))
      throw damaged(name);
    return bytes;
  };
  type Meta = Record<string, { version: number }>;
  const versionIn = (file: Uint8Array, name: string) =>
    told(name, () => (bodyOf(file).meta as Meta)[`${name}.json`]?.version ?? 0);

  const timestamp = await role('timestamp', daily);
  const snapshot = await role('snapshot', daily, versionIn(timestamp, 'snapshot'));
  const targets = await role('targets', approvers, versionIn(snapshot, 'targets'));
  const status = await role('status', daily, versionIn(snapshot, 'status'));
  const newest = daily.at(-1) as Holders;
  const former = ![timestamp, snapshot, status].every((file) => isBy(file, newest));
  const last = store ? await lastWordIn({ store, source }, { by: newest, signal: o.signal }) : null;
  const isPutBack = !!last && (former || bodyOf(last.role).version > bodyOf(status).version);
  return {
    roles: new Map([
      ...[['timestamp', timestamp] as const, ['snapshot', snapshot] as const],
      ...[['targets', targets] as const, ['status', isPutBack ? last.role : status] as const],
    ]),
    status: isPutBack ? last.says : await statusBy(status, get),
    ...{ former, isPutBack, isOurs: isPutBack || !former },
  };
}
async function hasMetadata(store: FeedStore): Promise<boolean> {
  for await (const { path } of store.list()) if (path.startsWith('metadata/')) return true;
  return false;
}
/** What a signed status says of its document; undefined: it signs none. */
const statusTarget = (role: Uint8Array) =>
  (
    bodyOf(role) as Body & {
      readonly targets?: Record<string, { length: number; hashes: { sha256: string } }>;
    }
  ).targets?.[STATUS_PATH];
/** The document a signed status names. */
async function statusBy(
  role: Uint8Array,
  get: (path: string, most: number) => Promise<Uint8Array | null>,
): Promise<Status> {
  const digest = told('status', () => statusTarget(role)?.hashes.sha256 ?? '');
  const said = await get(storedAt(STATUS_PATH, digest), mostOfTarget(STATUS_PATH));
  if (!said || sha256(said) !== digest) throw damaged('status');
  return told('status', () => read('status', said));
}
/**
 * The newest status that is left where the place itself is damaged, by the online key that counts now; null: none is.
 * There may have been a newer one: whoever could change the place could take that away.
 */
export async function statusLeftIn(
  place: { readonly store: FeedStore; readonly source: FeedSource },
  o: { readonly roots: readonly Uint8Array[]; readonly signal: AbortSignal },
): Promise<Status | null> {
  return (await lastWordIn(place, { by: whoCounts(o.roots), signal: o.signal }))?.says ?? null;
}
/** Who signs the daily word now. */
export const whoCounts = (roots: readonly Uint8Array[]): Holders => ({
  keys: [readRoot(roots.at(-1) as Uint8Array).keepers.online],
  threshold: 1,
});
/** The newest status that lies there and that these holders signed, named by a timestamp or not. */
export async function lastWordIn(
  { store, source }: { readonly store: FeedStore; readonly source: FeedSource },
  o: { readonly by: Holders; readonly signal: AbortSignal },
): Promise<{ readonly role: Uint8Array; readonly says: Status } | null> {
  const get = async (path: string, most: number) => {
    const got = await source.get(path, { most, signal: o.signal });
    return typeof got === 'string' ? null : got.bytes;
  };
  const versions: number[] = [];
  for await (const { path } of store.list()) {
    const [, version] = /^metadata\/([1-9]\d*)\.status\.json$/.exec(path) ?? [];
    if (version) versions.push(Number(version));
  }
  for (const version of versions.sort((a, b) => b - a)) {
    try {
      const role = await get(`metadata/${version}.status.json`, mostOfRole('status'));
      // An old one under a new name is no later word.
      if (role && isBy(role, o.by) && bodyOf(role).version === version)
        return { role, says: await statusBy(role, get) };
    } catch (error) {
      // One that is not whole says nothing, and the one before may.
      if (
        !(error instanceof FeedProblem || error instanceof Damaged || error instanceof SyntaxError)
      )
        throw error;
    }
  }
  return null;
}
/** All that a place ever held, for whoever kept that: in no order, by no name, and by anybody. */
export interface History {
  /** Every file of a length that `wants` one of. Read one after the other, as there may be more than fits. */
  files(wants: (length: number) => boolean): AsyncIterable<Uint8Array>;
}
/**
 * Puts back every status that the online key which counts now signed and that is gone from there, or is another now. Told
 * by its signature alone: who wrote it when, and under which name, anybody may have made up. Nothing of anybody else's is
 * kept, however much of it there is. `former`: what the keys said that were replaced since.
 */
export async function putBack(
  { store }: { readonly store: FeedStore },
  o: { readonly history: History; readonly roots: readonly Uint8Array[] },
): Promise<{ readonly mended: number; readonly former: readonly Status[] }> {
  const ours = whoCounts(o.roots);
  const others = o.roots.slice(0, -1).map((_, at) => whoCounts(o.roots.slice(0, at + 1)));
  const signed: { readonly role: Uint8Array; readonly isOurs: boolean; readonly digest: string }[] =
    [];
  const lengths = new Set<number>();
  for await (const role of o.history.files((length) => length > 0 && length <= MOST_SIGNED)) {
    if (!isSaid(() => bodyOf(role)._type === 'targets')) continue;
    const isOurs = isSaid(() => isBy(role, ours));
    if (!isOurs && !others.some((each) => isSaid(() => isBy(role, each)))) continue;
    const { length = 0, hashes } = statusTarget(role) ?? {};
    if (!hashes || length > mostOfTarget(STATUS_PATH)) continue;
    signed.push({ role, isOurs, digest: hashes.sha256 });
    lengths.add(length);
  }
  const wanted = new Set(signed.map(({ digest }) => digest));
  const says = new Map<string, Uint8Array>();
  if (wanted.size)
    for await (const bytes of o.history.files((length) => lengths.has(length))) {
      const digest = sha256(bytes);
      if (wanted.has(digest)) says.set(digest, bytes);
    }
  const words = signed.flatMap(({ role, isOurs, digest }) => {
    const bytes = says.get(digest);
    const status = bytes && readable(bytes);
    return status ? [{ role, isOurs, bytes, status, digest }] : [];
  });
  // Of two that our key gave one number, as only a fault of ours could, the one that takes more away.
  const newest = new Map<number, (typeof words)[number]>();
  for (const word of words.filter(({ isOurs }) => isOurs)) {
    const { version } = bodyOf(word.role);
    const other = newest.get(version);
    if (!other || takesAway(word.status) > takesAway(other.status)) newest.set(version, word);
  }
  let mended = 0;
  for (const [version, { role, bytes, digest }] of newest) {
    const files = [
      [storedAt(STATUS_PATH, digest), bytes, digest],
      [`metadata/${version}.status.json`, role, sha256(role)],
    ] as const;
    let isGone = false;
    for (const [at, file, its] of files) {
      if (await store.holds(at, its)) continue;
      await store.put(at, file, its);
      isGone = true;
    }
    if (isGone) mended += 1;
  }
  return { mended, former: words.filter(({ isOurs }) => !isOurs).map(({ status }) => status) };
}
/** Longer than a status that names its one document and has a few signatures ever is. */
const MOST_SIGNED = 64 * 1024;
const takesAway = ({ paused, withdrawn, unfit }: Status) =>
  paused.length + withdrawn.length + unfit.length;
const readable = (bytes: Uint8Array): Status | null => {
  try {
    return read('status', bytes);
  } catch {
    return null;
  }
};
function isSaid(of: () => boolean): boolean {
  try {
    return of();
  } catch {
    return false;
  }
}
/** One approval as it was published, every file of it held against what its signers named. */
export interface ApprovalThere {
  readonly number: number;
  /** `targets`, `plugins` and every bin it stands on, by name. */
  readonly roles: Roles;
  readonly policy: Uint8Array;
  readonly says: Policy;
}
/**
 * An approval by its number, whole; null: it isn't there, or not whole. What is there and isn't as the holders of an
 * approval key signed it is refused, down to each name in it: whoever holds the place wrote that.
 */
export async function approvalIn(
  source: FeedSource,
  number: number,
  o: { readonly roots: readonly Uint8Array[]; readonly signal: AbortSignal },
): Promise<ApprovalThere | null> {
  const approvers = o.roots.map((root) => readRoot(root).keepers.approval);
  const get = async (path: string, most: number) => {
    const got = await source.get(path, { most, signal: o.signal });
    return typeof got === 'string' ? null : got.bytes;
  };
  const role = async (name: string, version: number, stands?: { readonly signed: string }) => {
    const file = `${version}.${name}.json`;
    const bytes = await get(`metadata/${file}`, mostOfRole(name));
    if (!bytes) return null;
    const right = told(file, () => {
      const body = bodyOf(bytes);
      return (
        body.version === version &&
        approvers.some((holders) => isBy(bytes, holders)) &&
        (!stands || standsFor(body).signed === stands.signed)
      );
    });
    if (!right) throw damaged(file);
    return bytes;
  };
  const targets = await role('targets', number);
  if (!targets) return null;
  const { targets: named } = bodyOf(targets) as Body & {
    readonly targets: Record<string, { hashes: { sha256: string } }>;
  };
  const document = async (path: string) => {
    const digest = named[path]?.hashes.sha256 ?? '';
    const bytes = await get(storedAt(path, digest), mostOfTarget(path));
    if (bytes && sha256(bytes) !== digest) throw damaged(path);
    return bytes;
  };
  const [policy, index] = [await document(POLICY), await document(INDEX)];
  if (!policy || !index) return null;
  const { plugins, bins }: BinIndex = told(INDEX, () => read('bins', index));
  const roles = new Map([['targets', targets]]);
  for (const [name, stands] of [['plugins', plugins] as const, ...Object.entries(bins)]) {
    const bytes = await role(name, stands.version, stands);
    if (!bytes) return null;
    roles.set(name, bytes);
  }
  return { number, roles, policy, says: told(POLICY, () => read('policy', policy)) };
}
/** What lies there beside what is out, which only its listing shows. */
export interface LyingThere {
  /** Approvals that whoever holds the approval now signed, by their `targets`: a folder that lacks one is an old copy. */
  readonly approvals: readonly Uint8Array[];
  /** Roots after the newest known, one signed after the other. */
  readonly roots: readonly Uint8Array[];
  /** The paths of other roots after it: a Mac asks for the next by its number, and would stop at the first of them. */
  readonly strays: readonly string[];
}
export async function lyingIn(
  { store, source }: { readonly store: FeedStore; readonly source: FeedSource },
  o: { readonly roots: readonly Uint8Array[]; readonly signal: AbortSignal },
): Promise<LyingThere> {
  const holders = readRoot(o.roots.at(-1) as Uint8Array).keepers.approval;
  const [targets, later]: [string[], Map<number, string>] = [[], new Map()];
  for await (const { path } of store.list()) {
    const [, version, role] = /^metadata\/([1-9]\d*)\.(root|targets)\.json$/.exec(path) ?? [];
    if (role === 'targets') targets.push(path);
    else if (role && Number(version) > o.roots.length) later.set(Number(version), path);
  }
  const at = async (path: string, role: string) => {
    const got = await source
      .get(path, { most: mostOfRole(role), signal: o.signal })
      .catch((error: unknown) => {
        if (error instanceof FeedProblem) return 'missing' as const;
        throw error;
      });
    return typeof got === 'string' ? null : got.bytes;
  };
  const holds = (of: () => boolean) => {
    try {
      return of();
    } catch {
      return false;
    }
  };
  const all = await Promise.all(targets.map((path) => at(path, 'targets')));
  const roots: Uint8Array[] = [];
  for (let next = o.roots.length + 1; later.has(next); next += 1) {
    const root = await at(later.get(next) as string, 'root');
    if (!root || !holds(() => areRoots([...o.roots, ...roots, root]))) break;
    roots.push(root);
    later.delete(next);
  }
  return {
    approvals: all
      .filter((each) => each !== null)
      .filter((each) => holds(() => isBy(each, holders))),
    ...{ roots, strays: [...later.values()] },
  };
}
const damaged = (what: string) =>
  new Damaged(
    `What lies there is not this feed as it was published: its ${what} is missing, or not signed by the feed’s keys.`,
  );
/** What is read out of bytes that anybody may have written: whatever goes wrong with it is wrong with them. */
function told<T>(what: string, of: () => T): T {
  try {
    return of();
  } catch {
    throw damaged(what);
  }
}
