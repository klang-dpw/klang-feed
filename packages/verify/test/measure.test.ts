import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { type Placing, placingOf } from '@klang-feed/package';
import { ONE, readyMade } from '../../package/test/examples.ts';
import { codeBeside } from '../src/beside.ts';
import {
  architecturesOf,
  asPackageSays,
  audioUnitsOf,
  manifestSigner,
  markAsDownloaded,
  measure,
  noneRuns,
  type Ready,
  signingOf,
  slicesOf,
} from '../src/index.ts';
import { fallsShort, makerOf } from '../src/signing.ts';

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

/** `{ CFBundleExecutable: gate, CFBundleExecutable-macos: other, x: null }`, in the binary form. */
function holdsNull(): Buffer {
  const text = (of: string) =>
    of.length < 15
      ? Buffer.concat([Buffer.from([0x50 + of.length]), Buffer.from(of)])
      : Buffer.concat([Buffer.from([0x5f, 0x10, of.length]), Buffer.from(of)]);
  const objects = [
    Buffer.from([0xd3, 1, 2, 3, 4, 5, 6]),
    ...['CFBundleExecutable', 'CFBundleExecutable-macos', 'x', 'gate', 'other'].map(text),
    Buffer.from([0x00]),
  ];
  let at = 8;
  const offsets = objects.map((each) => {
    at += each.length;
    return at - each.length;
  });
  const end = Buffer.alloc(32);
  end[6] = 1;
  end[7] = 1;
  end.writeUInt32BE(objects.length, 12);
  end.writeUInt32BE(at, 28);
  return Buffer.concat([Buffer.from('bplist00'), ...objects, Buffer.from(offsets), end]);
}

test('one that is another to macOS than to who reads it is not measured', async () => {
  const at = join(top, 'twice', NAME);
  cpSync(unsigned, at, { recursive: true });
  const list = join(at, 'Contents/Info.plist');
  const unclear = { kind: 'unclear' };
  for (const key of ['CFBundleExecutable-macos', 'AudioComponents~mac', 'NSExecutable']) {
    writeFileSync(list, LIST.replace('<dict>', `<dict><key>${key}</key><string>other</string>`));
    for (const ask of [measure, audioUnitsOf, architecturesOf])
      await assert.rejects(ask(at) as Promise<unknown>, unclear, key);
  }
  writeFileSync(list, LIST);
  // The disk takes the last for `Info-macos.plist`: it folds the long s.
  for (const name of [
    'Info-macos.plist',
    'Info~mac.plist',
    'INFO-MACOS.PLIST',
    'Info-macos.pli\u017ft',
  ]) {
    writeFileSync(join(at, 'Contents', name), LIST);
    await assert.rejects(measure(at), unclear, name);
    rmSync(join(at, 'Contents', name));
  }
  // `plutil` reads these, and macOS takes them for no list at all, or no name.
  for (const other of [
    '{"CFBundleExecutable": "gate"}',
    '{ CFBundleExecutable = gate; }',
    LIST.replace('<string>gate</string>', '<integer>7</integer>'),
  ]) {
    writeFileSync(list, other);
    await assert.rejects(architecturesOf(at), unclear, other);
  }
  // A binary list may hold what can't be written as XML, and what it says twice then went unseen.
  writeFileSync(list, holdsNull());
  await assert.rejects(measure(at), unclear);
  // A version that is a number is only no version.
  writeFileSync(list, LIST.replace('<string>1.2.0</string>', '<integer>7</integer>'));
  assert.strictEqual((await measure(at)).reportedVersion, null);
  writeFileSync(list, LIST);
  execFileSync('/usr/bin/plutil', ['-convert', 'binary1', list]);
  assert.strictEqual((await architecturesOf(at)).length, 2);
  // To the letter: macOS doesn't trim a name, either.
  writeFileSync(list, LIST.replace('<string>gate</string>', '<string>gate </string>'));
  assert.deepStrictEqual(await architecturesOf(at), []);
});

test('a bundle that needs a newer macOS is not placed on an older one', () => {
  const on = (macos: string | null) =>
    placingOf(ONE, readyMade, 'arm64', macos)?.bundles.length ?? 0;
  assert.strictEqual(on('10.15.7'), 0);
  assert.strictEqual(on('11'), on(null));
  assert.ok(on(null) > 0);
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
      null,
    ) as Placing;
  const as = (of: Placing, from: string, signer: string | null = null) =>
    asPackageSays(of, ready(from), 'arm64', signer).then(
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
  // A maker who signs the package signs all that is in it.
  assert.strictEqual(await as(placing('ad-hoc'), signed, 'ABCDE12345'), 'signed-otherwise');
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
  // Also a file nobody may write, and never what a link leads to.
  const [locked, mine] = [join(signed, 'Contents/locked'), join(top, 'mine')];
  writeFileSync(locked, 'x', { mode: 0o444 });
  writeFileSync(mine, 'x');
  symlinkSync(mine, join(signed, 'Contents/link'));
  await markAsDownloaded([signed], 'A', 0x10_000);
  const marks = (path: string) => execFileSync('/usr/bin/xattr', [path], { encoding: 'utf8' });
  assert.match(marks(locked), /quarantine/);
  assert.strictEqual(marks(mine).includes('quarantine'), false);
  assert.strictEqual(statSync(locked).mode & 0o777, 0o444);
});

