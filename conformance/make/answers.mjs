// Makes the vectors of klang-package/1 §8: a manifest, a Mac and what was told there before, with every answer a reader
// gives, in order. One for each kind of trait, then one for each rule.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describing, installing, readyMade } from './packer.mjs';

const OUT = join(import.meta.dirname, '..', 'vectors', 'answers');
const MAC = { processor: 'arm64', macos: '15.7.1' };
const SIGNED = [{ bundle: 'Example Gate.vst3', level: 'notarized' }];

const FIRST = 'before-installing';
const page = (kind, says) => ({ kind, tell: 'page', says, known: false });
const first = (kind, says, known = false) => ({ kind, tell: FIRST, says, known });
const cannot = (kind, says) => ({ kind, tell: 'cannot', says, known: false });
const PROCESSOR = page('needs.processor', 'Made for every Mac, with Apple silicon or Intel.');
const MACOS = page('needs.macos', 'Needs macOS 11.0 or later.');
const SIGNING = page('signed.how', 'Checked by Apple.');
const FORMATS = page('comes-as.formats', 'Comes as VST3.');
const SPACE = page('takes.space', 'A download of 1 KB, and 1 KB once it is installed.');

const vectors = [];
/** What is in `here` is what a person was told, and how its bundles were signed. */
const vector = (name, says, manifest, expect, { mac = MAC, here = null, looks } = {}) =>
  vectors.push({
    name,
    ...{ says, manifest, mac, here },
    expect: {
      answers: expect,
      looks: looks ?? (manifest.looked ?? []).map(({ by, version }) => ({ by, version })),
    },
  });
/** A package that installs, in which a reviewer found this. */
const having = (...found) => {
  const m = installing();
  m.looked = [{ by: 'reviewer', version: '1.2.0', found }];
  return m;
};
const trait = (kind, details = {}, tell = 'page') => ({
  ...{ kind, tell, what: `Its package’s own words for ${kind}.`, details },
});
/** The answers of such a package: `them`, in their places among what it shows by itself. */
const among = (...them) => {
  const early = them.filter(({ tell }) => tell !== 'page');
  return [...early, PROCESSOR, MACOS, ...them.filter((it) => !early.includes(it)), SIGNING].concat(
    FORMATS,
    SPACE,
  );
};
const kind = (name, details, tell, says) =>
  vector(
    `kind-${name}`,
    `A trait of the kind ${name}`,
    having(trait(name, details, tell)),
    among(tell === FIRST ? first(name, says) : page(name, says)),
  );

kind(
  'sends.usage',
  { as: 'anonymous', often: 'daily', when: 'by-default', off: 'in-settings' },
  FIRST,
  'Sends anonymous usage reports to its maker, once a day. You can turn this off in its settings.',
);
kind(
  'sends.crashes',
  { to: 'Example Audio', when: 'if-allowed' },
  'page',
  'Sends reports to Example Audio when it crashes, if you allow it.',
);
kind(
  'brings.installer',
  { when: 'when-asked' },
  'page',
  'Downloads an installer, when you ask it to.',
);
kind(
  'needs.content',
  { bytes: 2_400_000_000, comes: 'by-itself' },
  FIRST,
  'Needs a separate sound library, 2.4 GB, which it downloads itself.',
);
kind('reads.identity', {}, 'page', 'Reads numbers that tell your Mac from others.');
kind(
  'looks-for.updates',
  { often: 'daily', off: 'in-settings' },
  'page',
  'Looks for a new version of itself, once a day. You can turn this off in its settings.',
);

// Who looked.
vector('nobody-looked', 'Nobody looked', installing(), among());
vector('nothing-found', 'Somebody looked, and found nothing', having(), among());
{
  const m = having(trait('looks-for.updates', { often: 'daily' }));
  m.looked.push({
    ...{ by: 'maker', version: '1.1.0' },
    found: [trait('looks-for.updates', {}, FIRST), trait('reads.identity')],
  });
  vector(
    'two-looks',
    'Two looks: a kind is there once, as the look has it that tells it first',
    m,
    among(
      first('looks-for.updates', 'Looks for a new version of itself.'),
      page('reads.identity', 'Reads numbers that tell your Mac from others.'),
    ),
  );
}
{
  const m = having(trait('sends.usage', { when: 'by-default' }, FIRST));
  m.looked.unshift({
    ...{ by: 'maker', version: '1.1.0' },
    found: [trait('sends.usage', { when: 'if-allowed' })],
  });
  vector(
    'milder-maker',
    'Its maker says it asks, and a reviewer that it doesn’t: the person reads what the reviewer found',
    m,
    among(first('sends.usage', 'Sends usage reports to its maker.')),
  );
}

