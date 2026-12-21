/** Level 5 on plug-ins that go wrong on purpose: each fault its own finding, and nothing said of those that are right. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { ONE } from '../../../packages/package/test/examples.ts';
import { TestHost } from '../src/host.ts';
import { works } from '../src/validate/works.ts';

const root = join(import.meta.dirname, '../../../host');
const host = new TestHost(join(root, 'build/klang-test-host'), 4000);
const top = mkdtempSync(join(tmpdir(), 'klang-level-5-'));
after(() => rmSync(top, { recursive: true, force: true }));
let [first, next] = ['', ''];
before(() => {
  execFileSync('/usr/bin/make', ['-s', '-C', root], { stdio: 'pipe' });
  const zipOf = (bundle: string, name: string) => {
    const into = join(top, name);
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', join(root, bundle), into]);
    return into;
  };
  [first, next] = [
    zipOf('build/Fixture.clap', 'first.zip'),
    zipOf('build/next/Fixture.clap', 'next.zip'),
  ];
});

/** A package of the fixture that speaks of these of its plug-ins. */
function subject(zip: string, ids: readonly string[]) {
  const [way] = ONE.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  const components = ids.map((id) => ({ nativeId: `org.example.${id}`, name: id }));
  const manifest = {
    ...ONE,
    contents: {
      ...{ ...ONE.contents, data: [] },
      bundles: [{ ...ONE.contents.bundles[0], format: 'CLAP', name: 'Fixture.clap', components }],
    },
    install: [
      {
        ...{ ...way, data: [], gives: null },
        files: [{ ...way.files[0], archive: 'zip', for: ['arm64', 'x86_64'] }],
      },
    ],
  } as unknown as KlangPackage;
  const work = mkdtempSync(join(top, 'work-'));
  return { manifest, bring: async () => zip, work };
}
/** What is found, but for the plug-ins these tests leave out of what the package says. */
const found = async (now: string, ids: readonly string[], was?: string) => {
  const [here] = await host.runs();
  // Each in a package of its own, all at once: what they take is mostly waiting.
  const each = ids.map((id) =>
    works(subject(now, [id]), was ? subject(was, [id]) : null, {
      ...{ host, runs: here ? [here] : [] },
    }),
  );
  const looks = (await Promise.all(each)).flat();
  return looks
    .filter(({ check, saw }) => saw !== 'right' && check !== 'id.wrong')
    .map(({ check, about, saw, found: what, expected }) =>
      [
        `${check} ${about?.split(' ')[0]}${saw === 'nothing' ? ' unknown' : ''}: ${what}`,
        ...(expected ? [` (${expected})`] : []),
      ].join(''),
    );
};

describe('level 5', { concurrency: true }, () => {
  test('one that is right has nothing against it, alone or after another like it', async () => {
    assert.deepStrictEqual(await found(first, ['right', 'late']), []);
    assert.deepStrictEqual(await found(next, ['right', 'late'], first), []);
  });

  test('each fault is told by its own name, and takes nothing from the others', async () => {
    assert.deepStrictEqual(
      await found(first, [
        'crashes',
        'hangs',
        'broken',
        'midi',
        'silent',
        'refuses',
        'empty',
        'forgets',
        'nobody',
        'right',
      ]),
      [
        'works.loads crashes: it crashed: SIGABRT',
        'works.loads hangs: it hung: no answer in 4 s',
        'works.sounds broken: 608 samples that are no number',
        'works.sounds midi: 1024 samples that are no number, while its controls move',
        'works.silent silent: as it comes, nothing comes out',
        'works.keeps refuses: it refuses the settings it saved',
        'works.keeps empty: it saves nothing of what was set',
        'works.keeps forgets: 1 of its 1 controls don’t come back',
        'works.loads nobody: it can’t be loaded: It made no plug-in.',
      ],
    );
  });

  test('what a new version changed is told, each by its own name', async () => {
    const ids = ['louder', 'renamed', 'delayed', 'narrow', 'upset'];
    assert.deepStrictEqual(await found(next, ids, first), [
      'works.same-sound louder: as it comes, up to -32 dB of full scale away from the version before',
      'works.controls renamed: Gain is gone',
      'works.delay delayed: 64 samples (0 samples)',
      'works.channels narrow: 1 in, 1 out (2 in, 2 out)',
      'works.same-sound narrow unknown: it has other outputs than the version before',
      'works.keeps upset: 1 of its 1 controls don’t come back',
      'works.state upset: controls that open elsewhere: Gain',
    ]);
  });

  test('the IDs are held against what the package says, for each kind of code this Mac runs', async () => {
    const runs = await host.runs();
    const looks = await works(subject(next, ['right', 'gone']), null, { host, runs });
    const ids = looks.filter(({ check }) => check === 'id.wrong');
    assert.strictEqual(ids.length, runs.length);
    for (const { saw, expected, found: has } of ids) {
      assert.strictEqual(saw, 'wrong');
      assert.match(expected ?? '', /org\.example\.gone/);
      assert.doesNotMatch(has ?? '', /org\.example\.gone/);
    }
  });

  test('a version before that can’t be had, or doesn’t play, is said and never taken for the same', async () => {
    const [here] = await host.runs();
    const lost = { ...subject(first, ['right']), bring: () => Promise.reject(new Error('gone')) };
    const looks = await works(subject(next, ['right']), lost, { host, runs: here ? [here] : [] });
    const unknown = looks.filter(({ saw }) => saw === 'nothing');
    assert.strictEqual(unknown.length, 5);
    for (const { found: why } of unknown) assert.match(why ?? '', /can’t be had/);
    assert.deepStrictEqual(readdirSync(lost.work), []);
    const all = await found(next, ['crashes'], first);
    assert.strictEqual(all.filter((line) => /unknown: it doesn’t play/.test(line)).length, 5);
  });
});
