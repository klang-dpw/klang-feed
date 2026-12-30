/** What is made of the validators' words: programs that answer as theirs do, run as they are, on bundles that hold nothing. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { Bundle } from '../src/validate/formats.ts';
import { formats } from '../src/validate/formats.ts';
import type { Look } from '../src/validate/report.ts';
import {
  ofAuval,
  ofClap,
  ofPluginval,
  ofVst3,
  type Ran,
  Validators,
  validatorsIn,
} from '../src/validators.ts';

const top = mkdtempSync(join(tmpdir(), 'klang-validators-'));
after(() => rmSync(top, { recursive: true, force: true }));
const mac = process.arch === 'arm64' ? 'arm64' : 'x86_64';
const ran = (text: string, code: number | null, more: Partial<Ran> = {}): Ran => ({
  ...{ code, signal: null, stopped: null, text },
  ...more,
});
const FINE = { ended: null, faults: [] };

describe('what each of them says', () => {
  const PLUGINVAL = [
    'Started validating: /x/Gate.vst3',
    'Starting tests in: pluginval / Scan for plugins located in: /x/Gate.vst3...',
    'Starting tests in: pluginval / Plugin state...',
  ];
  test('pluginval: each test that failed, by its name, and what it crashed in', () => {
    assert.deepStrictEqual(ofPluginval(ran([...PLUGINVAL, 'SUCCESS'].join('\n'), 0)), FINE);
    const failed = [...PLUGINVAL, '!!! Test 2 failed: NaNs found in buffer', 'FAILURE'];
    assert.deepStrictEqual(ofPluginval(ran([...failed, ...failed].join('\n'), 1)), {
      ...{ ended: null, faults: ['Plugin state: NaNs found in buffer'] },
    });
    const crashed = 'pluginval received Segmentation fault: 11, exiting immediately';
    assert.deepStrictEqual(ofPluginval(ran([...PLUGINVAL, crashed].join('\n'), 9)), {
      ...{ ended: 'Segmentation fault: 11 in “Plugin state”', faults: [] },
    });
    const late = '*** FAILED: Timeout after 1 min';
    assert.match(ofPluginval(ran([...PLUGINVAL, late].join('\n'), 0)).ended ?? '', /^Timeout/);
  });
  test('auval: its errors, whichever way it writes them', () => {
    assert.deepStrictEqual(ofAuval(ran('* * PASS\nAU VALIDATION SUCCEEDED.', 0)), FINE);
    const said = 'ERROR: -10863 IN CALL Render\n  FATAL ERROR: Initialize: result: -1';
    assert.deepStrictEqual(ofAuval(ran(said, 1)).faults, [
      '-10863 IN CALL Render',
      'Initialize: result: -1',
    ]);
    assert.strictEqual(ofAuval(ran('* * PASS', null, { signal: 'SIGSEGV' })).ended, 'SIGSEGV');
    // Wrong, and nobody can read what: it is told all the same.
    assert.deepStrictEqual(ofAuval(ran('', 4)).faults, ['it ended with 4']);
  });
  test('Steinberg’s: its errors, and that it never came to its end', () => {
    const count = 'Result: 46 tests passed, 1 tests failed';
    assert.deepStrictEqual(ofVst3(ran('Result: 47 tests passed, 0 tests failed', 0)), FINE);
    assert.deepStrictEqual(ofVst3(ran(`ERROR: Unit 001: ID already used!!!\n${count}`, 255)), {
      ...{ ended: null, faults: ['Unit 001: ID already used!!!'] },
    });
    assert.match(ofVst3(ran('* Loading module...', 0)).ended ?? '', /before it was done/);
  });
  test('clap-validator: what failed and what crashed, behind whatever was printed before', () => {
    const one = (test: string, code: string, details: string | null = null) => ({
      ...{ test: { 'plugin-instance': { test, path: '/x', 'plugin-id': 'a' } } },
      ...{ status: { code, details }, duration: { secs: 0, nanos: 1 } },
    });
    const say = (...results: unknown[]) => `{ hello }\n${JSON.stringify({ results }, null, 2)}\n`;
    assert.deepStrictEqual(ofClap(ran(say(one('a', 'success'), one('b', 'warning')), 0)), FINE);
    assert.deepStrictEqual(
      ofClap(ran(say(one('a', 'failed', 'Wrong by 1\nmore'), one('b', 'crashed', 'signal 6')), 1)),
      { ended: 'b: signal 6', faults: ['a: Wrong by 1'] },
    );
    assert.match(ofClap(ran('no such file', 1)).ended ?? '', /before it was done/);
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
      `#!/bin/bash\nname=$(basename "$0"); all="$*"\n[ "$1" = -a ] || echo "$name $all" >> '${asked}'\ntimes=$(grep -c "^$name" '${asked}')\n${body}\n`,
      { mode: 0o755 },
    );
  write(
    'pluginval',
    `echo 'Starting tests in: pluginval / Editor...'
case "$all" in
*Window*--skip*|*--skip*Window*|*Right*|*Named*) exit 0 ;;
*Once*) [ "$times" = 1 ] && { echo '!!! Test 1 failed: chance'; exit 1; }; exit 0 ;;
*Window*) kill -ABRT $$ ;;
*Hangs*) sleep 60 & wait ;;
esac`,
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
const ask = async (of: Bundle, longestMs = 30_000) => {
  const { folder, asked } = programs();
  const components = join(folder, 'components');
  mkdirSync(components);
  const by = new Validators({
    ...{ folder, components, longestMs, auval: join(folder, 'auval'), tellMacos: async () => {} },
  });
  return { looks: await formats(of, by, mac), asked: asked(), components, by };
};
const wrong = (looks: readonly Look[]) =>
  looks
    .filter(({ saw }) => saw !== 'right')
    .map(
      ({ check, about, saw, found }) => `${check} ${about?.split(',')[1]?.trim()} ${saw}: ${found}`,
    );

describe('one bundle', { concurrency: true }, () => {
  test('one that is right is asked once by each, and nothing is against it', async () => {
    const { looks, asked } = await ask(bundle('Right.vst3', 'VST3'));
    assert.deepStrictEqual(wrong(looks), []);
    assert.strictEqual(asked.length, 2);
    assert.ok(
      looks.every(({ about }) => about?.endsWith(mac === 'arm64' ? 'Apple silicon' : 'Intel')),
    );
    assert.deepStrictEqual(wrong((await ask(bundle('Right.clap', 'CLAP'))).looks), []);
  });
  test('what goes wrong once is chance', async () => {
    assert.deepStrictEqual(wrong((await ask(bundle('Once.vst3', 'VST3'))).looks), []);
  });
  test('one that ends its host with its window alone is said to, and is asked the rest without it', async () => {
    assert.deepStrictEqual(wrong((await ask(bundle('Window.vst3', 'VST3'))).looks), [
      'works.window pluginval wrong: with its window open it ended: SIGABRT in “Editor”. Without one it doesn’t',
    ]);
  });
  test('one that never answers is stopped, with all it began', async () => {
    const began = Date.now();
    const { looks } = await ask(bundle('Hangs.vst3', 'VST3'), 1500);
    assert.deepStrictEqual(wrong(looks), [
      'works.crashes pluginval wrong: no answer in 1.5 s in “Editor”',
      'works.formats pluginval nothing: it ended before it was done',
    ]);
    assert.ok(Date.now() - began < 30_000);
  });
  test('an Audio Unit lies among this Mac’s own for as long as it is asked, and no longer', async () => {
    const { looks, asked, components } = await ask(bundle('Named.component', 'AU'));
    assert.deepStrictEqual(wrong(looks), ['works.formats auval wrong: Bad Max Frames']);
    assert.ok(asked.includes('auval -strict -qp -v 61756678 67617465 61636d65'));
    assert.ok(asked.some((line) => line.includes(join(components, 'Named.component'))));
    assert.strictEqual(existsSync(join(components, 'Named.component')), false);
  });
  test('somebody’s own Audio Unit of that name is left alone, and that it wasn’t asked is said', async () => {
    const { by, components } = await ask(bundle('Right.vst3', 'VST3'));
    writeFileSync(join(components, 'Named.component'), 'mine');
    const looks = await formats(bundle('Named.component', 'AU'), by, mac);
    assert.deepStrictEqual(
      [...new Set(looks.map(({ saw, found }) => `${saw}: ${found}`))],
      ['nothing: this Mac has an Audio Unit of that name already'],
    );
    assert.strictEqual(readFileSync(join(components, 'Named.component'), 'utf8'), 'mine');
  });
  test('a folder that lacks one of them is refused before anything is asked', async () => {
    const { folder } = programs();
    assert.ok(await validatorsIn(folder));
    rmSync(join(folder, 'clap-validator'));
    await assert.rejects(validatorsIn(folder), /no clap-validator in/);
  });
});
