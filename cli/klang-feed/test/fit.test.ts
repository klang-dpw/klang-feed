/** Whether a release may install by itself: only what was run and found the same, and never by anybody's word. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { ONE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { prepare } from '../src/approve.ts';
import { doubtsOf } from '../src/doubt.ts';
import { fitnessOf as fitOver, letItself } from '../src/fit.ts';
import { TestHost } from '../src/host.ts';
import { type Made, make } from '../src/made.ts';
import { Reports, validate } from '../src/validate/index.ts';
import { COMPARED, isCompared } from '../src/validate/macs.ts';
import type { Report, Result } from '../src/validate/report.ts';
import { namesIn, on } from '../src/validate/works.ts';
import { fixturePackage, fixtureZip, host, makeFixture } from './fixture.ts';
import { Studio } from './studio.ts';

before(makeFixture);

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
/** Over a revision that says the same. */
const fitnessOf = (made: Made, of: Report | null, was: KlangPackage | null = signed().manifest) =>
  fitOver(made, of, was);
const plugins = [...namesIn(signed().manifest).values()];
const bundles = signed().manifest.contents.bundles.map(({ name }) => name);
const result = (check: string, about: string | null, outcome: Result['outcome'] = 'passes') =>
  ({ check, about, outcome, found: outcome === 'passes' ? null : 'odd', tries: 0 }) as Result;
const report = (change: (checks: Result[]) => Result[] = (all) => all): Report => ({
  ...{ format: 'klang-report/1', tool: { name: 'x', version: '0' }, package: 'example-audio/x' },
  ...{
    revision: 2,
    digest: DIGEST,
    before: { revision: 1, digest: 'c'.repeat(64) },
    at: '2027-01-10T08:00:00Z',
    held: false,
  },
  levels: [1, 2, 3, 4, 5, 6],
  checks: change([
    ...['bundle.missing', 'bundle.unsafe', 'bundle.agreement', 'id.lost', 'signer.changed'].map(
      (each) => result(each, null),
    ),
    ...(['arm64', 'x86_64'] as const).flatMap((mac) => [
      ...bundles.flatMap((name) =>
        ['bundle.signature', 'id.wrong'].map((each) => result(each, on(name, mac))),
      ),
      ...plugins.flatMap((name) =>
        [...['works.loads', 'works.sounds', 'works.keeps'], ...COMPARED].map((each) =>
          result(each, on(name, mac)),
        ),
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
  for (const check of ['works.loads', 'works.sounds', 'works.keeps', 'bundle.signature'])
    assert.deepStrictEqual(fitnessOf(signed(), one(check, 'warns')).for, ['x86_64'], check);
  // Not asked of every plug-in, and never taken for somebody else's song.
  for (const check of ['works.silent', 'works.kind']) {
    const warned = report((all) => [...all, result(check, on(plugins[0] ?? '', 'arm64'), 'warns')]);
    assert.deepStrictEqual(fitnessOf(signed(), warned).for, ['x86_64'], check);
  }
  // One of its plug-ins wasn't tried, though another was twice.
  const [name = '', other = ''] = plugins;
  const less = report((all) =>
    all.map((each) =>
      each.check === 'works.state' && each.about === on(name, 'x86_64')
        ? { ...each, about: on(other, 'x86_64') }
        : each,
    ),
  );
  assert.deepStrictEqual(fitnessOf(signed(), less).for, ['arm64']);
  assert.match(fitnessOf(signed(), less).why.join(), /^works\.state, .*, Intel: it was not run$/);
  // Of a new one there is nothing to hold it against, and that it is new was found, too.
  const added = report((all) => [
    ...all.filter(({ check, about }) => !(isCompared(check) && about?.startsWith(name))),
    ...(['arm64', 'x86_64'] as const).map((mac) => result('works.new', on(name, mac), 'notes')),
  ]);
  assert.deepStrictEqual(fitnessOf(signed(), added).for, ['arm64', 'x86_64']);
  const none = (made: Made, of: Report | null, why: RegExp) => {
    const fit = fitnessOf(made, of);
    assert.deepStrictEqual([fit.from, fit.for], [null, []]);
    assert.match(fit.why.join(), why);
  };
  none(signed(), null, /nobody has tried it as it is/);
  none(signed(), { ...report(), digest: 'b'.repeat(64) }, /nobody has tried it as it is/);
  none(signed(), { ...report(), before: null }, /the first/);
  none(signed(), { ...report(), levels: [1, 2, 3, 4, 6] }, /on a Mac/);
  none(signed(), { ...report(), levels: [5] }, /looked into its files/);
  none(
    signed((of) => Object.assign(of.release as object, { askFirst: 'Settings don’t open.' })),
    ...([report(), /told first: Settings don’t open/] as const),
  );
  none(
    signed((of) => Object.assign(of.licence, { mustAccept: true })),
    report(),
    /told first: Its maker asks you to accept their licence/,
  );
  none(
    signed((of) => {
      const [way] = of.install;
      if (way?.how === 'ready-made') Object.assign(way.signing[0] as object, { team: null });
    }),
    ...([report(), /no Apple team/] as const),
  );
});

test('a release that has something to tell first waits for a person, but not over one that told them', () => {
  const what = 'Sends usage reports to its maker.';
  const sends = signed((of) => {
    of.product.notes.push(what);
    const details = { when: 'by-default' };
    const found = [{ kind: 'sends.usage', tell: 'before-installing' as const, what, details }];
    of.looked = [{ by: 'reviewer', version: '1.2.0', found }];
  });
  const news = fitnessOf(sends, report());
  assert.deepStrictEqual([news.from, news.why], [null, [`the person is told first: ${what}`]]);
  assert.deepStrictEqual(fitnessOf(sends, report(), sends.manifest).for, ['arm64', 'x86_64']);
  // The folder lost that one: nobody can say what was told of it.
  assert.strictEqual(fitnessOf(sends, report(), null).from, null);
});

const addFixture = async (studio: Studio, revision: number, bundle: string, ids: string[]) => {
  const zip = fixtureZip(bundle, join(studio.top, `${revision}.zip`));
  const own = { basis: 'own', reference: null, source: null };
  const manifest = await fixturePackage({ id: 'acme/fixture', revision, bundle, ids, zip });
  for (const way of manifest.install) Object.assign(way, { permission: own });
  const from = join(studio.top, `package-${revision}`);
  mkdirSync(from);
  writeFileSync(join(from, 'manifest.json'), JSON.stringify(manifest));
  await add(studio.folder, from, { files: [zip] });
};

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
  assert.deepStrictEqual([failed, found?.levels, found?.before?.revision], [[], [1, 4, 5], 1]);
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

  // Nor where it is signed already, and nothing else of it changes.
  await studio.approve();
  await folder.decide((was) => ({ ...was, byItself: [] }));
  await studio.approve();
  await folder.decide((was) => ({ ...was, byItself }));
  const { changes } = await prepare(folder, { at: studio.at, source: null });
  assert.deepStrictEqual(
    [changes.changed.length, changes.letting.map(({ revision }) => revision)],
    [0, [2]],
  );
  const later = await doubtsOf({
    ...{ folder, ...changes, offered, reports, web: null, now: new Date(studio.at) },
  });
  assert.match(later.doubts.join(), /its report doesn’t/);
});
