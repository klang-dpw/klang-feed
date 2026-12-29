/**
 * The manifest of a `.klang-package`, version 1 (spec/package/klang-package-1.md): what a plugin is, and how to install it.
 *
 * Writing is strict and reading is tolerant. A field this reader doesn't know is dropped. Something it doesn't know
 * *how to use* (a bundle format, a way to install, a build system) is left out and named in `left`, so a later package
 * still shows its page here. Only a change that would be misread gets another `format`.
 *
 * So the limits are the writer's. A later writer may raise one, and this one must go on reading what it writes: the reader
 * has only the ceilings that keep it safe, and those are fixed for as long as there is a version 1.
 */
import * as z from 'zod/mini';
import { canonical } from './canonical.ts';
import { examplesOf } from './media.ts';
import { componentKey, isNativeId } from './native-id.ts';
import { PLAIN } from './plain.ts';
import { PackageProblem } from './problem.ts';
import { wrongWith } from './said.ts';
import { LOOKERS, TELLS, VOCABULARY, type Vocabulary, wrongInLooks } from './traits.ts';
import { isOddlyWritten } from './videos.ts';

const FORMAT = 'klang-package/1';
/** The reader's too. It bounds every text and list in a manifest. */
export const MAX_MANIFEST_BYTES = 64 * 1024;
/** The writer's. */
const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
const MAX_SOUND_BYTES = 2 * 1024 * 1024;
const SOUND_RATE = 48_000;
const MAX_SOUND_SECONDS = 15;
const MAX_EXAMPLES = 4;
const MAX_NOTES_BYTES = 32 * 1024;
/** The reader's too: what a picture may take up once it is drawn. */
const MAX_SIDE = 8192;

const ARCHITECTURES = ['arm64', 'x86_64'] as const;
const ARCHIVES = ['zip', 'dmg', 'pkg'] as const;
const KINDS = ['effect', 'instrument', 'midi'] as const;
const LEVELS = ['notarized', 'developer-id', 'ad-hoc', 'none'] as const;
/** The formats of version 1, with how a bundle of each is named. */
const EXTENSION = { AU: '.component', VST3: '.vst3', CLAP: '.clap' } as const;
const FORMATS = Object.keys(EXTENSION) as (keyof typeof EXTENSION)[];
/** What a way to install may ask of an installer (`requires`). Nothing yet. */
const CAN: readonly string[] = [];
/** The types of media, with what each is there for. */
const ROLES = {
  'image/webp': ['interface', 'artwork'],
  'audio/flac': ['before', 'example'],
  'audio/midi': ['notes'],
} as const;
const MEDIA = Object.keys(ROLES);
const ORIGINS = ['human', 'ai-assisted', 'unknown'] as const;
const BASES = ['licence', 'agreement', 'own'] as const;
const SYSTEMS = ['klang', 'cmake'] as const;
/** Below the person's Library, where a plugin may keep a folder of its own. */
const OWN_FOLDER = /^(?:Application Support|Audio\/Presets)\//;
/** Where a maker's file may come from. Another host is added after a look at how it names and keeps its files. */
const MAKERS_FILE =
  /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/releases\/download\/((?:[\w.+-]|%[0-9A-Fa-f]{2})+)\/((?:[\w.+-]|%[0-9A-Fa-f]{2})+)$/;
/**
 * Whether an address is one a maker's file may come from. One that a browser would turn into another one, as with `..`,
 * is not the one it looks like.
 */
export const isMakersFile = (value: string) =>
  value.length <= 2048 &&
  (MAKERS_FILE.exec(value)
    ?.slice(1)
    .every((part) => !/^\.{1,2}$/.test(part.replace(/%2e/gi, '.'))) ??
    false);

