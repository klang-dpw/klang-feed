/** How closely a person has to look at a revision, by what it changes: a full review, or a light one. */
import type { Publisher } from './documents.ts';
import { facts } from './facts.ts';
import type { Made } from './made.ts';

/** What a new release changes by being one. An address may, within the place the maker's releases lie. */
const EACH_RELEASE =
  /^(?:release\.(?:version|tag|publishedAt|notes)|media|licence\.texts$|contents\.bundles\[.*\]\.(?:bytes|reportedVersion)$|install\[.*\]\.files.*(?:sha256|bytes|url|archive|for|in order)$|provenance\.)/;

export interface HowMuch {
  readonly full: boolean;
  /** Why, in words. */
  readonly why: string[];
}
export function howMuch(
  now: Made,
  before: Made | null,
  o: {
    /** As the feed has it, and not as the proposal does. */
    readonly publisher: Publisher | null;
    /** The feed's own bot, or whoever keeps the feed, sends it. */
    readonly keeps: boolean;
    readonly isNew: boolean;
    /** The checks warn of something. */
    readonly warned: boolean;
  },
): HowMuch {
  const why: string[] = [];
  if (o.isNew) why.push('a new publisher');
  if (o.warned) why.push('the checks warn of something');
  if (!before) return { full: true, why: [...why, 'a new plugin'] };
  const teams = now.manifest.install.flatMap((way) =>
    way.how === 'ready-made' ? way.signing.map(({ team }) => team) : [null],
  );
  if (!teams.length || teams.includes(null))
    why.push('no Apple team signs all of it, so “the same signer” says nothing');
  if (!o.publisher?.domain && !o.keeps) why.push('its publisher has shown no domain to be its own');
  const [says, said] = [factsOf(now), factsOf(before)];
  const other = [...new Set([...says.keys(), ...said.keys()])].filter(
    (what) => says.get(what) !== said.get(what) && !EACH_RELEASE.test(what),
  );
  if (other.length) why.push(`it changes ${some(other)}`);
  const known = new Set(placesOf(before));
  const places = placesOf(now).filter((place) => !known.has(place));
  if (places.length) why.push(`its files are somewhere else: ${some(places)}`);
  return { full: why.length > 0, why };
}
const some = (all: readonly string[]) =>
  [...all.slice(0, 6), ...(all.length > 6 ? [`and ${all.length - 6} more`] : [])].join(', ');
/** All it says but what it is, with the files under no digest of theirs, which every release changes. */
export const factsOf = ({ manifest }: Pick<Made, 'manifest'>) => {
  const { format: _, id: _id, revision: _revision, ...says } = manifest;
  return facts(says);
};
/** Whose place each address is: on GitHub a project, elsewhere a site. */
export const placesOf = ({ manifest }: Pick<Made, 'manifest'>): string[] =>
  [
    ...manifest.licence.texts,
    ...manifest.install.flatMap((way) =>
      way.how === 'ready-made' ? way.files.flatMap(({ url }) => (url ? [url] : [])) : [],
    ),
  ].map((address) => {
    const { host, pathname } = new URL(address);
    return host === 'github.com' ? `${host}/${pathname.split('/').slice(1, 3).join('/')}` : host;
  });
