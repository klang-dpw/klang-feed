import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { FeedProblem } from '@klang-feed/feed';
import { bodyOf, makeKey, pemSigner, standsFor } from '@klang-feed/feed/write';
import { add } from '../src/add.ts';
import { prepare } from '../src/approve.ts';
import { decide } from '../src/decide.ts';
import { look } from '../src/look.ts';
import { nextRoot, signRoot } from '../src/roots.ts';
import { DAY, Studio } from './studio.ts';

const says = (work: Promise<unknown>) =>
  work.then(
    () => 'nothing',
    (error) => (error instanceof FeedProblem ? error.kind : String(error.message)),
  );
const ASK = { id: 'acme/gate', place: 'feed', processor: 'arm64' } as const;

describe('a studio’s feed', () => {
  test('from an empty folder to another Mac that installs from it', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    const lines = await studio.approve();
    assert.ok(lines.includes('new: acme/gate, revision 1'));
    assert.ok(lines.some((line) => line.includes('signed by: ABCDE12345')));
    assert.deepStrictEqual(await studio.publish(), {
      ...{ approval: 1, expires: '2027-07-09T08:00:00Z', offered: 1 },
    });

    const { feed } = await studio.mac();
    const into = join(studio.top, 'got');
    await feed.read(async (view) => {
      const allowed = await view.allow({ ...ASK, revision: 1 }, into);
      const [file] = allowed.files;
      await view.fetch(file?.at ?? '', join(into, 'plugin.zip'));
    });
    assert.ok(
      readFileSync(join(into, 'plugin.zip')).equals(readFileSync(studio.zip('acme/gate 1'))),
    );
  });

  test('a new revision is shown against the one before, and only what changed is signed', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    await studio.add('acme/gate', 2);
    const { root, id } = await studio.mac();
    const seen = await look({
      root,
      ...{ source: studio.place.source, folder: studio.folder },
      now: studio.at,
      whole: true,
    });
    assert.deepStrictEqual(
      [seen.id, seen.offered, seen.waiting, seen.problems],
      [id, ['acme/gate 1'], ['acme/gate 2'], []],
    );
    const lines = await studio.approve();
    assert.ok(lines.includes('changed: acme/gate, revision 1 → 2'));
    assert.ok(lines.includes('  ! version: 1.1.0') && lines.includes('        now: 1.2.0'));
    assert.ok(!lines.some((line) => line.includes('licence')));
    await studio.publish();
    assert.strictEqual((await studio.publish()).offered, 1);
  });

  test('says before the six months, and the week, are over', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const { root } = await studio.mac();
    const at = async (days: number) =>
      (
        await look({
          root,
          source: studio.place.source,
          folder: null,
          now: studio.at + days * DAY,
          whole: false,
        })
      ).problems;
    assert.deepStrictEqual(await at(3), []);
    assert.match((await at(5)).join(), /timestamp ends/);
    studio.at += 160 * DAY;
    await studio.publish();
    assert.match((await at(0)).join(), /targets ends/);
  });
});

