/** May it go on this Mac, and what must the person know first (klang-package/1 §8). */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  type Answers,
  answersOf,
  type Here,
  type KlangPackage,
  type Mac,
  notesBeside,
  readManifest,
  VOCABULARY,
  type Vocabulary,
  writeManifest,
} from '../src/index.ts';
import { DESCRIBES, ONE, readyMade } from './examples.ts';

const MAC: Mac = { processor: 'arm64', macos: '15.7.1' };
type Found = NonNullable<KlangPackage['looked']>[number]['found'][number];
const USAGE: Found = {
  ...{ kind: 'sends.usage', tell: 'before-installing' },
  what: 'Sends anonymous usage reports to its maker once a day, until you turn that off.',
  details: { as: 'anonymous', often: 'daily', when: 'by-default', off: 'in-settings' },
};
const UPDATES: Found = {
  ...{ kind: 'looks-for.updates', tell: 'page', what: 'Looks for a new version once a day.' },
  details: { often: 'daily' },
};
const having = (found: Found[], over: Partial<KlangPackage> = {}): KlangPackage => ({
  ...ONE,
  product: {
    ...ONE.product,
    notes: found.filter(({ tell }) => tell !== 'page').map(({ what }) => what),
  },
  looked: [{ by: 'reviewer', version: '1.2.0', found }],
  ...over,
});
const asked = (
  manifest: KlangPackage,
  mac: Mac | null = MAC,
  here: Here | null = null,
  vocabulary?: Vocabulary,
) => answersOf({ manifest, needsNewer: false }, mac, here, vocabulary);
const told = ({ answers }: Answers): string[] =>
  answers.filter(({ tell }) => tell === 'before-installing').map((each) => each.told);
const kinds = (all: readonly { kind: string }[]) => all.map(({ kind }) => kind);
const refused = (manifest: unknown, why: RegExp, vocabulary?: Vocabulary) =>
  assert.rejects(writeManifest(manifest, vocabulary), why);

test('a trait is worded by the vocabulary, and told as early as it says', () => {
  const { answers, asks, cannot, looks } = asked(having([UPDATES, USAGE]));
  assert.deepStrictEqual(
    answers.map(({ tell, says }) => [tell, says]),
    [
      [
        'before-installing',
        'Sends anonymous usage reports to its maker, once a day. You can turn this off in its settings.',
      ],
      ['page', 'Made for every Mac, with Apple silicon or Intel.'],
      ['page', 'Needs macOS 11.0 or later.'],
      ['page', 'Looks for a new version of itself, once a day.'],
      ['page', 'Checked by Apple.'],
      ['page', 'Comes as VST3.'],
      ['page', 'A download of 3 KB, and 11 MB once it is installed.'],
    ],
  );
  assert.deepStrictEqual([kinds(asks), cannot], [['sends.usage'], null]);
  assert.deepStrictEqual(looks, [{ by: 'reviewer', version: '1.2.0' }]);
  assert.deepStrictEqual(answers[0]?.look, looks[0]);
});

test('that nobody looked is another answer than that nothing was found', () => {
  assert.deepStrictEqual(asked(ONE).looks, []);
  const { looks, asks } = asked(having([]));
  assert.deepStrictEqual([looks.length, asks], [1, []]);
});

test('what isn’t known is told rather than left out', async () => {
  const later = having([
    { ...USAGE, details: { when: 'at-night' } },
    { kind: 'plays.adverts', tell: 'before-installing', what: 'Plays adverts.', details: { x: 1 } },
    { kind: 'sends.crashes', tell: 'page', what: 'Sends crash reports.', details: {} },
  ]);
  const raw = structuredClone(later) as unknown as Record<string, never[]>;
  Object.assign((raw.looked as unknown as object[])[0] as object, { by: 'an-ear' });
  // As a later writer has it, which this one refuses.
  const { canonical } = await import('../src/canonical.ts');
  const { manifest, left } = await readManifest(new TextEncoder().encode(canonical(raw)));
  assert.deepStrictEqual(left, []);
  assert.deepStrictEqual(
    asked(manifest).asks.map(({ says, look }) => [says, look?.by]),
    [
      [USAGE.what, null],
      // Its package says the page is enough. A reader may tell it earlier, and nobody said when it sends them.
      ['Sends reports to its maker when it crashes.', null],
      ['Plays adverts.', null],
    ],
  );
});

