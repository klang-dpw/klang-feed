/** What a Mac found counts for the very package, and the very version before, it was found of; and two kinds of Mac add up. */
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { add } from '../src/add.ts';
import { doubtsOf } from '../src/doubt.ts';
import { fitnessOf } from '../src/fit.ts';
import type { Approval } from '../src/folder.ts';
import type { TestHost } from '../src/host.ts';
import { make } from '../src/made.ts';
import { beforeOf } from '../src/offer.ts';
import { Reports, validate } from '../src/validate/index.ts';
import { joined, MAC } from '../src/validate/macs.ts';
import type { Report, Result } from '../src/validate/report.ts';
import { fixturePackage, fixtureZip, host, makeFixture } from './fixture.ts';
import { at, change, Studio } from './studio.ts';
import { web } from './world.ts';

before(makeFixture);
const ID = 'acme/fixture';
const QUICK = { pageMs: 2000, quietMs: 2000 };
const [FIRST, NEXT] = ['build/alone/Fixture.clap', 'build/alone/next/Fixture.clap'];

/** Adds a revision of the fixture that speaks of its plug-in `right`, but for what `change` has it say. */
async function addTo(
  studio: Studio,
  revision: number,
  bundle: string,
  by: (of: KlangPackage) => unknown = () => {},
  zip = fixtureZip(bundle, join(studio.top, `${revision}-${Math.random()}.zip`)),
) {
  const manifest = await fixturePackage({ id: ID, revision, bundle, ids: ['right'], zip });
  Object.assign(manifest.install[0] as object, {
    permission: { basis: 'own', reference: null, source: null },
  });
  by(manifest);
  const from = join(studio.top, `package-${Math.random()}`);
  mkdirSync(from);
  writeFileSync(join(from, 'manifest.json'), JSON.stringify(manifest));
  await add(studio.folder, from, manifest.install.length ? { files: [zip] } : {});
  return zip;
}
const run = async (
  studio: Studio,
  revision: number,
  offered: number | null,
  on: { open?: boolean; host?: TestHost } = {},
) => {
  const { folder } = studio;
  const { reports, failed } = await validate({
    ...{
      folder,
      web: null,
      now: new Date(studio.at),
      reports: new Reports(join(studio.top, 'reports')),
    },
    ...{
      offered: new Map(offered === null ? [] : [[ID, offered]]),
      only: [{ id: ID, revision }],
      ...on,
    },
  });
  const [report] = reports as [Report];
  const said = (check: string) =>
    report.checks.filter((one) => one.check === check).map(({ outcome }) => outcome);
  return { report, said, failed };
};
const madeOf = async ({ folder }: Studio, revision: number) => {
  const made = await make(folder, { id: ID, revision, folder: folder.folderOf(ID, revision) });
  // The fixture is nobody's, and nobody's installs by itself.
  const manifest = structuredClone(made.manifest);
  for (const way of manifest.install)
    if (way.how === 'ready-made')
      for (const each of way.signing) Object.assign(each, { team: 'ABCDE12345' });
  return { ...made, manifest };
};

