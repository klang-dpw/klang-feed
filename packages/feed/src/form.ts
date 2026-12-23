/**
 * What klang-feed/1 fixes for every feed: names, paths, shapes, and the most a file may be (§1 to §3). One place, for
 * whoever reads a feed and whoever writes one.
 */
import { createHash } from 'node:crypto';
import json from '@tufjs/canonical-json';
import { FeedProblem } from './problem.ts';

export const FEED = 'klang-feed/1';
export const DAY = 24 * 60 * 60_000;
/** The longest an online role may last (§5.1). */
export const CEILING = 8 * DAY;
export const STATUS_PATH = 'status/now.json';
export const PLUGIN_PATHS = ['packages/*/*/*', 'media/*/*/*', 'files/*/*/*'];
export const BIN_PREFIX = 'bin';
export const MAX_BITS = 14;
export const POLICY = 'policy.json';
export const INDEX = 'bins/index.json';
export const catalogPath = (part: number) => `catalog/${part}.json`;
/** Whether the approval may not sign it at the top: these are reached through their own roles alone. */
export const isReserved = (path: string) => /^(status|packages|media|files)\//.test(path);

const NAME = '[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?';
export const ID = new RegExp(`^${NAME}/${NAME}$`);
const PACKAGE = new RegExp(`^packages/${NAME}/${NAME}/[1-9]\\d{0,9}\\.klang-package$`);
const BY_DIGEST = new RegExp(`^(?:media|files)/${NAME}/${NAME}/([0-9a-f]{64})\\.[a-z0-9]{1,8}$`);
export const packagePath = (id: string, revision: number) =>
  `packages/${id}/${revision}.klang-package`;
export const filePath = (id: string, sha256: string, archive: string) =>
  `files/${id}/${sha256}.${archive}`;
export const mediaPath = (id: string, sha256: string, ending: string) =>
  `media/${id}/${sha256}.${ending}`;
/** What a path of a plugin's files says of the file: nothing (null) for any other path (§3.2). */
export function pluginPath(path: string): { readonly sha256: string | null } | null {
  if (PACKAGE.test(path)) return { sha256: null };
  const [, sha256] = BY_DIGEST.exec(path) ?? [];
  return sha256 ? { sha256 } : null;
}

const KiB = 1024;
const MiB = 1024 * KiB;
/** The most a role's file may be (§3.4). */
export function mostOfRole(role: string): number {
  if (role === 'root') return 512 * KiB;
  if (role === 'timestamp') return 16 * KiB;
  if (role === 'snapshot') return 4 * MiB;
  if (role === 'targets' || role === 'status') return MiB;
  if (role === 'plugins') return 64 * KiB;
  return 8 * MiB;
}
/** The most a target of the feed's own may be. A plugin's files are as long as their signer says. */
export function mostOfTarget(path: string): number {
  if (path === POLICY || path.startsWith('catalog/')) return 16 * MiB;
  if (path === INDEX) return 4 * MiB;
  if (path === STATUS_PATH) return MiB;
  return Number.MAX_SAFE_INTEGER;
}
/** Where a target lies: under its digest, in its folder (§2). */
export function storedAt(path: string, sha256: string): string {
  const slash = path.lastIndexOf('/') + 1;
  return `targets/${path.slice(0, slash)}${sha256}.${path.slice(slash)}`;
}

/**
 * What a hosted plugin or its source is called where large files lie apart from the feed (§2): the last part of its name,
 * which its digest makes one file's alone. Null: a file that lies with the feed.
 */
export const largeName = (stored: string): string | null =>
  /^targets\/files\/(?:[^/]+\/)+([^/]+)$/.exec(stored)?.[1] ?? null;

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** A feed's identity (§1.3): of its very first root's bytes. */
export const feedId = (firstRoot: Uint8Array): string => sha256(firstRoot);

/** The one form of a time that TUF gives: another is read in as many ways as there are readers. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export type Signed = Record<string, unknown> & { readonly expires: string };
/** The signed part of a metadata file; what is no metadata is `malformed`. */
export function signedOf(bytes: Uint8Array, name: string): Signed {
  let signed: unknown;
  try {
    signed = (JSON.parse(new TextDecoder().decode(bytes)) as { signed?: unknown }).signed;
  } catch {
    // Told below: it is no metadata.
  }
  const of = signed as Signed | null;
  const ends = of !== null && typeof of === 'object' ? of.expires : null;
  if (typeof ends !== 'string' || !TIME.test(ends) || Number.isNaN(Date.parse(ends)))
    throw new FeedProblem('malformed', `${name} is not signed metadata.`);
  return of as Signed;
}
/** The digest of a signed body: over TUF's canonical form, which is not RFC 8785 (spec/README.md, Conventions). */
export const bodyDigest = (signed: unknown): string =>
  sha256(new TextEncoder().encode(json.canonicalize(signed)));

/** §1.3: what a root says of itself. */
export function checkRoot(signed: Signed): void {
  if (signed.consistent_snapshot !== true)
    throw new FeedProblem('malformed', 'Its root has no consistent snapshots.');
  const feed = (signed['x-klang'] as { feed?: unknown } | undefined)?.feed;
  if (typeof feed !== 'string' || !/^klang-feed\/\d{1,6}$/.test(feed))
    throw new FeedProblem('not-a-feed', 'This is not a klang-feed.');
  if (feed !== FEED) throw new FeedProblem('newer', `This feed is ${feed}, which this can't read.`);
}
/** §1.1: exactly `status` and `plugins`, in this order; and nothing at the top that they are for. */
export function checkApproval(signed: Signed): void {
  const { roles, succinct_roles } = (signed.delegations ?? {}) as {
    roles?: Record<string, unknown>[];
    succinct_roles?: unknown;
  };
  const is = (role: Record<string, unknown> | undefined, name: string, paths: string[]) =>
    role?.name === name &&
    role.terminating === true &&
    JSON.stringify(role.paths) === JSON.stringify(paths) &&
    role.path_hash_prefixes === undefined;
  const [status, plugins] = roles ?? [];
  if (
    roles?.length !== 2 ||
    succinct_roles !== undefined ||
    !is(status, 'status', [STATUS_PATH]) ||
    !is(plugins, 'plugins', PLUGIN_PATHS)
  )
    throw new FeedProblem(
      'delegations',
      'Its approval hands on other than its status and plugins.',
    );
  const reserved = Object.keys(signed.targets as object).find(isReserved);
  if (reserved) throw new FeedProblem('top', `Its approval signs ${reserved} itself.`);
}
/** §1.1: `plugins` signs nothing itself and hands on to its bins alone. */
export function checkPlugins(signed: Signed): void {
  const { roles, succinct_roles: bins } = (signed.delegations ?? {}) as {
    roles?: unknown;
    succinct_roles?: { name_prefix?: unknown; bit_length?: unknown };
  };
  const bits = bins?.bit_length;
  if (
    Object.keys(signed.targets as object).length ||
    roles !== undefined ||
    bins?.name_prefix !== BIN_PREFIX ||
    typeof bits !== 'number' ||
    bits < 1 ||
    bits > MAX_BITS
  )
    throw new FeedProblem('delegations', 'Its plugins role is not of the shape a feed has.');
}
/** §1.1: status and the bins sign files, and hand nothing on. */
export function checkLeaf(signed: Signed, role: string): void {
  if (signed.delegations) throw new FeedProblem('delegations', `Its ${role} hands on further.`);
}