// What a reader doesn't know, and what it knows better.
const own = (name) => `Its package’s own words for ${name}.`;
vector(
  'later-kind',
  'Kinds a reader doesn’t know: as early as the package says, in its words, after those it knows',
  having(trait('hums.quietly', { pitch: 50 }), trait('plays.adverts', {}, FIRST)),
  [
    ...[first('plays.adverts', own('plays.adverts')), PROCESSOR, MACOS, SIGNING, FORMATS, SPACE],
    page('hums.quietly', own('hums.quietly')),
  ],
);
vector(
  'later-word',
  'A word of a detail that a reader doesn’t know: the package’s own words, and never later than what is certain',
  having(trait('sends.usage', { when: 'at-night' })),
  among(first('sends.usage', own('sends.usage'))),
);
vector(
  'later-detail',
  'A detail a reader doesn’t know is ignored',
  having(trait('reads.identity', { colour: 'red' })),
  among(page('reads.identity', 'Reads numbers that tell your Mac from others.')),
);
vector(
  'later-tell',
  'A way to tell that a reader doesn’t know is before installing',
  having(trait('reads.identity', {}, 'by-letter')),
  among(first('reads.identity', 'Reads numbers that tell your Mac from others.')),
);
{
  const m = having();
  m.looked[0].by = 'an-ear';
  const looks = [{ by: null, version: '1.2.0' }];
  vector('later-looker', 'Somebody looked whom a reader doesn’t know', m, among(), { looks });
}
vector(
  'told-too-late',
  'A package that has on the page alone what is told before installing',
  having(trait('sends.usage', { when: 'by-default' })),
  among(first('sends.usage', 'Sends usage reports to its maker.')),
);
vector(
  'text-with-markup',
  'Markup in a detail is never shown',
  having(trait('sends.crashes', { to: '<b>us</b>', when: 'when-asked' })),
  among(page('sends.crashes', own('sends.crashes'))),
);

// What the package shows by itself.
const FEW = { ...readyMade().files[0], for: ['x86_64'] };
vector(
  'another-processor',
  'Nothing for this Mac’s processor',
  installing(
    readyMade({
      files: [FEW],
      signing: [{ ...readyMade().signing[0], for: ['x86_64'] }],
    }),
  ),
  [
    cannot('needs.processor', 'Made for Macs with an Intel processor. This Mac has Apple silicon.'),
    ...[MACOS, FORMATS],
  ],
);
vector(
  'another-processor-and-macos',
  'Nothing for this Mac’s processor, and it needs a newer macOS',
  installing(
    readyMade({
      files: [FEW],
      signing: [{ ...readyMade().signing[0], for: ['x86_64'] }],
    }),
  ),
  [
    cannot('needs.processor', 'Made for Macs with an Intel processor. This Mac has Apple silicon.'),
    cannot('needs.macos', 'Needs macOS 11.0 or later. This Mac has 10.15.7.'),
    FORMATS,
  ],
  { mac: { ...MAC, macos: '10.15.7' } },
);
vector(
  'newer-macos',
  'A bundle that needs a newer macOS',
  installing(),
  [
    cannot('needs.macos', 'Needs macOS 11.0 or later. This Mac has 10.15.7.'),
    ...[PROCESSOR, SIGNING, FORMATS, SPACE],
  ],
  { mac: { ...MAC, macos: '10.15.7' } },
);
vector('no-mac', 'Asked by nobody’s Mac', installing(), among(), { mac: null });
vector('no-way', 'A package that only describes', describing(), [
  cannot('lacks.way', 'Its package describes it, and has no way to install it here.'),
]);
{
  const m = installing();
  m.install = [{ how: 'registry', data: [] }];
  vector('later-way', 'Every way to install it needs a later reader', m, [
    cannot('needs.newer-reader', 'It needs a newer version of the program that installs it.'),
    ...[MACOS, FORMATS],
  ]);
}
{
  const to = ['Example Gate/Factory', 'Example Gate/Impulses'].map((it) => `Audio/Presets/${it}`);
  const m = installing(readyMade({ data: to.map((each) => ({ from: 'Files', to: each })) }));
  m.contents.data = [
    { to: to[0], purpose: 'Factory presets', bytes: 3_000_000 },
    { to: to[1], purpose: 'Impulse responses' },
  ];
  const says = 'A download of 1 KB, and 3 MB once it is installed.';
  vector('folders', 'Folders of its own, of which one says how large it is', m, [
    ...[PROCESSOR, MACOS, SIGNING, FORMATS],
    page('takes.space', says),
  ]);
}
const adHoc = () =>
  installing(
    readyMade({
      signing: [{ ...readyMade().signing[0], level: 'ad-hoc', sealed: true, team: null }],
    }),
  );