// Most of it is waiting for plug-ins.
describe('on this Mac', { concurrency: true }, () => {
  test('one found the same installs by itself, over that version and on that kind of Mac alone', async () => {
    using studio = new Studio();
    await studio.begin();
    const mac = await host.mac();
    const other = mac === 'arm64' ? 'x86_64' : 'arm64';
    await addTo(studio, 1, FIRST);
    await addTo(studio, 2, FIRST);
    await addTo(studio, 3, NEXT);
    const over2 = await run(studio, 3, 2, { host });
    assert.deepStrictEqual([over2.report.before?.revision, over2.report.levels], [2, [1, 4, 5]]);
    const fit = fitnessOf(
      ...([await madeOf(studio, 3), over2.report, (await madeOf(studio, 2)).manifest] as const),
    );
    assert.deepStrictEqual([fit.from, fit.for], [2, [mac]], fit.why.join('\n'));
    for (const why of fit.why) assert.match(why, new RegExp(`, ${MAC[other]}: it was not run`));
    assert.deepStrictEqual(
      over2.report.checks
        .filter(({ check }) => check === 'works.untried')
        .map(({ about, outcome }) => [about, outcome])
        .sort(),
      [
        [MAC[mac], 'passes'],
        [MAC[other], 'warns'],
      ].sort(),
    );
    // Without a Mac it is remembered.
    assert.deepStrictEqual((await run(studio, 3, 2)).report.levels, [1, 4, 5]);

    // Tried again, over one whose files are gone: what was the same as revision 2 isn't said to be the same as this.
    const [way] = (await madeOf(studio, 1)).manifest.install;
    if (way?.how !== 'ready-made') throw new Error('lost');
    for (const { sha256, archive } of way.files) rmSync(studio.folder.fileAt(sha256, archive));
    const gone = await run(studio, 3, 1, { host });
    assert.deepStrictEqual(
      [gone.said('works.loads'), gone.said('works.same-sound')],
      [['passes'], ['not-run']],
    );
    const first = (await madeOf(studio, 1)).manifest;
    assert.strictEqual(fitnessOf(await madeOf(studio, 3), gone.report, first).from, null);
    // A person can take that nobody could compare them, and the approval then goes by it.
    const accepted = (['works.state', 'works.controls', 'works.channels'] as const).map(
      (check) => ({
        ...{
          id: ID,
          check,
          why: 'The files are gone. I tried it.',
          by: 'Acme',
          until: '2027-02-01',
        },
      }),
    );
    await studio.folder.decide((was) => ({ ...was, accepted: [...accepted] }));
    const taken = await run(studio, 3, 1);
    assert.strictEqual(taken.report.checks.filter((one) => one.accepted).length, 3);
  });

  test('a revision that was given its number again is another one', async () => {
    using studio = new Studio();
    await studio.begin();
    await addTo(studio, 1, FIRST);
    await addTo(studio, 2, NEXT);
    const { report } = await run(studio, 2, 1, { host });
    assert.ok(report.levels.includes(5));
    rmSync(studio.folder.folderOf(ID, 1), { recursive: true });
    await addTo(studio, 1, FIRST, (of) => Object.assign(of.product, { tagline: 'Another one.' }));
    assert.deepStrictEqual((await run(studio, 2, 1)).report.levels, [1, 4]);
  });

  test('nothing runs of what isn’t as it says, and a level that finds nothing to look at didn’t run', async () => {
    using studio = new Studio();
    await studio.begin();
    await addTo(studio, 1, FIRST, (of) =>
      Object.assign(of.contents.bundles[0] as object, { bytes: 1 }),
    );
    const lies = await run(studio, 1, null, { host });
    assert.match(
      lies.failed.join(),
      /level 5 could not be run: nothing of it was run, as its files are not what/,
    );
    assert.deepStrictEqual([lies.report.levels, lies.said('works.loads')], [[1, 4], []]);
    await addTo(studio, 1, FIRST, (of) => Object.assign(of, { install: [] }));
    assert.deepStrictEqual((await run(studio, 1, null, { host })).report.levels, [1]);
  });

  test('an approval looks into the files itself, and in an open feed takes that somebody ran them', async () => {
    using studio = new Studio();
    await studio.begin();
    const zip = await addTo(studio, 1, FIRST);
    await run(studio, 1, null, { open: true });
    const { folder } = studio;
    const doubts = async (more: Partial<Parameters<typeof doubtsOf>[0]> = {}) => {
      const made = await make(folder, { id: ID, revision: 1, folder: folder.folderOf(ID, 1) });
      const all = await doubtsOf({
        ...{
          folder,
          changed: [made],
          offered: new Map(),
          web: web(QUICK),
          now: new Date(studio.at),
          openFiles: true,
        },
        reports: new Reports(join(studio.top, 'reports')),
        ...more,
      });
      return all.doubts.join('\n');
    };
    assert.doesNotMatch(await doubts(), /level [45]/);
    change(at(studio, 'feed/feed.json'), (text) =>
      JSON.stringify({ ...JSON.parse(text), open: true }),
    );
    assert.match(await doubts(), /level 5 did not run/);
    // Neither without a Mac, nor without the web. But once it is signed, it was tried.
    assert.match(await doubts({ openFiles: false }), /level 5 did not run/);
    assert.match(await doubts({ web: null, openFiles: false }), /level 5 did not run/);
    assert.doesNotMatch(await doubts({ first: new Set() }), /level [45]/);
    // What the owner takes as it is after the report was written, is taken without the web too.
    await run(studio, 1, null, { host });
    assert.match(await doubts({ web: null, openFiles: false }), /works\.untried warns/);
    await folder.decide((was) => ({
      ...was,
      accepted: [
        {
          ...{ id: ID, check: 'works.untried', why: 'I have none.', by: 'Owner' },
          until: '2027-02-01',
        },
      ],
    }));
    assert.doesNotMatch(await doubts({ web: null, openFiles: false }), /works\.untried/);
    // The very files of what is out were tried, whatever their page says of them now. Another plugin in them wasn't.
    const after = async (revision: number, plugin: object) => {
      const says = ({ contents }: KlangPackage) => {
        contents.plugins = contents.plugins.map((one) => ({ ...one, ...plugin }));
      };
      // Its very archive: one that is packed again a second later is another file.
      await addTo(studio, revision, FIRST, says, zip);
      const made = await make(folder, { id: ID, revision, folder: folder.folderOf(ID, revision) });
      return doubts({ changed: [made], offered: new Map([[ID, 1]]) });
    };
    const presets = { count: 2, names: ['Slow', 'Fast'] };
    assert.doesNotMatch(await after(2, { presets }), /level [45]/);
    assert.match(await after(3, { kind: 'instrument' }), /level 5 did not run/);
    // One that is only described has nothing that anybody could try.
    await addTo(studio, 4, FIRST, (of) => Object.assign(of, { install: [] }));
    const described = await make(folder, { id: ID, revision: 4, folder: folder.folderOf(ID, 4) });
    assert.doesNotMatch(await doubts({ changed: [described] }), /level [45]/);
    // What a report says of files that can't be opened now is no answer to what is in them.
    const [way] = (await madeOf(studio, 1)).manifest.install;
    if (way?.how !== 'ready-made') throw new Error('lost');
    for (const { sha256, archive } of way.files)
      writeFileSync(folder.fileAt(sha256, archive), 'another');
    assert.match(await doubts(), /level 4 did not run/);
    const { failed } = await run(studio, 1, null, { open: true });
    assert.match(
      failed.join(),
      /level 4 could not be run: files\/.* is another file than its name/,
    );
  });
});

