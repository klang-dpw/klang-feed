/**
 * What is published now, as far as this feed's own keys signed it. Whoever holds the place it lies in can write anything
 * there, so nothing in it counts for more than its signature: not a version, not a withdrawal, not an approval. Ends are
 * not looked at, as a feed nobody published for a month goes on from where it was.
 */
import { read, type Status } from '../documents.ts';
import { mostOfRole, mostOfTarget, STATUS_PATH, sha256, storedAt } from '../form.ts';
import type { FeedSource, FeedStore } from '../interfaces.ts';
import { FeedProblem } from '../problem.ts';
import type { Roles } from './online.ts';
import { Damaged, NotWritten } from './problem.ts';
import { bodyOf, type Holders, isBy } from './roles.ts';
import { areRoots, readRoot } from './root.ts';

export interface PublishedNow {
  /** `timestamp`, `snapshot`, `targets` and `status`. */
  readonly roles: Roles;
  readonly status: Status;
  /**
   * Signed by an online key that the newest root replaced. It says what was withdrawn, for a person to look at. Its
   * versions count for nothing: a key is replaced because a thief may have it, and Macs forget them with the key (§5.7).
   */
  readonly former: boolean;
}
/** Null: nothing is published there. Refuses another feed's place, and what this feed's keys didn't sign. */
export async function publishedIn(
  source: FeedSource,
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
  if (!(await get('metadata/timestamp.json', mostOfRole('timestamp')))) return null;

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
  const digest = told('status', () => {
    const { targets: all } = bodyOf(status) as unknown as {
      targets: Record<string, { hashes: { sha256: string } }>;
    };
    return all[STATUS_PATH]?.hashes.sha256 ?? '';
  });
  const said = await get(storedAt(STATUS_PATH, digest), mostOfTarget(STATUS_PATH));
  if (!said || sha256(said) !== digest) throw damaged('status');
  const newest = daily.at(-1) as Holders;
  return {
    roles: new Map([
      ...[['timestamp', timestamp] as const, ['snapshot', snapshot] as const],
      ...[['targets', targets] as const, ['status', status] as const],
    ]),
    status: told('status', () => read('status', said)),
    former: ![timestamp, snapshot, status].every((file) => isBy(file, newest)),
  };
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
