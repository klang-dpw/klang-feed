/** Level 4 on real files: a bundle around one of macOS's own programs, packed as a maker would. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { measure, signingOf } from '@klang-feed/verify';
import { digestOf, ONE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { contents } from '../src/validate/contents.ts';
import { Reports, validate } from '../src/validate/index.ts';
import { makeFixture, root } from './fixture.ts';
import { Studio } from './studio.ts';

const top = mkdtempSync(join(tmpdir(), 'klang-level-4-'));
after(() => rmSync(top, { recursive: true, force: true }));
const [bundle] = ONE.contents.bundles.filter(({ format }) => format === 'VST3');
const NAME = bundle?.name ?? '';
const LIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>gate</string>
<key>CFBundleIdentifier</key><string>org.example.gate</string>
<key>CFBundleShortVersionString</key><string>1.2.0</string>
<key>LSMinimumSystemVersion</key><string>10.14</string></dict></plist>`;
const files = join(top, 'files');
let right: KlangPackage;
const zipOf = (from: string, name: string) => {
  const into = join(top, `${name}.zip`);
  execFileSync('/usr/bin/ditto', ['-c', '-k', from, into]);
  return into;
};
/** The package as it is, for these files. */
const naming = (zip: string, change: (of: KlangPackage) => void = () => {}): KlangPackage => {
  const made = structuredClone(right);
  const [way] = made.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  const bytes = readFileSync(zip);
  Object.assign(way.files[0] as object, { sha256: digestOf(bytes), bytes: bytes.length });
  change(made);
  return made;
};
const wayOf = (of: KlangPackage) => {
  const [way] = of.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  return way;
};
const found = async (manifest: KlangPackage, zip: string) => {
  const work = mkdtempSync(join(top, 'work-'));
  const looks = await contents({ manifest, bring: async () => zip, work });
  assert.deepStrictEqual(execFileSync('/bin/ls', [work]).toString(), '', 'nothing is left of it');
  return looks
    .filter(({ saw }) => saw !== 'right')
    .map(({ check, about, expected, found }) => `${check} ${about}: ${found} (${expected})`);
};
let zip = '';
before(async () => {
  const at = join(files, NAME);
  mkdirSync(join(at, 'Contents/MacOS'), { recursive: true });
  cpSync('/usr/bin/true', join(at, 'Contents/MacOS/gate'));
  writeFileSync(join(at, 'Contents/Info.plist'), LIST);
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', at], { stdio: 'pipe' });
  zip = zipOf(files, 'gate');
  const { bytes, minimumMacos, reportedVersion } = await measure(at);
  const signing = await Promise.all(
    (['arm64', 'x86_64'] as const).map(async (each) => {
      const { level, sealed, team } = await signingOf(at, each);
      return { bundle: NAME, for: [each], level, sealed, team };
    }),
  );
  const [way] = ONE.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  right = {
    ...ONE,
    contents: {
      ...ONE.contents,
      data: [],
      bundles: [
        { ...bundle, bytes, reportedVersion, minimumMacos: minimumMacos ?? '10.13' },
      ] as KlangPackage['contents']['bundles'],
    },
    install: [
      {
        ...{ ...way, data: [], permission: null, signing },
        files: [{ ...way.files[0], archive: 'zip', for: ['arm64', 'x86_64'] }],
      },
    ] as KlangPackage['install'],
  };
});

test('a package that says what its files are has nothing against it', async () => {
  assert.deepStrictEqual(await found(naming(zip), zip), []);
});

test('whatever it says otherwise is told, each by itself', async () => {
  const lies: [(of: KlangPackage) => void, RegExp][] = [
    [
      (of) => Object.assign(of.contents.bundles[0] as object, { bytes: 1 }),
      /^bundle\.measured .*, size/,
    ],
    [
      (of) => Object.assign(of.contents.bundles[0] as object, { reportedVersion: '9.0' }),
      /^bundle\.measured .*, version: 1\.2\.0 \(9\.0\)/,
    ],
    [
      (of) => Object.assign(of.contents.bundles[0] as object, { minimumMacos: '10.9' }),
      /^bundle\.platform .*, oldest macOS/,
    ],
    [
      (of) =>
        Object.assign(wayOf(of).signing[0] as object, { level: 'notarized', team: 'ABCDE12345' }),
      /^bundle\.signature .*, Apple silicon: ad-hoc \(notarized, team ABCDE12345\)/,
    ],
    // Better than it says is another file than the one that was reviewed, too.
    [
      (of) => Object.assign(wayOf(of).signing[1] as object, { level: 'none', sealed: false }),
      /^bundle\.signature .*, Intel: ad-hoc \(none\)/,
    ],
    [(of) => void wayOf(of).signing.pop(), /^bundle\.signature .*, Intel: ad-hoc \(not said\)/],
    [
      (of) => Object.assign(of.contents.bundles[0] as object, { name: 'Other.vst3' }),
      /^bundle\.missing .*Other\.vst3 is not in the plugin’s files/,
    ],
  ];
  for (const [lie, told] of lies) {
    const all = await found(naming(zip, lie), zip);
    assert.strictEqual(all.length, 1, all.join('\n'));
    assert.match(all[0] ?? '', told);
  }
});

