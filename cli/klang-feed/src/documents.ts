/** What a feed's folder holds beside its packages: what the feed is, and what its owner decided. */
import { ID } from '@klang-feed/feed';
import * as z from 'zod/mini';

const id = z.string().check(z.regex(ID));
const revision = z.number().check(z.int(), z.minimum(1));
const digest = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const time = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/));
const day = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));
const say = z.string().check(z.minLength(1), z.maxLength(600));
const place = z.enum(['maker', 'feed', 'package', 'source']);

/** `feed/feed.json`. Strict, as a person writes it: a word that is misspelled would do nothing without a word. */
export const settings = z.strictObject({
  format: z.literal('klang-feed-folder/1'),
  /** Bits its bins are counted by, for the life of the feed (klang-feed/1 §1.1). */
  bits: z.number().check(z.int(), z.minimum(1), z.maximum(14)),
  /** Where the folder is kept, for whoever makes an approval again; null: nowhere public. */
  repository: z.nullable(z.string()),
  /** Licences its owner has read, beside the well-known ones, as its packages name them. */
  licences: z._default(z.array(z.string()), []),
});
export type Settings = z.infer<typeof settings>;

/** `feed/decisions.json`: what a person decided about what is in the folder, each with why and since when. */
export const decisions = z.strictObject({
  format: z.literal('klang-decisions/1'),
  /** Can't be had from there for now. In force with the next publishing. */
  paused: z.array(z.strictObject({ id, revision, way: place, reason: say, since: time })),
  /** Never again, by digest: a file, a package, or a manifest. By status at once, by the next approval for good. */
  withdrawn: z.array(
    z.strictObject({
      ...{ sha256: digest, id: z.nullable(id), revision: z.nullable(revision), say, at: time },
    }),
  ),
  /** Withdrawn by status, and wrongly. */
  notWithdrawn: z.array(z.strictObject({ sha256: digest, why: say, at: time })),
  /** Not to install by itself any more. */
  unfit: z.array(z.strictObject({ id, revision, reason: say, since: time })),
  /** No revision below it is offered again. */
  floors: z.record(id, revision),
  /** Which revisions may install by themselves, over which, on which processors, and what that rests on. */
  byItself: z.array(
    z.strictObject({
      ...{ id, revision, from: z.array(revision), for: z.array(z.enum(['arm64', 'x86_64'])) },
      why: say,
    }),
  ),
  /** Warnings taken as they are, until a day. */
  accepted: z.array(
    z.strictObject({
      ...{ id, check: z.string(), about: z.optional(z.string()), why: say, by: say, until: day },
    }),
  ),
});
export type Decisions = z.infer<typeof decisions>;
export const UNDECIDED: Decisions = {
  ...{ format: 'klang-decisions/1', paused: [], withdrawn: [], notWithdrawn: [], unfit: [] },
  ...{ floors: {}, byItself: [], accepted: [] },
};

/** `<revision>/hosted.json`: which of its files the feed serves itself. */
export const hosted = z.strictObject({
  format: z.literal('klang-hosted/1'),
  files: z.array(
    z.strictObject({
      sha256: digest,
      /** Where publishing takes it from; null: `files/<sha256>.<archive>` of the feed's folder. */
      from: z.nullable(z.string().check(z.regex(/^https:\/\//))),
    }),
  ),
});
export type Hosted = z.infer<typeof hosted>;
