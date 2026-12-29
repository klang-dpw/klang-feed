import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { type Ask, FeedProblem, type FeedSource, fetchMedia } from '@klang-feed/feed';
import {
  type Body,
  bodyOf,
  makeKey,
  pemSigner,
  type Signer,
  signed,
  standsFor,
} from '@klang-feed/feed/write';
import { digestOf, ONE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { prepare, sign } from '../src/approve.ts';
import { check } from '../src/check.ts';
import { sourceOf } from '../src/commit.ts';
import { decide } from '../src/decide.ts';
import { doubtsOf, servedWrongly } from '../src/doubt.ts';
import { facts } from '../src/facts.ts';
import { look } from '../src/look.ts';
import { make } from '../src/made.ts';
import { folderPlace, publishTo, statusOf } from '../src/publish.ts';
import { recover } from '../src/recover.ts';
import { nextRoot, signRoot } from '../src/roots.ts';
import { Reports } from '../src/validate/index.ts';
import { DAY, Studio } from './studio.ts';

const says = (work: Promise<unknown>) =>
  work.then(
    () => 'nothing',
    (error) => (error instanceof FeedProblem ? error.kind : String(error.message)),
  );
const confirm = async () => true;
const DECISIONS = (studio: Studio) => join(studio.folder.path, 'feed/decisions.json');
/** As a copy from before says it: the last approval it knows of. */
function neverApproved({ folder }: Studio, number: number | null): void {
  const path = join(folder.path, 'feed/feed.json');
  writeFileSync(
    path,
    JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), approved: number }),
  );
}
const ASK: Omit<Ask, 'revision'> = {
  ...{ id: 'acme/gate', installed: null },
  place: 'feed',
  processor: 'arm64',
  by: 'person',
};

describe('a studio’s feed', () => {
  test('from an empty folder to another Mac that installs from it', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    const lines = await studio.approve();
    assert.ok(lines.includes('new: acme/gate, revision 1'));
    assert.ok(lines.some((line) => /signing.*team: "ABCDE12345"/.test(line)));
    assert.deepStrictEqual(await studio.publish(), {
      ...{
        approval: 1,
        expires: '2027-07-09T08:00:00Z',
        offered: 1,
        carried: [],
        ...{ former: false, isPutBack: false, amiss: [] },
        ...{ kept: [], taken: { paused: [], withdrawn: [] }, ended: [], doubted: [], mended: 0 },
      },
    });

    const { feed } = await studio.mac();
    const into = join(studio.top, 'got');
    await feed.read(async (view) => {
      const allowed = await view.allow({ ...ASK, revision: 1 }, into);
      const [file] = allowed.files;
      await view.fetch(file?.at ?? '', join(into, 'plugin.zip'));
    });
    assert.ok(
      readFileSync(join(into, 'plugin.zip')).equals(readFileSync(studio.zip('acme/gate 1'))),
    );
  });

  test('what is offered says all that a Store shows, and its pictures come by themselves', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const { feed } = await studio.mac();
    const [offered] = await feed.read((view) => view.offered());
    assert.ok(offered);
    assert.deepStrictEqual([offered.needsNewer, offered.byItself], [false, []]);
    assert.ok(Date.parse(offered.since) <= studio.at);
    const [media] = offered.manifest.media;
    assert.ok(media);
    const into = join(studio.top, 'picture');
    const never = new AbortController().signal;
    await fetchMedia(studio.place.source, { id: 'acme/gate', media }, into, never);
    assert.strictEqual(readFileSync(into).length, media.bytes);
    const other = { ...media, bytes: media.bytes + 1 };
    await assert.rejects(
      fetchMedia(studio.place.source, { id: 'acme/gate', media: other }, `${into}-2`, never),
      /not the one its signer names/,
    );
  });

  test('a new revision is shown against the one before, and only what changed is signed', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    await studio.add('acme/gate', 2);
    const { root, id } = await studio.mac();
    const seen = await look({
      root,
      ...{ source: studio.place.source, folder: studio.folder },
      now: studio.at,
      whole: true,
    });
    assert.deepStrictEqual(
      [seen.id, seen.offered, seen.waiting, seen.problems],
      [id, ['acme/gate 1'], ['acme/gate 2'], []],
    );
    const lines = await studio.approve();
    assert.ok(lines.includes('changed: acme/gate, revision 1 → 2'));
    assert.ok(
      lines.includes('    release.version: "1.1.0"') && lines.includes('        now: "1.2.0"'),
    );
    assert.ok(!lines.some((line) => line.includes('licence')));
    await studio.publish();
    assert.strictEqual((await studio.publish()).offered, 1);
  });

  test('reads several plugins at once, and says them in their order', async () => {
    using studio = new Studio();
    await studio.begin();
    const ids = ['acme/comp', 'acme/delay', 'acme/gate'];
    for (const id of ids) await studio.add(id, 1);
    await studio.approve();
    await studio.publish();
    const { root } = await studio.mac();
    const { source } = studio.place;
    // Every package waits for the last one to be asked for: read one after another, none would ever come.
    const all = Promise.withResolvers<void>();
    let asked = 0;
    const waits: FeedSource = {
      ...source,
      async stream(path, o) {
        if (path.endsWith('.klang-package')) {
          asked += 1;
          if (asked === ids.length) all.resolve();
          const late = setTimeout(() => all.reject(new Error('It asks for one at a time.')), 2000);
          await all.promise.finally(() => clearTimeout(late));
          // The first to be said is the last to come.
          if (path.includes('comp')) await new Promise((go) => setTimeout(go, 20));
        }
        return /media\/.*delay/.test(path) ? 'missing' : source.stream(path, o);
      },
    };
    const seen = await look({ root, source: waits, folder: null, now: studio.at, whole: true });
    assert.deepStrictEqual(
      seen.offered,
      ids.map((id) => `${id} 1`),
    );
    assert.match(seen.problems.join(), /^acme\/delay 1, media\/.*: It has no media\//);
  });

  test('says before the six months, and the week, are over', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const { root } = await studio.mac();
    const at = async (days: number) =>
      (
        await look({
          root,
          source: studio.place.source,
          folder: null,
          now: studio.at + days * DAY,
          whole: false,
        })
      ).problems;
    assert.deepStrictEqual(await at(3), []);
    assert.match((await at(5)).join(), /timestamp ends/);
    // Whoever watches it hears of the first day that was left out, and of an approval that isn't out.
    const watched = async (hours: number) =>
      (
        await look({
          ...{ root, source: studio.place.source, folder: studio.folder, whole: false },
          ...{ now: studio.at + hours * 3_600_000, within: 26 },
        })
      ).problems;
    assert.deepStrictEqual(await watched(25), []);
    assert.match((await watched(27)).join(), /last published at .*, more than 26 h ago/);
    await studio.add('acme/gate', 2);
    await studio.approve();
    assert.deepStrictEqual(await watched(1), ['Approval 2 isn’t published.']);
    await studio.publish();
    studio.at += 160 * DAY;
    await studio.publish();
    // That is a person's to do, and no fault of today's publishing.
    assert.deepStrictEqual(await at(0), []);
    const seen = await look({
      ...{ root, source: studio.place.source, folder: null, now: studio.at, whole: false },
    });
    assert.match(seen.soon.join(), /targets ends/);
  });
});

describe('what a folder may not do', () => {
  test('change what was approved, or go back', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 2);
    await studio.approve();
    const path = join(studio.folder.folderOf('acme/gate', 2), 'manifest.json');
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, text.replace('two thresholds', 'three thresholds'));
    assert.match(await says(studio.approve()), /changed since it was approved: give it revision 3/);
    // Nor is it published so: what was signed is what lies there.
    assert.match(await says(studio.publish()), /not what this folder gives|changed since/);
    writeFileSync(path, text);
    assert.strictEqual((await studio.publish()).offered, 1);
    assert.match(await says(studio.add('acme/gate', 1)), /give this one 3/);
    const [one, two] = [1, 2].map((each) => studio.folder.folderOf('acme/gate', each)) as [
      string,
      string,
    ];
    cpSync(two, one, { recursive: true });
    writeFileSync(join(one, 'manifest.json'), text.replace('"revision": 2', '"revision": 1'));
    rmSync(two, { recursive: true });
    assert.match(await says(studio.approve()), /1 is not above 2, which was approved/);
  });

  test('serve what its package lets nobody pass on, or keep half a package', async () => {
    using studio = new Studio();
    await studio.begin();
    const zip = studio.zip('another');
    const of = await studio.package('acme/gate', 1, 'one');
    assert.match(await says(add(studio.folder, of, { files: [zip] })), /not a file of acme\/gate/);
    assert.deepStrictEqual(await studio.folder.revisions(), []);
    const broken = join(studio.top, 'broken.klang-package');
    writeFileSync(broken, readFileSync(of).subarray(0, -1));
    assert.notStrictEqual(await says(add(studio.folder, broken)), 'nothing');
    assert.deepStrictEqual(await studio.folder.revisions(), []);
  });

  test('a decision that is misspelled is said, and not passed over', async () => {
    using studio = new Studio();
    await studio.begin();
    const path = join(studio.folder.path, 'feed/decisions.json');
    writeFileSync(path, readFileSync(path, 'utf8').replace('"withdrawn"', '"withdrwan"'));
    assert.match(await says(studio.folder.decisions()), /decisions\.json/);
  });
});

