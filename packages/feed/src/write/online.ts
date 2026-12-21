/** What the online key signs: status, snapshot and timestamp, renewed daily (klang-feed/1 §3.3, §4). */
import { type Status, write } from '../documents.ts';
import { STATUS_PATH, sha256 } from '../form.ts';
import type { Signer } from './keys.ts';
import { NotWritten } from './problem.ts';
import { body, bodyOf, inDays, signed } from './roles.ts';

export const ONLINE_DAYS = 7;

/** A feed's roles as they are published, by name (`targets`, `status`, `bin-3a`): file and version. */
export type Roles = ReadonlyMap<string, Uint8Array>;
/** A role's file name, with its version in front. The timestamp alone has none. */
export const fileOf = (role: string, file: Uint8Array): string =>
  role === 'timestamp' ? 'timestamp.json' : `${bodyOf(file).version}.${role}.json`;

export async function renew(o: {
  readonly at: number;
  /** Every role of the approval in use: `targets`, `plugins` and all bins. */
  readonly approved: Roles;
  /** The last of `status`, `snapshot` and `timestamp` that were published. */
  readonly before: Roles;
  readonly status: Omit<Status, 'format' | 'at'>;
  readonly online: Signer;
}): Promise<{ readonly roles: Roles; readonly document: Uint8Array }> {
  // Never lower than a Mac may have seen: counted on from what is out, and by the clock where nothing is, as after a
  // move to another host.
  const seconds = Math.floor(o.at / 1000);
  const next = (role: string) => {
    const file = o.before.get(role);
    const version = Math.max(file ? bodyOf(file).version + 1 : 1, seconds);
    if (Number.isSafeInteger(version)) return version;
    throw new NotWritten(
      `Its ${role} was signed at a version that nothing can follow, and not by this tool: somebody else has the online key. Replace it: “klang-feed root next --new online”.`,
    );
  };
  const expires = inDays(o.at, ONLINE_DAYS);
  const document = write('status', {
    ...{ format: 'klang-status/1', at: `${new Date(o.at).toISOString().slice(0, 19)}Z` },
    ...o.status,
  });
  const status = await signed(
    body('targets', next('status'), expires, {
      targets: { [STATUS_PATH]: { length: document.length, hashes: { sha256: sha256(document) } } },
    }),
    [o.online],
  );
  // Every name the feed ever had: a reader refuses a snapshot that drops one it knew.
  const meta = Object.fromEntries(
    [...o.approved, ['status', status] as const]
      .map(
        ([role, file]) =>
          [`${role}.json`, { version: bodyOf(file).version, length: file.length }] as const,
      )
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  const snapshot = await signed(body('snapshot', next('snapshot'), expires, { meta }), [o.online]);
  const timestamp = await signed(
    body('timestamp', next('timestamp'), expires, {
      meta: {
        'snapshot.json': {
          ...{ version: bodyOf(snapshot).version, length: snapshot.length },
          hashes: { sha256: sha256(snapshot) },
        },
      },
    }),
    [o.online],
  );
  return {
    roles: new Map([
      ['status', status],
      ['snapshot', snapshot],
      ['timestamp', timestamp],
    ]),
    document,
  };
}
