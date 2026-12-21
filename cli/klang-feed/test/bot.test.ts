/** New releases, found on a web that is this one's, and what is taken of an answer that a plug-in may have written. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { digestOf } from '../../../packages/package/test/examples.ts';
import { type Found, likeIt, lookForNewer, measureNewer, take } from '../src/bot.ts';
import { make } from '../src/made.ts';
import { fixturePackage, fixtureZip, host, makeFixture } from './fixture.ts';
import { at, change, Studio } from './studio.ts';
import { bytes, json, sites, web } from './world.ts';

before(makeFixture);
const ID = 'klang/fixture';
const REPOSITORY = 'https://github.com/example/fixture';
const urlOf = (tag: string) =>
  `${REPOSITORY}/releases/download/${tag}/Fixture-${tag.slice(1)}-macOS.zip`;
/** A feed with version 1.1 of it, whose maker has released 1.2 since. */
async function released(
  more: object = {},
  o: { digest?: string | null; askFirst?: string; open?: boolean } = {},
) {
  const studio = new Studio();
  await studio.begin();
  const first = fixtureZip('build/Fixture.clap', join(studio.top, 'first.zip'));
  const next = fixtureZip('build/next/Fixture.clap', join(studio.top, 'next.zip'));
  const ids = [
    'right',
    'forgets',
    'broken',
    'crashes',
    'hangs',
    'refuses',
    'empty',
    'late',
    'midi',
    'silent',
    'louder',
    'renamed',
    'delayed',
    'narrow',
    'upset',
    'gone',
  ];
  const manifest = await fixturePackage({
    ...{ id: 'klang/fixture', revision: 1, bundle: 'build/Fixture.clap', ids, zip: first },
  });
  for (const way of manifest.install)
    if (way.how === 'ready-made') Object.assign(way.files[0] as object, { url: urlOf('v1.1') });
  Object.assign(manifest, {
    release: {
      ...manifest.release,
      tag: 'v1.1',
      publishedAt: '2026-12-01',
      askFirst: o.askFirst ?? null,
    },
    licence: { ...manifest.licence, texts: [`${REPOSITORY}/blob/v1.1/LICENSE`] },
    updates: { repository: REPOSITORY, tagPrefix: null, rolling: false },
    ...more,
  });
  const into = join(studio.folder.path, 'publishers/klang/fixture/1');
  mkdirSync(join(into, 'media'), { recursive: true });
  writeFileSync(join(into, 'manifest.json'), JSON.stringify(manifest));
  if (o.open)
    change(at(studio, 'feed/feed.json'), (text) =>
      JSON.stringify({ ...JSON.parse(text), open: true }),
    );
  const zip = readFileSync(next);
  sites.set(new URL(urlOf('v1.2')).href.slice(8), bytes(zip, '"2"'));
  const asset = (tag: string, name: string, size: number, digest: string | null) => ({
    ...{
      name,
      size,
      digest,
      browser_download_url: `${REPOSITORY}/releases/download/${tag}/${name}`,
    },
  });
  const said = o.digest === undefined ? `sha256:${digestOf(zip)}` : o.digest;
  const of = (tag: string, day: string, assets: object[]) => ({
    ...{ tag_name: tag, prerelease: false, draft: false, published_at: `${day}T10:00:00Z`, assets },
  });
  sites.set(
    'api.github.com/repos/example/fixture/releases',
    json([
      of('v1.2', '2027-01-05', [
        asset('v1.2', 'Fixture-1.2-Windows.zip', 3, null),
        asset('v1.2', 'Fixture-1.2-macOS.zip', zip.length, said),
      ]),
      of('v1.1', '2026-12-01', []),
    ]),
  );
  const now = new Date(studio.at);
  const asking = { web: web({ pageMs: 5000, quietMs: 5000 }) };
  const look = () => lookForNewer(studio.folder, asking);
  const measured = () => measureNewer(studio.folder, ID, { ...asking, host, now });
  return {
    studio,
    look,
    measured,
    take: (said: unknown, id = ID) => take(studio.folder, said, id, now),
  };
}

test('a new release is found, measured, and taken as the next revision', async () => {
  const { studio, look, measured, take } = await released();
  using _ = studio;
  assert.deepStrictEqual(await look(), [{ id: ID, tag: 'v1.2' }]);
  const one = await measured();
  assert.deepStrictEqual([one.id, one.after], [ID, 1]);
  assert.match(one.notes.join(), /org\.example\.gone\) is gone/);
  assert.doesNotMatch(one.notes.join(), /came out today/);
  const taken = await take(JSON.parse(JSON.stringify(one)));
  assert.strictEqual(taken.revision, 2);
  assert.match(taken.branch, /^bot\/klang\/fixture\/[0-9a-f]{12}$/);
  assert.match(taken.body, /as `v1\.2`[\s\S]*org\.example\.gone/);
  const { manifest } = await make(studio.folder, {
    ...{ id: ID, revision: 2, folder: studio.folder.folderOf(ID, 2) },
  });
  const [way] = manifest.install;
  assert.strictEqual(way?.how === 'ready-made' && way.files[0]?.url, urlOf('v1.2'));
  assert.deepStrictEqual(manifest.licence.texts, [`${REPOSITORY}/blob/v1.2/LICENSE`]);
  assert.deepStrictEqual(
    [manifest.release?.tag, manifest.release?.publishedAt],
    ['v1.2', '2027-01-05'],
  );
  // What it was found against is there no more.
  await assert.rejects(take(one), /is at revision 2 now/);
  assert.deepStrictEqual(await look(), []);
});

