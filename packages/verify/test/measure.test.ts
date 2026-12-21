import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { type Placing, placingOf } from '@klang-feed/package';
import { ONE, readyMade } from '../../package/test/examples.ts';
import {
  architecturesOf,
  asPackageSays,
  audioUnitsOf,
  codeBeside,
  markAsDownloaded,
  measure,
  noneRuns,
  type Ready,
  signingOf,
  slicesOf,
} from '../src/index.ts';

const top = mkdtempSync(join(tmpdir(), 'klang-measure-'));
after(() => rmSync(top, { recursive: true, force: true }));
const NAME = 'Example Gate.vst3';
const LIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>gate</string>
<key>CFBundleIdentifier</key><string>org.example.gate</string>
<key>CFBundlePackageType</key><string>BNDL</string>
<key>CFBundleShortVersionString</key><string>1.2.0</string>
<key>LSMinimumSystemVersion</key><string>10.14.0</string>
<key>AudioComponents</key><array><dict>
<key>type</key><string>aufx</string><key>subtype</key><string>Gate</string><key>manufacturer</key><string>Exmp</string>
</dict></array></dict></plist>`;
/** One of macOS's own programs, for both kinds of Mac, in a bundle that nobody signed. */
const unsigned = join(top, 'none', NAME);
const signed = join(top, 'ad-hoc', NAME);
before(() => {
  mkdirSync(join(unsigned, 'Contents/MacOS'), { recursive: true });
  const program = join(unsigned, 'Contents/MacOS/gate');
  cpSync('/usr/bin/true', program);
  chmodSync(program, 0o755);
  writeFileSync(join(unsigned, 'Contents/Info.plist'), LIST);
  execFileSync('/usr/bin/codesign', ['--remove-signature', program]);
  cpSync(unsigned, signed, { recursive: true });
  execFileSync('/usr/bin/codesign', ['--sign', '-', signed], { stdio: 'pipe' });
});

test('what a program is for, by its own first bytes', async () => {
  // macOS's own programs are arm64e: for a DAW that is arm64.
  const slices = await slicesOf('/usr/bin/true');
  assert.deepStrictEqual(
    slices.map(({ architecture }) => architecture),
    ['arm64', 'x86_64'],
  );
  assert.match(slices[0]?.minimumMacos ?? '', /^\d+\.\d+(\.\d+)?$/);
  const odd = async (bytes: Uint8Array) => {
    writeFileSync(join(top, 'odd'), bytes);
    return slicesOf(join(top, 'odd'));
  };
  assert.deepStrictEqual(await odd(Buffer.from('#!/bin/sh\n')), []);
  assert.deepStrictEqual(await odd(new Uint8Array()), []);
  // A Java class, and tables that point out of the file.
  assert.deepStrictEqual(await odd(Buffer.from('cafebabe00000034ffff', 'hex')), []);
  assert.deepStrictEqual(await odd(Buffer.from(`cafebabe00000002${'ff'.repeat(40)}`, 'hex')), []);
  // Cut off anywhere it still answers.
  const whole = readFileSync('/usr/bin/true');
  for (const at of [9, 40, 16_390, 16_420, 17_000]) await odd(whole.subarray(0, at));
});

test('a bundle measured', async () => {
  const { bytes, minimumMacos, ...rest } = await measure(unsigned);
  assert.deepStrictEqual(rest, {
    ...{ name: NAME, format: 'VST3', architectures: ['arm64', 'x86_64'], reportedVersion: '1.2.0' },
  });
  const files = ['MacOS/gate', 'Info.plist'].map((each) =>
    statSync(join(unsigned, 'Contents', each)),
  );
  assert.strictEqual(
    bytes,
    files.reduce((sum, { size }) => sum + size, 0),
  );
  // Its code needs a newer one than its list says.
  assert.notStrictEqual(minimumMacos, '10.14');
  assert.deepStrictEqual(await audioUnitsOf(unsigned), [['aufx', 'Gate', 'Exmp']]);
});

test('how a bundle is signed, and whether that is what its package says', async () => {
  const none = { level: 'none', sealed: false, team: null, name: null };
  assert.deepStrictEqual(await signingOf(unsigned, 'x86_64'), none);
  assert.deepStrictEqual(await signingOf(signed, 'x86_64'), {
    ...none,
    level: 'ad-hoc',
    sealed: true,
  });
  assert.deepStrictEqual(await architecturesOf(signed), ['arm64', 'x86_64']);

  const ready = (from: string): Ready[] => [
    { root: 'plugins', place: `VST3/${NAME}`, sha256: '', from },
  ];
  const placing = (
    level: 'ad-hoc' | 'none' | 'notarized',
    sealed = true,
    team: string | null = null,
  ) =>
    placingOf(
      ONE,
      { ...readyMade, signing: [{ bundle: NAME, for: ['arm64', 'x86_64'], level, sealed, team }] },
      'arm64',
    ) as Placing;
  const as = (...[of, from]: [Placing, string]) =>
    asPackageSays(of, ready(from), 'arm64').then(
      (each) => each,
      (error) => error.kind,
    );
  assert.deepStrictEqual(await as(placing('ad-hoc'), signed), [
    { bundle: NAME, ...none, level: 'ad-hoc', sealed: true },
  ]);
  assert.strictEqual(await as(placing('ad-hoc'), unsigned), 'signed-otherwise');
  assert.strictEqual(
    await as(placing('notarized', true, 'ABCDE12345'), signed),
    'signed-otherwise',
  );
  // Better than it says is no fault.
  assert.strictEqual((await as(placing('none', false), signed)).length, 1);
  const changed = join(top, 'changed', NAME);
  cpSync(signed, changed, { recursive: true });
  writeFileSync(join(changed, 'Contents/Info.plist'), LIST.replace('1.2.0', '6.6.6'));
  assert.strictEqual(await as(placing('ad-hoc'), changed), 'signed-otherwise');

  await markAsDownloaded([signed], 'A; test', 0x10_000);
  const mark = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', signed], {
    encoding: 'utf8',
  });
  assert.strictEqual(mark.trim(), '0081;41;A  test;');
});

test('what lies beside the plug-ins never runs', async () => {
  const file = (name: string, text: string | Uint8Array): Ready => {
    writeFileSync(join(top, name), text, { mode: 0o755 });
    return { root: 'library', place: name, sha256: '', from: join(top, name) };
  };
  const preset = file('preset', 'a preset');
  assert.strictEqual(await codeBeside([preset]), false);
  assert.strictEqual(await codeBeside([preset, file('script', '#!/bin/sh')]), true);
  assert.strictEqual(await codeBeside([file('program', readFileSync('/usr/bin/true'))]), true);
  await noneRuns([preset]);
  assert.strictEqual(statSync(preset.from).mode & 0o111, 0);
});