describe('taking away', () => {
  test('a pause at once, and gone with a resume', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    const { feed } = await studio.mac();
    const install = () =>
      says(feed.read((view) => view.allow({ ...ASK, revision: 1 }, join(studio.top, 'got'))));
    await studio.publish();
    assert.strictEqual(await install(), 'nothing');
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { from: 'feed', why: 'It crashes' });
    await studio.publish();
    assert.strictEqual(await install(), 'paused');
    await decide(studio.folder, 'resume', ['acme/gate', '1'], {});
    await studio.publish();
    assert.strictEqual(await install(), 'nothing');
    assert.match(
      await says(decide(studio.folder, 'pause', ['acme/gate', '9'], { why: 'x' })),
      /has no revision 9: it has 1/,
    );
    assert.match(await says(decide(studio.folder, 'withdraw', ['acme/gate', '1'], {})), /Say why/);
  });

  test('a pause that is written down after it was let go counts for nothing, and a new one does', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'We look into it' });
    const { paused: old } = await studio.folder.decisions();
    await decide(studio.folder, 'resume', ['acme/gate', '1'], {});
    // The pull request of the pause, merged at last.
    await studio.folder.decide((was) => ({ ...was, paused: old }));
    assert.deepStrictEqual((await studio.folder.decisions()).paused, []);
    // In the same second, or by a clock that is behind.
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'Again' });
    assert.strictEqual((await studio.folder.decisions()).paused.length, old.length);
    // Written by hand again, it is no pause, and that is said.
    await studio.folder.decide((was) => ({ ...was, paused: old }));
    const { wrong } = await check(studio.folder, new Map());
    assert.match(
      wrong.map(({ line }) => line).join(),
      /counts for nothing, as that one was let go/,
    );
  });

  test('whoever lets a pause go names it, so no clock and no order of merging ends another', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    const is = ['acme/gate', '1'];
    const merged = await studio.folder.decisions();
    // Published from a copy, as the workflow does, and then from what is merged, which never knew of it. Its clock can
    // say any day.
    for (const since of ['2001-01-01T00:00:00Z', '2099-01-01T00:00:00Z']) {
      await decide(studio.folder, 'pause', is, { why: 'Harm', from: 'feed', since: [since] });
      assert.strictEqual((await studio.publish()).taken.paused.length, 1);
      await studio.folder.decide(() => merged);
      // Another that was let go before, by a clock that is ahead, and is merged now.
      const resumed = [
        {
          ...{ id: 'acme/gate', revision: 1 },
          at: '2099-02-01T00:00:00Z',
          ends: ['2026-01-01T00:00:00Z'],
        },
      ];
      await studio.folder.decide((was) => ({ ...was, resumed }));
      studio.at += DAY;
      const { carried, ended } = await studio.publish();
      assert.deepStrictEqual([carried.map((each) => each.since), ended.length], [[since], 0]);
      await assert.rejects(decide(studio.folder, 'resume', is, {}), /says since when/);
      await decide(studio.folder, 'resume', is, { since: [since] });
      const after = await studio.publish();
      assert.deepStrictEqual(
        [after.carried.length, after.ended.map(({ reason }) => reason)],
        [0, ['Harm']],
      );
      await studio.folder.decide(() => merged);
    }
    // Two of one place: the second is not merged yet when the first turns out to be nothing.
    await decide(studio.folder, 'pause', is, { why: 'It crashes', from: 'feed' });
    const first = await studio.folder.decisions();
    await studio.publish();
    const second = '2027-02-01T00:00:00Z';
    await decide(studio.folder, 'pause', is, { why: 'Steals', from: 'feed', since: [second] });
    await studio.publish();
    await studio.folder.decide(() => first);
    assert.deepStrictEqual(
      (await studio.publish()).carried.map((each) => each.since),
      [second],
    );
    await decide(studio.folder, 'resume', is, {});
    const { carried, ended } = await studio.publish();
    assert.deepStrictEqual([carried.map(({ reason }) => reason), ended], [['Steals'], []]);
    await decide(studio.folder, 'resume', is, { since: [second] });
    assert.deepStrictEqual(
      (await studio.publish()).ended.map(({ reason }) => reason),
      ['Steals'],
    );
    // Written down after that, it would be a pause that nobody published.
    await assert.rejects(
      decide(studio.folder, 'pause', is, { why: 'Steals', since: [second] }),
      /was let go again/,
    );
    await studio.folder.decide(() => merged);
    // One that is withdrawn is not to be had again, and isn't told as if it were.
    await decide(studio.folder, 'pause', is, { why: 'Harm' });
    await studio.publish();
    await studio.folder.decide(() => merged);
    await decide(studio.folder, 'withdraw', is, { why: 'Harm' });
    await studio.approve();
    assert.deepStrictEqual((await studio.publish()).ended, []);
  });

  test('an earlier revision that is paused or withdrawn is told of, and one with the same file', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/gate', 2);
    await studio.add('acme/echo', 1, 'acme/gate 1');
    await studio.approve();
    const { root } = await studio.mac();
    const seen = () =>
      look({
        ...{ root, source: studio.place.source, folder: studio.folder },
        ...{ now: studio.at, whole: true },
      });
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'Old', from: 'feed' });
    const [old] = (await studio.folder.decisions()).paused;
    await studio.publish();
    assert.deepStrictEqual((await seen()).paused, [
      `acme/gate 1, from feed, since ${old?.since}: Old`,
    ]);
    await decide(studio.folder, 'withdraw', ['acme/gate', '1'], { why: 'Harm' });
    await studio.publish();
    const { paused, withdrawn, offered, problems } = await seen();
    assert.deepStrictEqual(
      { paused, withdrawn: withdrawn.toSorted(), offered, problems },
      {
        ...{ paused: [], withdrawn: ['acme/echo 1: Harm', 'acme/gate 1: Harm'] },
        ...{ offered: ['acme/gate 2'], problems: [] },
      },
    );
  });

  test('by what validation found, and what is not to install by itself', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    const [approval] = await studio.folder.approvals();
    if (!approval) throw new Error('lost');
    const since = '2027-01-10T08:00:00Z';
    const unfit = [{ id: 'acme/gate', revision: 1, reason: 'It asks first', since }];
    await studio.folder.decide((was) => ({ ...was, unfit }));
    const reports = new Reports(join(studio.top, 'reports'));
    const found = (check: string, held = false) =>
      reports.keep({
        ...{ format: 'klang-report/1', package: 'acme/gate', revision: 1, digest: 'a'.repeat(64) },
        ...{ at: since, tool: { name: 'x', version: '1' }, levels: [1, 2, 3, 6], held },
        checks: [
          {
            ...{ check, about: null, outcome: 'stops', expected: null, found: null, since },
            ...{ at: since, tries: 3, mark: null, compared: null },
          },
        ],
      } as unknown as Parameters<typeof reports.keep>[0]);
    const status = () => statusOf(studio.folder, approval, reports);
    await found('file.gone');
    assert.deepStrictEqual(await status(), {
      paused: [
        { id: 'acme/gate', revision: 1, way: 'maker', reason: 'Validation: file.gone', since },
      ],
      ...{ withdrawn: [], unfit },
    });
    // What was so when it was approved, and what the brake holds back, take nothing from anybody.
    await found('licence.other');
    assert.deepStrictEqual((await status()).paused, []);
    await found('file.gone', true);
    assert.deepStrictEqual((await status()).paused, []);
  });

  test('a page that has not answered for a week is said to be gone, for as long as somebody looks', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    const [approval = assert.fail()] = await studio.folder.approvals();
    const [of = assert.fail()] = await studio.folder.revisions();
    const { manifest } = await make(studio.folder, of);
    const url = manifest.links.website ?? assert.fail();
    const reports = new Reports(join(studio.top, 'reports'));
    const day = (count: number) => new Date(studio.at - count * 86_400_000).toISOString();
    const gone = async (about: string, since: string, more: object = {}, held = false) => {
      await reports.keep({
        ...{ format: 'klang-report/1', package: 'acme/gate', revision: 1, digest: 'a'.repeat(64) },
        ...{ at: day(0), tool: { name: 'x', version: '1' }, levels: [1, 2, 3, 6], held },
        checks: [
          {
            ...{ check: 'link.gone', about, outcome: 'warns', expected: null, found: '404', since },
            ...{ at: day(0), tries: 9, mark: null, compared: null, accepted: null, ...more },
          },
        ],
      } as unknown as Parameters<typeof reports.keep>[0]);
      return (await statusOf(studio.folder, approval, reports, [], new Date(studio.at))).gone;
    };
    const since = `${day(8).slice(0, 19)}Z`;
    assert.deepStrictEqual(await gone(url, since), [{ url, since }]);
    // However many there are, and however long, a withdrawal goes out with them.
    const long = `https://example.org/${'a'.repeat(1900)}`;
    const report = (await reports.of('acme/gate', 1)) ?? assert.fail();
    const [look] = report.checks;
    const checks = Array.from({ length: 900 }, (_, index) => ({
      ...look,
      about: `${long}${index}`,
    }));
    writeFileSync(
      join(reports.path, 'acme/gate/1.json'),
      JSON.stringify({ ...report, checks: [...checks, look] }),
    );
    await studio.publish({ reports });
    rmSync(join(reports.path, 'acme/gate/1.json'));
    await gone(url, since);
    await studio.publish({ reports });
    const { feed } = await studio.mac();
    const shown = () => feed.read(async (view) => (await view.offered()).map(({ gone }) => gone));
    assert.deepStrictEqual(await shown(), [[url]]);
    const accepted = { by: 'Ann', why: 'It moves', until: '2099-01-01' };
    assert.strictEqual(await gone(url, day(6)), undefined);
    assert.strictEqual(await gone(url, since, { accepted }), undefined);
    assert.strictEqual(await gone(url, since, { at: day(4) }), undefined);
    assert.strictEqual(await gone(url, since, {}, true), undefined);
    await studio.publish({ reports });
    assert.deepStrictEqual(await shown(), [[]]);
  });

  test('a withdrawal takes the package, its manifest and its files', async () => {
    using studio = new Studio();
    await studio.begin();
    // Two revisions of one file: whoever has either has the harm.
    for (const revision of [1, 2]) await studio.add('acme/gate', revision, 'the same');
    await studio.add('acme/echo', 1);
    await studio.approve();
    await studio.publish();
    await decide(studio.folder, 'withdraw', ['acme/gate', '2'], { why: 'Harm' });
    const { withdrawn } = await studio.folder.decisions();
    const file = digestOf(readFileSync(studio.zip('the same')));
    assert.ok(withdrawn.some(({ sha256 }) => sha256 === file));
    await studio.approve();
    assert.strictEqual((await studio.publish()).offered, 1);
  });

  test('a withdrawal by status, then for ever, and the one before is offered again', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/gate', 2);
    await studio.approve();
    await studio.publish();
    const { feed } = await studio.mac();
    const offered = () =>
      feed.read(async (view) => (await view.offered()).map(({ manifest }) => manifest.revision));
    assert.deepStrictEqual(await offered(), [2]);
    await decide(studio.folder, 'withdraw', ['acme/gate', '2'], { why: 'Harm' });
    await studio.publish();
    assert.deepStrictEqual(await offered(), []);
    const lines = await studio.approve();
    assert.ok(lines.includes('changed: acme/gate, revision 2 → 1'));
    await studio.publish();
    assert.deepStrictEqual(await offered(), [1]);
    // Kept for ever, whoever edits the file.
    await studio.folder.decide((was) => ({ ...was, withdrawn: [] }));
    assert.match(await says(studio.approve()), /withdrawn for ever/);
  });
});

