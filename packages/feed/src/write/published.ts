/**
 * What is published now, as far as this feed's own keys signed it. Whoever holds the place it lies in can write anything
 * there, so nothing in it counts for more than its signature: not a version, not a withdrawal, not an approval. Ends are
 * not looked at, as a feed nobody published for a month goes on from where it was.
 */
import { read, type Status } from '../documents.ts';
import { mostOfRole, STATUS_PATH, sha256, storedAt } from '../form.ts';
import type { FeedSource } from '../interfaces.ts';
import type { Roles } from './online.ts';
import { Damaged, NotWritten } from './problem.ts';
import { bodyOf, type Holders, isBy } from './roles.ts';
import { readRoot } from './root.ts';

export interface PublishedNow {
  /** `timestamp`, `snapshot`, `targets` and `status`. */
  readonly roles: Roles;
  readonly status: Status;
  /** How many decisions its writer had made; null: it didn't say. */
  readonly decisions: number | null;
}
/** Null: nothing is published there. Refuses another feed's place, and what this feed's keys didn't sign. */
export async function publishedIn(
  source: FeedSource,
  o: { readonly roots: readonly Uint8Array[]; readonly signal: AbortSignal },
): Promise<PublishedNow | null> {
  const get = async (path: string, most: number) => {
    const got = await source.get(path, { most, signal: o.signal });
    return typeof got === 'string' ? null : got.bytes;
  };
  const first = await get('metadata/1.root.json', mostOfRole('root'));
  if (first && sha256(first) !== sha256(o.roots[0] as Uint8Array))
    throw new NotWritten('Another feed is published there. Give this one a place of its own.');
  if (!(await get('metadata/timestamp.json', mostOfRole('timestamp')))) return null;

  // A key that was replaced since still says what it said.
  const keepers = o.roots.map((root) => readRoot(root).keepers);
  const daily = keepers.map(({ online }): Holders => ({ keys: [online], threshold: 1 }));
  const approvers = keepers.map(({ approval }) => approval);
  const damaged = (what: string) =>
    new Damaged(
      `What lies there is not this feed as it was published: its ${what} is missing, or not signed by the feed’s keys.`,
    );
  const role = async (name: string, by: readonly Holders[], version?: number) => {
    const path = `metadata/${version === undefined ? '' : `${version}.`}${name}.json`;
    const bytes = await get(path, mostOfRole(name));
    if (!bytes || !by.some((holders) => isBy(bytes, holders))) throw damaged(name);
    return bytes;
  };
  type Meta = { meta: Record<string, { version: number }> };
  const versionIn = (file: Uint8Array, name: string) =>
    (bodyOf(file) as unknown as Meta).meta[`${name}.json`]?.version ?? 0;

  const timestamp = await role('timestamp', daily);
  const snapshot = await role('snapshot', daily, versionIn(timestamp, 'snapshot'));
  const targets = await role('targets', approvers, versionIn(snapshot, 'targets'));
  const signed = await role('status', daily, versionIn(snapshot, 'status'));
  const says = bodyOf(signed) as unknown as {
    targets: Record<string, { hashes: { sha256: string } }>;
    'x-klang'?: { decisions?: unknown };
  };
  const digest = says.targets[STATUS_PATH]?.hashes.sha256 ?? '';
  const status = await get(storedAt(STATUS_PATH, digest), mostOfRole('status'));
  if (!status || sha256(status) !== digest) throw damaged('status');
  const decisions = says['x-klang']?.decisions;
  return {
    roles: new Map([
      ...[['timestamp', timestamp] as const, ['snapshot', snapshot] as const],
      ...[['targets', targets] as const, ['status', signed] as const],
    ]),
    status: read('status', status),
    decisions: typeof decisions === 'number' ? decisions : null,
  };
}