describe('what a folder may not do', () => {
  test('change what was approved, or go back', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 2);
    await studio.approve();
    const path = join(studio.folder.folderOf('acme/gate', 2), 'manifest.json');
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, text.replace('two thresholds', 'three thresholds'));
    assert.match(await says(studio.approve()), /changed since it was approved: give it revision 3/);
    // Nor is it published so: what was signed is what lies there.
    assert.match(await says(studio.publish()), /not what this folder gives|changed since/);
    writeFileSync(path, text);
    assert.strictEqual((await studio.publish()).offered, 1);
    assert.match(await says(studio.add('acme/gate', 1)), /give this one 3/);
    rmSync(studio.folder.folderOf('acme/gate', 2), { recursive: true });
    await studio.add('acme/gate', 1);
    assert.match(await says(studio.approve()), /1 is not above 2, which was approved/);
  });

  test('serve what its package lets nobody pass on, or keep half a package', async () => {
    using studio = new Studio();
    await studio.begin();
    const zip = studio.zip('another');
    const of = await studio.package('acme/gate', 1, 'one');
    assert.match(await says(add(studio.folder, of, { files: [zip] })), /not a file of acme\/gate/);
    assert.deepStrictEqual(await studio.folder.revisions(), []);
    const broken = join(studio.top, 'broken.klang-package');
    writeFileSync(broken, readFileSync(of).subarray(0, -1));
    assert.notStrictEqual(await says(add(studio.folder, broken)), 'nothing');
    assert.deepStrictEqual(await studio.folder.revisions(), []);
  });

  test('a decision that is misspelled is said, and not passed over', async () => {
    using studio = new Studio();
    await studio.begin();
    const path = join(studio.folder.path, 'feed/decisions.json');
    writeFileSync(path, readFileSync(path, 'utf8').replace('"withdrawn"', '"withdrwan"'));
    assert.match(await says(studio.folder.decisions()), /decisions\.json/);
  });
});

describe('taking away', () => {
  test('a pause at once, and gone with a resume', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    const { feed } = await studio.mac();
    const install = () =>
      says(feed.read((view) => view.allow({ ...ASK, revision: 1 }, join(studio.top, 'got'))));
    await studio.publish();
    assert.strictEqual(await install(), 'nothing');
    await decide(studio.folder, 'pause', ['acme/gate', '1'], { from: 'feed', why: 'It crashes' });
    await studio.publish();
    assert.strictEqual(await install(), 'paused');
    await decide(studio.folder, 'resume', ['acme/gate', '1'], {});
    await studio.publish();
    assert.strictEqual(await install(), 'nothing');
    assert.match(
      await says(decide(studio.folder, 'pause', ['acme/gate', '9'], { why: 'x' })),
      /Name a package/,
    );
    assert.match(await says(decide(studio.folder, 'withdraw', ['acme/gate', '1'], {})), /Say why/);
  });

  test('a withdrawal by status, then for ever, and the one before is offered again', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/gate', 2);
    await studio.approve();
    await studio.publish();
    const { feed } = await studio.mac();
    const offered = () =>
      feed.read(async (view) => (await view.offered()).map(({ manifest }) => manifest.revision));
    assert.deepStrictEqual(await offered(), [2]);
    await decide(studio.folder, 'withdraw', ['acme/gate', '2'], { why: 'Harm' });
    await studio.publish();
    assert.deepStrictEqual(await offered(), []);
    const lines = await studio.approve();
    assert.ok(lines.includes('changed: acme/gate, revision 2 → 1'));
    await studio.publish();
    assert.deepStrictEqual(await offered(), [1]);
    // Kept for ever, whoever edits the file.
    await studio.folder.decide((was) => ({ ...was, withdrawn: [] }));
    assert.match(await says(studio.approve()), /withdrawn for ever/);
  });
});

describe('an approval', () => {
  test('is made again from the commit it names, whatever lies in the folder since', async () => {
    using studio = new Studio();
    await studio.begin('https://example.org/acme/feed');
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', studio.folder.path, ...args], { encoding: 'utf8' }).trim();
    const commit = () => {
      git('add', '-A');
      git('-c', 'user.name=Acme', '-c', 'user.email=acme@example.org', 'commit', '-qm', 'Next');
      return git('rev-parse', 'HEAD');
    };
    git('init', '-q');
    await studio.add('acme/gate', 1);
    const source = { repository: 'https://example.org/acme/feed', commit: commit() };
    await studio.approve(source);
    await studio.add('acme/echo', 1);
    commit();
    assert.strictEqual((await studio.publish()).offered, 1);
    assert.strictEqual(git('worktree', 'list').split('\n').length, 1);
    // Signed with the same key, and not what the commit gives.
    await studio.approve(source);
    rmSync(studio.out, { recursive: true });
    assert.match(await says(studio.publish()), /Approval 2 is not what commit/);
  });

  test('made twice says the same, to the digest', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.add('acme/echo', 1);
    const digests = async () => {
      const { composed } = await prepare(studio.folder, { at: studio.at, source: null });
      return [...composed.roles].map(([role, of]) => [role, standsFor(of)]);
    };
    assert.deepStrictEqual(await digests(), await digests());
  });
});