const PROSE = /^(?:[^\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>]|[\u200c\u200d]|\n)+$/u;
/** Below a folder, never out of it. */
const PATH = /^(?!.*(?:^|\/)\.{0,2}(?:\/|$))[^\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>]+$/u;
/** By its form alone, so every reader answers alike: a host of names with dots between, the last no number. */
const ADDRESS =
  /^https:\/\/(?=[A-Za-z0-9.-]{1,253}(?:[/?#]|$))(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:[/?#][\x21-\x3b\x3d\x3f-\x5b\x5d-\x7e]*)?$/;
/** Whether a package may name this address: https, no name, password or port, and plain characters. */
export const isAddress = (value: string): boolean => value.length <= 2048 && ADDRESS.test(value);
const BUNDLE = /^[\p{L}\p{N}][^/\\:<>\u2028\u2029\p{C}]{0,120}\.(?:component|vst3|clap)$/u;

/** `writing`: with the limits a package is written to. Reading has none but its ceilings. */
function createSchema(writing: boolean) {
  const upTo = (limit: number, ceiling = Number.MAX_SAFE_INTEGER) => (writing ? limit : ceiling);
  const text = (form: RegExp) => (most: number) =>
    z.string().check(z.maxLength(upTo(most)), z.regex(form, 'Plain text only'));
  const plain = text(PLAIN);
  const prose = text(PROSE);
  const name = plain(180);
  const line = plain(320);
  const digest = z.string().check(z.regex(/^[a-f0-9]{64}$/));
  const whole = (most: number) => z.number().check(z.int(), z.minimum(1), z.maximum(most));
  const bytes = (most: number) => whole(upTo(most));
  const macos = z.string().check(z.regex(/^\d{1,6}(\.\d{1,6}){0,2}$/));
  const list = <T extends z.core.$ZodType>(of: T, most: number, least = 0) =>
    z.array(of).check(z.minLength(least), z.maxLength(upTo(most)));
  /** One set of words has one writing, or one package would have two digests. */
  const set = <T extends string>(of: readonly T[]) =>
    z.array(z.enum(of)).check(
      z.minLength(1),
      z.refine(
        (all) => all.every((each, index) => index === 0 || (all[index - 1] ?? '') < each),
        'In order, each once',
      ),
    );
  const address = z
    .string()
    .check(
      z.maxLength(2048),
      z.regex(ADDRESS, 'An https address, without a name, password or port'),
    );
  const path = z.string().check(z.maxLength(512), z.regex(PATH, 'A path below its folder'));
  /** A folder of the plugin's own, below the person's Library. */
  const place = path.check(z.regex(OWN_FOLDER));

  const picture = z.object({
    sha256: digest,
    bytes: bytes(MAX_PICTURE_BYTES),
    type: z.literal('image/webp'),
    role: z.enum(ROLES['image/webp']),
    width: whole(MAX_SIDE),
    height: whole(MAX_SIDE),
    alt: line,
    /** Shown under it: one sentence, where `alt` is for who can't see it. */
    caption: z.optional(plain(200)),
    credit: name,
  });
  const recording = {
    sha256: digest,
    bytes: bytes(MAX_SOUND_BYTES),
    type: z.literal('audio/flac'),
    rate: z
      .number()
      .check(z.int(), z.minimum(writing ? SOUND_RATE : 8000), z.maximum(upTo(SOUND_RATE, 384_000))),
    channels: whole(upTo(2, 8)),
    /** Of one channel. FLAC itself can't say more than the reader's. */
    frames: whole(upTo(SOUND_RATE * MAX_SOUND_SECONDS, 2 ** 36 - 1)),
    credit: name,
  };
  const before = z.object({ ...recording, role: z.literal('before') });
  const example = z.object({
    ...recording,
    role: z.literal('example'),
    title: plain(80),
    /** What to listen for. */
    alt: line,
    /** Which plugin of the package, and the version it was recorded with. */
    plugin: name,
    version: plain(40),
    /** Where its controls were, in words; null: as it comes. */
    settings: z.nullable(line),
    /** Whether both sides were made equally loud. */
    matched: z.boolean(),
    before: z.nullable(digest),
    /** The MIDI file it plays. */
    notes: z.optional(digest),
    /** Where its controls were, exactly: whoever has the plugin can start from there. */
    start: z.optional(
      z.object({
        /** The preset of the plugin's own that was chosen first. */
        program: z.nullable(name),
        set: list(
          z.object({
            /** As the format of `component` has it: a number of an Audio Unit, a VST3 or a CLAP. */
            id: z.string().check(z.regex(/^\d{1,20}$/)),
            name,
            /** In the control's own range, as that format has it. */
            value: z.number(),
            says: name,
          }),
          64,
        ),
        /** Which of the package's components those numbers are of. */
        format: z.enum(FORMATS),
        nativeId: z.string(),
      }),
    ),
  });
  const notes = z.object({
    sha256: digest,
    bytes: bytes(MAX_NOTES_BYTES),
    type: z.literal('audio/midi'),
    role: z.literal('notes'),
    /** Whose the music is, with its terms. */
    credit: name,
  });

  const bundle = z
    .object({
      name: z.string().check(z.regex(BUNDLE, 'The name of a bundle')),
      format: z.enum(FORMATS),
      minimumMacos: macos,
      /** On disk. Where the files for each processor differ, the larger. */
      bytes: bytes(4_000_000_000),
      /** What the bundle says of itself, which some releases forget to raise. */
      reportedVersion: z.nullable(name),
      components: list(z.object({ nativeId: z.string(), name, plugin: name }), 128, 1),
    })
    .check(
      z.refine((each) => each.name.endsWith(EXTENSION[each.format]), 'Its name ends as its format'),
      z.refine(
        ({ format, components }) =>
          components.every(({ nativeId }) => isNativeId(format, nativeId)),
        'A native ID of that format, in small letters',
      ),
    );

  const signing = z.object({
    bundle: z.string(),
    for: set(ARCHITECTURES),
    /** Of the code. One file for both processors can have signed code for one of them alone. */
    level: z.enum(LEVELS),
    /** Whether the bundle as a whole is signed, and still as it was signed. */
    sealed: z.boolean(),
    team: z.nullable(z.string().check(z.regex(/^[A-Z0-9]{10}$/))),
  });
  const file = z.object({
    for: set(ARCHITECTURES),
    archive: z.enum(ARCHIVES),
    bytes: bytes(2_000_000_000),
    sha256: digest,
    url: z.nullable(address),
  });
  const permission = z.object({
    basis: z.enum(BASES),
    reference: z.nullable(line),
    source: z.nullable(
      z.object({ sha256: digest, bytes: bytes(2_000_000_000), archive: z.literal('zip') }),
    ),
  });
  const any = {
    requires: z.optional(list(plain(40), 8)),
    gives: z.optional(set(FORMATS)),
    /** Where in the files, or in what was built, each folder of `contents.data` lies. */
    data: list(z.object({ from: path, to: place }), 16),
  };
  const word = z.string().check(z.regex(/^[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,79}$/));
  const readyMade = z.object({
    how: z.literal('ready-made'),
    ...any,
    files: list(file, 8, 1),
    signing: list(signing, 64),
    permission: z.nullable(permission),
  });
  const source = z.object({
    how: z.literal('source'),
    ...any,
    repository: address,
    commit: z.string().check(z.regex(/^[a-f0-9]{40}([a-f0-9]{24})?$/)),
    recipe: z.discriminatedUnion('system', [
      z.object({ system: z.literal('klang'), buildKit: word }),
      z.object({
        system: z.literal('cmake'),
        minimum: macos,
        options: z
          .record(word, plain(200))
          .check(z.refine((all) => Object.keys(all).length <= upTo(32), 'At most 32 options')),
        targets: list(word, 16, 1),
      }),
    ]),
  });

  /** Somebody looked for what it does that a person may want to know, and this is what they found (traits.ts). */
  const look = z.object({
    by: z.nullable(z.enum(LOOKERS)),
    /** Of the plugin they looked at, which a later package may still carry. */
    version: plain(40),
    found: list(
      z.object({
        kind: z
          .string()
          .check(z.maxLength(80), z.regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/, 'A kind of trait')),
        tell: z.enum(TELLS),
        /** In plain words, for a reader that doesn't know the kind or a word of its details. */
        what: line,
        details: z.record(z.string(), z.unknown()),
      }),
      16,
    ),
  });

  return z.object({
    format: z.literal(FORMAT),
    id: z
      .string()
      .check(z.regex(/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?\/[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/)),
    revision: whole(1_000_000_000),
    product: z.object({
      name,
      maker: name,
      tagline: plain(140),
      summary: plain(600),
      description: prose(8000),
      features: list(line, 16),
      categories: list(plain(100), 16),
      notes: list(line, 8),
      /** What it is good for: a source and what it does for it. */
      goodFor: z.optional(list(plain(120), 6)),
      /** What its main controls do to the sound, in a person's words. */
      controls: z.optional(list(z.object({ name: plain(80), does: plain(200) }), 12)),
    }),
    links: z.object({
      website: z.nullable(address),
      manual: z.nullable(address),
      source: z.nullable(address),
      /** Where it is seen and heard at work, the best first. They stay where they are: a page plays them from there. */
      videos: z.optional(
        list(
          z.object({
            url: address,
            /** What it shows, in the page's own words and not the video's. */
            title: plain(120),
            /** Whose it is, as they are called there. */
            by: name,
            /** What is spoken in it; null: nothing. */
            language: z.nullable(
              z.string().check(z.regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'A language, as “en”')),
            ),
            /** The second at which it comes to the plugin. */
            start: z.optional(whole(86_400)),
          }),
          4,
        ),
      ),
      /** Where its maker asks to be supported, by their own choice first. No reader takes money, or says what was given. */
      support: z.optional(list(address, 4)),
    }),
    licence: z.object({
      plugin: z.nullable(name),
      source: z.nullable(name),
      texts: list(address, 8),
      mustAccept: z.boolean(),
      copyright: z.nullable(line),
      /** Parts under terms of their own. Without a licence: the project says which. */
      thirdParty: list(z.object({ name: line, licence: z.nullable(name) }), 16),
    }),
    media: list(z.discriminatedUnion('role', [picture, before, example, notes]), 16),
    release: z.nullable(
      z.object({
        version: plain(40),
        tag: z.nullable(name),
        publishedAt: z.iso.date(),
        notes: z.nullable(prose(8000)),
        askFirst: z.nullable(line),
        alsoOffers: list(plain(40), 16),
      }),
    ),
    contents: z.object({
      plugins: list(
        z.object({
          name,
          kind: z.nullable(z.enum(KINDS)),
          /** The presets it brings, as a host sees them: how many, and what some are called. */
          presets: z.optional(z.object({ count: whole(100_000), names: list(plain(80), 24) })),
        }),
        32,
        1,
      ),
      bundles: list(bundle, 32),
      data: list(
        z.object({
          to: place,
          purpose: line,
          /** On disk, all its files together. */
          bytes: z.optional(bytes(4_000_000_000)),
        }),
        16,
      ),
    }),
    install: list(z.discriminatedUnion('how', [readyMade, source]), 8),
    looked: z.optional(list(look, 4)),
    updates: z.nullable(
      z.object({ repository: address, tagPrefix: z.nullable(name), rolling: z.boolean() }),
    ),
    provenance: z.object({
      origin: z.enum(ORIGINS),
      madeWith: z.object({ name, version: name }),
      sources: list(z.object({ title: line, url: address }), 32),
    }),
  });
}
const cached = new Map<boolean, ReturnType<typeof createSchema>>();
function schemaFor(writing: boolean) {
  const schema = cached.get(writing) ?? createSchema(writing);
  cached.set(writing, schema);
  return schema;
}
/** The shape a package is written in, for the JSON Schema. `writeManifest` also holds its fields against each other. */
export const manifestSchema = () => schemaFor(true);
/** The shape of a manifest that was read: for a boundary it crosses afterwards. */
export const readManifestSchema = () => schemaFor(false);
export type KlangPackage = z.infer<ReturnType<typeof createSchema>>;
export type ReadyMade = Extract<KlangPackage['install'][number], { how: 'ready-made' }>;

/**
 * One writing for all names a Mac's disk takes for one. It folds case fully: `ß` and `SS` are one name there, which
 * small letters alone don't show. `ẞ` needs small letters first, and `ß` capitals after.
 */
export const onDisk = (name: string) =>
  name.normalize('NFD').toLowerCase().toUpperCase().normalize('NFD').toLowerCase().normalize('NFC');

/** In what an example and what it is heard against are the same: a person switches between them in the middle. */
const LIKE = ['rate', 'channels', 'frames'] as const;

/** What fields can't say alone. Each is a sentence about what is wrong. */
function disagreements(of: KlangPackage): string[] {
  const { contents, install, release, licence } = of;
  const wrong: string[] = [];
  const once = (what: string, all: readonly string[]) => {
    const twice = all.find((each, index) => all.indexOf(each) !== index);
    if (twice !== undefined) wrong.push(`${what} ${twice} is named twice`);
  };
  const keys = contents.bundles.flatMap(({ format, components }) =>
    components.map(({ nativeId }) => componentKey(format, nativeId)),
  );
  once('native ID', keys);
  once(
    'bundle',
    contents.bundles.map(({ name }) => onDisk(name)),
  );
  once(
    'plugin',
    contents.plugins.map(({ name }) => name),
  );
  const folders = contents.data.map(({ to }) => onDisk(to));
  once('data folder', folders);
  const inner = folders.find((each) => folders.some((other) => each.startsWith(`${other}/`)));
  if (inner) wrong.push(`${inner} lies in another data folder`);
  // Nobody's folder but its own: a package may not reach into another app's.
  const own = new Set(
    [of.product.maker, of.product.name, ...contents.plugins.map(({ name }) => name)].map(onDisk),
  );
  for (const { to } of contents.data)
    if (!own.has(onDisk(to.replace(OWN_FOLDER, '').split('/')[0] ?? '')))
      wrong.push(`${to} is not named after the plugin or its maker`);
  once(
    'picture or sound',
    of.media.map(({ sha256 }) => sha256),
  );
  const plugins = new Set(contents.plugins.map(({ name }) => name));
  for (const { example, before } of examplesOf(of)) {
    if (!plugins.has(example.plugin))
      wrong.push(`an example is of ${example.plugin}, which is no plugin`);
    if (before && LIKE.some((field) => before[field] !== example[field]))
      wrong.push(`${example.title} and what it is heard against are not alike in length and form`);
    const { start } = example;
    if (start && !isNativeId(start.format, start.nativeId))
      wrong.push(`${example.title} starts from a plugin that is none of ${start.format}`);
  }
  for (const { plugin } of contents.bundles.flatMap(({ components }) => components))
    if (!plugins.has(plugin)) wrong.push(`a component belongs to ${plugin}, which is no plugin`);

  if (install.length) {
    if (!release) wrong.push('a way to install needs a release');
    if (!licence.plugin) wrong.push('a way to install needs the plugin’s licence');
    if (!contents.bundles.length) wrong.push('a way to install needs a bundle');
  }
  for (const way of install) {
    const gives = contents.bundles.filter(({ format }) => way.gives?.includes(format) ?? true);
    if (!gives.length) wrong.push('a way to install gives no bundle');
    for (const { to } of contents.data)
      if (way.data.filter((each) => each.to === to).length !== 1)
        wrong.push(`a way to install doesn’t say once where ${to} lies`);
    if (way.data.some(({ to }) => !contents.data.some((each) => each.to === to)))
      wrong.push('a way to install has a folder the contents don’t name');
    if (way.how !== 'ready-made') continue;
    once(
      'file',
      way.files.map(({ sha256 }) => sha256),
    );
    if (!way.permission && way.files.some(({ url }) => !url))
      wrong.push('a file has neither an address nor a permission to pass it on');
    const macs = new Set(way.files.flatMap((each) => each.for));
    for (const { name } of gives)
      for (const mac of macs)
        if (
          way.signing.filter((each) => each.bundle === name && each.for.includes(mac)).length !== 1
        )
          wrong.push(`how ${name} is signed for ${mac} is not said once`);
    for (const { bundle, level, team, sealed } of way.signing) {
      if (!gives.some(({ name }) => name === bundle))
        wrong.push(`${bundle} is signed, but not given`);
      const apple = level === 'notarized' || level === 'developer-id';
      if (apple !== (team !== null)) wrong.push(`${bundle} has a team exactly when Apple knows it`);
      if (level === 'notarized' && !sealed) wrong.push(`${bundle} can’t be notarized and changed`);
      if (level === 'none' && sealed) wrong.push(`${bundle} can’t be sealed without a signature`);
    }
  }
  return wrong;
}

/** Something a later reader can use, and this one can't: what, and the word it doesn't know. */
export interface Left {
  readonly what: 'bundle' | 'kind' | 'way' | 'media' | 'folder';
  readonly word: string;
}
type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {};
const items = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);
/** A word that is none of the known ones; what is not even a word is the schema's to refuse. */
const unknownWord = (value: unknown, known: readonly string[]): string | null =>
  typeof value === 'string' && !known.includes(value) ? value : null;

const onlyKnown = (value: unknown, known: readonly string[]): unknown =>
  Array.isArray(value) ? value.filter((each) => unknownWord(each, known) === null) : value;
const nothing = (value: unknown) => Array.isArray(value) && value.length === 0;

/** Without what this reader doesn't know how to use. */
function usable(raw: Fields): { value: Fields; left: Left[] } {
  const left: Left[] = [];
  const leave = (what: Left['what'], word: string | null): boolean => {
    if (word === null) return false;
    // It is shown to a person, and nobody has checked it.
    left.push({ what, word: PLAIN.test(word) ? word.slice(0, 80) : 'something unreadable' });
    return true;
  };
  /** Of files and signatures: what is for another processor alone is no loss to this Mac. */
  const forMacs = (all: unknown): unknown =>
    Array.isArray(all)
      ? all.flatMap((each) => {
          const of = { ...fields(each), for: onlyKnown(fields(each).for, ARCHITECTURES) };
          return nothing(of.for) && !nothing(fields(each).for) ? [] : [of];
        })
      : all;
  const contents = fields(raw.contents);
  const elsewhere = (to: unknown) => (typeof to === 'string' && !OWN_FOLDER.test(to) ? to : null);
  const data = items(contents.data).filter(({ to }) => !leave('folder', elsewhere(to)));
  const gone = new Set<unknown>();
  const bundles = items(contents.bundles).filter((each) => {
    const leaves = leave('bundle', unknownWord(each.format, FORMATS));
    if (leaves) gone.add(each.name);
    return !leaves;
  });
  const plugins = items(contents.plugins).map((each) =>
    leave('kind', unknownWord(each.kind, KINDS)) ? { ...each, kind: null } : each,
  );
  const install = items(raw.install).flatMap((way) => {
    const { how, requires, gives, recipe, permission } = way;
    const elsewhereHosted = (url: unknown) => typeof url === 'string' && !isMakersFile(url);
    const carriable = how === 'ready-made' && fields(permission) === permission;
    const named = forMacs(way.files);
    // Where the file may be passed on, it can still come from the package or a feed.
    const files =
      carriable && Array.isArray(named)
        ? items(named).map((file) => (elsewhereHosted(file.url) ? { ...file, url: null } : file))
        : named;
    const signing = forMacs(way.signing);
    const words = [
      unknownWord(how, ['ready-made', 'source']),
      ...(Array.isArray(requires) ? requires.map((each) => unknownWord(each, CAN)) : []),
      how === 'source' ? unknownWord(fields(recipe).system, SYSTEMS) : null,
      how === 'ready-made' ? unknownWord(fields(permission).basis, BASES) : null,
      how === 'ready-made' ? unknownWord(fields(fields(permission).source).archive, ['zip']) : null,
      ...items(files).flatMap((file) => [
        unknownWord(file.archive, ARCHIVES),
        elsewhereHosted(file.url) ? (file.url as string) : null,
      ]),
      nothing(files) && !nothing(way.files) ? 'another processor' : null,
      ...items(signing)
        .filter((each) => !gone.has(each.bundle))
        .map(({ level }) => unknownWord(level, LEVELS)),
      // Without its files it may not work.
      ...items(way.data).map(({ to }) => elsewhere(to)),
    ].filter((each) => each !== null);
    if (leave('way', words[0] ?? null)) return [];
    const next = { ...way };
    if ('files' in way) next.files = files;
    if ('gives' in way) next.gives = onlyKnown(gives, FORMATS);
    if ('signing' in way)
      next.signing = Array.isArray(signing)
        ? signing.filter((each) => !gone.has(fields(each).bundle))
        : signing;
    // It gives nothing but what was left out already.
    return (bundles.length || !gone.size) && !(nothing(next.gives) && !nothing(gives))
      ? [next]
      : [];
  });
  const known = items(raw.media)
    .map((each) => ({ ...each }) as Fields)
    .filter(
      ({ type, role }) =>
        !leave('media', unknownWord(type, MEDIA)) &&
        !leave('media', unknownWord(role, ROLES[type as keyof typeof ROLES] ?? [])),
    );
  const heardAgainst = new Set(
    known.filter(({ role }) => role === 'before').map(({ sha256 }) => sha256),
  );
  // Heard alone it would say something else than it was made to.
  const media = known.filter(
    ({ role, before }) =>
      !leave(
        'media',
        role === 'example' && typeof before === 'string' && !heardAgainst.has(before) ? role : null,
      ),
  );
  // Heard as before; only where it starts from is of a kind nobody here can set.
  for (const each of media)
    if (unknownWord(fields(each.start).format, FORMATS) !== null) delete each.start;
  const value: Fields = { ...raw };
  if (Array.isArray(raw.install)) value.install = install;
  if (Array.isArray(raw.media)) value.media = media;
  // A caution is never left out for a word nobody here knows.
  if (Array.isArray(raw.looked))
    value.looked = items(raw.looked).map((look) => ({
      ...look,
      ...(unknownWord(look.by, LOOKERS) !== null ? { by: null } : {}),
      ...(Array.isArray(look.found)
        ? {
            found: items(look.found).map((trait) =>
              unknownWord(trait.tell, TELLS) !== null
                ? { ...trait, tell: 'before-installing' }
                : trait,
            ),
          }
        : {}),
    }));
  const { origin } = fields(raw.provenance);
  if (unknownWord(origin, ORIGINS) !== null)
    value.provenance = { ...fields(raw.provenance), origin: 'unknown' };
  if (raw.contents === contents)
    value.contents = {
      ...contents,
      ...(Array.isArray(contents.bundles) ? { bundles } : {}),
      ...(Array.isArray(contents.plugins) ? { plugins } : {}),
      ...(Array.isArray(contents.data) ? { data } : {}),
    };
  return { value, left };
}

/** A file, picture or sound the manifest names, also of a kind this reader doesn't know: nothing travels unseen. */
interface Named {
  readonly sha256: string;
  readonly bytes: number;
}
/** A file of the plugin, once for each way that names it. */
export interface NamedFile extends Named {
  /** Null in a way this reader doesn't know, which says by itself what it needs. */
  readonly readyMade: { readonly archive: unknown; readonly permitted: boolean } | null;
}
export interface ReadManifest {
  readonly manifest: KlangPackage;
  /** What a later reader could use of it. */
  readonly left: readonly Left[];
  /** Every way it offers needs a later reader. */
  readonly needsNewer: boolean;
  /** The SHA-256 of its bytes: the package's identity. */
  readonly digest: string;
  readonly named: {
    readonly media: readonly (Named & { readonly type: unknown })[];
    readonly files: readonly NamedFile[];
    /** Every plugin file and source any way names, also a way left out: what a feed may have withdrawn. */
    readonly digests: readonly string[];
  };
}

const refuse = (why: string) => new PackageProblem('manifest', `The manifest is wrong: ${why}.`);

export async function readManifest(bytes: Uint8Array<ArrayBuffer>): Promise<ReadManifest> {
  if (bytes.length > MAX_MANIFEST_BYTES)
    throw new PackageProblem('too-large', 'The manifest is larger than 64 KB.');
  let raw: unknown;
  let text: string;
  let oneWay: boolean;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    raw = JSON.parse(text);
    oneWay = canonical(raw) === text;
  } catch {
    throw refuse('it is not JSON');
  }
  const { format } = fields(raw);
  if (typeof format !== 'string' || !/^klang-package\/\d{1,6}$/.test(format))
    throw new PackageProblem('not-a-package', 'This is not a Klang package.');
  if (format !== FORMAT)
    throw new PackageProblem('newer', 'This package was written for a newer reader.');
  if (!oneWay) throw refuse('it is not written the one way a manifest is');
  const { value, left } = usable(fields(raw));
  const read = schemaFor(false).safeParse(value);
  if (!read.success) throw refuse(wrongWith(read.error));
  const [first] = disagreements(read.data);
  if (first) throw refuse(first);
  const named = ({ sha256, bytes: size }: Fields): Named[] =>
    typeof sha256 === 'string' && typeof size === 'number' ? [{ sha256, bytes: size }] : [];
  return {
    manifest: read.data,
    left,
    needsNewer: items(fields(raw).install).length > 0 && !read.data.install.length,
    digest: hex(await crypto.subtle.digest('SHA-256', bytes)),
    named: {
      media: items(fields(raw).media).flatMap((each) =>
        named(each).map((one) => ({ ...one, type: each.type })),
      ),
      digests: items(fields(raw).install)
        .flatMap(({ files, permission }) => [...items(files), fields(fields(permission).source)])
        .flatMap(({ sha256 }) => (typeof sha256 === 'string' ? [sha256] : [])),
      // Source is fetched, never carried.
      files: items(fields(raw).install).flatMap(({ how, files, permission }) =>
        (how === 'source' ? [] : items(files)).flatMap((file) =>
          named(file).map((each) => ({
            ...each,
            readyMade:
              how === 'ready-made' ? { archive: file.archive, permitted: !!permission } : null,
          })),
        ),
      ),
    },
  };
}
const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** The manifest's bytes. Refuses what a reader would drop or leave out, so a typing mistake is found before it is sent. */
export async function writeManifest(
  value: unknown,
  vocabulary: Vocabulary = VOCABULARY,
): Promise<Uint8Array<ArrayBuffer>> {
  let text: string;
  try {
    text = canonical(value);
  } catch (error) {
    throw refuse(error instanceof Error ? error.message : String(error));
  }
  const bytes = new TextEncoder().encode(text);
  const { manifest, left } = await readManifest(bytes);
  const [odd] = left;
  if (odd?.what === 'media' && odd.word === 'example')
    throw refuse('an example is heard against a sound it doesn’t have');
  if (odd) throw refuse(`${odd.word} is no ${odd.what} of version 1`);
  if (manifest.contents.plugins.some(({ kind }) => kind === null))
    throw refuse('a plugin has no kind');
  // A reader takes such an address for none where the file may be passed on; whoever writes it meant it.
  const [host] = items(fields(value).install)
    .flatMap(({ files }) => items(files))
    .flatMap(({ url }) => (typeof url === 'string' && !isMakersFile(url) ? [url] : []));
  if (host !== undefined)
    throw refuse(
      `${host} is no address that every reader fetches files from: those are GitHub releases. Or say that the file may be passed on, for a feed to serve it`,
    );
  const [unknown] = unknownFields(value, manifest);
  if (unknown) throw refuse(`${unknown} is not a field of it`);
  const videos = (manifest.links.videos ?? []).map(({ url }) => url);
  if (new Set(videos).size < videos.length) throw refuse('it names a video twice');
  const oddly = videos.find(isOddlyWritten);
  if (oddly !== undefined)
    throw refuse(
      `a video of YouTube is written https://www.youtube.com/watch?v= and its eleven signs, and ${oddly} isn’t`,
    );
  const support = manifest.links.support ?? [];
  if (new Set(support).size < support.length) throw refuse('it names a page for support twice');
  const examples = examplesOf(manifest);
  if (examples.length > MAX_EXAMPLES) throw refuse(`it has more than ${MAX_EXAMPLES} examples`);
  const heard = new Set(examples.map(({ before }) => before));
  if (manifest.media.some((each) => each.role === 'before' && !heard.has(each)))
    throw refuse('a sound is there to be heard against, and no example is');
  const played = new Set(examples.map(({ notes }) => notes));
  if (manifest.media.some((each) => each.role === 'notes' && !played.has(each)))
    throw refuse('it has notes that no example plays');
  if (examples.some(({ example, notes }) => example.notes && !notes))
    throw refuse('an example plays notes it doesn’t have');
  const within = manifestSchema().safeParse(value);
  if (!within.success) throw refuse(wrongWith(within.error));
  const [inLooks] = wrongInLooks(manifest, vocabulary);
  if (inLooks) throw refuse(inLooks);
  return bytes;
}

/** The paths `read` lacks of what was `written`. */
function unknownFields(written: unknown, read: unknown, path = ''): string[] {
  if (written === null || typeof written !== 'object') return [];
  return Object.entries(written).flatMap(([name, value]) => {
    const at = path ? `${path}.${name}` : name;
    const known = read as Fields;
    return Object.hasOwn(known, name) ? unknownFields(value, known[name], at) : [at];
  });
}