const UNSIGNED = 'Not signed by anyone Apple knows, and not checked by Apple.';
vector('not-checked', 'Apple hasn’t checked it', adHoc(), [
  ...[first('signed.how', UNSIGNED), PROCESSOR, MACOS, FORMATS, SPACE],
]);
vector(
  'signed-as-before',
  'Apple hasn’t checked it, nor the version that is here',
  adHoc(),
  [first('signed.how', UNSIGNED, true), PROCESSOR, MACOS, FORMATS, SPACE],
  { here: { told: [], signing: [{ ...SIGNED[0], level: 'none' }] } },
);
{
  const each = (arm64, x86_64) => [
    { bundle: 'Example Gate.vst3', for: ['arm64'], level: arm64 },
    { bundle: 'Example Gate.vst3', for: ['x86_64'], level: x86_64 },
  ];
  const m = installing(
    readyMade({
      signing: each('ad-hoc', 'none').map((it) => ({ ...it, sealed: false, team: null })),
    }),
  );
  const least = 'Not signed, and not checked by Apple.';
  for (const [name, says, was, known] of [
    ['as-before', 'as it was', ['ad-hoc', 'none'], true],
    ['less-well', 'less well for one', ['ad-hoc', 'ad-hoc'], false],
  ])
    vector(
      `signed-apart-${name}`,
      `Each processor’s code is signed otherwise, ${says}, asked by nobody’s Mac`,
      m,
      [first('signed.how', least, known), PROCESSOR, MACOS, FORMATS, SPACE],
      { mac: null, here: { told: [], signing: each(...was) } },
    );
}
vector(
  'signed-less-well-reviewed',
  'A bundle signed less well than before, from whoever reviews each version for the person',
  adHoc(),
  [first('signed.how', UNSIGNED, true), PROCESSOR, MACOS, FORMATS, SPACE],
  { here: { told: [], signing: null } },
);
vector(
  'signed-less-well',
  'Apple checked the version that is here, and not this one',
  adHoc(),
  [first('signed.how', UNSIGNED), PROCESSOR, MACOS, FORMATS, SPACE],
  { here: { told: [], signing: SIGNED } },
);
{
  const m = installing();
  m.licence.mustAccept = true;
  m.release.askFirst = 'Settings of the version before don’t open.';
  const LICENCE = first('asks.licence', 'Its maker asks you to accept their licence.');
  vector('licence', 'A licence to accept', m, among(LICENCE));
  const told = ['asks.licence {"texts":["https://example.org/gate/LICENSE"]}'];
  vector(
    'licence-again',
    'An update: a licence is asked for with each release, and what the release asks first',
    m,
    among(LICENCE, first('asks.first', m.release.askFirst)),
    { here: { told, signing: SIGNED } },
  );
  const unread = installing();
  Object.assign(unread.licence, { mustAccept: true, texts: [] });
  vector('licence-unread', 'A licence to accept that nobody can read first', unread, [
    cannot(
      'needs.licence-text',
      'Its maker asks for a yes to a licence, and its package doesn’t say where to read it.',
    ),
    ...among(),
  ]);
}

// What was told before.
const USAGE = { when: 'by-default', off: 'in-settings' };
const SENDS = 'Sends usage reports to its maker. You can turn this off in its settings.';
const update = (name, says, told, known) =>
  vector(
    name,
    says,
    having(trait('sends.usage', USAGE, FIRST)),
    among(first('sends.usage', SENDS, known)),
    { here: { told, signing: SIGNED } },
  );
update('update-news', 'An update that sends what the version here didn’t', [], false);
update(
  'update-known',
  'An update that sends what the person was told of the version here',
  ['sends.usage {"off":"in-settings","when":"by-default"}'],
  true,
);
update(
  'update-worse',
  'An update that sends more freely than the version here did',
  ['sends.usage {"off":"in-settings","when":"if-allowed"}'],
  false,
);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const { name, ...it } of vectors)
  writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(it, null, 2)}\n`);
console.log(`answers vectors made: ${vectors.length}`);
