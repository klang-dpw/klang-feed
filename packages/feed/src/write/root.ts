/** The root: who holds every other role, and the feed's name (klang-feed/1 §1). */
import { FEED } from '../form.ts';
import type { PublicKey } from './keys.ts';
import { type Body, body, bodyOf, type Holders, holds, inDays, keysOf } from './roles.ts';

export const ROOT_DAYS = 365;

/** Who holds a feed's keys. */
export interface Keepers {
  readonly root: Holders;
  /** The approval: `targets`, `plugins` and every bin. */
  readonly approval: Holders;
  /** Status, snapshot and timestamp. */
  readonly online: PublicKey;
}
/** The next root of a feed, or its first. Its signers are the holders of `root`, of the root before and of this one. */
export function composeRoot(o: {
  readonly name: string;
  readonly keepers: Keepers;
  readonly before: Uint8Array | null;
  readonly at: number;
}): Body {
  const { root, approval, online } = o.keepers;
  for (const { keys, threshold } of [root, approval])
    if (threshold < 1 || new Set(keys.map(({ id }) => id)).size < threshold)
      throw new Error('A role takes as many signatures as it has keys, or fewer.');
  // Whoever takes the machine that publishes daily must not be able to approve anything.
  if ([...root.keys, ...approval.keys].some(({ id }) => id === online.id))
    throw new Error('The online key signs nothing but status, snapshot and timestamp.');
  const daily = { keys: [online], threshold: 1 };
  return body('root', (o.before ? bodyOf(o.before).version : 0) + 1, inDays(o.at, ROOT_DAYS), {
    consistent_snapshot: true,
    keys: keysOf(root, approval, daily),
    roles: {
      ...{ root: holds(root), targets: holds(approval) },
      ...{ snapshot: holds(daily), timestamp: holds(daily) },
    },
    'x-klang': { feed: FEED, name: o.name },
  });
}

/** What a root says, for whoever writes the roles below it. */
export function readRoot(file: Uint8Array): { readonly name: string; readonly keepers: Keepers } {
  const root = bodyOf(file) as unknown as {
    keys: Record<string, PublicKey['key']>;
    roles: Record<string, { keyids: string[]; threshold: number }>;
    'x-klang': { name: string };
  };
  const of = (role: string): Holders => ({
    keys: (root.roles[role]?.keyids ?? []).flatMap((id) => {
      const key = root.keys[id];
      return key ? [{ id, key }] : [];
    }),
    threshold: root.roles[role]?.threshold ?? 1,
  });
  const [online] = of('timestamp').keys;
  if (!online) throw new Error('The root names no online key.');
  return {
    name: root['x-klang'].name,
    keepers: { root: of('root'), approval: of('targets'), online },
  };
}