test('text in a detail is shown only where it is plain', () => {
  const to = (value: unknown) =>
    asked(having([{ ...USAGE, details: { when: 'by-default', to: value } }])).asks[0]?.says;
  assert.strictEqual(to('Example Audio'), 'Sends usage reports to Example Audio.');
  for (const odd of ['<b>us</b>', 'a\nb', 'x'.repeat(181), 7, null, ['us']])
    assert.strictEqual(to(odd), USAGE.what);
});

test('of two looks the one that tells a trait first words it, whoever wrote theirs first', () => {
  const uses = (when: string, tell: 'page' | 'before-installing') => ({
    ...{ kind: 'sends.usage', tell, what: 'Sends usage reports.' },
    details: { when },
  });
  const maker = { by: 'maker', version: '1.1.0', found: [uses('if-allowed', 'page'), UPDATES] };
  const reviewer = {
    ...{ by: 'reviewer', version: '1.2.0' },
    found: [uses('by-default', 'before-installing'), UPDATES],
  };
  for (const looked of [
    [maker, reviewer],
    [reviewer, maker],
  ]) {
    const { answers, asks } = asked({ ...having([]), looked } as KlangPackage);
    assert.deepStrictEqual(
      asks.map(({ says, look }) => [says, look?.by]),
      [['Sends usage reports to its maker.', 'reviewer']],
    );
    // Both tell this one alike: it is there once, as the first has it.
    const updates = answers.filter(({ kind }) => kind === 'looks-for.updates');
    assert.deepStrictEqual(
      updates.map(({ look }) => look?.by),
      [looked[0]?.by],
    );
  }
});

describe('what the package shows by itself', () => {
  const way = (over: object) => [{ ...readyMade, ...over }];
  const signedAs = (level: string) =>
    way({ signing: [{ ...readyMade.signing[0], level, sealed: false, team: null }] });
  const cannot = (manifest: KlangPackage, mac: Mac | null = MAC, needsNewer = false) =>
    answersOf({ manifest, needsNewer }, mac).cannot;

  test('another processor, a newer macOS, no way and a licence nobody can read stop it', () => {
    const intel = having([], {
      install: way({ files: [{ ...readyMade.files[0], for: ['x86_64'] }] }) as never,
    });
    assert.strictEqual(
      cannot(intel)?.says,
      'Made for Macs with an Intel processor. This Mac has Apple silicon.',
    );
    assert.strictEqual(cannot(intel, { ...MAC, processor: 'x86_64' }), null);
    // Shown without being on a Mac.
    assert.strictEqual(cannot(intel, null), null);
    const old = cannot(ONE, { ...MAC, macos: '10.15.7' });
    assert.deepStrictEqual(
      [old?.says, old?.details],
      ['Needs macOS 11.0 or later. This Mac has 10.15.7.', { macos: '11.0', has: '10.15.7' }],
    );
    assert.strictEqual(cannot(DESCRIBES)?.kind, 'lacks.way');
    assert.strictEqual(cannot(DESCRIBES, MAC, true)?.kind, 'needs.newer-reader');
    const licence = { ...ONE.licence, mustAccept: true };
    assert.strictEqual(cannot({ ...ONE, licence })?.kind, undefined);
    assert.strictEqual(
      cannot({ ...ONE, licence: { ...licence, texts: [] } })?.kind,
      'needs.licence-text',
    );
  });

  test('a bundle Apple hasn’t checked is told, and again only where it is signed less well', () => {
    const adHoc = { ...ONE, install: signedAs('ad-hoc') } as KlangPackage;
    const was = (level: string): Here => ({
      told: [],
      signing: [{ bundle: 'Example Gate.vst3', level }],
    });
    assert.deepStrictEqual(kinds(asked(adHoc).asks), ['signed.how']);
    for (const [level, asks] of [
      ['none', 0],
      ['ad-hoc', 0],
      ['developer-id', 1],
      ['notarized', 1],
    ] as const)
      assert.strictEqual(asked(adHoc, MAC, was(level)).asks.length, asks, level);
  });

  test('a licence is asked for with every release, and what a release asks first only of an update', () => {
    const manifest = {
      ...ONE,
      licence: { ...ONE.licence, mustAccept: true },
      release: { ...ONE.release, askFirst: 'Settings don’t open.' } as KlangPackage['release'],
    };
    const first = asked(manifest);
    assert.deepStrictEqual(kinds(first.asks), ['asks.licence']);
    const next = asked(manifest, MAC, { told: told(first), signing: [] });
    assert.deepStrictEqual(kinds(next.asks), ['asks.licence', 'asks.first']);
    assert.strictEqual(next.asks[1]?.says, 'Settings don’t open.');
  });
});