test('one that can’t be told, or isn’t what GitHub says, is left for a person', async () => {
  const other = await released({}, { digest: `sha256:${'a'.repeat(64)}` });
  using _ = other.studio;
  await assert.rejects(other.measured(), /another file than GitHub says/);
});

test('where others send packages, it takes the place of one that nobody approved yet', async () => {
  const { studio, measured, take } = await released({}, { open: true });
  using _ = studio;
  const taken = await take(await measured());
  assert.strictEqual(taken.revision, 1);
  assert.match(taken.body, /takes the place of revision 1 here, which nobody has approved/);
  assert.strictEqual((await studio.folder.revisions()).length, 1);
});

test('that its maker asked first the last time keeps nobody from the next', async () => {
  const { studio, measured, take } = await released({}, { askFirst: 'Settings don’t open.' });
  using _ = studio;
  assert.strictEqual((await take(await measured())).revision, 2);
});

test('the file for the Mac is told by its name, but for the numbers in it', () => {
  const asset = (name: string) => ({ name, size: 1, digest: null, browser_download_url: '' });
  const like = (last: string, ...names: string[]) =>
    likeIt(`https://github.com/a/b/releases/download/v1/${last}`, names.map(asset))?.name ?? null;
  assert.strictEqual(
    like('Gate-1.0.2-mac.dmg', 'Gate-1.1.0-win.zip', 'gate-1.1.0-mac.dmg'),
    'gate-1.1.0-mac.dmg',
  );
  assert.strictEqual(like('Gate.dmg', 'Gate.dmg', 'Gate.zip'), 'Gate.dmg');
  assert.strictEqual(like('Gate-1.0.dmg', 'Gate-1.1.dmg', 'Gate-1.2.dmg'), null);
  assert.strictEqual(like('Gate-1.0.dmg', 'Gate-1.1.pkg'), null);
});

test('an answer that a plug-in wrote itself into gets no further than a release would', async () => {
  const { studio, measured, take } = await released();
  using _ = studio;
  const one = await measured();
  const forged = (by: (manifest: KlangPackage) => unknown): Found => {
    const said = structuredClone(one);
    by(said.manifest as KlangPackage);
    return said;
  };
  const release = (of: object) => forged((m) => Object.assign(m.release as object, of));
  const elsewhere = JSON.stringify(one).replaceAll(
    'example/fixture/releases',
    'mallory/fixture/releases',
  );
  const cases: [unknown, RegExp][] = [
    [
      forged((m) => Object.assign(m.product, { description: 'Buy this.' })),
      /changes no product\.description/,
    ],
    [
      forged((m) => Object.assign(m.links, { website: 'https://evil.example' })),
      /changes no links\.website/,
    ],
    [JSON.parse(elsewhere), /are at github\.com\/mallory\/fixture/],
    [forged((m) => Object.assign(m, { id: 'klang/other' })), /names klang\/other/],
    [forged((m) => Object.assign(m, { evil: true })), /evil/],
    [{ ...one, more: 1 }, /more/],
    // In the place of one that waits for a person, or past it.
    [forged((m) => Object.assign(m, { revision: 1 })), /revision 1, and the next is 2/],
    [forged((m) => Object.assign(m, { revision: 7 })), /revision 7, and the next is 2/],
    // What people would read under its name, in the feed or on GitHub.
    [release({ notes: 'No longer kept up. Get the new one at evil.example.' }), /words of its own/],
    [release({ askFirst: 'Go to evil.example first.' }), /words of its own/],
    [release({ version: '9 [skip ci] fixes #12' }), /version is none/],
    // And what would keep the next one from being found.
    [release({ publishedAt: '2099-12-31' }), /came out on 2099-12-31, which can’t be/],
    [release({ publishedAt: '2001-01-01' }), /which can’t be/],
  ];
  for (const [said, why] of cases) await assert.rejects(take(said), why);
  await assert.rejects(
    take(one, 'klang/other'),
    /speaks of klang\/fixture, and not of klang\/other/,
  );
  // Nothing of any of these came into the feed.
  assert.strictEqual((await studio.folder.revisions()).length, 1);
  const noted = await take({ ...one, notes: ['fixes #12, says @octocat'] });
  assert.match(noted.body, /- `fixes #12, says @octocat`/);
});
