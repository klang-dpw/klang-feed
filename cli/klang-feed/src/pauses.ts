/**
 * The pauses that are out and that a feed's folder doesn't know of: somebody paused that elsewhere, and what they wrote
 * isn't here yet. Publishing goes on with them, and `recover` writes them down.
 */
import { PLACES, type Status } from '@klang-feed/feed';
import { BY_VALIDATION, type Decisions } from './documents.ts';

export type Pause = Status['paused'][number];

/** A pause that begins later than it was published would outlast every resume: a clock was wrong. */
export const begunBy = <T extends Pause>(pause: T, at: string): T =>
  pause.since > at ? { ...pause, since: at } : pause;

/** What is paused there, each place of a revision once: whoever stole a key could fill a status with one of them. */
export const oncePerPlace = (paused: readonly Pause[]): Pause[] => [
  ...new Map(
    paused
      .filter(({ way }) => PLACES.some((place) => place === way))
      .map((each) => [`${each.id} ${each.revision} ${each.way}`, each] as const),
  ).values(),
];
export const isByValidation = ({ reason }: Pause): boolean => reason.startsWith(BY_VALIDATION);
const isOf = (one: { id: string; revision: number }, { id, revision }: Pause) =>
  one.id === id && one.revision === revision;
/** Whether somebody here let it go again since it began. */
export const isResumed = ({ resumed }: Pick<Decisions, 'resumed'>, pause: Pause): boolean =>
  resumed.some((one) => isOf(one, pause) && one.at >= pause.since);

/** Known is what is paused here for the same place, and what somebody here let go again since it began. */
export function unknownIn(
  { paused, resumed }: Pick<Decisions, 'paused' | 'resumed'>,
  out: Pick<Status, 'paused' | 'at'>,
): Pause[] {
  return out.paused
    .map((each) => begunBy(each, out.at))
    .filter(
      (each) =>
        // What validation found goes by its reports (publish.ts).
        !isByValidation(each) &&
        !paused.some((one) => isOf(one, each) && one.way === each.way) &&
        !isResumed({ resumed }, each),
    );
}
