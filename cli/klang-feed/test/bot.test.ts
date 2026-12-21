/** New releases, found on a web that is this one's, and what is taken of an answer that a plug-in may have written. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { digestOf } from '../../../packages/package/test/examples.ts';
import { type Found, likeIt, lookForNewer, take } from '../src/bot.ts';
import { make } from '../src/made.ts';
import { fixturePackage, fixtureZip, host, makeFixture } from './fixture.ts';
import { Studio } from './studio.ts';
import { bytes, json, sites, web } from './world.ts';

before(makeFixture);
const REPOSITORY = 'https://github.com/example/fixture';
const urlOf = (tag: string) =>
  `${REPOSITORY}/releases/download/${tag}/Fixture-${tag.slice(1)}-macOS.zip`;
/** A feed with version 1.1 of it, whose maker has released 1.2 since. */
async function released(more: object = {}, o: { digest?: string | null } = {}) {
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
    release: { ...manifest.release, tag: 'v1.1', publishedAt: '2026-12-01' },
    licence: { ...manifest.licence, texts: [`${REPOSITORY}/blob/v1.1/LICENSE`] },
    updates: { repository: REPOSITORY, tagPrefix: null, rolling: false },
    ...more,
  });
  const into = join(studio.folder.path, 'publishers/klang/fixture/1');
  mkdirSync(join(into, 'media'), { recursive: true });
  writeFileSync(join(into, 'manifest.json'), JSON.stringify(manifest));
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
  const look = () =>
    lookForNewer(studio.folder, {
      web: web({ pageMs: 5000, quietMs: 5000 }),
      host,
      now: new Date(studio.at),
    });
  return { studio, look };
}

test('a new release is found, measured, and taken as the next revision', async () => {
  const { studio, look } = await released();
  using _ = studio;
  const all = await look();
  assert.deepStrictEqual(all.left, []);
  const [one] = all.found;
  assert.deepStrictEqual([one?.id, one?.after], ['klang/fixture', 1]);
  assert.match(one?.notes.join() ?? '', /org\.example\.gone\) is gone/);
  assert.doesNotMatch(one?.notes.join() ?? '', /came out today/);
  const taken = await take(studio.folder, JSON.parse(JSON.stringify(all)), 'klang/fixture');
  assert.strictEqual(taken.revision, 2);
  assert.match(taken.body, /as `v1\.2`[\s\S]*org\.example\.gone/);
  const { manifest } = await make(studio.folder, {
    ...{ id: 'klang/fixture', revision: 2, folder: studio.folder.folderOf('klang/fixture', 2) },
  });
  const [way] = manifest.install;
  assert.strictEqual(way?.how === 'ready-made' && way.files[0]?.url, urlOf('v1.2'));
  assert.deepStrictEqual(manifest.licence.texts, [`${REPOSITORY}/blob/v1.2/LICENSE`]);
  assert.deepStrictEqual(
    [manifest.release?.tag, manifest.release?.publishedAt],
    ['v1.2', '2027-01-05'],
  );
  // What it was found against is there no more.
  await assert.rejects(take(studio.folder, all, 'klang/fixture'), /is at revision 2 now/);
});

test('one that can’t be told, or isn’t what GitHub says, is left for a person', async () => {
  const other = await released({}, { digest: `sha256:${'a'.repeat(64)}` });
  using _ = other.studio;
  const { found, left } = await other.look();
  assert.deepStrictEqual(found, []);
  assert.match(left[0]?.why ?? '', /another file than GitHub says/);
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
  const { studio, look } = await released();
  using _ = studio;
  const all = await look();
  const forged = (by: (manifest: KlangPackage) => void): Found => {
    const said = structuredClone(all);
    by(said.found[0]?.manifest as KlangPackage);
    return said;
  };
  const refused = async (said: unknown, why: RegExp) =>
    assert.rejects(take(studio.folder, said, 'klang/fixture'), why);
  await refused(
    forged((m) => Object.assign(m.product, { description: 'Buy this.' })),
    /changes no product\.description/,
  );
  await refused(
    forged((m) => Object.assign(m.links, { website: 'https://evil.example' })),
    /changes no links\.website/,
  );
  const elsewhere = JSON.parse(
    JSON.stringify(all).replaceAll('example/fixture/releases', 'mallory/fixture/releases'),
  );
  await refused(elsewhere, /are at github\.com\/mallory\/fixture/);
  await refused(
    forged((m) => Object.assign(m, { id: 'klang/other' })),
    /names klang\/other/,
  );
  await refused({ ...all, more: 1 }, /more/);
  await refused(
    forged((m) => Object.assign(m, { evil: true })),
    /evil/,
  );
  await assert.rejects(take(studio.folder, all, 'klang/other'), /speaks of no klang\/other/);
  // Nothing of any of these came into the feed.
  assert.strictEqual((await studio.folder.revisions()).length, 1);
});