test('less than was said is told from better, and from what Apple couldn’t be asked', () => {
  const [mine, other] = ['ABCDE12345', 'ZZZZZ99999'];
  const is = (
    level: 'none' | 'ad-hoc' | 'developer-id' | 'notarized',
    team = '',
    sealed = true,
  ) => ({
    ...{ level, sealed, team: team || null },
  });
  for (const [said, found, falls] of [
    [is('notarized', mine), is('notarized', mine), null],
    [is('developer-id', mine), is('notarized', mine), null],
    [is('notarized', mine), is('developer-id', mine), 'unconfirmed'],
    [is('notarized', mine), is('developer-id', other), 'otherwise'],
    [is('notarized', mine), is('notarized', other), 'otherwise'],
    [is('notarized', mine), is('developer-id', mine, false), 'otherwise'],
    [is('notarized', mine), is('ad-hoc'), 'otherwise'],
    [is('ad-hoc'), is('none', '', false), 'otherwise'],
    [is('none', '', false), is('notarized', other), null],
  ] as const)
    assert.strictEqual(fallsShort(said, found), falls, JSON.stringify([said, found]));
});

test('who a maker is, is only what Apple put in the certificate', async () => {
  const certificate = (name: string, unit: string) => {
    const out = join(top, 'certificate.der');
    execFileSync(
      '/usr/bin/openssl',
      [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(top, 'throwaway')],
        ...['-subj', `/CN=${name}/OU=${unit}`, '-outform', 'DER', '-out', out],
      ],
      { stdio: 'pipe' },
    );
    return makerOf(readFileSync(out));
  };
  const name = 'Developer ID Application: Acme (ABCDE12345)';
  assert.deepStrictEqual(certificate(name, 'ABCDE12345'), { team: 'ABCDE12345', name: 'Acme' });
  assert.strictEqual(certificate(name, 'ZZZZZ99999'), null);
  assert.strictEqual(certificate('Apple Development: Acme (ABCDE12345)', 'ABCDE12345'), null);

  // Anybody can sign a manifest in another's name, without Apple.
  const [file, detached] = [join(top, 'manifest.json'), join(top, 'detached')];
  writeFileSync(file, '{}');
  execFileSync('/usr/bin/codesign', ['--sign', '-', '--detached', detached, file], {
    stdio: 'pipe',
  });
  const signature = (team: unknown) =>
    Buffer.from(
      JSON.stringify({
        ...{ format: 'klang-signature/1', team },
        detached: readFileSync(detached).toString('base64'),
      }),
    );
  assert.strictEqual(await manifestSigner(Buffer.from('{}'), signature('ABCDE12345')), null);
  assert.strictEqual(await manifestSigner(Buffer.from('{}'), signature('" or true')), null);
});

/** The makers of Node sign it with their Developer ID, which gives a real one to look at; not every copy has it. */
const node = realpathSync(process.execPath);
const itsArchitecture = process.arch === 'arm64' ? 'arm64' : 'x86_64';
test('code that anybody added to a maker’s program takes the maker away', async (t) => {
  const own = await signingOf(node, itsArchitecture);
  if (own.team === null) return t.skip('this Node isn’t signed by its makers');
  assert.ok(own.sealed && own.name && ['developer-id', 'notarized'].includes(own.level));
  const [theirs, added] = [readFileSync(node), readFileSync('/usr/bin/true')];
  // Of macOS's own program, the half for the other kind of Mac, called a kind nobody asks about.
  const at =
    [28, 48].find((entry) => added.readUInt32BE(entry - 20) !== theirs.readUInt32LE(4)) ?? 28;
  const other = added.subarray(
    added.readUInt32BE(at - 12),
    added.readUInt32BE(at - 12) + added.readUInt32BE(at - 8),
  );
  const head = Buffer.alloc(0x4000);
  const second = 0x4000 + Math.ceil(theirs.length / 0x4000) * 0x4000;
  const words = [
    ...[0xcafebabe, 2],
    ...[theirs.readUInt32LE(4), theirs.readUInt32LE(8), 0x4000, theirs.length, 14],
    ...[other.readUInt32LE(4), other.readUInt32LE(8), second, other.length, 14],
  ];
  for (const [index, word] of words.entries()) head.writeUInt32BE(word, index * 4);
  const both = join(top, 'both');
  writeFileSync(
    both,
    Buffer.concat([head, theirs, Buffer.alloc(second - 0x4000 - theirs.length), other]),
    { mode: 0o755 },
  );
  assert.deepStrictEqual(await signingOf(both, itsArchitecture), {
    ...{ level: 'ad-hoc', sealed: false, team: null, name: null },
  });
});

test('what lies beside the plug-ins never runs', async () => {
  const file = (name: string, text: string | Uint8Array): Ready => {
    writeFileSync(join(top, name), text, { mode: 0o755 });
    return { root: 'library', place: name, sha256: '', from: join(top, name) };
  };
  const preset = file('preset', 'a preset');
  assert.strictEqual(await codeBeside([preset]), null);
  assert.strictEqual(await codeBeside([preset, file('script', '#!/bin/sh')]), 'script');
  const program = file('program', readFileSync('/usr/bin/true'));
  assert.strictEqual(await codeBeside([program]), 'program');
  await noneRuns([preset]);
  assert.strictEqual(statSync(preset.from).mode & 0o111, 0);
});