describe('an approval', () => {
  test('says what is decided beside the packages, and is signed by its own key alone', async () => {
    using studio = new Studio();
    await studio.begin();
    for (const revision of [1, 2]) await studio.add('acme/gate', revision);
    const byItself = [
      { id: 'acme/gate', revision: 2, from: [1], for: ['arm64' as const], why: 'The same ports' },
    ];
    await studio.folder.decide((was) => ({ ...was, floors: { 'acme/gate': 2 }, byItself }));
    const lines = await studio.approve();
    assert.ok(lines.includes('  acme/gate, floor: 1 → 2'));
    assert.ok(lines.includes('  acme/gate, installs by itself: none → 2 over 1 on arm64'));
    assert.ok(lines.some((line) => /^ {4}served by this feed: [0-9a-f]{64}, \d+ bytes/.test(line)));
    // Below the floor it is offered to nobody, and shown to nobody.
    assert.ok(!lines.some((line) => /revision 1/.test(line)));
    rmSync(studio.folder.folderOf('acme/gate', 1), { recursive: true });
    await studio.folder.decide((was) => ({ ...was, floors: {} }));
    assert.match(await says(studio.approve()), /floor of acme\/gate was 2, and never goes down/);
    await studio.folder.decide((was) => ({ ...was, floors: { 'acme/gate': 2 } }));
    rmSync(studio.folder.folderOf('acme/gate', 2), { recursive: true });
    await studio.folder.decide((was) => ({ ...was, floors: {} }));
    assert.match(await says(studio.approve()), /leaves the feed: keep its floor, 2/);

    const prepared = await studio.folder
      .decide((was) => ({ ...was, floors: { 'acme/gate': 2 } }))
      .then(() => prepare(studio.folder, { at: studio.at, source: null }));
    assert.match(
      await says(sign(studio.folder, prepared, [studio.keys.root])),
      /not the key this feed’s root names/,
    );
    assert.strictEqual((await studio.folder.approvals()).length, 1);
    // One whose file is called another version than it is: somebody moved it.
    const at = join(studio.folder.path, 'feed/approvals/1');
    cpSync(join(at, '1.targets.json'), join(at, '2.targets.json'));
    assert.match(await says(studio.folder.approvals()), /another version than its name/);
  });

  test('is made of what is committed', async () => {
    using studio = new Studio();
    await studio.begin('https://example.org/acme/feed');
    execFileSync('git', ['-C', studio.folder.path, 'init', '-q']);
    assert.match(await says(sourceOf(studio.folder)), /Commit these first[\s\S]*feed\//);
  });

  test('is made again from the commit it names, whatever lies in the folder since', async () => {
    using studio = new Studio();
    await studio.begin('https://example.org/acme/feed');
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', studio.folder.path, ...args], { encoding: 'utf8' }).trim();
    const commit = () => {
      git('add', '-A');
      git('-c', 'user.name=Acme', '-c', 'user.email=acme@example.org', 'commit', '-qm', 'Next');
      return git('rev-parse', 'HEAD');
    };
    git('init', '-q');
    await studio.add('acme/gate', 1);
    const source = { repository: 'https://example.org/acme/feed', commit: commit() };
    await studio.approve(source);
    await studio.add('acme/echo', 1);
    const next = { ...source, commit: commit() };
    assert.strictEqual((await studio.publish()).offered, 1);
    assert.strictEqual(git('worktree', 'list').split('\n').length, 1);
    // Signed with the same key, and not what the commit gives.
    const { composed, ...rest } = await prepare(studio.folder, { at: studio.at, source: next });
    const targets = composed.roles.get('targets') as Body;
    const other = { ...targets, 'x-klang': { ...(targets['x-klang'] as object), source } } as Body;
    const roles = new Map([...composed.roles, ['targets', other]]);
    await sign(studio.folder, { ...rest, composed: { ...composed, roles } }, [
      studio.keys.approval,
    ]);
    assert.match(await says(studio.publish()), /Approval 2 is not what commit/);
  });

  test('made twice says the same, to the digest', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/echo', 1);
    const digests = async () => {
      const { composed } = await prepare(studio.folder, { at: studio.at, source: null });
      return [...composed.roles].map(([role, of]) => [role, standsFor(of)]);
    };
    assert.deepStrictEqual(await digests(), await digests());
  });
});

describe('what a signature says yes to', () => {
  /** Every value a manifest can state, changed one at a time. */
  function* others(value: unknown, path: (string | number)[] = []): Generator<(string | number)[]> {
    if (value !== null && typeof value === 'object')
      for (const [name, each] of Object.entries(value))
        yield* others(each, [...path, Array.isArray(value) ? Number(name) : name]);
    else yield path;
  }
  const FULL = {
    ...ONE,
    install: [
      ...ONE.install,
      {
        ...{ how: 'source', repository: 'https://github.com/example/gate', commit: 'a'.repeat(40) },
        recipe: { system: 'cmake', options: { X: '1' }, targets: ['Gate'], minimum: '11.0' },
      },
    ],
  };

  test('every value of a manifest that changes is shown', () => {
    for (const path of others(FULL)) {
      const changed = structuredClone(FULL) as unknown as Record<string | number, unknown>;
      const last = path.at(-1) ?? '';
      const at = path.slice(0, -1).reduce((of, name) => of[name] as typeof changed, changed);
      // The end of it alone: a digest whose beginning is the same is another.
      at[last] = typeof at[last] === 'string' ? `${at[last]}x` : 7_777;
      const [a, b] = [facts(FULL), facts(changed)].map((all) => JSON.stringify([...all]));
      assert.notStrictEqual(a, b, path.join('.'));
    }
  });

  test('two manifests that aren’t the same never look the same', () => {
    const [way] = ONE.install;
    const pairs = [
      [{ install: [{ ...way, a: 1 }, way] }, { install: [way, { ...way, a: 1 }] }],
      [
        { media: [{ sha256: 'a' }, { sha256: 'b' }] },
        { media: [{ sha256: 'b' }, { sha256: 'a' }] },
      ],
      [{ a: null }, { a: 'none' }],
      [{ a: null }, { a: 'null' }],
      [{ a: 7 }, { a: '7' }],
      [{ a: [] }, { a: '[]' }],
      [{ a: ['a · b'] }, { a: ['a', 'b'] }],
      [{ a: ['a","b'] }, { a: ['a', 'b'] }],
    ];
    for (const pair of pairs) {
      const [a, b] = pair.map((each) => JSON.stringify([...facts(each)].sort()));
      assert.notStrictEqual(a, b, JSON.stringify(pair));
    }
  });

  test('an approval that somebody else wrote into the folder counts for nothing', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    // The second revision made to look approved: in the policy, and in the bin that signs its file.
    await studio.add('acme/gate', 2);
    const { composed } = await prepare(studio.folder, { at: studio.at, source: null });
    const at = join(studio.folder.path, 'feed/approvals/1');
    const policy = readFileSync(join(at, 'policy.json'));
    const next = () => prepare(studio.folder, { at: studio.at, source: null });
    writeFileSync(join(at, 'policy.json'), composed.documents.get('policy.json') as Uint8Array);
    assert.match(await says(next()), /policy\.json is not the one that was signed/);
    writeFileSync(join(at, 'policy.json'), policy);
    const [role, body] = [...composed.roles].find(([name]) => name.startsWith('bin-')) ?? [];
    const path = join(at, `${body?.version}.${role}.json`);
    writeFileSync(path, await signed(body as Body, [pemSigner(makeKey('p256'))]));
    assert.match(await says(next()), /isn’t signed by this feed’s keys/);
    rmSync(path);
    assert.deepStrictEqual(
      (await next()).changes.changed.map(({ revision }) => revision),
      [2],
    );
  });

  test('a new approval key’s holder is shown everything, as they never saw it', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/gate', 2);
    await studio.approve();
    studio.keys.approval = pemSigner(makeKey('p256'));
    const { root: signer, approval } = studio.keys;
    await nextRoot(studio.folder, {
      approval: approval.public,
      signers: [signer],
      at: studio.at,
      confirm,
    });
    const { changes } = await prepare(studio.folder, { at: studio.at, source: null });
    assert.deepStrictEqual(
      changes.changed.map(({ revision }) => revision),
      [1, 2],
    );
    assert.match(
      changes.lines.join('\n'),
      /! the approval key is another[\s\S]*signed by a key that was replaced/,
    );
    await studio.approve();
    assert.strictEqual((await studio.publish()).offered, 1);
    const again = await prepare(studio.folder, { at: studio.at, source: null });
    assert.deepStrictEqual(again.changes.lines, []);
  });

  test('a file that the feed serves no more is told', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    const next = async () =>
      (await prepare(studio.folder, { at: studio.at, source: null })).changes;
    assert.deepStrictEqual((await next()).lines, []);
    rmSync(join(studio.folder.path, 'publishers'), { recursive: true });
    await studio.add('acme/echo', 1);
    assert.match((await next()).lines.join('\n'), /no more in the feed: files\/acme\/gate\//);
  });

  test('a revision beside the newest is shown, and looked at, like the newest', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.add('acme/gate', 2);
    await studio.add('acme/gate', 3);
    const { changes } = await prepare(studio.folder, { at: studio.at, source: null });
    assert.deepStrictEqual(
      changes.changed.map(({ revision }) => revision),
      [2, 3],
    );
    assert.ok(
      changes.lines.includes('changed: acme/gate, revision 2, to be had beside the newest'),
    );
    const doubts = await doubtsOf({
      ...{ folder: studio.folder, changed: changes.changed, offered: new Map([['acme/gate', 1]]) },
      ...{ reports: new Reports(join(studio.top, 'reports')), web: null, now: new Date(studio.at) },
    });
    assert.ok(doubts.doubts.some((each) => each.startsWith('acme/gate 2: ')));
  });

  test('an update says nothing of the version it follows, and one that is lost is told apart', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.add('acme/gate', 2);
    const others = async () =>
      (await prepare(studio.folder, { at: studio.at, source: null })).changes.others;
    assert.deepStrictEqual(await others(), []);
    await studio.approve();
    rmSync(join(studio.folder.path, 'publishers/acme/gate/1'), { recursive: true });
    const lost = await others();
    assert.strictEqual(lost[0], 'acme/gate, still good: 1 → none');
    assert.match(lost[1] ?? '', /^no more in the feed: \d+ of the files signed before$/);
  });

  test('a withdrawal ends by the word of who signs, and never by a file somebody changed', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    await decide(studio.folder, 'withdraw', ['acme/gate', '1'], { why: 'Harm' });
    const { withdrawn } = await studio.folder.decisions();
    await studio.publish();
    await studio.folder.decide((was) => ({ ...was, withdrawn: [] }));
    await studio.approve();
    const digests = withdrawn.map(({ sha256 }) => sha256);
    const { offered, kept } = await studio.publish();
    assert.deepStrictEqual([offered, kept.map(({ sha256 }) => sha256)], [0, digests]);
    const lines = await studio.approve(null, digests);
    for (const each of digests)
      assert.ok(lines.includes(`! not withdrawn any more, by your word: ${each}`));
    assert.strictEqual((await studio.publish()).offered, 1);
  });

  test('a link in the folder is no part of it, nor is a file the feed hasn’t', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    const path = join(studio.folder.folderOf('acme/gate', 1), 'manifest.json');
    const elsewhere = join(studio.top, 'elsewhere.json');
    cpSync(path, elsewhere);
    rmSync(path);
    symlinkSync(elsewhere, path);
    assert.match(await says(studio.approve()), /is a link/);
    rmSync(path);
    cpSync(elsewhere, path);
    const { changes } = await prepare(studio.folder, { at: studio.at, source: null });
    const [made] = changes.changed;
    if (!made) throw new Error('lost');
    assert.deepStrictEqual(await servedWrongly(studio.folder, made, null), []);
    rmSync(join(studio.folder.path, 'files'), { recursive: true });
    assert.match((await servedWrongly(studio.folder, made, null)).join(), /files\/ hasn’t it/);
    // Added without the file that nobody else has: said now, and not by the first Mac that asks.
    const draft = join(studio.top, 'draft');
    cpSync(studio.folder.folderOf('acme/gate', 1), draft, { recursive: true });
    assert.match(await says(add(studio.folder, draft)), /nobody could install it/);
    const from = join(studio.top, 'other');
    cpSync(draft, from, { recursive: true });
    const manifest = readFileSync(join(from, 'manifest.json'), 'utf8');
    writeFileSync(join(from, 'manifest.json'), manifest.replace('acme/gate', 'new/gate'));
    assert.match(await says(add(studio.folder, from)), /nobody could install it/);
    assert.ok(!existsSync(join(studio.folder.path, 'publishers/new')));
    assert.strictEqual((await studio.folder.revisions()).length, 1);
    await studio.approve();
    assert.match(await says(studio.publish()), /files\/ hasn’t it/);
  });
});

