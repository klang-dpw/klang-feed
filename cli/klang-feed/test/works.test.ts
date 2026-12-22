/** Level 5 on plug-ins that go wrong on purpose: each fault its own finding, and nothing said of those that are right. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { ONE } from '../../../packages/package/test/examples.ts';
import { type Played, TestHost } from '../src/host.ts';
import { works } from '../src/validate/works.ts';

const root = join(import.meta.dirname, '../../../host');
const program = join(root, 'build/klang-test-host');
/** One that loses its settings is given seconds to find them again, and a busy Mac takes several times as long. */
const host = new TestHost(program, 60_000);
/** For the one that never answers. */
const brief = new TestHost(program, 7000);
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
  const mac = await host.mac();
  // Each in a package of its own, all at once: what they take is mostly waiting.
  const each = ids.map((id) =>
    works(subject(now, [id]), was ? subject(was, [id]) : null, {
      ...{ host: id === 'hangs' ? brief : host, mac },
    }),
  );
  const looks = (await Promise.all(each)).flat();
  return looks
    .filter(({ check, saw }) => saw !== 'right' && !['id.wrong', 'works.named'].includes(check))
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
        'works.loads hangs: it hung: no answer in 7 s',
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
      'works.same-sound upset: with its controls moved, up to -24 dB of full scale away from the version before',
    ]);
  });

  test('what it is, by its IDs, its kind and its name, is held against what the package says', async () => {
    const mac = await host.mac();
    const looks = await works(subject(next, ['right', 'gone']), null, { host, mac });
    const [ids, ...more] = looks.filter(({ check }) => check === 'id.wrong');
    assert.deepStrictEqual([ids?.saw, more], ['wrong', []]);
    assert.match(ids?.expected ?? '', /org\.example\.gone/);
    assert.doesNotMatch(ids?.found ?? '', /org\.example\.gone/);
    const other = subject(next, ['right']);
    for (const each of other.manifest.contents.plugins) Object.assign(each, { kind: 'instrument' });
    const [component] = other.manifest.contents.bundles[0]?.components ?? [];
    Object.assign(component as object, { plugin: other.manifest.contents.plugins[0]?.name });
    const kind = (await works(other, null, { host, mac })).find(
      ({ check }) => check === 'works.kind',
    );
    assert.deepStrictEqual(
      [kind?.saw, kind?.found, kind?.expected],
      ['wrong', 'effect', 'instrument'],
    );
    assert.match(
      looks.find(({ check }) => check === 'works.named')?.found ?? '',
      /calls itself Example right/,
    );
  });

  test('a version before that can’t be had, or doesn’t play, is said and never taken for the same', async () => {
    const mac = await host.mac();
    const lost = { ...subject(first, ['right']), bring: () => Promise.reject(new Error('gone')) };
    const looks = await works(subject(next, ['right']), lost, { host, mac });
    const unknown = looks.filter(({ saw }) => saw === 'nothing');
    assert.strictEqual(unknown.length, 5);
    for (const { found: why } of unknown) assert.match(why ?? '', /can’t be had/);
    assert.deepStrictEqual(readdirSync(lost.work), []);
    const all = await found(next, ['crashes'], first);
    assert.strictEqual(all.filter((line) => /unknown: it doesn’t play/.test(line)).length, 5);
  });

  test('it is held to its sound with its controls moved too, and to what it never saved', async () => {
    assert.deepStrictEqual(await found(next, ['driven', 'endless', 'stateless'], first), [
      'works.same-sound driven: with its controls moved, up to 4 dB of full scale away from the version before',
      'works.sounds endless: 608 samples that are no number',
      'works.same-sound endless: as it comes, up to 400 dB of full scale away from the version before',
      'works.keeps stateless: its settings can’t be saved: It doesn’t save its settings.',
    ]);
  });

  test('one that shows old values of what it did open has kept it, as its sound tells', async () => {
    assert.deepStrictEqual(await found(next, ['stale'], first), [
      'works.recall stale: 1 of its 1 controls show old values, though its sound comes back',
    ]);
  });

  test('what nobody can hear proves nothing', async () => {
    const mac = await host.mac();
    // The same answers, but for how loud it was or how far apart.
    const saying = (by: (played: Played) => unknown): TestHost => {
      const own = host.asOn(mac);
      const play = async (...of: Parameters<TestHost['play']>) => {
        const said = structuredClone(await own.play(...of));
        if (said.how === 'answered') by(said.said);
        return said;
      };
      const other = { describe: own.describe.bind(own), after: own.after.bind(own), play };
      return { ...other, asOn: () => other } as unknown as TestHost;
    };
    const of = async (id: string, check: string, by: (played: Played) => unknown) =>
      (await works(subject(next, [id]), subject(first, [id]), { host: saying(by), mac })).find(
        (look) => look.check === check,
      );
    // It lost its controls, and only a volume that went to nothing sounds the same; or some of it is another sound.
    const told = [
      { peak: -110 },
      { apart: -30 },
      { changed: -400 },
      { apart: -30, again: -20 },
    ].map((moved) =>
      of('stale', 'works.keeps', (all) => Object.assign(all.state.moved as object, moved)),
    );
    const [, , , unsteady] = await Promise.all(told);
    for (const each of await Promise.all(told))
      assert.match(each?.found ?? '', /1 of its 1 controls don’t come back/);
    assert.match(unsteady?.found ?? '', /never sounds the same twice, so its sound can’t tell/);
    // A hiss can never differ by as much as counts.
    const hiss = await of('right', 'works.same-sound', (all) => {
      Object.assign(all.sound, { peak: -110 });
      Object.assign(all.state.moved as object, { peak: -110 });
    });
    assert.deepStrictEqual([hiss?.saw, hiss?.found], ['nothing', 'it made no sound to compare']);
  });

  test('silence is like any silence, so it is never found the same', async () => {
    assert.deepStrictEqual(await found(next, ['silent'], first), [
      'works.silent silent: as it comes, nothing comes out',
      'works.same-sound silent unknown: it made no sound to compare',
    ]);
  });

  test('one that is new is said to be, and two that are called alike are told apart', async () => {
    const mac = await host.mac();
    const both = subject(next, ['right', 'late']);
    for (const each of both.manifest.contents.bundles[0]?.components ?? [])
      Object.assign(each, { name: 'Gate' });
    const looks = await works(both, subject(first, ['right']), { host, mac });
    const [one, ...more] = looks.filter(({ check }) => check === 'works.new');
    assert.deepStrictEqual([one?.about?.split(',')[0], more], ['Gate (CLAP) org.example.late', []]);
    assert.strictEqual(looks.filter(({ check }) => check === 'works.same-sound').length, 1);
    assert.strictEqual(looks.filter(({ check }) => check === 'works.loads').length, 2);
  });
});
