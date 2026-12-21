/** Whether a release may install by itself: only what was run and found the same, and never by anybody's word. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { measure, signingOf } from '@klang-feed/verify';
import { digestOf, ONE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { doubtsOf } from '../src/doubt.ts';
import { fitnessOf, letItself } from '../src/fit.ts';
import { TestHost } from '../src/host.ts';
import { type Made, make } from '../src/made.ts';
import { Reports, validate } from '../src/validate/index.ts';
import type { Report, Result } from '../src/validate/report.ts';
import { Studio } from './studio.ts';

const root = join(import.meta.dirname, '../../../host');
const host = new TestHost(join(root, 'build/klang-test-host'), 20_000);
before(() => void execFileSync('/usr/bin/make', ['-s', '-C', root], { stdio: 'pipe' }));

const DIGEST = 'a'.repeat(64);
/** A package that is signed, for both kinds of Mac. */
const signed = (change: (of: KlangPackage) => void = () => {}): Made => {
  const manifest = structuredClone(ONE);
  const [way] = manifest.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  Object.assign(manifest, { install: [way] });
  Object.assign(way.files[0] as object, { for: ['arm64', 'x86_64'] });
  for (const each of way.signing) Object.assign(each, { level: 'notarized', team: 'ABCDE12345' });
  change(manifest);
  return { manifest, digest: DIGEST, id: manifest.id, revision: 2 } as Made;
};
const plugins = signed().manifest.contents.bundles.flatMap(({ components }) => components);
const result = (check: string, about: string | null, outcome: Result['outcome'] = 'passes') =>
  ({ check, about, outcome, found: outcome === 'passes' ? null : 'odd', tries: 0 }) as Result;
const report = (change: (checks: Result[]) => Result[] = (all) => all): Report => ({
  ...{ format: 'klang-report/1', tool: { name: 'x', version: '0' }, package: 'example-audio/x' },
  ...{ revision: 2, digest: DIGEST, before: 1, at: '2027-01-10T08:00:00Z', held: false },
  levels: [1, 2, 3, 4, 5, 6],
  checks: change([
    ...['bundle.missing', 'bundle.unsafe', 'id.lost', 'signer.changed'].map((each) =>
      result(each, null),
    ),
    ...['Apple silicon', 'Intel'].flatMap((mac) => [
      ...['bundle.signature', 'id.wrong'].map((each) => result(each, `Gate.vst3, ${mac}`)),
      ...plugins.flatMap((_, index) =>
        [
          ...['loads', 'sounds', 'keeps', 'state', 'controls', 'channels', 'delay', 'same-sound'],
        ].map((each) => result(`works.${each}`, `Gate ${index}, ${mac}`)),
      ),
    ]),
  ]),
});

test('all of it found the same makes it fit, over the version it was held against', () => {
  assert.deepStrictEqual(fitnessOf(signed(), report()), {
    ...{ from: 1, for: ['arm64', 'x86_64'], why: [] },
  });
});

test('whatever isn’t the same, wasn’t run, or was taken as it is, makes it wait for a person', () => {
  const one = (check: string, outcome: Result['outcome']) =>
    report((all) => {
      const at = all.findIndex((each) => each.check === check && !each.about?.endsWith('Intel'));
      return all.with(at, { ...(all[at] as Result), outcome, found: 'odd' });
    });
  for (const check of ['works.same-sound', 'works.delay', 'works.state', 'id.wrong'])
    for (const outcome of ['notes', 'warns', 'not-run', 'stops'] as const)
      assert.deepStrictEqual(fitnessOf(signed(), one(check, outcome)).for, ['x86_64'], check);
  for (const check of ['id.lost', 'signer.changed'])
    assert.deepStrictEqual(fitnessOf(signed(), one(check, 'warns')).for, []);
  // One of its plug-ins wasn't tried.
  const less = report((all) =>
    all.filter(({ check, about }) => !(check === 'works.state' && about === 'Gate 0, Intel')),
  );
  assert.deepStrictEqual(fitnessOf(signed(), less).for, ['arm64']);
  assert.match(
    fitnessOf(signed(), less).why.join(),
    /works\.state was not run for all of it on Intel/,
  );
  const none = (made: Made, of: Report | null, why: RegExp) => {
    const fit = fitnessOf(made, of);
    assert.deepStrictEqual([fit.from, fit.for], [null, []]);
    assert.match(fit.why.join(), why);
  };
  none(signed(), null, /nobody has tried it as it is/);
  none(signed(), { ...report(), digest: 'b'.repeat(64) }, /nobody has tried it as it is/);
  none(signed(), { ...report(), before: null }, /the first/);
  none(signed(), { ...report(), levels: [1, 2, 3, 4, 6] }, /on a Mac/);
  none(
    signed((of) => Object.assign(of.release as object, { askFirst: 'Settings don’t open.' })),
    ...([report(), /asks first/] as const),
  );
  none(
    signed((of) => Object.assign(of.licence, { mustAccept: true })),
    report(),
    /a yes/,
  );
  none(
    signed((of) => {
      const [way] = of.install;
      if (way?.how === 'ready-made') Object.assign(way.signing[0] as object, { team: null });
    }),
    ...([report(), /no Apple team/] as const),
  );
});