describe('what is out', () => {
  test('is put right where a file is gone or another, and said to be wrong until then', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const { root } = await studio.mac();
    const problems = async () =>
      (
        await look({
          ...{ root, source: studio.place.source, folder: studio.folder },
          ...{ now: studio.at, whole: true },
        })
      ).problems.join('\n');
    const files = join(studio.out, 'targets/files/acme/gate');
    const [name = ''] = readdirSync(files);
    rmSync(join(files, name));
    assert.match(await problems(), /files\/acme\/gate/);
    await studio.publish();
    assert.strictEqual(await problems(), '');
    writeFileSync(join(files, name), readFileSync(join(files, name)).fill(0, 0, 9));
    assert.match(await problems(), /not the one its signer names/);
    await studio.publish({ repair: true });
    assert.strictEqual(await problems(), '');
  });

  test('brings an old copy of the folder up to it, and one that lacks everything', async () => {
    using studio = new Studio();
    await studio.begin();
    const empty = join(studio.top, 'empty');
    cpSync(studio.folder.path, empty, { recursive: true });
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const old = join(studio.top, 'old');
    cpSync(studio.folder.path, old, { recursive: true });
    await studio.add('acme/echo', 1);
    await studio.add('acme/gate', 2);
    await studio.approve();
    await studio.publish();
    await decide(studio.folder, 'withdraw', ['acme/gate', '1'], { why: 'Harm' });
    await studio.approve();
    await studio.publish();
    await decide(studio.folder, 'pause', ['acme/echo', '1'], { why: 'It crashes', from: 'feed' });
    await studio.publish();
    const newest = (await studio.folder.approvals()).at(-1);

    for (const [copy, brought] of [
      [old, { approvals: [2, 3], packages: ['acme/echo 1', 'acme/gate 2'] }],
      [empty, { approvals: [1, 2, 3], packages: ['acme/echo 1', 'acme/gate 2'] }],
    ] as const) {
      rmSync(studio.folder.path, { recursive: true });
      cpSync(copy, studio.folder.path, { recursive: true });
      assert.match(await says(studio.publish()), /klang-feed recover|Nobody has approved/);
      const { packages, notes, ...got } = await recover(studio.folder, studio.place.source);
      assert.deepStrictEqual(notes, []);
      assert.deepStrictEqual({ ...got, packages: [...packages].sort() }, { roots: 0, ...brought });
      assert.deepStrictEqual((await studio.folder.approvals()).at(-1), newest);
      const { paused, withdrawn } = await studio.folder.decisions();
      assert.deepStrictEqual(
        paused.map(({ id, reason }) => [id, reason]),
        [['acme/echo', 'It crashes']],
      );
      assert.ok(withdrawn.length);
      // The same bytes: nothing waits to be signed, and all that is out can be made again.
      studio.at += DAY;
      const { changes } = await prepare(studio.folder, { at: studio.at, source: null });
      assert.deepStrictEqual(changes.lines, []);
      await studio.publish({ repair: true });
    }
    // Two copies that each approved: the folder's own is never replaced unasked.
    const forked = await studio.folder.approvals();
    rmSync(join(studio.folder.path, 'feed/approvals/3'), { recursive: true });
    assert.match(await says(studio.approve()), /lacks approval 3, which feed.json names/);
    neverApproved(studio, 2);
    await studio.approve();
    assert.strictEqual(forked.length, (await studio.folder.approvals()).length);
    assert.match(
      await says(recover(studio.folder, studio.place.source)),
      /Approval 3 that is published is another one/,
    );
  });

  test('brings back a withdrawal that no approval has, and tells what nothing signed settles', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/echo', 1);
    await studio.approve();
    await studio.publish();
    const old = join(studio.top, 'old');
    cpSync(studio.folder.path, old, { recursive: true });
    await decide(studio.folder, 'withdraw', ['acme/gate', '1'], { why: 'Harm' });
    await studio.publish();
    rmSync(studio.folder.path, { recursive: true });
    cpSync(old, studio.folder.path, { recursive: true });
    await decide(studio.folder, 'pause', ['acme/echo', '1'], { why: 'Mine', from: 'feed' });

    const { notes } = await recover(studio.folder, studio.place.source);
    assert.match(
      notes.join('\n'),
      /^acme\/echo 1 is paused here since \S+Z, and not where .*resume acme\/echo 1 --since \S+Z”/,
    );
    const { withdrawn } = await studio.folder.decisions();
    assert.ok(
      withdrawn.some(({ id, revision, say }) => `${id} ${revision} ${say}` === 'acme/gate 1 Harm'),
    );
    // Also the digest of its manifest, which no path names.
    assert.ok(withdrawn.every(({ id }) => id === 'acme/gate'));
    // Published somewhere else, where nobody ever heard of it, it stays withdrawn.
    rmSync(studio.out, { recursive: true });
    await studio.approve();
    assert.strictEqual((await studio.publish()).offered, 1);
    // Another package under a revision's number is somebody's work.
    const work = await studio.package('acme/echo', 1, 'another');
    rmSync(join(studio.folder.path, 'publishers/acme/echo'), { recursive: true });
    rmSync(join(studio.folder.path, 'feed/approvals'), { recursive: true });
    neverApproved(studio, null);
    await add(studio.folder, work);
    const kept = readFileSync(join(studio.folder.path, 'feed/decisions.json'));
    assert.match(
      await says(recover(studio.folder, studio.place.source)),
      /acme\/echo 1 in this folder is another package/,
    );
    assert.deepStrictEqual(readFileSync(join(studio.folder.path, 'feed/decisions.json')), kept);
    assert.deepStrictEqual(await studio.folder.approvals(), []);
  });

  test('takes nothing back from a place that somebody else wrote in, and leaves nothing of it', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const old = join(studio.top, 'old');
    cpSync(studio.folder.path, old, { recursive: true });
    await studio.add('acme/gate', 2);
    await studio.approve();
    await studio.publish();
    rmSync(studio.folder.path, { recursive: true });
    cpSync(old, studio.folder.path, { recursive: true });

    const metadata = join(studio.out, 'metadata');
    const { signed: targets } = JSON.parse(readFileSync(join(metadata, '2.targets.json'), 'utf8'));
    const digest = (path: string) => targets.targets[path].hashes.sha256 as string;
    const index = join(studio.out, 'targets/bins', `${digest('bins/index.json')}.index.json`);
    const policy = join(studio.out, 'targets', `${digest('policy.json')}.policy.json`);
    const bin = join(
      metadata,
      readdirSync(metadata).find((name) => name.startsWith('2.bin-')) ?? '',
    );
    /** Puts a member of a JSON file, by its path, to another value. */
    const inJson = (path: string, at: readonly string[], value: unknown) => {
      const whole = JSON.parse(readFileSync(path, 'utf8'));
      const of = at.slice(0, -1).reduce((part, name) => part[name], whole);
      of[at.at(-1) as string] = value;
      writeFileSync(path, JSON.stringify(whole));
    };
    // A role whose name and version lead out of the folder.
    mkdirSync(join(metadata, '7.vscode'));
    writeFileSync(
      join(metadata, '7.vscode/settings.json'),
      JSON.stringify({ signed: { expires: '2027-01-01T00:00:00Z', version: '../../../../' } }),
    );
    const lies: [string, (path: string) => void][] = [
      [index, (path) => inJson(path, ['bins', 'vscode/settings'], { version: 7, signed: 'x' })],
      [index, (path) => inJson(path, ['plugins', 'version'], 9)],
      [policy, (path) => inJson(path, ['packages'], {})],
      [bin, (path) => inJson(path, ['signed', 'expires'], '2030-01-01T00:00:00Z')],
      [bin, (path) => cpSync(path.replace('/2.', '/1.'), path)],
    ];
    const all = (path: string) => readdirSync(path, { recursive: true }).sort();
    const before = all(studio.top).filter((name) => !String(name).startsWith('out/'));
    for (const [path, lie] of lies) {
      const right = readFileSync(path);
      lie(path);
      assert.match(
        await says(recover(studio.folder, studio.place.source)),
        /not this feed as it was published/,
        String(lie),
      );
      writeFileSync(path, right);
      assert.deepStrictEqual(
        all(studio.top).filter((name) => !String(name).startsWith('out/')),
        before,
      );
    }
    const { approvals, packages } = await recover(studio.folder, studio.place.source);
    assert.deepStrictEqual([approvals, packages], [[2], ['acme/gate 2']]);
  });

  test('a pause ends by the word of who paused it, and not by a copy that never knew', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const path = join(studio.folder.path, 'feed/decisions.json');
    const before = readFileSync(path);
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'It crashes', from: 'feed' });
    await studio.publish();
    const mine = readFileSync(path);
    const { feed } = await studio.mac();
    const paused = () =>
      feed.read(async (view) => (await view.offered())[0]?.paused.map(({ way }) => way));
    // The daily run goes on, and so does the pause.
    writeFileSync(path, before);
    for (let day = 0; day < 2; day += 1) {
      const { carried } = await studio.publish();
      assert.deepStrictEqual(
        carried.map(({ id, way, reason }) => [id, way, reason]),
        [['acme/gate', 'feed', 'It crashes']],
      );
      assert.deepStrictEqual(await paused(), ['feed']);
      studio.at += DAY;
    }
    writeFileSync(path, mine);
    assert.deepStrictEqual((await studio.publish()).carried, []);
    // Also by who has only the copy that never knew.
    writeFileSync(path, before);
    const its = JSON.parse(String(mine)) as { paused: { since: string }[] };
    const since = its.paused.map((each) => each.since);
    await decide(studio.folder, 'resume', ['acme/gate', '1'], { since });
    assert.deepStrictEqual((await studio.publish()).carried, []);
    assert.deepStrictEqual(await paused(), []);
  });

  test('what lacks its newest word is damaged, and never a new feed that forgets a pause', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const before = readFileSync(DECISIONS(studio));
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'It crashes', from: 'feed' });
    await studio.publish();
    writeFileSync(DECISIONS(studio), before);
    for (const gone of ['timestamp.json', '1.root.json']) {
      rmSync(join(studio.out, 'metadata', gone));
      assert.match(await says(studio.publish()), /its timestamp is missing/);
    }
    const { carried } = await studio.publish({ repair: true, sure: async () => true });
    assert.deepStrictEqual(
      carried.map(({ reason }) => reason),
      ['It crashes'],
    );
  });

  test('what validation paused ends by a later look alone, or by a person', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    const reports = new Reports(join(studio.top, 'reports'));
    /** The report of a day, that found its file gone, there, or couldn't ask. */
    const on = async (
      day: number,
      outcome: 'stops' | 'passes' | 'not-run',
      held = false,
      checks = ['file.gone'],
    ) => {
      const at = `2027-01-${10 + day}T08:00:00Z`;
      const one = { about: null, outcome, expected: null, found: null };
      await reports.keep({
        ...{ format: 'klang-report/1', package: 'acme/gate', revision: 1, digest: 'a'.repeat(64) },
        ...{ at, tool: { name: 'x', version: '1' }, levels: [1, 2, 3, 6], held },
        checks: checks.map((check) => ({
          ...{ ...one, check, since: at, at, tries: 3, mark: null, compared: null },
        })),
      } as unknown as Parameters<typeof reports.keep>[0]);
    };
    const paused = async (with_: Reports | null = reports) => {
      studio.at += 60_000;
      await studio.publish({ reports: with_ });
      const { feed } = await studio.mac();
      return feed.read(async (view) => (await view.offered())[0]?.paused.length);
    };
    await on(0, 'passes');
    assert.strictEqual(await paused(), 0);
    studio.at += 3 * DAY;
    await on(2, 'stops');
    assert.strictEqual(await paused(), 1);
    // None could be had; an older one was; and later ones that say nothing about it.
    assert.strictEqual(await paused(null), 1);
    await on(1, 'passes');
    assert.strictEqual(await paused(), 1);
    await on(3, 'not-run');
    assert.strictEqual(await paused(), 1);
    await on(3, 'passes', true);
    assert.strictEqual(await paused(), 1);
    await on(3, 'passes');
    assert.strictEqual(await paused(), 0);
    await on(4, 'stops');
    assert.strictEqual(await paused(), 1);
    // Another place of it breaks along with much else: that waits for a person, and what stood before still stands.
    await on(5, 'stops', true, ['file.gone', 'tag.moved']);
    assert.strictEqual(await paused(), 1);
    await on(5, 'stops', false, ['file.gone', 'tag.moved']);
    assert.strictEqual(await paused(), 2);
    await on(6, 'passes', false, ['file.gone', 'tag.moved']);
    assert.strictEqual(await paused(), 0);
    await on(4, 'stops');
    assert.strictEqual(await paused(), 1);
    const since = ['2027-01-14T08:00:00Z'];
    await decide(studio.folder, 'resume', ['acme/gate', '1'], { since });
    assert.strictEqual(await paused(null), 0);
  });

  test('what a replaced online key paused stays until a person ends it, and nothing waits for them', async () => {
    using studio = new Studio();
    await studio.begin();
    for (const id of ['acme/gate', 'acme/echo']) await studio.add(id, 1);
    await studio.approve();
    const before = readFileSync(DECISIONS(studio));
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'It crashes', from: 'feed' });
    // A thief's clock can say any day.
    studio.at += 100 * DAY;
    await studio.publish();
    studio.at -= 99 * DAY;
    writeFileSync(DECISIONS(studio), before);
    studio.keys.online = pemSigner(makeKey('ed25519'));
    const { root: signer, online } = studio.keys;
    await nextRoot(studio.folder, {
      online: online.public,
      signers: [signer],
      at: studio.at,
      confirm,
    });
    await studio.approve();
    // The next one goes out all the same.
    await decide(studio.folder, 'pause', ['acme/echo', '1'], { why: 'Harm', from: 'feed' });
    const { carried, former } = await studio.publish();
    assert.deepStrictEqual([carried.map(({ id }) => id), former], [['acme/gate'], true]);
    const { feed } = await studio.mac();
    const paused = () =>
      feed.read(async (view) =>
        (await view.offered()).filter((each) => each.paused.length).map((each) => each.manifest.id),
      );
    assert.deepStrictEqual((await paused()).sort(), ['acme/echo', 'acme/gate']);
    studio.at += DAY;
    const since = carried.map((each) => each.since);
    await decide(studio.folder, 'resume', ['acme/gate', '1'], { since });
    assert.deepStrictEqual((await studio.publish()).carried, []);
    assert.deepStrictEqual(await paused(), ['acme/echo']);
  });

  describe('the last word is the newest that our key signed, whichever is in use', () => {
    /** One with three plugins, and a pause that this folder knows nothing of. */
    const begun = async (studio: Studio) => {
      await studio.begin();
      for (const id of ['acme/gate', 'acme/echo', 'acme/comp']) await studio.add(id, 1);
      await studio.approve();
      await studio.publish();
    };
    const elsewhere = async (studio: Studio, what: 'pause' | 'withdraw', id: string) => {
      const before = readFileSync(DECISIONS(studio));
      await decide(studio.folder, what, [id, '1'], { why: `It harms ${id}` });
      studio.at += DAY;
      await studio.publish();
      writeFileSync(DECISIONS(studio), before);
    };
    const renewKey = async (studio: Studio) => {
      const stolen = studio.keys.online;
      studio.keys.online = pemSigner(makeKey('ed25519'));
      const { root: signer, online } = studio.keys;
      await nextRoot(studio.folder, {
        online: online.public,
        signers: [signer],
        at: studio.at,
        confirm,
      });
      return stolen;
    };
    const out = (studio: Studio, name: string) => join(studio.out, 'metadata', name);
    const ids = (all: readonly { id: string }[]) => [...new Set(all.map(({ id }) => id))].sort();

    test('an older one that somebody put back ends no pause', async () => {
      using studio = new Studio();
      await begun(studio);
      const older = readFileSync(out(studio, 'timestamp.json'));
      const [first] = readdirSync(join(studio.out, 'metadata')).filter((name) =>
        name.endsWith('.status.json'),
      );
      await elsewhere(studio, 'pause', 'acme/gate');
      writeFileSync(out(studio, 'timestamp.json'), older);
      // Nor does it under a name that says it is newer.
      cpSync(out(studio, first as string), out(studio, '99999999999.status.json'));
      studio.at += DAY;
      const { carried, isPutBack } = await studio.publish();
      assert.deepStrictEqual([ids(carried), isPutBack], [['acme/gate'], true]);
      studio.at += DAY;
      assert.strictEqual((await studio.publish()).isPutBack, false);
    });

    test('a repair says a later word than any before it, whatever clock those went by', async () => {
      using studio = new Studio();
      await begun(studio);
      studio.at += 3 * DAY;
      await studio.publish();
      rmSync(out(studio, 'timestamp.json'));
      studio.at -= 3 * DAY;
      const before = readFileSync(DECISIONS(studio));
      await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'It crashes' });
      await studio.publish({ repair: true, sure: async () => true });
      writeFileSync(DECISIONS(studio), before);
      studio.at += DAY;
      const { carried, isPutBack } = await studio.publish();
      assert.deepStrictEqual([ids(carried), isPutBack], [['acme/gate'], false]);
    });

    test('one by a key that was replaced, which a repair asks about, ends none either', async () => {
      using studio = new Studio();
      await begun(studio);
      const stolen = await renewKey(studio);
      await studio.approve();
      await elsewhere(studio, 'pause', 'acme/gate');
      await elsewhere(studio, 'withdraw', 'acme/echo');
      // Whoever has the old key writes there again, over the approval that is out.
      const signs = async (name: string, by: (body: Body) => Body) => {
        const file = JSON.parse(readFileSync(out(studio, name), 'utf8')).signed as Body;
        const said = by(file);
        writeFileSync(
          out(
            studio,
            name === 'timestamp.json' ? name : `${said.version}.${name.split('.')[1]}.json`,
          ),
          await signed(said, [stolen]),
        );
        return said.version;
      };
      const newest = (role: string) =>
        readdirSync(join(studio.out, 'metadata'))
          .filter((name) => name.endsWith(`.${role}.json`))
          .sort((a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10))[0] as string;
      const version = 90_000_000_000;
      const said = readdirSync(join(studio.out, 'metadata'))
        .filter((name) => name.endsWith('.status.json'))
        .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))[0] as string;
      await signs(said, (body) => ({ ...body, version }));
      await signs(newest('snapshot'), (body) => ({
        ...body,
        version,
        meta: { ...(body.meta as object), 'status.json': { version } },
      }));
      await signs('timestamp.json', (body) => ({
        ...body,
        version,
        meta: { 'snapshot.json': { version } },
      }));
      studio.at += DAY;
      assert.match(await says(studio.publish()), /an online key that was replaced/);
      const asked: (string | null)[] = [];
      const sure = async (left: string | null) => asked.push(left) > 0;
      const { carried, kept, former } = await studio.publish({ repair: true, sure });
      assert.deepStrictEqual([ids(carried), former], [['acme/gate'], false]);
      assert.ok(kept.every(({ reason }) => reason === 'It harms acme/echo') && kept.length);
      assert.match(String(asked[0]), /^2027-/);
    });

    test('of a replaced key only what is about this feed goes on, and once', async () => {
      using studio = new Studio();
      await begun(studio);
      await decide(studio.folder, 'withdraw', ['acme/echo', '1'], { why: 'Harm' });
      const { withdrawn } = await studio.folder.decisions();
      const nothings = Array.from({ length: 4000 }, (_, index) => ({
        ...{ sha256: digestOf(Buffer.from(`${index}`)), id: null, revision: null },
        ...{ say: 'Nothing', at: '2027-01-10T08:00:00Z' },
      }));
      await studio.folder.decide((was) => ({
        ...was,
        withdrawn: [...withdrawn, ...withdrawn, ...nothings],
      }));
      studio.at += DAY;
      await studio.publish();
      await studio.folder.decide((was) => ({ ...was, withdrawn: [] }));
      await renewKey(studio);
      await studio.approve();
      studio.at += DAY;
      const { kept } = await studio.publish();
      assert.deepStrictEqual(
        kept.map(({ sha256 }) => sha256).sort(),
        withdrawn.map(({ sha256 }) => sha256).sort(),
      );
    });

    test('a withdrawal that a person ended stays ended, though that approval never went out itself', async () => {
      using studio = new Studio();
      await begun(studio);
      await elsewhere(studio, 'withdraw', 'acme/echo');
      const { kept } = await studio.publish();
      await studio.approve(
        null,
        kept.map(({ sha256 }) => sha256),
      );
      await studio.add('acme/gate', 2);
      await studio.approve();
      studio.at += DAY;
      assert.deepStrictEqual((await studio.publish()).kept, []);
      // Said again since, it counts again.
      await elsewhere(studio, 'withdraw', 'acme/echo');
      assert.ok((await studio.publish()).kept.length);
    });
  });

  test('a repair goes on with what was said there, and asks where nobody can tell any more', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/echo', 1);
    await studio.approve();
    await studio.publish();
    const path = join(studio.folder.path, 'feed/decisions.json');
    const before = readFileSync(path);
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'It crashes', from: 'feed' });
    await decide(studio.folder, 'withdraw', ['acme/echo', '1'], { why: 'Harm' });
    await studio.publish();
    writeFileSync(path, before);
    const { feed } = await studio.mac();
    const out = async () =>
      feed.read(async (view) =>
        (await view.offered()).map((each) => [each.manifest.id, each.paused.length]),
      );
    const metadata = join(studio.out, 'metadata');
    const first = (name: RegExp) =>
      join(metadata, readdirSync(metadata).find((each) => name.test(each)) as string);
    rmSync(first(/^1\.bin/));
    assert.strictEqual((await studio.publish({ repair: true })).carried.length, 1);
    assert.deepStrictEqual(await out(), [['acme/gate', 1]]);

    // Its index is nobody's: the last status that is left still counts, and a person is asked.
    const asked: (string | null)[] = [];
    const sure = (answer: boolean) => async (left: string | null) => {
      asked.push(left);
      return answer;
    };
    studio.at += DAY;
    writeFileSync(join(metadata, 'timestamp.json'), '{}');
    assert.match(await says(studio.publish({ repair: true })), /Nothing was published/);
    assert.match(
      await says(studio.publish({ repair: true, sure: sure(false) })),
      /Nothing was published/,
    );
    await studio.publish({ repair: true, sure: sure(true) });
    assert.deepStrictEqual(await out(), [['acme/gate', 1]]);
    assert.ok(asked.every((left) => left?.startsWith('2027-')));
    studio.at += DAY;
    writeFileSync(join(metadata, 'timestamp.json'), '{}');
    for (const name of readdirSync(metadata))
      if (name.endsWith('.status.json')) writeFileSync(join(metadata, name), 'x');
    await studio.publish({ repair: true, sure: sure(true) });
    assert.strictEqual(asked.at(-1), null);
  });

  test('a pause is known by its place and its time, and one of a wrong clock can be ended', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const path = join(studio.folder.path, 'feed/decisions.json');
    const decided = async (paused: object[], resumed: object[] = []) =>
      studio.folder.decide((was) => ({ ...was, paused, resumed }) as never);
    const is = { id: 'acme/gate', revision: 1 };
    const pause = { ...is, way: 'feed', reason: 'Again', since: '2027-01-05T00:00:00Z' };
    const maker = { ...pause, way: 'maker' };
    const resumed = { ...is, at: '2027-01-02T00:00:00Z', ends: ['2027-01-01T00:00:00Z'] };
    await decided([pause, maker]);
    await studio.publish();
    // An old copy, in which an earlier one was ended, or that knows of one place alone.
    for (const [mine, ended] of [
      [[], [resumed]],
      [[maker], []],
    ] as const) {
      await decided([...mine], [...ended]);
      await recover(studio.folder, studio.place.source);
      assert.strictEqual((await studio.folder.decisions()).paused.length, 2);
    }
    await decided([{ ...pause, since: '2099-01-01T00:00:00Z' }]);
    await studio.publish();
    await decided([]);
    // Both of the feed's place, as each is one of its own.
    assert.strictEqual((await studio.publish()).carried.length, 3);
    studio.at += DAY;
    const ends = ['2099-01-01T00:00:00Z', pause.since];
    await decided([], [{ ...is, at: pause.since, ends }]);
    assert.strictEqual((await studio.publish()).carried.length, 0);
    // What begins so ends by itself, and a person's never may.
    const kept = readFileSync(path);
    assert.match(
      await says(
        decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'Validation: it does harm' }),
      ),
      /may not begin with “Validation:”/,
    );
    assert.deepStrictEqual(readFileSync(path), kept);
  });

  test('a pause that a replaced key took back is told, for a person to decide', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const before = await studio.folder.decisions();
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'Harm', from: 'feed' });
    await studio.publish();
    const all = readdirSync(studio.out, { recursive: true, withFileTypes: true })
      .filter((each) => each.isFile())
      .map((each) => new Uint8Array(readFileSync(join(each.parentPath, each.name))));
    const history = {
      async *files(wants: (length: number) => boolean) {
        for (const each of all) if (wants(each.length)) yield each;
      },
    };
    // Whoever has the key says that nothing is paused, and it is replaced after that.
    await decide(studio.folder, 'resume', ['acme/gate', '1'], {});
    await studio.publish();
    await studio.folder.decide(() => before);
    studio.keys.online = pemSigner(makeKey('ed25519'));
    const { root: signer, online } = studio.keys;
    await nextRoot(studio.folder, {
      online: online.public,
      signers: [signer],
      at: studio.at,
      confirm,
    });
    await studio.approve();
    const { doubted, carried } = await studio.publish({ history });
    assert.deepStrictEqual([doubted.map(({ reason }) => reason), carried], [['Harm'], []]);
    // Told once.
    assert.deepStrictEqual((await studio.publish({ history })).doubted, []);
  });

  test('takes no approval back that a replaced key signed', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const copy = (name: string) => {
      const into = join(studio.top, name);
      cpSync(studio.folder.path, into, { recursive: true });
      return () => {
        rmSync(studio.folder.path, { recursive: true });
        cpSync(into, studio.folder.path, { recursive: true });
      };
    };
    const old = copy('old');
    await studio.add('acme/evil', 1);
    const thief = copy('thief');
    old();
    const stolen = studio.keys.approval;
    const fresh = pemSigner(makeKey('p256'));
    const { root: signer } = studio.keys;
    await nextRoot(studio.folder, {
      approval: fresh.public,
      signers: [signer],
      at: studio.at,
      confirm,
    });
    studio.keys = { ...studio.keys, approval: fresh };
    await studio.approve();
    await studio.publish();
    // The thief signs another second approval, and puts it over the honest one.
    thief();
    studio.keys = { ...studio.keys, approval: stolen };
    await studio.approve();
    const theirs = join(studio.top, 'theirs');
    await publishTo(studio.folder, {
      ...{ ...folderPlace(theirs), online: studio.keys.online },
      ...{ web: null, reports: null, at: studio.at },
    });
    for (const name of readdirSync(join(theirs, 'metadata')))
      if (!/timestamp|snapshot|status|root/.test(name))
        cpSync(join(theirs, 'metadata', name), join(studio.out, 'metadata', name));
    cpSync(join(theirs, 'targets'), join(studio.out, 'targets'), { recursive: true, force: false });
    old();
    assert.match(
      await says(recover(studio.folder, studio.place.source)),
      /signed by an approval key that root 2 replaced/,
    );
    assert.strictEqual((await studio.folder.approvals()).length, 1);
  });

  test('says what was decided and isn’t published, and what was withdrawn', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const { root } = await studio.mac();
    const seen = () =>
      look({
        ...{ root, source: studio.place.source, folder: studio.folder },
        ...{ now: studio.at, whole: true },
      });
    await decide(studio.folder, 'withdraw', ['acme/gate', '1'], { why: 'Harm' });
    assert.deepStrictEqual((await seen()).unpublished, ['acme/gate 1 is withdrawn']);
    // Whoever has the online key alone goes on without it, and looks well: only the folder tells.
    const at = new Date(studio.at).toISOString().replace('.000', '');
    await studio.folder.decide((was) => ({
      ...was,
      withdrawn: was.withdrawn.map((each) => ({ ...each, at })),
    }));
    const watched = async (hours: number) =>
      (
        await look({
          ...{ root, source: studio.place.source, folder: studio.folder, whole: false },
          ...{ now: studio.at + hours * 3_600_000, within: 26 },
        })
      ).problems.join();
    assert.strictEqual(await watched(25), '');
    assert.match(await watched(27), /acme\/gate 1 is withdrawn since .*, and that isn’t published/);
    await studio.publish();
    const told = async () => {
      const { offered, unpublished, withdrawn, forEver, waiting, problems } = await seen();
      return { offered, withdrawn, forEver, rest: [...unpublished, ...waiting, ...problems] };
    };
    const why = ['acme/gate 1: Harm'];
    assert.deepStrictEqual(await told(), { offered: [], withdrawn: why, forEver: [], rest: [] });
    // Once an approval says it, nothing else would tell that it was ever there.
    await studio.approve();
    assert.deepStrictEqual((await studio.publish()).taken, { paused: [], withdrawn: [] });
    assert.deepStrictEqual(await told(), { offered: [], withdrawn: [], forEver: why, rest: [] });
    assert.match(
      await says(decide(studio.folder, 'withdraw', ['acme/gate', '1'], { why: 'Again' })),
      /withdrawn already/,
    );
    assert.match(
      await says(decide(studio.folder, 'resume', ['acme/gate', '1'], {})),
      /which is for ever/,
    );
  });
});