describe('the root', () => {
  test('a new online key counts with a new approval, and a Mac follows', async () => {
    using studio = new Studio();
    await studio.begin();
    await studio.add('acme/gate', 1);
    await studio.approve();
    await studio.publish();
    const { feed } = await studio.mac();
    const offered = () => feed.read(async (view) => (await view.offered()).length);
    assert.strictEqual(await offered(), 1);
    studio.keys.online = pemSigner(makeKey('ed25519'));
    const online = studio.keys.online.public;
    const signer = studio.keys.root;
    assert.deepStrictEqual(await nextRoot(studio.folder, { online, signer, at: studio.at }), {
      ...{ number: 2, done: true },
    });
    await studio.approve();
    await studio.publish();
    assert.strictEqual(await offered(), 1);
  });

  test('one that takes two waits for the second', async () => {
    using studio = new Studio();
    await studio.begin();
    const [first, second] = [studio.keys.root, pemSigner(makeKey('p256'))];
    const root = { keys: [first.public, second.public], threshold: 2 };
    const next = await nextRoot(studio.folder, { root, signer: first, at: studio.at });
    assert.deepStrictEqual(next, { number: 2, done: false });
    assert.strictEqual((await studio.folder.roots()).length, 1);
    assert.deepStrictEqual(await signRoot(studio.folder, second), { number: 2, done: true });
    assert.strictEqual(bodyOf((await studio.folder.roots())[1] as Uint8Array).version, 2);
    assert.match(await says(signRoot(studio.folder, second)), /No root waits/);
  });
});

test('the command makes a feed, keeps its keys from others, and says what is wrong in a line', async () => {
  using studio = new Studio();
  const run = async (...args: string[]) => {
    const main = join(import.meta.dirname, '../src/main.ts');
    const env = { ...process.env, KLANG_FEED_KEYS: join(studio.top, 'keys') };
    const all = ['--conditions=source', main, '--feed', studio.folder.path, ...args];
    return promisify(execFile)(process.execPath, all, { env }).then(
      ({ stdout }) => ({ code: 0, said: stdout }),
      (error) => ({ code: error.code as number, said: `${error.stdout}${error.stderr}` }),
    );
  };
  assert.match((await run('check')).said, /is no feed’s folder/);
  assert.strictEqual(
    (await run('init', '--name', 'Acme', '--no-passphrase', '--bins', '2')).code,
    0,
  );
  const [feed = ''] = readdirSync(join(studio.top, 'keys'));
  for (const role of ['root', 'approval', 'online'])
    assert.strictEqual(statSync(join(studio.top, 'keys', feed, `${role}.pem`)).mode & 0o777, 0o600);
  assert.match((await run('init', '--name', 'Acme', '--no-passphrase')).said, /already/);
  await run('add', await studio.package('acme/gate', 1, 'one'));
  assert.strictEqual((await run('check')).code, 0);
  assert.match((await run('publish', '--to', studio.out)).said, /Nobody has approved/);
  // Nobody is there to say yes.
  assert.match((await run('approve', '--unchecked')).said, /Nobody is there to answer/);
  assert.match((await run('approve', '--unchecked', '--yes')).said, /Approval 1 is signed/);
  assert.match((await run('publish', '--to', studio.out)).said, /with 1 packages/);
  const status = await run('status', '--at', studio.out);
  assert.deepStrictEqual(
    [status.code, status.said],
    [0, 'Acme, approval 1: 1 packages\n  acme/gate 1\n'],
  );
  assert.ok(!existsSync(join(studio.folder.path, 'keys')));
});