test('an update asks about what the person wasn’t told, and about nothing twice', () => {
  const quiet = having([]);
  const sends = having([USAGE]);
  const at = (manifest: KlangPackage): Here => ({
    told: told(asked(manifest)),
    signing: readyMade.signing,
  });
  assert.deepStrictEqual(kinds(asked(sends, MAC, at(quiet)).asks), ['sends.usage']);
  const again = asked(sends, MAC, at(sends));
  assert.deepStrictEqual([again.asks, again.answers[0]?.known], [[], true]);
  // The same kind, and no longer to be turned off.
  const worse = { ...USAGE, details: { ...USAGE.details, off: 'never' } };
  assert.deepStrictEqual(kinds(asked(having([worse]), MAC, at(sends)).asks), ['sends.usage']);
});

test('a writer refuses what would be told too late, or not at all', async () => {
  const one = (over: Partial<Found>) => having([{ ...USAGE, ...over }]);
  await writeManifest(one({}));
  await refused(one({ tell: 'page' }), /sends\.usage .* told before installing/);
  await writeManifest(one({ tell: 'page', details: { when: 'if-allowed' } }));
  // Nobody said when.
  await refused(one({ tell: 'page', details: {} }), /told before installing/);
  await refused(one({ kind: 'sends.usgae' }), /sends\.usgae is no kind of trait/);
  await refused(one({ kind: 'needs.macos', details: {} }), /follows from the rest/);
  await refused(one({ details: { colour: 'red' } }), /colour is no detail of sends\.usage/);
  await refused(one({ details: { when: 'always' } }), /when of sends\.usage can’t be "always"/);
  await refused({ ...one({}), product: ONE.product }, /not among the product’s notes/);
  const look = { by: 'maker', version: '1', found: [] };
  await refused({ ...ONE, looked: [look, look] }, /maker is there with two looks/);
  await refused({ ...ONE, looked: [{ ...look, by: null }] }, /doesn’t say who/);
  await refused({ ...ONE, looked: [{ ...look, by: 'a-friend' }] }, /looked/);
});

test('a note that a trait says already is not said twice', () => {
  const { product, ...rest } = having([USAGE]);
  const notes = [...product.notes, 'Best heard loud.'];
  assert.deepStrictEqual(notesBeside({ ...rest, product: { ...product, notes } }), [
    'Best heard loud.',
  ]);
});

/** One entry in the data, and nothing else, from the package to the answer that a page and an installer show. */
test('a new kind is an entry in the vocabulary', async () => {
  const purrs: Found = {
    ...{ kind: 'makes.purring', tell: 'before-installing', what: 'Purrs at night.' },
    details: { when: 'by-default' },
  };
  await refused(having([purrs]), /no kind of trait/);
  const vocabulary: Vocabulary = {
    ...VOCABULARY,
    kinds: {
      ...VOCABULARY.kinds,
      'makes.purring': {
        ...{ says: 'Purrs like a cat{when}.', tell: 'before-installing' },
        unless: { when: ['when-asked'] },
      },
    },
  };
  await refused(having([{ ...purrs, tell: 'page' }]), /told before installing/, vocabulary);
  const { manifest } = await readManifest(await writeManifest(having([purrs]), vocabulary));
  const says = (known?: Vocabulary) =>
    asked(manifest, MAC, null, known).asks.map((one) => one.says);
  assert.deepStrictEqual(says(vocabulary), ['Purrs like a cat.']);
  // Whoever has an older vocabulary tells it as early, in the package's own words.
  assert.deepStrictEqual(says(), ['Purrs at night.']);
});

test('every kind can be said without a detail, and takes only details there are', () => {
  for (const [kind, { says, unless = {}, derived }] of Object.entries(VOCABULARY.kinds)) {
    const slots = [...says.matchAll(/\{(.*?)\}/g)].map(([, name]) => name as string);
    for (const name of slots) assert.ok(VOCABULARY.details[name], `${kind}: ${name}`);
    if (derived) continue;
    const vector = join('../../../conformance/vectors/answers', `kind-${kind}.json`);
    assert.ok(existsSync(join(import.meta.dirname, vector)), `${kind} has no vector`);
    for (const name of Object.keys(unless)) assert.ok(slots.includes(name), `${kind}: ${name}`);
    const [said] = asked(having([{ kind, tell: 'page', what: 'not worded', details: {} }]))
      .answers.filter((each) => each.kind === kind)
      .map((each) => each.says);
    assert.match(said ?? '', /^[A-Z][^{}]*[a-z]\.$/, kind);
  }
});
