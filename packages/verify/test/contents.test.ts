import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { type KlangPackage, type Placing, placingOf } from '@klang-feed/package';
import { ONE } from '../../package/test/examples.ts';
import { bundleDigest, ContentsProblem, openFiles, takeContents } from '../src/index.ts';

const top = mkdtempSync(join(tmpdir(), 'klang-contents-'));
after(() => {
  execFileSync('/usr/bin/chflags', ['-R', 'nouchg', top]);
  execFileSync('/bin/chmod', ['-R', 'u+rwx', top]);
  rmSync(top, { recursive: true, force: true });
});
let count = 0;
const fresh = () => {
  count += 1;
  const at = join(top, String(count));
  mkdirSync(at);
  return at;
};
/** `path: text`, or `path: { link }`. */
function plant(at: string, tree: Record<string, string | { link: string }>): string {
  for (const [path, what] of Object.entries(tree)) {
    const to = join(at, path);
    mkdirSync(dirname(to), { recursive: true });
    if (typeof what === 'string') writeFileSync(to, what);
    else symlinkSync(what.link, to);
  }
  return at;
}
const NAME = 'Example Gate.vst3';
const GATE = {
  [`${NAME}/Contents/MacOS/gate`]: 'code',
  [`${NAME}/Contents/Info.plist`]: '<plist><dict/></plist>',
};
const zipOf = (folder: string, into = join(fresh(), 'plugin.zip')) => {
  execFileSync('/usr/bin/ditto', ['-c', '-k', folder, into]);
  return into;
};
let image: string | null = null;
/** A disk image with the plugin in it, made once: that takes seconds. */
const imageOf = () => {
  if (image) return image;
  image = join(fresh(), 'plugin.dmg');
  const from = ['-srcfolder', plant(fresh(), GATE)];
  execFileSync('/usr/bin/hdiutil', ['create', '-quiet', '-fs', 'HFS+', ...from, image]);
  return image;
};
const PRESETS = { from: 'Extras/Presets', to: 'Audio/Presets/Example Audio' };
const placing = (
  data: KlangPackage['contents']['data'] = [],
): [Placing, KlangPackage['contents']] => {
  const [way] = ONE.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  const contents = { ...ONE.contents, data };
  const of = placingOf({ contents }, { ...way, data: data.length ? [PRESETS] : [] }, 'arm64', null);
  if (!of) throw new Error('lost');
  return [of, contents];
};
const withPresets = placing([{ to: PRESETS.to, purpose: 'Factory presets' }]);
const take = async (path: string, archive: 'zip' | 'dmg' | 'pkg' = 'zip', of = placing()) =>
  takeContents(...of, await openFiles([{ path, archive }], join(fresh(), 'opened')));
const kind = (work: Promise<unknown>) =>
  work.then(
    () => 'nothing',
    (error) => (error instanceof ContentsProblem ? error.kind : String(error)),
  );
const PLACE = `VST3/${NAME}`;