describe('the root', () => {
  test('a new online key counts with a new approval, and a Mac follows', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const { feed } = await studio.mac();
    const offered = () => feed.read(async (view) => (await view.offered()).length);
    assert.strictEqual(await offered(), 1);
    studio.keys.online = pemSigner(makeKey('ed25519'));
    const online = studio.keys.online.public;
    const signer = studio.keys.root;
    assert.deepStrictEqual(
      await nextRoot(studio.folder, { online, signers: [signer], at: studio.at, confirm }),
      {
        ...{ number: 2, done: true },
      },
    );
    await studio.approve();
    await studio.publish();
    assert.strictEqual(await offered(), 1);
  });

  test('one that takes two waits for the second', async () => {
    using studio = new Studio();
    await studio.begin();
    const [first, second] = [studio.keys.root, pemSigner(makeKey('p256'))];
    const root = { keys: [first.public, second.public], threshold: 2 };
    const next = await nextRoot(studio.folder, { root, signers: [first], at: studio.at, confirm });
    assert.deepStrictEqual(next, { number: 2, done: false });
    assert.strictEqual((await studio.folder.roots()).length, 1);
    // Somebody put another in its place, with a name under it: the second sees what it says, and it counts for nobody.
    const path = join(studio.folder.path, 'feed/root/next.json');
    const right = readFileSync(path, 'utf8');
    const forged = JSON.parse(right);
    forged.signed['x-klang'].name = 'Mallory';
    writeFileSync(path, JSON.stringify(forged));
    const seen: string[] = [];
    const looks = async (lines: readonly string[]) => seen.push(...lines) < 0;
    assert.match(await says(signRoot(studio.folder, second, looks)), /Nothing was signed/);
    assert.ok(seen.includes('! its name: Acme → Mallory'));
    assert.strictEqual((await signRoot(studio.folder, second, confirm)).done, false);
    writeFileSync(path, right);
    assert.deepStrictEqual(await signRoot(studio.folder, second, confirm), {
      number: 2,
      done: true,
    });
    assert.strictEqual(bodyOf((await studio.folder.roots())[1] as Uint8Array).version, 2);
    assert.match(await says(signRoot(studio.folder, second, confirm)), /No root waits/);
  });

  test('one that says more than it tells is shown to nobody', async () => {
    using studio = new Studio();
    await studio.begin();
    const [first, second, thief] = [
      studio.keys.root,
      ...[1, 2].map(() => pemSigner(makeKey('p256'))),
    ] as [Signer, Signer, Signer];
    const root = { keys: [first.public, second.public], threshold: 2 };
    await nextRoot(studio.folder, { root, signers: [first], at: studio.at, confirm });
    const path = join(studio.folder.path, 'feed/root/next.json');
    const right = readFileSync(path);
    type Root = Body & {
      keys: Record<string, unknown>;
      roles: Record<string, { keyids: string[]; threshold: number }>;
    };
    const lies: ((of: Root) => void)[] = [
      // The approval's key, with another one's id.
      (of) => {
        of.keys[studio.keys.approval.public.id] = thief.public.key;
      },
      // One more that may sign the timestamp.
      (of) => {
        of.keys[thief.public.id] = thief.public.key;
        of.roles.timestamp?.keyids.push(thief.public.id);
      },
      (of) => {
        of.roles.snapshot = { keyids: [thief.public.id], threshold: 1 };
      },
      (of) => Object.assign(of, { note: 'unseen' }),
    ];
    for (const lie of lies) {
      const of = bodyOf(right) as Root;
      lie(of);
      writeFileSync(path, await signed(of, [first]));
      const asked = async () => assert.fail('It was shown.');
      assert.match(
        await says(signRoot(studio.folder, second, asked)),
        /Don’t sign it/,
        String(lie),
      );
    }
    writeFileSync(path, right);
    assert.ok((await signRoot(studio.folder, second, confirm)).done);
  });
});

