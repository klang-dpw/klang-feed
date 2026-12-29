/** The JSON a feed signs beside TUF's metadata (klang-feed/1 §3), each checked before anything in it is used. */
import { canonical, wrongWith } from '@klang-feed/package';
import * as z from 'zod/mini';
import { ID } from './form.ts';
import { FeedProblem } from './problem.ts';

const id = z.string().check(z.regex(ID));
const revision = z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000_000));
const digest = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const time = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/));
/** Text a person reads: no markup, and nothing hidden in it. */
export const PLAIN = /^(?:[^\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>]|[\u200c\u200d])+$/u;
const say = z.string().check(z.minLength(1), z.maxLength(600), z.regex(PLAIN, 'Plain text only'));
const requires = z.optional(z.array(z.string()));
const version = z.number().check(z.int(), z.minimum(1));
const signedBody = z.object({ version, signed: digest });

export const SCHEMAS = {
  catalog: z.object({
    format: z.literal('klang-catalog/1'),
    requires,
    part: version,
    packages: z.array(z.object({ digest, manifest: z.looseObject({ id, revision }) })),
  }),
  policy: z.object({
    format: z.literal('klang-policy/1'),
    requires,
    packages: z.record(
      id,
      z.object({
        offered: revision,
        /** Earlier revisions still good: for repair, going back and another Mac. */
        earlier: z.array(revision),
        /** No revision below it is ever offered again. */
        floor: revision,
        /** When the offered release was first offered. */
        since: time,
        /** When the plugin came to the feed, whichever revision that was. An older approval lacks it. */
        first: z.optional(time),
        /** What may install by itself: this revision, from these, on these processors. */
        byItself: z.array(
          z.object({ revision, from: z.array(revision), for: z.array(z.string()) }),
        ),
      }),
    ),
    /** Kept for ever. */
    withdrawn: z.array(
      z.object({
        sha256: digest,
        id: z.nullable(id),
        revision: z.nullable(revision),
        say,
        at: time,
      }),
    ),
  }),
  bins: z.object({
    format: z.literal('klang-bins/1'),
    requires,
    plugins: signedBody,
    bins: z.record(z.string().check(z.regex(/^bin-[0-9a-f]{1,4}$/)), signedBody),
  }),
  status: z.object({
    format: z.literal('klang-status/1'),
    requires,
    at: time,
    paused: z.array(z.object({ id, revision, way: z.string(), reason: say, since: time })),
    withdrawn: z.array(z.object({ sha256: digest, reason: say, since: time })),
    unfit: z.array(z.object({ id, revision, reason: say, since: time })),
    /** Pages that packages name and that don't answer any more. */
    gone: z.optional(z.array(z.object({ url: z.string(), since: time }))),
  }),
};
type Schemas = typeof SCHEMAS;
export type Catalog = z.infer<Schemas['catalog']>;
export type Policy = z.infer<Schemas['policy']>;
export type BinIndex = z.infer<Schemas['bins']>;
export type Status = z.infer<Schemas['status']>;

/** Where an install's files come from (§5.6). */
export const PLACES = ['maker', 'feed', 'package', 'source'] as const;
export type Place = (typeof PLACES)[number];

const FORMATS = {
  ...{ catalog: 'klang-catalog/1', policy: 'klang-policy/1' },
  ...{ bins: 'klang-bins/1', status: 'klang-status/1' },
} as const;

/** One of them, read. Members nobody knows are dropped; a word in `requires` nobody knows is not (§3). */
export function read<K extends keyof Schemas>(kind: K, bytes: Uint8Array): z.infer<Schemas[K]> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (cause) {
    throw new FeedProblem('malformed', `Its ${kind} is not JSON.`, { cause });
  }
  const { format, requires: words } = (value ?? {}) as { format?: unknown; requires?: unknown };
  const [name] = FORMATS[kind].split('/');
  if (
    typeof format === 'string' &&
    format !== FORMATS[kind] &&
    new RegExp(`^${name}/\\d{1,6}$`).test(format)
  )
    throw new FeedProblem('newer', `Its ${kind} is ${format}, which this can't read.`);
  if (Array.isArray(words) && words.some((word) => typeof word === 'string'))
    throw new FeedProblem('newer', `Its ${kind} needs a newer reader.`);
  const parsed = SCHEMAS[kind].safeParse(value);
  if (!parsed.success) {
    throw new FeedProblem('malformed', `Its ${kind} is wrong: ${wrongWith(parsed.error)}`);
  }
  return parsed.data as z.infer<Schemas[K]>;
}
/** One of them, written: what a reader would refuse, drop or take for nothing is refused here. */
export function write<K extends keyof Schemas>(
  kind: K,
  value: z.infer<Schemas[K]>,
): Uint8Array<ArrayBuffer> {
  // One writing, so an approval made again has the same digests. A manifest lies three levels deep in a catalog.
  const bytes = new TextEncoder().encode(canonical(value, -3));
  const kept = canonical(read(kind, bytes), -3);
  if (kept !== canonical(value, -3))
    throw new FeedProblem('malformed', `Its ${kind} says something no reader knows.`);
  const { paused = [] } = value as Partial<Status>;
  const nowhere = paused.find(({ way }) => !(PLACES as readonly string[]).includes(way));
  if (nowhere)
    throw new FeedProblem('malformed', `Its status pauses ${nowhere.way}, which is no place.`);
  return bytes;
}