const DIGEST = 'a'.repeat(64);
const result = (check: string, about: string, outcome: Result['outcome'] = 'passes') =>
  ({
    ...{ check, about, outcome, found: null, expected: null, since: null, tries: 0, mark: null },
    ...{ at: '2027-01-10T08:00:00Z', compared: null, accepted: null },
  }) as Result;
const report = (mac: 'arm64' | 'x86_64', more: Partial<Report> = {}): Report => ({
  ...{ format: 'klang-report/1', tool: { name: 'x', version: '0' }, package: ID, revision: 2 },
  ...{
    digest: DIGEST,
    before: { revision: 1, digest: 'b'.repeat(64) },
    at: '2027-01-10T08:00:00Z',
  },
  ...{ held: false, levels: [1, 4, 5] },
  checks: [
    result('bundle.missing', 'x'),
    result('works.loads', `Gate, ${MAC[mac]}`),
    ...(['arm64', 'x86_64'] as const).map((each) =>
      result('works.untried', MAC[each], each === mac ? 'passes' : 'warns'),
    ),
  ],
  ...more,
});
test('what an update would replace is what people have or had, and never what only lay in the folder', () => {
  const revisions = [1, 2, 3].map((revision) => ({ id: ID, revision }));
  const offering = (offered: number) =>
    ({
      policy: new TextEncoder().encode(JSON.stringify({ packages: { [ID]: { offered } } })),
    }) as unknown as Approval;
  const of = (offered: number | null, ...approvals: number[]) =>
    beforeOf(
      { id: ID, revision: 3 },
      {
        ...{ revisions, approvals: approvals.map(offering) },
        offered: new Map(offered === null ? [] : [[ID, offered]]),
      },
    )?.revision ?? null;
  assert.strictEqual(of(2, 1, 2), 2);
  // Now that it is out itself, it is still the one it replaced: 2 was never offered.
  assert.strictEqual(of(3, 1, 3), 1);
  assert.strictEqual(of(3, 3), null);
  // A feed that approved nothing yet has only what lies there.
  assert.strictEqual(of(null), 2);
});
test('two kinds of Mac make one report, whichever is written last', async () => {
  const [one, other] = [report('arm64'), report('x86_64')];
  for (const both of [joined(one, other), joined(other, one)]) {
    assert.strictEqual(both.checks.filter(({ check }) => check === 'works.loads').length, 2);
    assert.strictEqual(both.checks.filter(({ check }) => check === 'bundle.missing').length, 1);
    assert.deepStrictEqual(
      both.checks.filter(({ check }) => check === 'works.untried').map(({ outcome }) => outcome),
      ['passes', 'passes'],
    );
  }
  // The newer word of one kind of Mac counts alone, and none about something else.
  const worse = { ...one, checks: [result('works.loads', `Gate, ${MAC.arm64}`, 'stops')] };
  assert.strictEqual(
    joined(one, worse).checks.filter(({ outcome }) => outcome === 'stops').length,
    0,
  );
  assert.strictEqual(joined(one, { ...other, digest: 'c'.repeat(64) }), one);
  const elsewhere = { ...other, before: { revision: 1, digest: 'd'.repeat(64) } };
  assert.strictEqual(
    joined(one, elsewhere).checks.filter(({ check }) => check === 'works.loads').length,
    1,
  );

  // At once, each having read what was there before the other wrote.
  using studio = new Studio();
  const reports = new Reports(join(studio.top, 'reports'));
  await Promise.all([reports.keep(one), reports.keep(other)]);
  const kept = await reports.of(ID, 2);
  assert.strictEqual(kept?.checks.filter(({ check }) => check === 'works.loads').length, 2);
});

