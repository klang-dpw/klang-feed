/** What a feed's folder holds beside its packages: what the feed is, and what its owner decided. */
import { ID, PLAIN } from '@klang-feed/feed';
import * as z from 'zod/mini';
import { canAccept } from './validate/report.ts';

const id = z.string().check(z.regex(ID));
const revision = z.number().check(z.int(), z.minimum(1));
const digest = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const time = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/));
/** A day there is: 31 February would never come, and what lasts until then would never end. */
const day = z.string().check(
  z.refine((said) => {
    const at = new Date(`${said}T00:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === said;
  }, 'is no day, as 2027-02-28'),
);
const say = z
  .string()
  .check(z.minLength(1), z.maxLength(600), z.regex(PLAIN, 'is no plain text on one line'));
/** A check whose word a person may overrule. */
const warning = z.string().check(z.refine(canAccept, 'is no check that only warns'));
const place = z.enum(['maker', 'feed', 'package', 'source']);

/** `feed/feed.json`. Strict, as a person writes it: a word that is misspelled would do nothing without a word. */
export const settings = z.strictObject({
  format: z.literal('klang-feed-folder/1'),
  /** Bits its bins are counted by, for the life of the feed (klang-feed/1 §1.1). */
  bits: z
    .number('is a number from 1 to 14: 4 makes 16 bins, 8 makes 256')
    .check(
      z.refine(
        (bits) => Number.isInteger(bits) && bits >= 1 && bits <= 14,
        'is a number from 1 to 14: 4 makes 16 bins, 8 makes 256',
      ),
    ),
  /** Where the folder is kept, for whoever makes an approval again; null: nowhere public. */
  repository: z.nullable(z.string().check(z.regex(/^https:\/\/\S+$/, 'is no https address'))),
  /** Licences its owner has read, beside the well-known ones, as its packages name them. */
  licences: z._default(z.array(z.string()), []),
});
export type Settings = z.infer<typeof settings>;

/** `feed/decisions.json`: what a person decided about what is in the folder, each with why and since when. */
export const decisions = z.strictObject({
  format: z.literal('klang-decisions/1'),
  /** Can't be had from there for now. In force with the next publishing. */
  paused: z.array(z.strictObject({ id, revision, way: place, reason: say, since: time })),
  /** Pauses that a person ended, and when: a copy of the folder that never knew of one is told from this. */
  resumed: z.array(z.strictObject({ id, revision, at: time })),
  /** Never again, by digest: a file, a package, or a manifest. By status at once, by the next approval for good. */
  withdrawn: z.array(
    z.strictObject({
      ...{ sha256: digest, id: z.nullable(id), revision: z.nullable(revision), say, at: time },
    }),
  ),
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
      ...{ id, check: warning, about: z.optional(say), why: say, by: say, until: day },
    }),
  ),
});
export type Decisions = z.infer<typeof decisions>;
export const UNDECIDED: Decisions = {
  ...{ format: 'klang-decisions/1', paused: [], withdrawn: [], unfit: [] },
  ...{ resumed: [], floors: {}, byItself: [], accepted: [] },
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
