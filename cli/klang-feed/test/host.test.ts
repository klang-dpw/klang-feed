import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { type Played, TestHost } from '../src/host.ts';

const root = join(import.meta.dirname, '../../../host');
const fixture = join(root, 'build/Fixture.clap');
const host = new TestHost(join(root, 'build/klang-test-host'), 20_000);
before(() => void execFileSync('/usr/bin/make', ['-s', '-C', root], { stdio: 'pipe' }));

const play = (which: string, by = host) => by.play(fixture, `org.example.${which}`);
const said = async (which: string): Promise<Played> => {
  const trial = await play(which);
  if (trial.how !== 'answered') throw new Error(`${trial.how}: ${trial.why}`);
  return trial.said;
};

test('a plug-in is described by its native IDs', async () => {
  const trial = await host.describe(fixture);
  assert.ok(trial.how === 'answered');
  assert.strictEqual(trial.said.format, 'CLAP');
  assert.deepStrictEqual(trial.said.components[0], {
    ...{ nativeId: 'org.example.right', name: 'Example right', maker: 'Acme' },
    ...{ version: '1.2.3', kind: 'effect' },
  });
});

test('Audio Units of macOS itself, where they lie', async () => {
  const trial = await host.describe('/System/Library/Components/CoreAudio.component');
  assert.ok(trial.how === 'answered');
  const low = trial.said.components.find(
    ({ nativeId }) => nativeId === '61756678:6c706173:6170706c',
  );
  assert.deepStrictEqual([low?.name, low?.maker, low?.kind], ['AULowpass', 'Apple', 'effect']);
});

test('an Audio Unit is made behind a fence too, where macOS makes none that nobody answers for', () => {
  const fence = '(version 1)(allow default)(deny file-write* (subpath "/Library"))';
  const low = ['/System/Library/Components/CoreAudio.component', '61756678:6c706173:6170706c'];
  const ended = spawnSync(
    '/usr/bin/sandbox-exec',
    ['-p', fence, join(root, 'build/klang-test-host'), 'controls', ...low],
    { encoding: 'utf8' },
  );
  assert.strictEqual(ended.status, 0, ended.stdout + ended.stderr);
});

test('a VST3 reads its settings to their end, and is told that all is well', () => {
  assert.strictEqual(
    execFileSync(join(root, 'build/test-memory'), { encoding: 'utf8' }),
    'right\n',
  );
});

test('a VST3 hears that a song plays only together with where in it', () => {
  assert.strictEqual(execFileSync(join(root, 'build/test-song'), { encoding: 'utf8' }), 'right\n');
});

test('one without a window says so, and leaves no picture', () => {
  const at = mkdtempSync(join(tmpdir(), 'klang-picture-'));
  const ended = spawnSync(
    join(root, 'build/klang-test-host'),
    ['picture', fixture, 'org.example.right', at],
    { encoding: 'utf8' },
  );
  assert.deepStrictEqual(
    [ended.status, JSON.parse(ended.stdout).problem, readdirSync(at)],
    [1, 'It has no window that can be shown here.', []],
  );
  rmSync(at, { recursive: true });
});

const rounded = (state: Played['state']) => ({
  ...state,
  ...(state.moved && {
    moved: Object.fromEntries(
      Object.entries(state.moved).map(([name, of]) => [name, Math.round(of)]),
    ),
  }),
});
test('one that is right plays what it is given, and keeps its settings', async () => {
  const right = await said('right');
  assert.deepStrictEqual([right.inputs, right.outputs, right.delay], [2, 2, 0]);
  assert.ok(Math.abs(right.sound.peak - 20 * Math.log10(0.25)) < 0.01, String(right.sound.peak));
  // Twice as loud with its one control at its end.
  assert.ok(Math.abs(right.moved.peak - 20 * Math.log10(0.5)) < 0.1, String(right.moved.peak));
  assert.deepStrictEqual([right.sound.broken, right.moved.broken, right.again], [0, 0, -400]);
  assert.deepStrictEqual(rounded(right.state), {
    ...{ bytes: 8, kept: true, opens: true, same: true, lost: [] },
  });
  // One that opens them when the main thread comes by has them, too.
  assert.deepStrictEqual((await said('late')).state, right.state);
  // One that shows its control where it was sounds as it should all the same.
  assert.deepStrictEqual(rounded((await said('stale')).state), {
    ...rounded(right.state),
    lost: ['7'],
    moved: { again: -400, delay: 0, peak: -10, apart: -400, changed: -24 },
  });
});

test('what goes wrong is told apart, and takes nothing with it', async () => {
  const forgets = await said('forgets');
  assert.deepStrictEqual(rounded(forgets.state), {
    ...{ bytes: 8, kept: true, opens: true, same: false, lost: ['7'] },
    moved: { again: -400, delay: 0, peak: -12, apart: -24, changed: -400 },
  });
  // Saved again it is the same, as it never saves what was set.
  assert.deepStrictEqual(rounded((await said('empty')).state), {
    ...{ bytes: 8, kept: false, opens: true, same: true, lost: ['7'] },
    moved: { again: -400, delay: 0, peak: -12, apart: -24, changed: -400 },
  });
  // An instrument that hears MIDI alone, and breaks when a control moves under a note.
  const midi = await said('midi');
  assert.ok(midi.sound.peak > -7 && midi.sound.broken === 0);
  assert.ok(midi.moved.broken > 0);
  assert.strictEqual((await said('refuses')).state.opens, false);
  assert.ok((await said('broken')).sound.broken > 0);
  assert.deepStrictEqual(await play('crashes'), { how: 'crashed', why: 'SIGABRT' });
  assert.deepStrictEqual(await play('hangs', new TestHost(host.program, 1500)), {
    ...{ how: 'hung', why: 'no answer in 1.5 s' },
  });
  assert.strictEqual((await play('nobody')).how, 'refused');
  assert.strictEqual(
    (await host.describe('/System/Library/CoreServices/Finder.app')).how,
    'refused',
  );
});