test('a feed begins with keys that lie elsewhere, and its root’s keys are replaced', async () => {
  using studio = new Studio();
  const key = (name: string, pem = makeKey('p256')) => {
    const path = join(studio.top, `${name}.pem`);
    writeFileSync(path, pem, { mode: 0o600 });
    return path;
  };
  const [one, two, three, approval] = ['one', 'two', 'three', 'approval'].map((name) => key(name));
  const run = commandOf(studio);
  const rootKeys = ['--root', one, '--root', two] as string[];
  const init = ['init', '--name', 'Acme', '--no-passphrase', '--approval', approval as string];
  assert.match(
    (await run(...init, ...rootKeys, '--threshold', '3')).said,
    /how many of the 2 root keys/,
  );
  assert.strictEqual((await run(...init, ...rootKeys)).code, 0);
  const [feed = ''] = readdirSync(join(studio.top, 'keys'));
  assert.deepStrictEqual(readdirSync(join(studio.top, 'keys', feed)), ['online.pem']);
  const shown = (await run('root', 'show')).said;
  assert.match(shown, new RegExp(`identity: ${feed}\nRoot 1 counts now`));
  assert.match(shown, /the root’s keys: 1 of [0-9a-f]{16}, [0-9a-f]{16}/);
  // One is lost: the other names a new one, and keeps itself.
  const next = [
    'root',
    'next',
    '--yes',
    '--key',
    two as string,
    '--root',
    two,
    '--root',
    three,
  ] as string[];
  assert.match((await run(...next)).said, /! the root’s keys: [\s\S]*Root 2 counts now/);
  // The lost one counts no more.
  const again = await run('root', 'next', '--yes', '--key', one as string);
  assert.doesNotMatch(again.said, /counts now/);
  // Without its roots it is a damaged feed, and no new one.
  rmSync(join(studio.folder.path, 'feed/root'), { recursive: true });
  for (const command of [init, ['check']])
    assert.match(
      (await run(...command)).said,
      /has begun: get its roots back|feed’s folder already/,
    );
});

