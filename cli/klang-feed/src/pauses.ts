/**
 * The pauses that are out and that a feed's folder doesn't know of: somebody paused that elsewhere, and what they wrote
 * isn't here yet. Publishing goes on with them, and `recover` writes them down.
 */
import { PLACES, type Status } from '@klang-feed/feed';
import { BY_VALIDATION, type Decisions } from './documents.ts';

export type Pause = Status['paused'][number];

const timeOf = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
type Resumed = Pick<Decisions, 'resumed'>;
/** When a pause begins that somebody makes now: after the last time it was let go, whatever this Mac's clock says. */
export const sinceNow = (
  { resumed }: Resumed,
  of: Pick<Pause, 'id' | 'revision'>,
  now = Date.now(),
): string =>
  timeOf(
    Math.max(now, ...resumed.filter((one) => isOf(one, of)).map(({ at }) => Date.parse(at) + 1000)),
  );
/** When somebody lets it go: no earlier than the pauses it is to end. */
export const endNow = ({ paused }: Pick<Decisions, 'paused'>, of: Pick<Pause, 'id' | 'revision'>) =>
  timeOf(
    Math.max(
      Date.now(),
      ...paused.filter((one) => isOf(one, of)).map(({ since }) => Date.parse(since)),
    ),
  );
/**
 * A pause that begins later than it was published would outlast every resume: a clock was wrong. It still begins after
 * the last resume there is: cut to before that, the next publishing would take it for ended.
 */
export function begunBy<T extends Pause>(pause: T, at: string, decided: Resumed): T {
  const latest = sinceNow(decided, pause, Date.parse(at));
  return pause.since > latest ? { ...pause, since: latest } : pause;
}

/** What is paused there, each place of a revision once: whoever stole a key could fill a status with one of them. */
export const oncePerPlace = (paused: readonly Pause[]): Pause[] => [
  ...new Map(
    paused
      .filter(({ way }) => PLACES.some((place) => place === way))
      .map((each) => [`${each.id} ${each.revision} ${each.way}`, each] as const),
  ).values(),
];
export const isByValidation = ({ reason }: Pause): boolean => reason.startsWith(BY_VALIDATION);
const isOf = (
  one: { id: string; revision: number },
  { id, revision }: Pick<Pause, 'id' | 'revision'>,
) => one.id === id && one.revision === revision;
/** Whether somebody here let it go again since it began. */
export const isResumed = ({ resumed }: Pick<Decisions, 'resumed'>, pause: Pause): boolean =>
  resumed.some((one) => isOf(one, pause) && one.at >= pause.since);

/** Known is what is paused here for the same place, and what somebody here let go again since it began. */
export function unknownIn(
  { paused, resumed }: Pick<Decisions, 'paused' | 'resumed'>,
  out: Pick<Status, 'paused' | 'at'>,
): Pause[] {
  return out.paused
    .map((each) => begunBy(each, out.at, { resumed }))
    .filter(
      (each) =>
        // What validation found goes by its reports (publish.ts).
        !isByValidation(each) &&
        !paused.some((one) => isOf(one, each) && one.way === each.way) &&
        !isResumed({ resumed }, each),
    );
}
