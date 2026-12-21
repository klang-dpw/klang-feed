/**
 * The pauses that are out and that a feed's folder doesn't know of: somebody paused that elsewhere, and what they wrote
 * isn't here yet. Publishing goes on with them, and `recover` writes them down.
 */
import type { Status } from '@klang-feed/feed';
import { BY_VALIDATION, type Decisions } from './documents.ts';

export type Pause = Status['paused'][number];

/** A pause that begins later than it was published would outlast every resume: a clock was wrong. */
export const begunBy = <T extends Pause>(pause: T, at: string): T =>
  pause.since > at ? { ...pause, since: at } : pause;

/** Known is what is paused here for the same place, and what somebody here let go again since it began. */
export function unknownIn(
  { paused, resumed }: Pick<Decisions, 'paused' | 'resumed'>,
  out: Pick<Status, 'paused' | 'at'>,
): Pause[] {
  const isOf = (one: { id: string; revision: number }, { id, revision }: Pause) =>
    one.id === id && one.revision === revision;
  return out.paused
    .map((each) => begunBy(each, out.at))
    .filter(
      (each) =>
        // What validation found it finds again, or doesn't.
        !each.reason.startsWith(BY_VALIDATION) &&
        !paused.some((one) => isOf(one, each) && one.way === each.way) &&
        !resumed.some((one) => isOf(one, each) && one.at >= each.since),
    );
}