test('the only root key was copied by somebody: a new one takes its place, and the old one counts no more', async () => {
  using studio = new Studio();
  const run = commandOf(studio);
  assert.strictEqual((await run('init', '--name', 'Acme', '--no-passphrase')).code, 0);
  const [feed = ''] = readdirSync(join(studio.top, 'keys'));
  // Off the Mac, as it is kept: on a stick, of which another was lost.
  const stick = join(studio.top, 'stick.pem');
  renameSync(join(studio.top, 'keys', feed, 'root.pem'), stick);
  const made = ['root', 'next', '--new', 'root', '--no-passphrase', '--yes', '--key', stick];
  const { code, said } = await run(...made);
  assert.strictEqual(code, 0, said);
  assert.match(said, /! the root’s keys: [\s\S]*Root 2 counts now/);
  assert.doesNotMatch(said, /Then approve/);
  assert.match((await run(...made)).said, /none of the root’s/);
  const own = join(studio.top, 'keys', feed, 'root.pem');
  assert.match(
    (await run('root', 'next', '--yes', '--no-passphrase', '--new', 'online', '--key', own)).said,
    /Root 3 counts now/,
  );
});

/** What wipes a row of a terminal from its first column on. */
const CLEARS = '\u001b[1G\u001b[0J';
/** Somebody at the keyboard of a terminal: what is asked, and what they type. */
const typingAt =
  (studio: Studio) => async (args: string, answers: readonly (readonly [string, string])[]) => {
    const main = join(import.meta.dirname, '../src/main.ts');
    const script = [
      'set timeout 20',
      `spawn {${process.execPath}} --conditions=source {${main}} --feed {${studio.folder.path}} ${args}`,
      ...answers.map(([asked, typed]) => `expect -re {${asked}}; send {${typed}}; send "\\r"`),
      'expect eof; exit [lindex [wait] 3]',
    ].join('\n');
    const env = { ...process.env, KLANG_FEED_KEYS: join(studio.top, 'keys') };
    return promisify(execFile)('/usr/bin/expect', ['-c', script], { env }).then(
      ({ stdout }) => ({ code: 0, said: stdout }),
      (error) => ({ code: error.code as number, said: `${error.stdout}${error.stderr}` }),
    );
  };

