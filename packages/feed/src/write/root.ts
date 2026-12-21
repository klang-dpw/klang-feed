/** The root: who holds every other role, and the feed's name (klang-feed/1 §1). */
import { PLAIN } from '../documents.ts';
import { DAY, FEED } from '../form.ts';
import { idOf, type PublicKey } from './keys.ts';
import { NotWritten } from './problem.ts';
import {
  type Body,
  body,
  bodyOf,
  type Holders,
  holds,
  inDays,
  isBy,
  isSame,
  keysOf,
} from './roles.ts';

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
    if (
      threshold < 1 ||
      keys.length < threshold ||
      new Set(keys.map(({ id }) => id)).size < keys.length
    )
      throw new NotWritten(
        'A role takes as many signatures as it has keys, or fewer, and names each once.',
      );
  // Whoever takes the machine that publishes daily must not be able to approve anything.
  if ([...root.keys, ...approval.keys].some(({ id }) => id === online.id))
    throw new NotWritten('The online key signs nothing but status, snapshot and timestamp.');
  if (o.name.length > 80 || !PLAIN.test(o.name))
    throw new NotWritten('A feed’s name is plain text on one line, of 1 to 80 characters.');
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

/** Whether these are one feed's roots: each signed by enough holders of itself and of the one before it. */
export function areRoots(roots: readonly Uint8Array[]): boolean {
  return roots.every((root, index) => {
    const before = roots[index - 1];
    return (
      bodyOf(root).version === index + 1 &&
      isBy(root, readRoot(root).keepers.root) &&
      (!before || isBy(root, readRoot(before).keepers.root))
    );
  });
}
/**
 * Whether a root somebody else prepared to follow `before` says what `readRoot` tells of it and no more, each key under
 * its own id. Its next signer is shown what is told: anything else in it would be signed unseen.
 */
export function isWhatItTells(root: Uint8Array, before: Uint8Array | null): boolean {
  try {
    const { name, keepers } = readRoot(root);
    const at = Date.parse(bodyOf(root).expires) - ROOT_DAYS * DAY;
    const keys = [...keepers.root.keys, ...keepers.approval.keys, keepers.online];
    return (
      keys.every(({ id, key }) => idOf(key) === id) &&
      isSame(bodyOf(root), composeRoot({ name, keepers, before, at }))
    );
  } catch {
    // What no root of ours can say.
    return false;
  }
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