test('what Macs elsewhere found is taken over: that it works, of what this feed has, and no more', async () => {
  using studio = new Studio();
  await studio.begin();
  await addTo(studio, 1, FIRST);
  const { folder } = studio;
  const { digest } = await madeOf(studio, 1);
  const [arm, intel, strange] = ['arm.json', 'intel.json', 'strange.json'].map((name) =>
    join(studio.top, name),
  ) as [string, string, string];
  const of = (mac: 'arm64' | 'x86_64') => ({ ...report(mac), revision: 1, digest, before: null });
  writeFileSync(arm, JSON.stringify(of('arm64')));
  writeFileSync(intel, JSON.stringify(of('x86_64')));
  writeFileSync(strange, JSON.stringify({ ...of('arm64'), digest: DIGEST }));
  const reports = new Reports(join(studio.top, 'reports'));
  assert.deepStrictEqual(await reports.take(folder, [arm, intel]), [
    `${ID} 1: tried on Apple silicon`,
    `${ID} 1: tried on Intel`,
  ]);
  await assert.rejects(reports.take(folder, [strange]), /this feed hasn’t/);
  // Tried again, on one of them: the newer word counts, in whichever order they are given, and the other Mac's stays.
  const again = (at: string, outcome: Result['outcome']) => {
    const said = of('x86_64');
    const checks = said.checks.map((one) =>
      one.check === 'works.loads' ? { ...one, outcome, at } : one,
    );
    writeFileSync(strange, JSON.stringify({ ...said, at, checks }));
    return reports.take(folder, [strange]);
  };
  const loads = async () =>
    (await reports.of(ID, 1))?.checks
      .filter(({ check }) => check === 'works.loads')
      .map(({ about, outcome }) => `${about?.split(', ')[1]} ${outcome}`)
      .sort();
  await again('2027-01-11T08:00:00Z', 'stops');
  assert.deepStrictEqual(await loads(), ['Apple silicon passes', 'Intel stops']);
  await again('2027-01-12T08:00:00Z', 'passes');
  await again('2027-01-11T08:00:00Z', 'stops');
  assert.deepStrictEqual(await loads(), ['Apple silicon passes', 'Intel passes']);
  const { report: after } = await run(studio, 1, null, { open: true });
  assert.deepStrictEqual(after.levels, [1, 4, 5]);
  assert.strictEqual(after.checks.filter(({ check }) => check === 'works.loads').length, 2);
});
