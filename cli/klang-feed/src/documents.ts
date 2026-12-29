/** What a feed's folder holds beside its packages: what the feed is, and what its owner decided. */
import { ID, PLAIN } from '@klang-feed/feed';
import { isAddress } from '@klang-feed/package';
import * as z from 'zod/mini';
import { canAccept } from './validate/checks.ts';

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
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** A check whose word a person may overrule. */
const warning = z.string().check(z.refine(canAccept, 'is no check that only warns'));
/**
 * A person on GitHub, or an App, whose name ends in `[bot]`. By number, as a name that is given up is anybody's: the name
 * is for people.
 */
const account = z.strictObject(
  {
    name: z
      .string()
      .check(
        z.regex(
          /^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}(?:\[bot\])?$/,
          'is no name on GitHub, which has no @',
        ),
      ),
    id: z.number().check(z.int(), z.minimum(1)),
  },
  'is written { "name": "acme-dev", "id": 1234 }: https://api.github.com/users/acme-dev says the id',
);
export type Account = z.infer<typeof account>;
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
  /** Others send packages to it, so everybody a package is from is named, and each plugin has a page (open.ts). */
  open: z._default(z.boolean(), false),
  /** Who keeps it, and what looks for new releases of its plugins, as GitHub has them: they may propose anything. */
  accounts: z._default(z.array(account), []),
  /** Names that no publisher of it may have. */
  reserved: z._default(z.array(z.string()), []),
  /** Which feed this is, once it has begun: without its roots it is damaged then, and not new. */
  identity: z._default(z.nullable(digest), null),
  /** Its last approval: without it the folder is damaged, and not one that nobody approved. */
  approved: z._default(z.nullable(revision), null),
  /** The list of its plugins (open.ts) as the tool last made it, by its digest: no proposal changes it. */
  list: z._default(z.nullable(digest), null),
});
export type Settings = z.infer<typeof settings>;

