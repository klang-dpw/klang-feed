/** What is made of the validators' words: programs that answer as theirs do, run as they are, on bundles that hold nothing. */
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { Bundle } from '../src/validate/formats.ts';
import { formats } from '../src/validate/formats.ts';
import type { Look } from '../src/validate/report.ts';
import {
  FINE,
  ofAuval,
  ofClap,
  ofPluginval,
  ofVst3,
  type Ran,
  Validators,
  type ValidatorsAt,
  validatorsIn,
} from '../src/validators.ts';
import { leaveAll } from '../src/work.ts';

const top = mkdtempSync(join(tmpdir(), 'klang-validators-'));
after(() => rmSync(top, { recursive: true, force: true }));
const mac = process.arch === 'arm64' ? 'arm64' : 'x86_64';
const ran = (text: string, code: number | null, signal: string | null = null): Ran => ({
  ...{ code, signal, stopped: null, text, out: text },
});
const cut = (why: string) => ({ ...FINE, whole: false, crashes: [why] });
const hung = (why: string) => ({ ...FINE, whole: false, hangs: [why] });
const faults = (...all: string[]) => ({ ...FINE, faults: all });

describe('what each of them says', () => {
  test('pluginval: each test that failed, by its name, and what it crashed in', () => {
    const said = (...more: string[]) =>
      [
        'Starting tests in: pluginval / Scan for plugins located in: /x/Gate.vst3...',
        'Starting tests in: pluginval / Plugin state...',
        ...more,
      ].join('\n');
    assert.deepStrictEqual(ofPluginval(ran(said('SUCCESS'), 0)), FINE);
    const failed = '!!! Test 2 failed: NaNs found in buffer';
    assert.deepStrictEqual(
      ofPluginval(ran(said(failed, failed, 'FAILURE'), 1)),
      faults('Plugin state: NaNs found in buffer'),
    );
    const crashed = 'pluginval received Segmentation fault: 11, exiting immediately';
    assert.deepStrictEqual(
      ofPluginval(ran(said(crashed), 9)),
      cut('Segmentation fault: 11 in “Plugin state”'),
    );
    assert.deepStrictEqual(
      ofPluginval(ran(said('*** FAILED: Timeout after 1 min'), 0)),
      hung('Timeout after 1 min in “Plugin state”'),
    );
    const no3d = "panicked at 'Could not create OpenGL context: CreationFailed(())'";
    assert.deepStrictEqual(ofPluginval(ran(said(no3d, crashed), 9)), {
      ...cut('Segmentation fault: 11 in “Plugin state”'),
      no3d: true,
    });
  });
  test('auval: its errors, whichever way it writes them', () => {
    assert.deepStrictEqual(ofAuval(ran('* * PASS\nAU VALIDATION SUCCEEDED.', 0)), FINE);
    assert.deepStrictEqual(
      ofAuval(ran('ERROR: -10863 IN CALL Render\n  FATAL ERROR: Initialize: result: -1', 1)),
      faults('-10863 IN CALL Render', 'Initialize: result: -1'),
    );
    assert.deepStrictEqual(ofAuval(ran('* * PASS', null, 'SIGSEGV')), cut('SIGSEGV'));
    // Wrong, and nobody can read what: it is told all the same.
    assert.deepStrictEqual(ofAuval(ran('', 4)), faults('it ended with 4'));
  });
  test('Steinberg’s: its errors, and that it gave up before its end', () => {
    assert.deepStrictEqual(ofVst3(ran('Result: 47 tests passed, 0 tests failed', 0)), FINE);
    const said = 'ERROR: Unit 001: ID already used!!!\nResult: 46 tests passed, 1 tests failed';
    assert.deepStrictEqual(ofVst3(ran(said, 255)), faults('Unit 001: ID already used!!!'));
    const early = faults('it ended with 1 before it was done');
    assert.deepStrictEqual(ofVst3(ran('* Loading module...', 1)), early);
  });
  test('Steinberg’s: a crash at a rate that nobody works at is no crash that anybody meets', () => {
    const played = (...rates: number[]) =>
      [
        '[Process Format]',
        ...rates.map((rate) => `Info: ${rate} Hz - processed successfully!`),
      ].join('\n');
    assert.deepStrictEqual(ofVst3(ran(played(44100, 192000, 384000), null, 'SIGABRT')), {
      ...FINE,
      ...{ whole: false, faults: ['SIGABRT at a sample rate that nobody works at'] },
    });
    assert.deepStrictEqual(ofVst3(ran(played(44100), null, 'SIGABRT')), cut('SIGABRT'));
    // Another plug-in of the bundle got that far, and this one didn't.
    const second = `${played(44100, 384000)}\n${played(44100)}`;
    assert.deepStrictEqual(ofVst3(ran(second, null, 'SIGABRT')), cut('SIGABRT'));
  });
  test('clap-validator: what failed and what crashed, whatever is printed around it', () => {
    const one = (test: string, code: string, details: string | null = null) => ({
      ...{ test: { 'plugin-instance': { test, path: '/x', 'plugin-id': 'a' } } },
      ...{ status: { code, details }, duration: { secs: 0, nanos: 1 } },
    });
    const say = (...results: unknown[]) =>
      `{ hello }\n${JSON.stringify({ results }, null, 2)}\nbye {\n{ bye }\n`;
    assert.deepStrictEqual(ofClap(ran(say(one('a', 'success'), one('b', 'warning')), 0)), FINE);
    assert.deepStrictEqual(
      ofClap(ran(say(one('a', 'failed', 'Wrong by 1\nmore'), one('b', 'crashed', 'signal 6')), 1)),
      { ...FINE, crashes: ['b: signal 6'], faults: ['a: Wrong by 1'] },
    );
    // What it says is its own fault is nobody else's.
    const own = one('b', 'crashed', 'This file already exists. This is a bug in the validator');
    assert.deepStrictEqual(ofClap(ran(say(own), 1)), FINE);
    // Settings made of random bytes come from no host.
    assert.deepStrictEqual(
      ofClap(ran(say(one('state-invalid-random', 'crashed', 'signal 6')), 1)),
      faults('state-invalid-random: signal 6'),
    );
    const early = faults('it ended with 1 before it was done');
    for (const nothing of ['no such file', '{ hello', '\n{ hello', ''])
      assert.deepStrictEqual(ofClap(ran(nothing, 1)), early);
  });
});

