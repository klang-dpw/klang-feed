import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { PICTURE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { TestHost } from '../src/host.ts';
import { draft } from '../src/new.ts';
import { START, Studio } from './studio.ts';

const root = join(import.meta.dirname, '../../../host');
const host = new TestHost(join(root, 'build/klang-test-host'), 20_000);
before(() => void execFileSync('/usr/bin/make', ['-s', '-C', root], { stdio: 'pipe' }));

test('a plugin’s file becomes a draft, and what a person writes into it a package', async () => {
  using studio = new Studio();
  await studio.begin();
  const { folder, top } = studio;
  const zip = join(top, 'fixture.zip');
  // One download for all systems, whose copy for Windows is by far the largest.
  const all = join(top, 'all');
  execFileSync('/usr/bin/ditto', [join(root, 'build/Fixture.clap'), join(all, 'Mac/Fixture.clap')]);
  mkdirSync(join(all, 'Windows/Fixture.clap/Contents/x86_64-win'), { recursive: true });
  writeFileSync(
    join(all, 'Windows/Fixture.clap/Contents/x86_64-win/Fixture.clap'),
    Buffer.alloc(9_000_000),
  );
  execFileSync('/usr/bin/ditto', ['-c', '-k', all, zip]);
  const picture = join(top, 'window.webp');
  writeFileSync(picture, PICTURE);
  const now = new Date(START);
  const make = (more = {}) =>
    draft(folder, {
      id: 'acme/fixture',
      files: [{ path: zip, url: null }],
      pictures: [picture],
      host,
      now,
      ...more,
    });

  const one = await make();
  const [way] = one.manifest.install;
  assert.ok(way?.how === 'ready-made');
  assert.deepStrictEqual(way.files[0]?.for, ['arm64', 'x86_64']);
  assert.deepStrictEqual(way.permission?.basis, 'own');
  const [clap] = one.manifest.contents.bundles;
  assert.strictEqual(clap?.name, 'Fixture.clap');
  assert.ok(clap.bytes < 9_000_000);
  assert.deepStrictEqual(clap.components[0], {
    ...{ nativeId: 'org.example.right', name: 'Example right', plugin: 'Example right' },
  });
  assert.strictEqual(one.manifest.contents.plugins.length, 21);
  assert.strictEqual(one.manifest.release?.publishedAt, '2027-01-10');
  // The linker signs for Apple silicon by itself.
  assert.deepStrictEqual(way.signing.map((each) => [each.for.join(), each.level]).sort(), [
    ['arm64', 'ad-hoc'],
    ['x86_64', 'none'],
  ]);

  await assert.rejects(
    add(folder, one.folder, { files: [zip] }),
    /TO WRITE still, in product\.maker, product\.tagline.*product\.categories/,
  );
  assert.deepStrictEqual(await folder.revisions(), []);
  const path = join(one.folder, 'manifest.json');
  writeFileSync(
    path,
    readFileSync(path, 'utf8')
      .replaceAll('TO WRITE: ', '')
      .replace('its licence, as SPDX names it, or LicenseRef- and a name', 'MIT'),
  );
  await assert.rejects(make(), /a draft at .* not what the feed has/);
  assert.strictEqual((await add(folder, one.folder, { files: [zip] })).how, 'new');
  assert.strictEqual((await folder.revisions()).length, 1);

  // Whatever else lies in a draft is somebody's, and stays.
  writeFileSync(join(one.folder, 'notes.txt'), 'Ask its maker about the demo.');
  await assert.rejects(make(), /not what the feed has/);
  rmSync(join(one.folder, 'notes.txt'));

  // The next release keeps its words, and names by what never changes.
  const said = JSON.parse(readFileSync(path, 'utf8')) as KlangPackage;
  const two = await make({
    pictures: [],
    files: [{ path: zip, url: 'https://github.com/a/b/releases/download/v2/f.zip' }],
  });
  assert.strictEqual(two.manifest.revision, 2);
  assert.deepStrictEqual(two.manifest.product, said.product);
  assert.deepStrictEqual(two.manifest.media, said.media);
  assert.deepStrictEqual(readdirSync(join(two.folder, 'media')), ['window.webp']);
  assert.strictEqual(two.manifest.release?.tag, 'v2');
  // The same version still came out when it did.
  assert.strictEqual(two.manifest.release?.publishedAt, '2027-01-10');
  assert.strictEqual((await add(folder, two.folder)).how, 'next');
  assert.strictEqual((await add(folder, two.folder)).how, 'replaced');
  assert.deepStrictEqual(
    (await folder.revisions()).map(({ revision }) => revision),
    [1, 2],
  );
  // In a feed that others send packages to, a file is named where its maker has it, and nobody is called what is taken.
  const settings = join(folder.path, 'feed/feed.json');
  const plainly = readFileSync(settings, 'utf8');
  writeFileSync(
    settings,
    JSON.stringify({ ...JSON.parse(plainly), open: true, reserved: ['official'] }),
  );
  await assert.rejects(make({ id: 'acme/other' }), /Say so with --url/);
  const url = 'https://github.com/a/b/releases/download/v2/f.zip';
  await assert.rejects(make({ id: '0fficial/x', files: [{ path: zip, url }] }), /called official/);
  mkdirSync(join(folder.path, 'publishers/klang'));
  writeFileSync(
    join(folder.path, 'publishers/klang/publisher.json'),
    JSON.stringify({
      ...{ format: 'klang-publisher/1', name: 'Klang', curates: true, website: null, accounts: [] },
      ...{ teams: [], domain: null, contact: null },
    }),
  );
  const theirs = await make({ id: 'klang/fixture', files: [{ path: zip, url }] });
  assert.ok(theirs.notes.includes('acme/fixture has the same plug-ins already.'));
  assert.match(theirs.manifest.media[0]?.credit ?? '', /^TO WRITE/);
  writeFileSync(settings, plainly);

  // Without a file: the last one, for its words to be mended.
  const three = await make({ files: [], pictures: [] });
  assert.deepStrictEqual({ ...three.manifest, revision: 2 }, two.manifest);
  assert.strictEqual(three.manifest.revision, 3);
});

test('files that are no plugin say so', async () => {
  using studio = new Studio();
  await studio.begin();
  const make = (path: string) =>
    draft(studio.folder, {
      ...{
        id: 'acme/gate',
        files: [{ path, url: null }],
        pictures: [],
        host,
        now: new Date(START),
      },
    });
  await assert.rejects(make(join(studio.top, 'nothing.zip')), /There is no file/);
  await assert.rejects(make(import.meta.filename), /is no \.zip/);
  const from = (url: string, pictures: string[] = []) =>
    draft(studio.folder, {
      ...{ id: 'klang/gate', files: [{ path: studio.zip('code'), url }], pictures, host },
      now: new Date(START),
    });
  await assert.rejects(from('https://github.com/a/b/releases/tag/v1'), /not a file’s own address/);
  await assert.rejects(from('https://acme.example/gate.zip'), /not a file’s own address/);
  // A bundle whose program is a word.
  await assert.rejects(make(studio.zip('code')), /no plug-in for a Mac of today/);
});