/** How a reason begins that validation found: such a pause ends by itself, and a person's never does. */
export const BY_VALIDATION = 'Validation: ';
/** `feed/decisions.json`: what a person decided about what is in the folder, each with why and since when. */
export const decisions = z.strictObject({
  format: z.literal('klang-decisions/1'),
  /** Can't be had from there for now. In force with the next publishing. */
  paused: z.array(
    z.strictObject({
      ...{ id, revision, way: place, since: time },
      reason: say.check(
        z.refine(
          (said) => !said.startsWith(BY_VALIDATION),
          `may not begin with “${BY_VALIDATION.trim()}”, as what validation finds does`,
        ),
      ),
    }),
  ),
  /** Pauses that a person ended, each by when it began: a copy of the folder that never knew of one is told from this. */
  resumed: z.array(z.strictObject({ id, revision, at: time, ends: z.array(time) })),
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

/** `publishers/<publisher>/publisher.json`: who answers for the packages below it. */
export const publisher = z
  .strictObject({
    format: z.literal('klang-publisher/1'),
    name: say,
    /** What it was called before: what its packages say that were made then. */
    formerly: z._default(z.array(say), []),
    /** It has other people's plugins, each with its maker named, and none of its own. */
    curates: z.boolean(),
    website: z.nullable(z.string().check(z.refine(isAddress, 'is no https address'))),
    /** Who may change what lies in its folder. */
    accounts: z.array(account),
    /** The Apple Developer teams that sign its plugins. */
    teams: z.array(z.string().check(z.regex(/^[A-Z0-9]{10}$/, 'is no team, as ABCDE12345'))),
    /** A domain it has shown to be its own, and when; null: none. */
    domain: z.nullable(
      z.strictObject({ name: z.string().check(z.regex(DOMAIN, 'is no domain')), since: day }),
    ),
    /** Where a security problem is told, an https address or one for mail; null: to the feed's owner. */
    contact: z.nullable(
      z
        .string()
        .check(
          z.refine(
            (to) => isAddress(to) || /^mailto:[^\s@<>]+@[^\s@<>]+$/.test(to),
            'is no https or mailto address',
          ),
        ),
    ),
  })
  .check(
    z.refine(
      ({ curates, teams }) => !curates || !teams.length,
      'one that curates has no teams of its own',
    ),
    z.refine(
      ({ curates, accounts }) => curates || accounts.length > 0,
      'a maker has an account that may change its folder',
    ),
  );
export type Publisher = z.infer<typeof publisher>;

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

/** The name of a file in `page/`, page.json among them: a path is judged by it before anybody reads the file. */
export const PAGE_FILE =
  '[a-z0-9][a-z0-9-]{0,63}\\.(?:webp|flac|wav|mid|json|xml|nam|(?:au|vst3|clap)\\.state)';

/**
 * `page/page.json` of a plugin: what its page says, shows and plays, which people and agents write. A package's page is made
 * of it (page.ts), so that it can be made again, changed and made better, whatever release it is of.
 */
const words = (most: number) =>
  z
    .string()
    .check(z.minLength(1), z.maxLength(most), z.regex(PLAIN, 'is no plain text on one line'));
const address = z.nullable(z.string().check(z.refine(isAddress, 'is no https address')));
/** A file beside it. */
const beside = (ending: string) =>
  z
    .string()
    .check(
      z.regex(
        new RegExp(`^[a-z0-9][a-z0-9-]{0,63}\\.${ending}$`),
        `is no name of a file here, as window.${ending}`,
      ),
    );
export const page = z.strictObject({
  format: z.literal('klang-page/1'),
  product: z.strictObject({
    ...{ name: words(180), maker: words(180), tagline: words(140), summary: words(600) },
    description: z.string().check(z.minLength(1), z.maxLength(8000)),
    features: z.array(words(320)),
    categories: z.array(words(100)),
    notes: z.array(words(320)),
    goodFor: z.optional(z.array(words(120))),
    controls: z.optional(z.array(z.strictObject({ name: words(80), does: words(200) }))),
  }),
  links: z.strictObject({
    ...{ website: address, manual: address, source: address },
    videos: z.optional(
      z.array(
        z.strictObject({
          url: z.string().check(z.refine(isAddress, 'is no https address')),
          ...{ title: words(120), by: words(180), language: z.nullable(words(40)) },
          start: z.optional(z.number()),
        }),
      ),
    ),
    support: z.optional(z.array(z.string().check(z.refine(isAddress, 'is no https address')))),
  }),
  pictures: z.array(
    z.strictObject({
      file: beside('webp'),
      role: z._default(z.enum(['interface', 'artwork']), 'interface'),
      alt: words(320),
      caption: z.optional(words(200)),
      credit: words(180),
    }),
  ),
  sounds: z.array(
    z.strictObject({
      title: words(80),
      /** What to listen for. */
      listen: words(320),
      /** Which of the package's plugins; without it, its only one. */
      plugin: z.optional(words(180)),
      play: z.union([
        z.strictObject({
          /** Sound to put through it: a file beside this, or one at an address, by its digest. */
          sound: z.union([
            z.string().check(z.regex(/^[a-z0-9][a-z0-9-]{0,63}\.(?:flac|wav)$/)),
            z.strictObject({
              url: z.string().check(z.refine(isAddress, 'is no https address')),
              sha256: digest,
            }),
          ]),
          from: z._default(z.number().check(z.minimum(0)), 0),
          seconds: z.number().check(z.positive()),
          /** Its tempo, for an echo or a gate that keeps time. */
          bpm: z.optional(z.number().check(z.positive())),
          credit: words(180),
        }),
        z.strictObject({ notes: beside('mid'), credit: words(180) }),
      ]),
      /**
       * What only its window can set, such as a curve that is drawn: a file beside this with settings that it saved (`page
       * <plugin> --saves <file>`), opened before anything else is set. It fits one format, which its name says: `drawn.vst3.state`.
       */
      state: z.optional(
        z.string().check(z.regex(/^[a-z0-9][a-z0-9-]{0,63}\.(?:au|vst3|clap)\.state$/)),
      ),
      /**
       * Files beside this that the state names, such as a sampler's sample: while it is recorded each lies at
       * `/private/tmp/klang-example/<name>`, the same on every Mac. Somebody's work is credited where the sound is.
       */
      files: z._default(z.array(beside('(?:wav|flac|json|xml|nam)')).check(z.maxLength(16)), []),
      /** A preset of the plugin's own, chosen before anything else is set. */
      program: z.optional(words(180)),
      /** `<control>=<words>`, in the plug-in's own, or `<control>:=<number>`; a control is its name, or `#<id>`. */
      set: z._default(z.array(words(320)), []),
      /** Where its controls are, in a person's words; without it, in the plug-in's. */
      settings: z.optional(words(320)),
      /** The change in level is what the plugin does: it stays. */
      asItIs: z._default(z.boolean(), false),
    }),
  ),
});
export type Page = z.infer<typeof page>;
export type PageSound = Page['sounds'][number];

/** `<revision>/examples.json`: how each of its sound examples was made, as nobody can tell it from the sound. */
export const recipes = z.strictObject({
  format: z.literal('klang-examples/1'),
  examples: z.array(
    z.strictObject({
      /** The example, as its package names it. */
      sha256: digest,
      /** Of all that it was made from. Whatever would be made of the same is this one. Before 0.2 there was none. */
      key: z.optional(digest),
      /** What 0.1 kept of its settings, which are in the package now. */
      set: z.optional(z.unknown()),
      /** What was played, sound or notes: the file as it was given, and which part of it. */
      material: z.strictObject({
        name: say,
        sha256: digest,
        from: z.number().check(z.minimum(0)),
        seconds: z.number().check(z.positive()),
      }),
      /** What it was played through. */
      format: z.enum(['AU', 'VST3', 'CLAP']),
      nativeId: z.string(),
      processor: z.enum(['arm64', 'x86_64']),
      /** By how much each side was made louder, in dB; null: there is none before it. */
      gains: z.strictObject({ before: z.nullable(z.number()), example: z.number() }),
      madeWith: say,
    }),
  ),
});
export type Recipe = z.infer<typeof recipes>['examples'][number];