test('a passphrase is never none by a slip, and one mistyped is asked for again', async () => {
  using studio = new Studio();
  const typing = typingAt(studio);
  const none = await typing('init --name Acme', [['or more\\): ', '']]);
  assert.strictEqual(none.code, 1, none.said);
  assert.match(none.said, /whoever has the file has the key/);
  assert.ok(!existsSync(join(studio.top, 'keys')));
  const words = 'five words that are thrown away';
  const begun = await typing('init --name Acme', [
    ['or more\\): ', words],
    ['Once more:', words],
  ]);
  assert.strictEqual(begun.code, 0, begun.said);
  const [feed = ''] = readdirSync(join(studio.top, 'keys'));
  assert.match(readFileSync(join(studio.top, 'keys', feed, 'root.pem'), 'utf8'), /ENCRYPTED/);
  const next = await typing('root next --yes', [
    ['Passphrase for', 'a slip'],
    ['Again.*Passphrase for', words],
  ]);
  assert.match(next.said, /Root 2 counts now/);
});

test('who signs in a terminal sees it short, with a question that stays, and all of it is kept', async () => {
  using studio = new Studio();
  const [run, typing] = [commandOf(studio), typingAt(studio)];
  await run('init', '--name', 'Acme', '--no-passphrase');
  await run('add', await studio.package('acme/gate', 1, 'one'));
  const kept = join(studio.top, 'approval.txt');
  const last = () => readFileSync(kept, 'utf8').trimEnd().split('\n').at(-1);
  const approve = `approve --unchecked --record {${kept}}`;

  // There it would be something that isn't committed, and hold up every approval.
  const inside = join(studio.folder.path, 'approval.txt');
  assert.match((await run('approve', '--record', inside)).said, /outside the feed’s folder/);
  assert.ok(!existsSync(inside));

  const refused = await typing(approve, []);
  assert.strictEqual(refused.code, 1, refused.said);
  assert.match(refused.said, /Not signed: something speaks against it[\s\S]*form\.picture warns/);
  assert.match(readFileSync(kept, 'utf8'), /^Not approved:\nacme\/gate 1: form\.picture warns/m);

  await studio.folder.decide((was) => ({
    ...was,
    accepted: [
      { id: 'acme/gate', check: 'form.picture', why: 'A test.', by: 'me', until: '2099-01-01' },
    ],
  }));
  const no = await typing(approve, [['or details\\) ', 'no']]);
  assert.strictEqual(no.code, 0, no.said);
  assert.strictEqual(last(), 'Nothing was signed.');

  // A slip is no answer, and neither is a bare return.
  const yes = await typing(approve, [
    ['or details\\) ', ''],
    ['Type yes, no or details.*or details\\) ', 'yse'],
    ['Type yes, no or details.*or details\\) ', 'yes'],
  ]);
  assert.strictEqual(yes.code, 0, yes.said);
  assert.match(yes.said, /Approval 1 is signed/);
  assert.match(yes.said, /A test\./);
  // Its values are for the file, and for who asks for them.
  assert.doesNotMatch(yes.said, /install\[/);
  assert.match(readFileSync(kept, 'utf8'), /install\[.*sha256/);
  assert.match(last() ?? '', /^Approval 1 is signed/);
  // Reading a line clears it first: what was asked has to come after that, or nobody sees it.
  const question = 'Sign 1 new plugin? (yes, no or details) ';
  for (const after of yes.said.split(question).slice(1))
    assert.ok(!/^[\r\n]*$/.test(after) && !after.startsWith(CLEARS), JSON.stringify(after));
});

test('a feed whose keys are behind a program is begun, approved and changed by its commands', async () => {
  using studio = new Studio();
  /** As a hardware key is used: a program signs, and the feed knows its public half. */
  const behind = (name: string) => {
    const pem = join(studio.top, `${name}.pem`);
    writeFileSync(pem, makeKey('p256'), { mode: 0o600 });
    const half = execFileSync('/usr/bin/openssl', ['pkey', '-in', pem, '-pubout']).toString();
    const path = join(studio.top, `${name}.json`);
    const sign = ['/usr/bin/openssl', 'dgst', '-sha256', '-sign', pem];
    writeFileSync(path, JSON.stringify({ public: half, sign }));
    return path;
  };
  const [one, two, three, approval, other] = ['one', 'two', 'three', 'approval', 'other'].map(
    behind,
  ) as [string, string, string, string, string];
  const run = commandOf(studio);
  const right = async (...args: string[]) => {
    const { code, said } = await run(...args);
    assert.strictEqual(code, 0, said);
    return said;
  };
  const init = ['init', '--name', 'Acme', '--approval', approval, '--root', one, '--root'];
  assert.match((await run(...init, one)).said, /^A role takes as many signatures/);
  assert.match((await run(...init, two, '--online', two)).said, /^The online key signs nothing/);
  assert.match(await right(...init, two), /the root’s keys: 1 of/);
  await right('add', await studio.package('acme/gate', 1, 'one'));
  await studio.folder.decide((was) => ({
    ...was,
    accepted: [
      { id: 'acme/gate', check: 'form.picture', why: 'A test.', by: 'me', until: '2099-01-01' },
    ],
  }));
  const approve = ['approve', '--unchecked', '--yes'];
  assert.match(await right(...approve), /Approval 1 is signed/);
  await right('publish', '--to', studio.out);

  const next = ['root', 'next', '--yes', '--key', two];
  assert.match((await run(...next, '--new', 'online', '--root', two)).said, /changes nothing else/);
  assert.match((await run(...next, '--threshold', '3')).said, /how many of the 2 root keys/);
  // The approval key is lost, and then a root key.
  assert.match(await right(...next, '--approval', other), /! the approval’s keys: /);
  assert.match(await right(...approve), /Approval 2 is signed/);
  assert.match(await right(...next, '--root', two, '--root', three), /Root 3 counts now/);
  // How many it takes stays, unless somebody says otherwise.
  await right(...next, '--threshold', '2');
  assert.match(await right('root', 'sign', '--yes', '--key', three), /Root 4 counts now/);
  assert.match(await right(...next, '--root', two, '--root', one), /the root’s keys: 2 of/);
  // Where there is no key, the approval is shown and not signed.
  const elsewhere = commandOf(studio, 'nowhere');
  assert.match(
    (await elsewhere('approve', '--unchecked')).said,
    /^! There is no approval key here/,
  );
});

const commandOf =
  (studio: Studio, keys = 'keys') =>
  async (...args: string[]) => {
    const main = join(import.meta.dirname, '../src/main.ts');
    const env = { ...process.env, KLANG_FEED_KEYS: join(studio.top, keys) };
    const all = ['--conditions=source', main, '--feed', studio.folder.path, ...args];
    return promisify(execFile)(process.execPath, all, { env }).then(
      ({ stdout }) => ({ code: 0, said: stdout }),
      (error) => ({ code: error.code as number, said: `${error.stdout}${error.stderr}` }),
    );
  };
test('the command makes a feed, keeps its keys from others, and says what is wrong in a line', async () => {
  using studio = new Studio();
  const run = commandOf(studio);
  assert.match((await run('--help')).said, /^klang-feed .*\n\n {2}klang-feed init/);
  assert.match((await run('check')).said, /is no feed’s folder/);
  for (const [typed, said] of [
    [['new', 'acme/gate', '--flie', 'a.zip'], /^Unknown option '--flie'\. “klang-feed --help”/],
    [['new', 'acme/gate', '--file', 'a.zip', 'b.zip'], /^Nothing takes “b\.zip”/],
    [['new', 'acme/gate', '--file'], /^Option '--file <value>' argument missing/],
  ] as const)
    assert.match((await run(...typed)).said, said);
  const init = ['init', '--no-passphrase', '--name'];
  assert.match((await run(...init, 'Acme', '--bins', '40')).said, /from 1 to 14/);
  assert.match((await run(...init, 'Acme', '--repository', 'git@x:y')).said, /https address/);
  assert.match((await run(...init, 'A\u202ecme')).said, /plain text on one line/);
  assert.ok(!existsSync(join(studio.folder.path, 'feed')));
  assert.strictEqual(
    (await run('init', '--name', 'Acme', '--no-passphrase', '--bins', '2')).code,
    0,
  );
  const [feed = ''] = readdirSync(join(studio.top, 'keys'));
  for (const role of ['root', 'approval', 'online'])
    assert.strictEqual(statSync(join(studio.top, 'keys', feed, `${role}.pem`)).mode & 0o777, 0o600);
  assert.match((await run('init', '--name', 'Acme', '--no-passphrase')).said, /already/);
  await run('add', await studio.package('acme/gate', 1, 'one'));
  assert.strictEqual((await run('check')).code, 0);
  const picture = await run('approve', '--unchecked', '--yes');
  assert.match(picture.said, /Not approved:[\s\S]*form.picture warns/);
  await studio.folder.decide((was) => ({
    ...was,
    accepted: [
      { id: 'acme/gate', check: 'form.picture', why: 'A test.', by: 'me', until: '2099-01-01' },
    ],
  }));
  assert.match((await run('publish', '--to', studio.out)).said, /Nobody has approved/);
  // Nobody is there to say yes.
  assert.match((await run('approve', '--unchecked')).said, /Nobody is there to answer/);
  assert.match((await run('approve', '--unchecked', '--yes')).said, /Approval 1 is signed/);
  assert.match((await run('publish', '--to', studio.out)).said, /with 1 package,/);
  const status = await run('status', '--at', studio.out);
  assert.strictEqual(status.code, 0);
  assert.match(status.said, /^Acme, approval 1: 1 package\n {2}acme\/gate 1\nPublished until 2/);
  assert.match((await run('status', '--at', studio.top)).said, /There is no feed there/);
  assert.match((await run('publish', '--to', studio.folder.path)).said, /folder a feed is made in/);
  assert.match((await run('frobnicate')).said, /there is no “frobnicate”/);
  assert.match((await run('validate', 'acme/gat')).said, /This feed has no acme\/gat/);
  // A new online key: made, named by the next root, and used from the next approval on.
  assert.match((await run('root', 'next', '--new', 'online', '--yes')).said, /Root 2 counts now/);
  assert.match(
    (await run('publish', '--to', studio.out)).said,
    /still names the online key before/,
  );
  assert.match((await run('approve', '--yes')).said, /! the online key is another: /);
  assert.match((await run('publish', '--to', studio.out)).said, /Approval 2 is out/);
  // A key that others on the Mac can read is theirs, too.
  chmodSync(join(studio.top, 'keys', feed, 'online.pem'), 0o644);
  assert.match((await run('publish', '--to', studio.out)).said, /Others on this Mac can read/);
  assert.ok(!existsSync(join(studio.folder.path, 'keys')));
});