/** The fixture as somebody's package, which says of it what is so. */
async function addFixture(
  studio: Studio,
  revision: number,
  bundle: string,
  /** The plug-ins of it that the package speaks of. */
  ids: readonly string[],
): Promise<void> {
  const at = join(root, bundle);
  const zip = join(studio.top, `${revision}.zip`);
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', at, zip]);
  const all = ids.map((name) => ({ nativeId: `org.example.${name}`, name }));
  const { bytes, minimumMacos, reportedVersion } = await measure(at);
  const signing = await Promise.all(
    (['arm64', 'x86_64'] as const).map(async (each) => {
      const { level, sealed, team } = await signingOf(at, each);
      return { bundle: 'Fixture.clap', for: [each], level, sealed, team };
    }),
  );
  const [way] = ONE.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  const file = readFileSync(zip);
  const manifest = {
    ...{ ...ONE, id: 'acme/fixture', revision, media: [] },
    release: { ...ONE.release, version: `1.${revision}.0` },
    contents: {
      plugins: all.map(({ name }) => ({ name, kind: 'effect' })),
      bundles: [
        {
          ...{ name: 'Fixture.clap', format: 'CLAP', bytes, reportedVersion },
          minimumMacos: minimumMacos ?? '10.13',
          components: all.map((each) => ({ ...each, plugin: each.name })),
        },
      ],
      data: [],
    },
    install: [
      {
        ...{ how: 'ready-made', data: [], signing },
        files: [
          {
            ...{ for: ['arm64', 'x86_64'], archive: 'zip', url: null },
            ...{ bytes: file.length, sha256: digestOf(file) },
          },
        ],
        permission: { basis: 'own', reference: null, source: null },
      },
    ],
  };
  const from = join(studio.top, `package-${revision}`);
  mkdirSync(from);
  writeFileSync(join(from, 'manifest.json'), JSON.stringify(manifest));
  await add(studio.folder, from, { files: [zip] });
}

test('a run on a Mac ends in a report that an approval can go by', async () => {
  using studio = new Studio();
  await studio.begin();
  await addFixture(studio, 1, 'build/Fixture.clap', ['louder', 'gone']);
  await studio.approve();
  await addFixture(studio, 2, 'build/next/Fixture.clap', ['louder', 'crashes']);
  const { folder } = studio;
  const reports = new Reports(join(studio.top, 'reports'));
  const offered = new Map([['acme/fixture', 1]]);
  const quick = new TestHost(host.program, 3000);
  const run = (on: { open?: boolean; host?: TestHost }) =>
    validate({
      ...{ folder, reports, offered, web: null, now: new Date(studio.at), ...on },
      only: [{ id: 'acme/fixture', revision: 2 }],
    });
  await run({ open: true });
  assert.match(await letItself(folder, 'acme/fixture', reports), /nobody has tried it on a Mac/);
  const { reports: all, failed } = await run({ host: quick });
  const [found] = all;
  assert.deepStrictEqual([failed, found?.levels, found?.before], [[], [1, 4, 5], 1]);
  const told = (check: string) =>
    found?.checks.filter((each) => each.check === check && each.outcome !== 'passes').length;
  assert.ok(told('works.same-sound') && told('works.loads'));
  // What isn't there any more is told by what the two say of themselves.
  assert.strictEqual(told('id.lost'), 1);
  assert.match(
    await letItself(folder, 'acme/fixture', reports),
    /waits for a person.*no Apple team/,
  );
  assert.deepStrictEqual((await folder.decisions()).byItself, []);

  // By hand it doesn't get further: the approval holds it against the report.
  const made = await make(folder, {
    ...{ id: 'acme/fixture', revision: 2, folder: folder.folderOf('acme/fixture', 2) },
  });
  const byItself = [
    { id: 'acme/fixture', revision: 2, from: [1], for: ['x86_64' as const], why: 'Mine' },
  ];
  await folder.decide((was) => ({ ...was, byItself }));
  const { doubts } = await doubtsOf({
    ...{ folder, changed: [made], offered, reports, web: null, now: new Date(studio.at) },
  });
  assert.match(
    doubts.join('\n'),
    /decisions\.json lets it install by itself, and its report doesn’t/,
  );
});