/** Programs that write down what they were asked, and do what the bundle's name says. */
function programs(): { readonly folder: string; readonly asked: () => string[] } {
  const folder = mkdtempSync(join(top, 'programs-'));
  const asked = join(folder, 'asked');
  writeFileSync(asked, '');
  const write = (name: string, body: string) =>
    writeFileSync(
      join(folder, name),
      `#!/bin/bash
of=$(basename "\${@: -1}")
[ "$1" = -a ] || echo "$(basename "$0") $*" >> '${asked}'
times=$(grep -c "^$(basename "$0")" '${asked}')
failed() { echo "!!! Test 1 failed: $1"; exit 1; }
${body}
`,
      { mode: 0o755 },
    );
  write(
    'pluginval',
    `echo 'Starting tests in: pluginval / Editor...'
case "$of" in
Window.*) [[ "$*" = *--skip-gui-tests* ]] || kill -ABRT $$ ;;
Flat.*) [[ "$*" = *--skip-gui-tests* ]] || { echo 'Could not create OpenGL context'; kill -ABRT $$; } ;;
Loud.*) failed "NaNs found in buffer -- $times" ;;
Never.*) kill -ABRT $$ ;;
Hangs.*) sleep 60 & wait ;;
Once.*) [ "$times" = 1 ] && failed chance ;;
Counts.*) failed "expected 0, and there are $times" ;;
Other.*) failed "$(echo "$times" | tr 12 ab)" ;;
Both.*) [ "$times" = 1 ] && kill -ABRT $$; [ "$times" = 2 ] && failed chance ;;
Leaves.*) perl -e 'use POSIX; exit if fork; POSIX::setsid(); sleep 20' ;;
esac
exit 0`,
  );
  write('vst3-validator', "echo 'Result: 47 tests passed, 0 tests failed'");
  write('clap-validator', 'echo \'{ "results": [] }\'');
  write(
    'auval',
    `if [ "$1" = -a ]; then ls '${folder}/components' | grep -q Named && echo 'aufx gate acme  -  Acme: Gate'; exit 0; fi
echo '  ERROR: Bad Max Frames'; exit 1`,
  );
  return { folder, asked: () => readFileSync(asked, 'utf8').trim().split('\n') };
}
const bundle = (name: string, format: Bundle['format']): Bundle => {
  const at = join(mkdtempSync(join(top, 'bundle-')), name);
  mkdirSync(at);
  return { at, name, format, nativeIds: ['61756678:67617465:61636d65'] };
};
const ask = async (of: Bundle, more: Partial<ValidatorsAt> = {}) => {
  const { folder, asked } = programs();
  const components = join(folder, 'components');
  mkdirSync(components);
  const by = new Validators({
    ...{ folder, components, auval: join(folder, 'auval'), tellMacos: async () => {} },
    ...more,
  });
  return { looks: await formats(of, by, mac), asked: asked(), components, by };
};
const wrong = (looks: readonly Look[]) =>
  looks
    .filter(({ saw }) => saw !== 'right')
    .map(
      ({ check, about, saw, found }) => `${check} ${about?.split(',')[1]?.trim()} ${saw}: ${found}`,
    );