describe('a plugin’s files', () => {
  test('from a ZIP, a disk image and an installer package give the same bundle', async () => {
    const folder = plant(fresh(), GATE);
    const want = await bundleDigest(join(folder, NAME));
    const pkg = join(fresh(), 'plugin.pkg');
    execFileSync('/usr/bin/pkgbuild', [
      ...['--quiet', '--root', folder, '--identifier', 'org.example.gate', '--version', '1'],
      ...['--install-location', '/Library/Audio/Plug-Ins/VST3', pkg],
    ]);
    for (const [path, archive] of [
      ...([
        [zipOf(folder), 'zip'],
        [imageOf(), 'dmg'],
        [pkg, 'pkg'],
      ] as const),
    ])
      assert.deepStrictEqual(
        (await take(path, archive)).map(({ root, place, sha256 }) => [root, place, sha256]),
        [['plugins', PLACE, want]],
        archive,
      );
  });

  test('are found in an archive in an archive, and no deeper than two', async () => {
    let path = zipOf(plant(fresh(), GATE));
    for (let depth = 1; depth <= 3; depth += 1) {
      const folder = fresh();
      execFileSync('/bin/cp', [path, join(folder, 'INNER.ZIP')]);
      path = zipOf(folder);
      const found = kind(take(path));
      assert.strictEqual(await found, depth <= 2 ? 'nothing' : 'missing', String(depth));
    }
  });

  test('twice the same is one; twice another is none', async () => {
    const twice = (second: string) =>
      zipOf(
        plant(fresh(), {
          ...GATE,
          [`Universal/${NAME}/Contents/MacOS/gate`]: second,
          [`Universal/${NAME}/Contents/Info.plist`]: '<plist><dict/></plist>',
        }),
      );
    assert.strictEqual((await take(twice('code'))).length, 1);
    assert.strictEqual(await kind(take(twice('other'))), 'differs');
  });

  test('of one download for all systems, the Mac’s copy is the plugin', async () => {
    const others = {
      [`Windows/${NAME}/Contents/x86_64-win/gate.vst3`]: 'much more code than the other one has',
      [`Linux/${NAME}/Contents/x86_64-linux/gate.so`]: 'code',
    };
    const want = await bundleDigest(join(plant(fresh(), GATE), NAME));
    const found = await take(zipOf(plant(fresh(), { ...GATE, ...others })));
    assert.deepStrictEqual(
      found.map(({ place, sha256 }) => [place, sha256]),
      [[PLACE, want]],
    );
    // Two for a Mac that differ are refused as ever, however the folder is spelled; and so are two that are for none.
    const second = { [`Other/${NAME}/Contents/macos/gate`]: 'other' };
    const both = zipOf(plant(fresh(), { ...GATE, ...others, ...second }));
    assert.strictEqual(await kind(take(both)), 'differs');
    assert.strictEqual(await kind(take(zipOf(plant(fresh(), others)))), 'differs');
  });

  test('a bundle in another bundle is that one’s, not the plugin', async () => {
    const inside = { [`Installer.APP/Contents/${NAME}/Contents/MacOS/gate`]: 'code' };
    assert.strictEqual(await kind(take(zipOf(plant(fresh(), inside)))), 'missing');
  });

  test('a link may lead about inside a bundle, and never out of it or nowhere', async () => {
    const linked = (link: string) =>
      kind(take(zipOf(plant(fresh(), { ...GATE, [`${NAME}/Contents/link`]: { link } }))));
    assert.strictEqual(await linked('MacOS/gate'), 'nothing');
    for (const link of ['../../x', '/etc/hosts', 'nowhere', '../../../../../../etc/hosts'])
      assert.strictEqual(await linked(link), 'link', link);
    // What lies around the bundle in its archive is not what lies around it once it is placed.
    const around = plant(fresh(), {
      ...Object.fromEntries(Object.entries(GATE).map(([path, text]) => [`a/b/${path}`, text])),
      [`a/b/${NAME}/Contents/link`]: { link: '../../../Preferences/Contents/MacOS/gate' },
      'a/Preferences': { link: `b/${NAME}` },
    });
    assert.strictEqual(await kind(take(zipOf(around))), 'link');
    assert.strictEqual(await linked('../Contents/link'), 'link', 'round and round');
  });

  test('a link among an archive’s files leads no other archive out of its folder', async () => {
    for (const inner of [zipOf(plant(fresh(), { 'config.txt': 'theirs' })), imageOf()]) {
      const mine = plant(fresh(), { 'config.txt': 'mine' });
      const name = `x${extname(inner)}`;
      const outer = plant(fresh(), GATE);
      execFileSync('/bin/cp', [inner, join(outer, name)]);
      for (const each of [`${name}.opened`, '1', 'files', '1/files', 'image'])
        if (!each.includes('/')) symlinkSync(mine, join(outer, each));
      const into = join(fresh(), 'o');
      await openFiles([{ path: zipOf(outer), archive: 'zip' }], into);
      assert.deepStrictEqual(readdirSync(mine), ['config.txt']);
      assert.strictEqual(readFileSync(join(mine, 'config.txt'), 'utf8'), 'mine');
      // And never where something lies already.
      await assert.rejects(openFiles([{ path: zipOf(outer), archive: 'zip' }], into));
    }
  });

  test('a disk image of any name is closed again', async () => {
    const outer = fresh();
    execFileSync('/bin/cp', [imageOf(), join(outer, 'a\nb.dmg')]);
    const into = join(fresh(), 'o');
    assert.strictEqual((await openFiles([{ path: zipOf(outer), archive: 'zip' }], into)).length, 2);
    assert.ok(!execFileSync('/sbin/mount', { encoding: 'utf8' }).includes(into));
  });

  test('two files in one place on disk are refused', async () => {
    const twice = placing([
      { to: PRESETS.to, purpose: 'Factory presets' },
      { to: `${PRESETS.to}/STRASSE`, purpose: 'More' },
    ]);
    const from = { from: 'More', to: `${PRESETS.to}/STRASSE` };
    const of = { ...twice[0], way: { ...twice[0].way, data: [PRESETS, from] } };
    const folder = plant(fresh(), { ...GATE, [`${PRESETS.from}/straße/A`]: '1', 'More/a': '1' });
    assert.strictEqual(await kind(take(zipOf(folder), 'zip', [of, twice[1]])), 'differs');
  });

  test('presets are taken file by file, without links and Finder’s own files', async () => {
    const folder = plant(fresh(), {
      ...GATE,
      [`${PRESETS.from}/Drums/Tight.preset`]: 'tight',
      [`${PRESETS.from}/Warm.preset`]: 'warm',
      [`${PRESETS.from}/.DS_Store`]: 'x',
      [`${PRESETS.from}/hosts`]: { link: '/etc/hosts' },
      'Extras/Read me.txt': 'x',
    });
    assert.deepStrictEqual(
      (await take(zipOf(folder), 'zip', withPresets)).map(({ root, place }) => [root, place]),
      [
        ['plugins', PLACE],
        ['library', 'Audio/Presets/Example Audio/Drums/Tight.preset'],
        ['library', 'Audio/Presets/Example Audio/Warm.preset'],
      ],
    );
    assert.strictEqual(
      await kind(take(zipOf(plant(fresh(), GATE)), 'zip', withPresets)),
      'missing',
    );
  });

  test('one that is locked can still be moved and cleared', async () => {
    const folder = plant(fresh(), GATE);
    chmodSync(join(folder, NAME, 'Contents/MacOS'), 0o500);
    const [ready] = await take(zipOf(folder));
    writeFileSync(join(ready?.from ?? '', 'Contents/MacOS/new'), 'x');
  });
});

