/**
 * The pauses that are out and that a feed's folder doesn't know of: somebody paused that elsewhere, and what they wrote
 * isn't here yet. Publishing goes on with them, and `recover` writes them down.
 */
import { PLACES, type Status } from '@klang-feed/feed';
import { BY_VALIDATION, type Decisions } from './documents.ts';

export type Pause = Status['paused'][number];

type Of = Pick<Pause, 'id' | 'revision'>;
type Resumed = Pick<Decisions, 'resumed'>;
/**
 * A pause goes by when it began, which is its name: whoever lets one go names it. So neither a clock that is wrong nor
 * what is merged first decides which one ended. When one begins that is made now, or at `at`: never by a name that one
 * had before.
 */
export function sinceNow(
  { paused, resumed }: Resumed & Pick<Decisions, 'paused'>,
  of: Of,
  at?: string,
): string {
  const had = new Set([
    ...paused.filter((one) => isOf(one, of)).map(({ since }) => since),
    ...endedOf({ resumed }, of),
  ]);
  for (let ms = at === undefined ? Date.now() : Date.parse(at); ; ms += 1000) {
    const since = `${new Date(ms).toISOString().slice(0, 19)}Z`;
    if (!had.has(since)) return since;
  }
}
/** Those of a revision that somebody let go again. */
export const endedOf = ({ resumed }: Resumed, of: Of): string[] =>
  resumed.filter((one) => isOf(one, of)).flatMap(({ ends }) => ends);

/** What is paused there, each place of a revision once: whoever stole a key could fill a status with one of them. */
export const oncePerPlace = (paused: readonly Pause[]): Pause[] => [
  ...new Map(
    paused
      .filter(({ way }) => PLACES.some((place) => place === way))
      .map((each) => [`${each.id} ${each.revision} ${each.way}`, each] as const),
  ).values(),
];
export const isByValidation = ({ reason }: Pause): boolean => reason.startsWith(BY_VALIDATION);
const isOf = (one: Of, { id, revision }: Of) => one.id === id && one.revision === revision;
/** Whether somebody here let that very one go again. */
export const isResumed = (decided: Resumed, pause: Pause): boolean =>
  endedOf(decided, pause).includes(pause.since);

/** Known is what is paused here for the same place, and what somebody here let go again. */
export const unknownIn = (
  { paused, resumed }: Pick<Decisions, 'paused' | 'resumed'>,
  out: Pick<Status, 'paused'>,
): Pause[] =>
  out.paused.filter(
    (each) =>
      // What validation found goes by its reports (publish.ts).
      !isByValidation(each) &&
      !paused.some((one) => isOf(one, each) && one.way === each.way) &&
      !isResumed({ resumed }, each),
  );