/** What is wrong with a VST3 that does what this name says. */
const ofOne = async (name: string, more?: Partial<ValidatorsAt>) =>
  wrong((await ask(bundle(`${name}.vst3`, 'VST3'), more)).looks);

describe('one bundle', { concurrency: true }, () => {
  test('one that is right is asked once by each, and nothing is against it', async () => {
    const { looks, asked } = await ask(bundle('Right.vst3', 'VST3'));
    assert.deepStrictEqual(wrong(looks), []);
    assert.strictEqual(asked.length, 2);
    const its = mac === 'arm64' ? 'Apple silicon' : 'Intel';
    assert.ok(looks.every(({ about }) => about?.endsWith(its)));
    assert.deepStrictEqual(wrong((await ask(bundle('Right.clap', 'CLAP'))).looks), []);
  });
  test('what goes wrong once is chance', async () => {
    assert.deepStrictEqual(await ofOne('Once'), []);
  });
  test('what goes wrong twice is told, also where it counts, or is another thing, each time', async () => {
    assert.deepStrictEqual(await ofOne('Counts'), [
      'works.formats pluginval wrong: Editor: expected 0, and there are 2',
    ]);
    assert.deepStrictEqual(await ofOne('Other'), ['works.formats pluginval wrong: Editor: b']);
  });
  test('a crash once and a fault once are chance both, as a third time tells', async () => {
    const { looks, asked } = await ask(bundle('Both.vst3', 'VST3'));
    assert.deepStrictEqual(wrong(looks), []);
    assert.strictEqual(asked.filter((line) => line.startsWith('pluginval')).length, 3);
  });
  test('one that ends its host with its window alone is asked the rest without it', async () => {
    assert.deepStrictEqual(await ofOne('Window'), [
      'works.window pluginval wrong: with its window open: SIGABRT in “Editor”. Without one it goes on',
    ]);
  });
  test('a window that wants 3D, on a Mac without, is only said not to have been seen', async () => {
    const { looks } = await ask(bundle('Flat.vst3', 'VST3'));
    const [window, ...more] = looks.filter(({ saw }) => saw !== 'right');
    assert.deepStrictEqual(
      [window?.check, window?.outcome, more.length],
      ['works.window', 'notes', 0],
    );
  });
  test('broken audio is told as what it is, and not as a fault of its format', async () => {
    assert.deepStrictEqual(await ofOne('Loud'), [
      'works.sounds pluginval wrong: Editor: NaNs found in buffer -- 2',
    ]);
  });
  test('of one that crashes either way nobody knows whether its window does', async () => {
    assert.deepStrictEqual(await ofOne('Never'), [
      'works.crashes pluginval wrong: SIGABRT in “Editor”',
      'works.formats pluginval nothing: it ended before it was done',
    ]);
  });
  test('one that never answers is stopped, with all it began', async () => {
    const [first] = await ofOne('Hangs', { longestMs: 1000 });
    assert.strictEqual(first, 'works.answers pluginval wrong: no answer in 1 s in “Editor”');
  });
  test('what it leaves running apart from itself holds nobody up, and is nothing against it', async () => {
    const began = performance.now();
    assert.deepStrictEqual(await ofOne('Leaves', { longestMs: 5000 }), []);
    assert.ok(performance.now() - began < 10_000);
  });
  test('where the time for all is up, the rest is said not to be asked', async () => {
    // As a note alone, so that it keeps nothing back.
    assert.deepStrictEqual(await ofOne('Hangs', { time: { leftMs: 2500 } }), [
      'works.formats pluginval nothing: there was no time left for it',
    ]);
  });
  test('an Audio Unit lies among this Mac’s own for as long as it is asked, and no longer', async () => {
    const { looks, asked, components } = await ask(bundle('Named.component', 'AU'));
    assert.deepStrictEqual(wrong(looks), ['works.auval auval wrong: Bad Max Frames']);
    assert.ok(asked.includes('auval -strict -qp -v 61756678 67617465 61636d65'));
    assert.ok(asked.some((line) => line.includes(join(components, 'Named.component'))));
    assert.strictEqual(existsSync(join(components, 'Named.component')), false);
  });
  test('somebody’s own of that name is left alone, and that it wasn’t asked is said', async () => {
    const { by, components } = await ask(bundle('Right.vst3', 'VST3'));
    const at = join(components, 'Named.component');
    const said = async () => {
      const looks = await formats(bundle('Named.component', 'AU'), by, mac);
      return [looks.length, ...new Set(looks.map(({ saw, found }) => `${saw}: ${found}`))];
    };
    const why = [2, 'nothing: this Mac has an Audio Unit of that name already'];
    writeFileSync(at, 'mine');
    assert.deepStrictEqual(await said(), why);
    assert.strictEqual(readFileSync(at, 'utf8'), 'mine');
    // A link to a build that is gone is theirs too.
    rmSync(at);
    symlinkSync('/nowhere', at);
    assert.deepStrictEqual(await said(), why);
    assert.strictEqual(readlinkSync(at), '/nowhere');
  });
  test('one that can’t be copied is said not to be asked, and costs nothing else', async () => {
    const at = join(top, 'nowhere', 'Named.component');
    const { looks, components } = await ask({ ...bundle('Named.component', 'AU'), at });
    assert.deepStrictEqual([looks.length, wrong(looks).length], [2, 2]);
    assert.deepStrictEqual(readdirSync(components), []);
  });
  test('a folder with one that can’t be run is refused: it would read as the plug-in’s fault', async () => {
    const { folder } = programs();
    assert.ok(await validatorsIn(folder));
    chmodSync(join(folder, 'clap-validator'), 0o644);
    await assert.rejects(validatorsIn(folder), /no clap-validator in .* that can be run/);
  });
});

test('stopped half way, it takes its Audio Unit with it', async () => {
  const { by, components } = await ask(bundle('Right.vst3', 'VST3'));
  const named = bundle('Named.component', 'AU');
  let isThere = false;
  await by.placed(named.at, named.nativeIds, async (at) => {
    isThere = existsSync(at);
    await leaveAll();
    assert.strictEqual(existsSync(at), false);
  });
  assert.deepStrictEqual([isThere, readdirSync(components)], [true, []]);
});