describe('a file that is no plugin’s', () => {
  test('one that holds more than a plugin may, or is none at all', async () => {
    const path = zipOf(plant(fresh(), { ...GATE, big: 'x'.repeat(10_000) }));
    const most = (over: object) =>
      kind(
        openFiles([{ path, archive: 'zip' }], join(fresh(), 'o'), {
          most: { bytes: 1e6, entries: 99, ...over },
        }),
      );
    assert.strictEqual(await most({}), 'nothing');
    assert.strictEqual(await most({ bytes: 9_000 }), 'too-large');
    assert.strictEqual(await most({ entries: 3 }), 'too-large');
    assert.strictEqual(await most({ archives: 0 }), 'too-large');
    const none = join(fresh(), 'x.zip');
    writeFileSync(none, 'hello');
    for (const archive of ['zip', 'dmg', 'pkg'] as const)
      assert.strictEqual(await kind(take(none, archive)), 'unopened', archive);
  });

  test('from a stranger, only a ZIP is opened', async () => {
    const outer = fresh();
    execFileSync('/bin/cp', [imageOf(), join(outer, 'inner.dmg')]);
    const files = [{ path: zipOf(outer), archive: 'zip' as const }];
    assert.strictEqual(await kind(openFiles(files, join(fresh(), 'o'))), 'nothing');
    assert.strictEqual(
      await kind(openFiles(files, join(fresh(), 'o'), { zipOnly: true })),
      'unopened',
    );
  });

  test('a stop is heard, and no disk image stays open', async () => {
    const into = join(fresh(), 'opened');
    const work = openFiles([{ path: imageOf(), archive: 'dmg' }], into, {
      signal: AbortSignal.timeout(60),
    });
    await assert.rejects(work);
    assert.ok(!execFileSync('/sbin/mount', { encoding: 'utf8' }).includes(dirname(into)));
    assert.deepStrictEqual(
      existsSync(into) ? readdirSync(into).filter((name) => name.includes('mount')) : [],
      [],
    );
  });
});

test('what may not be placed is not taken, whoever asks', async () => {
  const twice = plant(fresh(), { ...GATE, [`${NAME}/Contents/Info-macos.plist`]: '<plist/>' });
  assert.strictEqual(await kind(take(zipOf(twice))), 'unclear');
  const script = plant(fresh(), { ...GATE, 'Extras/Presets/One.preset': '#!/bin/sh' });
  assert.strictEqual(await kind(take(zipOf(script), 'zip', withPresets)), 'runs');
});
