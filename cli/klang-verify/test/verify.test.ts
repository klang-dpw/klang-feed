import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bundleDigest, type Receipt } from '@klang-feed/verify';
import { digestOf } from '../../../packages/package/test/examples.ts';
import { decide } from '../../klang-feed/src/decide.ts';
import { BUNDLE, Studio } from '../../klang-feed/test/studio.ts';
import { feedAt, receiptsIn, unnamedIn, verify } from '../src/verify.ts';

test('a Mac is checked against the disk, the feed and the maker’s own files', async () => {
  using studio = new Studio();
  await studio.begin();
  await studio.add('acme/gate', 1);
  await studio.approve();
  await studio.publish();
  const { id, root } = await feedAt(studio.place.source);
  const library = join(studio.top, 'Library');
  const plugins = join(library, 'Audio/Plug-Ins');
  const at = join(plugins, 'VST3', BUNDLE);
  const place = (code: string) => {
    rmSync(at, { recursive: true, force: true });
    mkdirSync(join(plugins, 'VST3'), { recursive: true });
    execFileSync('/usr/bin/ditto', ['-x', '-k', studio.zip(code), join(plugins, 'VST3')]);
  };
  place('acme/gate 1');
  const digest = await studio.folder.revisions().then(async ([of]) => {
    const { make } = await import('../../klang-feed/src/made.ts');
    return of ? (await make(studio.folder, of)).digest : '';
  });
  const receipt: Receipt = {
    format: 'klang-receipt/4',
    from: { feed: id, id: 'acme/gate', revision: 1, digest, signedBy: null },
    ...{
      name: 'Example Gate',
      maker: 'Example Audio',
      version: '1.1.0',
      components: [],
      plugins: {},
    },
    of: [digestOf(readFileSync(studio.zip('acme/gate 1')))],
    named: [digest, digestOf(readFileSync(studio.zip('acme/gate 1')))],
    ...{ signing: [], installedAt: '2027-01-10T08:00:00Z' },
    items: [{ root: 'plugins', place: `VST3/${BUNDLE}`, sha256: await bundleDigest(at) }],
  };
  const check = async (
    of = receipt,
    feeds = new Map([[id, { root, source: studio.place.source }]]),
    made = true,
  ) => {
    const [verdict] = await verify({
      ...{ receipts: [of], places: { plugins, library }, feeds, made },
      clock: () => studio.at,
    });
    if (!verdict) throw new Error('nothing');
    return verdict;
  };
  assert.deepStrictEqual(await check(), {
    ...{ name: 'Example Gate', version: '1.1.0', from: 'acme/gate 1' },
    ...{ wrong: [], unchecked: [], paused: [], inFeed: 'offered' },
  });

  // What wasn't looked at is said.
  assert.match((await check(receipt, undefined, false)).unchecked.join(), /weren’t opened/);
  // A receipt is anybody's file: one that names nothing, or another plugin, is wrong.
  const empty = await check({ ...receipt, items: [] });
  assert.deepStrictEqual(empty.wrong, [
    'Its receipt names nothing that was placed.',
    `VST3/${BUNDLE} lies there, and its receipt doesn’t name it.`,
  ]);
  const renamed = await check({ ...receipt, name: 'Something else', version: '99' });
  assert.strictEqual(renamed.wrong.length, 2);
  assert.deepStrictEqual([renamed.name, renamed.version], ['Example Gate', '1.1.0']);
  assert.deepStrictEqual((await unnamedIn({ plugins, library }, [receipt])).unnamed, []);
  assert.deepStrictEqual((await unnamedIn({ plugins, library }, [])).unnamed, [`VST3/${BUNDLE}`]);

  // Changed after it was placed.
  writeFileSync(join(at, 'Contents/MacOS/gate'), 'other');
  assert.deepStrictEqual((await check()).wrong, [
    `VST3/${BUNDLE} is not what was placed.`,
    `VST3/${BUNDLE} is not as its maker made it: Contents/MacOS/gate.`,
  ]);
  // An installer that lied: the receipt agrees with the disk, and neither with the maker's file.
  const lie = { ...receipt, items: [{ ...receipt.items[0], sha256: await bundleDigest(at) }] };
  assert.deepStrictEqual((await check(lie as Receipt)).wrong, [
    `VST3/${BUNDLE} is not as its maker made it: Contents/MacOS/gate.`,
  ]);
  rmSync(at, { recursive: true });
  assert.deepStrictEqual((await check()).wrong, [`VST3/${BUNDLE} is gone.`]);
  place('acme/gate 1');
  const other = { ...receipt, from: { ...receipt.from, digest: 'a'.repeat(64) } };
  assert.deepStrictEqual((await check(other)).wrong, [
    'Its feed offers another acme/gate 1 than the one that was placed, or no longer this one.',
  ]);
  assert.match((await check(receipt, new Map())).unchecked.join(), /isn’t one you named/);

  // The maker's own file, and a receipt that says otherwise: which of the two is wrong is said.
  place('acme/gate 1');
  const [item] = receipt.items;
  assert.match(
    (
      await check({ ...receipt, items: [{ ...item, sha256: 'b'.repeat(64) } as never] })
    ).wrong.join(),
    /is as its maker made it, and its receipt says that something else/,
  );
  // Hidden from a glance, and not from a music program.
  const hidden = join(plugins, 'VST3/Vendor');
  mkdirSync(join(hidden, 'Hidden.VST3/Contents'), { recursive: true });
  symlinkSync(plugins, join(hidden, 'round'));
  // A link to one that a receipt names is no other plug-in.
  symlinkSync(join(plugins, 'VST3'), join(hidden, 'again'));
  assert.deepStrictEqual((await unnamedIn({ plugins, library }, [receipt])).unnamed, [
    'VST3/Vendor/Hidden.VST3',
  ]);
  rmSync(hidden, { recursive: true });
  // Whoever has it hears that somebody looks into it, and why.
  await decide(studio.folder, 'pause', ['acme/gate', '1'], { why: 'It crashes' });
  await studio.publish();
  const paused = await check();
  assert.deepStrictEqual([paused.wrong, paused.unchecked], [[], []]);
  assert.deepStrictEqual(paused.paused, ['Its feed has paused it for now, and says: It crashes']);
  // One file of it is enough: by what the receipt keeps, as once the feed has another revision there; and by the
  // package's own word, where the receipt keeps nothing.
  const [file = ''] = receipt.of;
  const harm = { id: 'acme/gate', revision: 1, say: 'Harm', at: '2027-01-10T08:00:00Z' };
  await studio.folder.decide((was) => ({
    ...was,
    withdrawn: [{ ...harm, sha256: file }],
  }));
  await studio.publish();
  const unlike = { ...receipt.from, revision: 2, digest: 'a'.repeat(64) };
  for (const kept of [
    { ...receipt, from: unlike, of: [], named: [file] },
    { ...receipt, of: [], named: [] },
  ])
    assert.match((await check(kept)).wrong.join(), /withdrawn.*Its feed says: Harm/);
  await decide(studio.folder, 'withdraw', ['acme/gate', '1'], { why: 'Harm' });
  await studio.publish();
  assert.match((await check()).wrong.join(), /withdrawn.*Its feed says: Harm/);
  // Whoever has the web server can take the word away, and not without a trace.
  rmSync(join(studio.out, 'targets/status'), { recursive: true });
  assert.match((await check()).unchecked.join(), /withdrawn since can’t be said/);

  // By the program: 0 all was looked at and is right, 1 something is wrong, 2 something couldn't be looked at.
  const receipts = join(studio.top, 'receipts');
  mkdirSync(receipts);
  const main = join(import.meta.dirname, '../src/main.ts');
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--conditions=source', main, '--receipts', receipts, '--feed', studio.out, ...args],
      { encoding: 'utf8' },
    );
  assert.strictEqual(run().status, 2);
  writeFileSync(join(receipts, 'a.json'), JSON.stringify(receipt));
  writeFileSync(
    join(receipts, 'b.json'),
    JSON.stringify({ ...receipt, format: 'klang-receipt/3' }),
  );
  // Nothing waits for what never ends.
  execFileSync('/usr/bin/mkfifo', [join(receipts, 'c.json')]);
  const read = await receiptsIn(receipts);
  rmSync(join(receipts, 'c.json'));
  assert.deepStrictEqual(
    read.map((each) => [each.file, each.receipt !== null]),
    [
      ['a.json', true],
      ['b.json', false],
      ['c.json', false],
    ],
  );
  const said = run('--library', library, '--quick');
  assert.strictEqual(said.status, 1);
  assert.match(said.stdout, /✗ b\.json is no receipt/);
});