test('a folder of its own is as large as it says, if it does', async () => {
  const with9 = join(top, 'with-presets');
  cpSync(files, with9, { recursive: true });
  mkdirSync(join(with9, 'Presets/Warm'), { recursive: true });
  writeFileSync(join(with9, 'Presets/One'), 'four');
  writeFileSync(join(with9, 'Presets/Warm/Two'), 'fives');
  const presets = zipOf(with9, 'presets');
  const to = 'Audio/Presets/Example Gate';
  const says = (bytes?: number) =>
    found(
      naming(presets, (of) => {
        const size = bytes === undefined ? {} : { bytes };
        Object.assign(of.contents, { data: [{ to, purpose: 'Presets', ...size }] });
        Object.assign(wayOf(of), { data: [{ from: 'Presets', to }] });
      }),
      presets,
    );
  assert.deepStrictEqual([await says(), await says(9)], [[], []]);
  const [wrong, ...more] = await says(7);
  assert.deepStrictEqual(more, []);
  assert.match(wrong ?? '', /^bundle\.measured .*Example Gate, size: 9 \(7\)/);
});

test('code for one kind of Mac is not said to be for both, and a plug-in nobody spoke of is told', async () => {
  const other = join(top, 'other');
  cpSync(files, other, { recursive: true });
  const program = join(other, NAME, 'Contents/MacOS/gate');
  execFileSync('/usr/bin/lipo', [program, '-thin', 'x86_64', '-output', program]);
  cpSync(join(files, NAME), join(other, 'Second.vst3'), { recursive: true });
  const all = (await found(naming(zipOf(other, 'other')), zipOf(other, 'other2'))).join('\n');
  assert.match(all, /bundle\.platform .*: no code for Apple silicon/);
  assert.match(all, /bundle\.more null: the download also holds Second\.vst3/);
});

test('the files for two kinds of Mac are each held against what the package says', async () => {
  // macOS's own programs are for no Apple silicon that a plug-in is made for.
  makeFixture();
  const universal = join(root, 'build/alone/Fixture.clap/Contents/MacOS/Fixture');
  const thin = (kind: 'arm64' | 'x86_64', version: string) => {
    const at = join(top, kind);
    cpSync(files, at, { recursive: true });
    const program = join(at, NAME, 'Contents/MacOS/gate');
    execFileSync('/usr/bin/lipo', [universal, '-thin', kind, '-output', program]);
    writeFileSync(join(at, NAME, 'Contents/Info.plist'), LIST.replace('1.2.0', version));
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', join(at, NAME)], {
      stdio: 'pipe',
    });
    return zipOf(at, kind);
  };
  const [arm, intel] = [thin('arm64', '1.2.0'), thin('x86_64', '9.9.9')];
  const manifest = naming(zip, (of) => {
    const [file] = wayOf(of).files;
    Object.assign(wayOf(of), {
      files: (
        [
          [arm, 'arm64'],
          [intel, 'x86_64'],
        ] as const
      ).map(([path, kind]) => ({
        ...{ ...file, for: [kind], sha256: digestOf(readFileSync(path)) },
        bytes: readFileSync(path).length,
      })),
    });
  });
  const work = mkdtempSync(join(top, 'work-'));
  const looks = await contents({
    manifest,
    work,
    bring: async ({ for: [kind] }) => (kind === 'arm64' ? arm : intel),
  });
  const version = looks.filter(({ about }) => about?.endsWith(', version'));
  assert.deepStrictEqual(
    version.map(({ saw, found }) => [saw, found]),
    [['wrong', '9.9.9']],
  );
});

test('what cannot be opened, or leads out of its bundle, is told and nothing more is asked of it', async () => {
  const broken = join(top, 'broken.zip');
  writeFileSync(broken, 'no archive');
  assert.match(
    (await found(naming(broken), broken)).join('\n'),
    /^bundle\.missing .*can’t be opened/,
  );
  const link = join(top, 'link');
  cpSync(files, link, { recursive: true });
  execFileSync('/bin/ln', ['-s', '/etc/hosts', join(link, NAME, 'Contents/hosts')]);
  const bad = zipOf(link, 'link');
  assert.match(
    (await found(naming(bad), bad)).join('\n'),
    /^bundle\.unsafe .*has a link that leaves it/,
  );
});

test('what was found is remembered for that very package, and asked again of another', async () => {
  using studio = new Studio();
  await studio.begin();
  const from = join(top, 'package');
  mkdirSync(from);
  const says = (lie: (of: KlangPackage) => void) => {
    const manifest = naming(zip, (of) => {
      Object.assign(of, { id: 'acme/gate', revision: 1, media: [] });
      const way = wayOf(of);
      Object.assign(way.files[0] as object, { url: null });
      Object.assign(way, { permission: { basis: 'own', reference: null, source: null } });
      lie(of);
    });
    writeFileSync(join(from, 'manifest.json'), JSON.stringify(manifest));
    return add(studio.folder, from, { files: [zip] });
  };
  const reports = new Reports(join(studio.top, 'reports'));
  const run = async (open: boolean) => {
    const { reports: all } = await validate({
      ...{ folder: studio.folder, reports, web: null, now: new Date(studio.at), open },
      offered: new Map(),
    });
    const [report] = all;
    return [
      report?.levels,
      report?.checks.filter(({ check, outcome }) => /^bundle/.test(check) && outcome === 'stops')
        .length,
    ];
  };
  await says((of) => Object.assign(of.contents.bundles[0] as object, { bytes: 1 }));
  assert.deepStrictEqual(await run(true), [[1, 4], 1]);
  assert.deepStrictEqual(await run(false), [[1, 4], 1]);
  await says(() => {});
  assert.deepStrictEqual(await run(false), [[1], 0]);
  assert.deepStrictEqual(await run(true), [[1, 4], 0]);
});
