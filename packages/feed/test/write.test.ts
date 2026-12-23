import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { bodyDigest } from '../src/form.ts';
import { type Ask, FeedProblem, folderTrust, openFeed } from '../src/index.ts';
import {
  areRoots,
  type Body,
  bodyOf,
  composeApproval,
  composeRoot,
  folderStore,
  lockKey,
  makeKey,
  memoryTrust,
  pemSigner,
  programSigner,
  publicKeyOf,
  publish,
  signed,
  signMore,
  storedAt,
} from '../src/write/index.ts';
import { DAY, type Feed, made, outWith, START } from './making.ts';

const reader = (feed: Feed, trust = memoryTrust()) =>
  openFeed({
    ...{ root: feed.roots[0] as Uint8Array, source: feed.source, trust, clock: () => feed.at },
    ...{ floor: null, built: null },
  });
const GATE: Ask = {
  ...{ id: 'acme/gate', revision: 1, installed: null },
  place: 'maker',
  processor: 'arm64',
  by: 'person',
};
const offered = (of: ReturnType<typeof reader>) =>
  of.read(async (view) =>
    (await view.offered()).map(({ manifest }) => `${manifest.id} ${manifest.revision}`),
  );
const refused = async (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'nothing',
    (error) => (error instanceof FeedProblem ? error.kind : String(error.message)),
  );

describe('a feed', () => {
  test('is written, read, changed and read again', async () => {
    using feed = await outWith(await made('acme/gate'), await made('acme/echo'));
    const mac = reader(feed);
    assert.deepStrictEqual(await offered(mac), ['acme/echo 1', 'acme/gate 1']);
    assert.strictEqual(await mac.read(async (view) => view.name), 'Studio');

    feed.at += DAY;
    feed.files.push(await made('acme/gate', 2));
    const signedAgain = await feed.approve();
    // The bin that holds it, and the approval: nobody signs what didn't change.
    assert.strictEqual(signedAgain.length, 2);
    await feed.publish();
    assert.deepStrictEqual(await offered(mac), ['acme/echo 1', 'acme/gate 2']);
  });

  test('that says nothing new is asked for its timestamp alone, and then only for what changed', async () => {
    using feed = await outWith(await made('acme/gate'));
    const asked: string[] = [];
    const { source } = feed;
    const mac = openFeed({
      ...{ root: feed.roots[0] as Uint8Array, trust: memoryTrust(), clock: () => feed.at },
      ...{ floor: null, built: null },
      source: {
        ...source,
        get: (path, o) => {
          asked.push(path.replace(/[0-9a-f]{64}/, '#'));
          return source.get(path, o);
        },
      },
    });
    await offered(mac);
    assert.ok(asked.includes('targets/catalog/#.1.json'));
    asked.length = 0;
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);
    assert.deepStrictEqual(asked, ['metadata/2.root.json', 'metadata/timestamp.json']);

    feed.at += DAY;
    feed.files.push(await made('acme/gate', 2));
    await feed.approve();
    await feed.publish();
    asked.length = 0;
    assert.deepStrictEqual(await offered(mac), ['acme/gate 2']);
    assert.ok(asked.includes('targets/catalog/#.1.json'));
  });

  describe('with many plugins', () => {
    /** Six plugins, in more than two of the eight bins, read by a Mac that sees how its files are asked for. */
    const many = async (
      get: (path: string, ask: () => Promise<Got>, signal: AbortSignal) => Promise<Got>,
    ) => {
      const ids = ['echo', 'gate', 'hall', 'lift', 'tape', 'wide'].map((name) => `acme/${name}`);
      const feed = await outWith(...(await Promise.all(ids.map((id) => made(id)))));
      const { source } = feed;
      /** One that never read it. */
      const mac = () =>
        openFeed({
          ...{ root: feed.roots[0] as Uint8Array, trust: memoryTrust(), clock: () => feed.at },
          ...{ floor: null, built: null },
          source: { ...source, get: (path, o) => get(path, () => source.get(path, o), o.signal) },
        });
      return { feed, mac, all: ids.map((id) => `${id} 1`) };
    };
    type Got = Awaited<ReturnType<Feed['source']['get']>>;
    const isBin = (path: string) => /\.bin-\d\.json$/.test(path);

    test('has its bins brought side by side, each once', async () => {
      const asked: string[] = [];
      let [now, most] = [0, 0];
      const of = await many(async (path, ask) => {
        if (!isBin(path)) return ask();
        asked.push(path);
        most = Math.max(most, ++now);
        await sleep(20);
        now -= 1;
        return ask();
      });
      using _ = of.feed;
      const mac = of.mac();
      assert.deepStrictEqual(await offered(mac), of.all);
      assert.ok(asked.length > 2, `${asked.length} bins`);
      assert.strictEqual(most, asked.length);
      assert.strictEqual(new Set(asked).size, asked.length);
      // What is held is not brought again.
      asked.length = 0;
      assert.deepStrictEqual(await offered(mac), of.all);
      assert.deepStrictEqual(asked, []);
    });

    test('is had in five rounds', async () => {
      let rounds = 0;
      const of = await many(async (_, ask) => {
        const mine = rounds + 1;
        await sleep(20);
        const got = await ask();
        rounds = Math.max(rounds, mine);
        return got;
      });
      using _ = of.feed;
      assert.deepStrictEqual(await offered(of.mac()), of.all);
      // The next root and the timestamp; the snapshot; the roles; the documents; the bins.
      assert.strictEqual(rounds, 5);
    });

    test('believes none of them for having come early', async () => {
      const bins = new Set<string>();
      let wrong = '';
      const of = await many(async (path, ask) => {
        if (isBin(path)) bins.add(path);
        const got = await ask();
        if (path !== wrong || typeof got === 'string') return got;
        const said = JSON.parse(new TextDecoder().decode(got.bytes));
        said.signed.expires = '2027-06-01T00:00:00Z';
        return { ...got, bytes: new TextEncoder().encode(JSON.stringify(said)) };
      });
      using _ = of.feed;
      await offered(of.mac());
      for (const path of bins) {
        wrong = path;
        assert.strictEqual(await refused(offered(of.mac())), 'bins');
      }
    });

    test('leaves nothing on its way when the read ends', async () => {
      const signals: AbortSignal[] = [];
      let first = true;
      const of = await many(async (path, ask, signal) => {
        if (!isBin(path)) return ask();
        signals.push(signal);
        if (first) {
          first = false;
          throw new Error('the web went away');
        }
        // Never answers by itself.
        return new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
      });
      using _ = of.feed;
      assert.strictEqual(await refused(offered(of.mac())), 'the web went away');
      assert.ok(signals.length > 1 && signals.every(({ aborted }) => aborted));
    });
  });

  test('is read again by what began while it was read, and not before', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed);
    const ended = Promise.withResolvers<void>();
    const later = await mac.read(async () => {
      await assert.rejects(offered(mac), /is being read/);
      return { again: ended.promise.then(() => offered(mac)) };
    });
    ended.resolve();
    assert.deepStrictEqual(await later.again, ['acme/gate 1']);
  });

  test('is renewed daily with the online key alone', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed);
    for (let day = 0; day < 30; day += 1) {
      feed.at += DAY;
      await feed.publish();
    }
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);
    feed.at += 8 * DAY;
    assert.strictEqual(await refused(offered(mac)), 'expired');
  });

  test('takes away by status at once, and by the next approval for good', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate, await made('acme/echo'));
    const mac = reader(feed);
    const said = { sha256: gate.file.sha256, reason: 'Harmful', since: '2027-01-10T08:00:00Z' };
    await feed.publish({ withdrawn: [said] });
    assert.deepStrictEqual(await offered(mac), ['acme/echo 1']);

    feed.at += DAY;
    await feed.approve();
    // An approval that was made before anybody knew of it goes out, and so does the withdrawal.
    assert.deepStrictEqual((await feed.publish()).kept, [said]);
    assert.deepStrictEqual(await offered(reader(feed)), ['acme/echo 1']);
    const at = '2027-01-11T08:00:00Z';
    await feed.approve(
      feed.policy({
        withdrawn: [{ sha256: gate.file.sha256, id: 'acme/gate', revision: 1, say: 'Harmful', at }],
      }),
    );
    // Offered and withdrawn at once: the writer is wrong, and nothing goes out.
    assert.match(await refused(feed.publish()), /leave out acme\/gate 1/);
    feed.files = feed.files.filter((each) => each !== gate);
    await feed.approve(
      feed.policy({
        withdrawn: [{ sha256: gate.file.sha256, id: 'acme/gate', revision: 1, say: 'Harmful', at }],
      }),
    );
    await feed.publish();
    assert.deepStrictEqual(await offered(mac), ['acme/echo 1']);
  });

  test('a package names every digest that takes it away, and is shown when a file of it was', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const mac = reader(feed);
    const file =
      gate.manifest.install.flatMap((way) => ('files' in way ? way.files : []))[0]?.sha256 ?? '';
    const named = () => mac.read(async (view) => (await view.offered())[0]?.named);
    assert.deepStrictEqual(await named(), [gate.digest, gate.file.sha256, file]);
    const since = '2027-01-10T08:00:00Z';
    await feed.publish({ withdrawn: [{ sha256: file, reason: 'Harmful', since }] });
    assert.deepStrictEqual(await named(), [gate.digest, gate.file.sha256, file]);
    assert.ok(await mac.read((view) => view.isWithdrawn([file])));
  });

  test('a withdrawal is remembered by whoever heard it, whatever the online key says after', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const trust = memoryTrust();
    const mac = reader(feed, trust);
    await offered(mac);
    const withdrawn = [{ sha256: gate.digest, reason: 'Harmful', since: '2027-01-10T08:00:00Z' }];
    await feed.publish({ withdrawn });
    // Known on the disk before the work begins, which can take an hour and be stopped.
    await mac.read(async (view) => {
      const kept = await trust.load(mac.id);
      assert.deepStrictEqual(kept?.remembered.withdrawn, [gate.digest]);
      assert.deepStrictEqual(await view.offered(), []);
    });
    // A thief of the online key says no word of it.
    rmSync(join(feed.folder, 'metadata'), { recursive: true });
    feed.at += DAY;
    await feed.publish();
    assert.deepStrictEqual(await offered(reader(feed)), ['acme/gate 1']);
    assert.deepStrictEqual(await offered(mac), []);
  });

  test('a view is good while its feed is held, one at a time', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed, folderTrust(join(feed.folder, 'trust')));
    const view = await mac.read(async (open) => open);
    await assert.rejects(view.offered(), /closed/);
    await mac.read(async () => assert.rejects(offered(mac), /is being read/));
    let open = 0;
    const alone = () =>
      mac.read(async () => {
        open += 1;
        assert.strictEqual(open, 1);
        await sleep(20);
        open -= 1;
      });
    await Promise.all([alone(), alone(), alone()]);
  });

  test('gives a package only to who asked whether it may be installed, and in time', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const mac = reader(feed);
    const work = join(feed.folder, 'work');
    await mac.read(async (view) => {
      const into = join(feed.folder, 'got');
      await assert.rejects(view.fetch(gate.file.path, into), /nobody asked/);
      await view.allow(GATE, work);
      await view.fetch(gate.file.path, into);
      assert.ok(readFileSync(into).equals(gate.bytes));
      // An act that comes a week after its refresh.
      feed.at += 8 * DAY;
      assert.strictEqual(await refused(view.allow(GATE, work)), 'expired');
      feed.at -= 8 * DAY;
    });
  });

  test('of another approval with the same number is not published', async () => {
    using feed = await outWith(await made('acme/gate'));
    const before = new Map(feed.roles);
    await feed.approve();
    await feed.publish();
    // Another copy of the folder, which never saw that one.
    for (const [name, bytes] of before) feed.roles.set(name, bytes);
    feed.approvals.pop();
    feed.files.push(await made('acme/echo'));
    await feed.approve();
    assert.strictEqual(feed.version('targets'), 2);
    assert.match(
      await refused(feed.publish()),
      /Approval 2 is published, and this folder hasn’t it/,
    );
  });

  test('a withdrawal that was wrong ends when the person approving says so', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const withdrawn = [{ sha256: gate.digest, reason: 'A mistake', since: '2027-01-10T08:00:00Z' }];
    await feed.publish({ withdrawn });
    await feed.approve(feed.policy(), [gate.digest]);
    await feed.publish();
    assert.deepStrictEqual(await offered(reader(feed)), ['acme/gate 1']);
  });

  test('one approval older than what is out is not published', async () => {
    using feed = await outWith(await made('acme/gate'));
    const old = new Map(feed.roles);
    await feed.approve();
    await feed.publish();
    for (const [name, bytes] of old) feed.roles.set(name, bytes);
    assert.match(await refused(feed.publish()), /Approval 2 is published already/);
  });

  test('goes on from what its own keys signed, and from nothing else that lies there', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed);
    await offered(mac);
    const path = join(feed.folder, 'metadata/timestamp.json');
    const right = readFileSync(path, 'utf8');
    // Whoever has the web server alone: the next version would be more than a number can count.
    const forged = JSON.parse(right);
    forged.signed.version = Number.MAX_SAFE_INTEGER - 1;
    writeFileSync(path, JSON.stringify(forged));
    feed.at += DAY;
    assert.match(await refused(feed.publish()), /not signed by the feed’s keys/);
    await feed.publish({}, { anew: true });
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);
  });

  test('goes on for the Macs that know it from an empty place, as on another host', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed);
    for (let day = 0; day < 3; day += 1) {
      feed.at += DAY;
      await feed.publish();
    }
    await offered(mac);
    rmSync(feed.folder, { recursive: true });
    feed.at += DAY;
    await feed.publish();
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);
  });

  test('is never published over another feed', async () => {
    using feed = await outWith(await made('acme/gate'));
    using other = await outWith(await made('acme/echo'));
    await other.approve();
    const { store, source } = feed;
    const over = publish({
      ...{ feed: other.approved, store, source, online: other.onlineKey, at: other.at },
      ...{ status: { paused: [], withdrawn: [], unfit: [] }, anew: true },
    });
    assert.match(await refused(over), /Another feed is published there/);
  });

  test('an old copy of its folder brings nothing back', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const withdrawn = [{ sha256: gate.digest, reason: 'Harmful', since: '2027-01-10T08:00:00Z' }];
    // While the approval is the same, by the status that is out.
    await feed.publish({ withdrawn });
    feed.at += DAY;
    await feed.publish();
    assert.deepStrictEqual(await offered(reader(feed)), []);
    // From then on it hasn't the approval that is out, however many of its own it makes.
    const [roles, documents, approvals] = [new Map(feed.roles), feed.documents, feed.approvals];
    const policy = feed.policy({
      withdrawn: [
        {
          sha256: gate.digest,
          id: 'acme/gate',
          revision: 1,
          say: 'Harm',
          at: withdrawn[0]?.since ?? '',
        },
      ],
    });
    feed.files = [];
    await feed.approve({ ...policy, packages: {} });
    await feed.publish();
    feed.roles.clear();
    for (const [role, bytes] of roles) feed.roles.set(role, bytes);
    Object.assign(feed, { documents, approvals: approvals.slice(0, 1), files: [gate] });
    for (let more = 0; more < 2; more += 1) {
      feed.at += DAY;
      await feed.approve();
      assert.match(
        await refused(feed.publish()),
        /Approval 2 is published, and this folder hasn’t it/,
      );
      assert.match(await refused(feed.publish({}, { anew: true })), /hasn’t it/);
    }
  });

  test('whoever has the place it lies in stops nothing, whatever they put there', async () => {
    using feed = await outWith(await made('acme/gate'));
    const path = join(feed.folder, 'metadata/timestamp.json');
    const elsewhere = join(feed.folder, 'elsewhere');
    writeFileSync(elsewhere, readFileSync(path));
    const signatures = (all: unknown) => () =>
      writeFileSync(
        path,
        JSON.stringify({ ...JSON.parse(readFileSync(elsewhere, 'utf8')), signatures: all }),
      );
    for (const lie of [
      () => writeFileSync(path, 'garbage'),
      () => writeFileSync(path, Buffer.alloc(20 * 1024)),
      () => writeFileSync(path, 'null'),
      () => writeFileSync(path, '{}'),
      signatures(undefined),
      signatures([null, 7, {}]),
      () => mkdirSync(join(path, 'folder'), { recursive: true }),
      () => symlinkSync(elsewhere, path),
      () => writeFileSync(join(feed.folder, 'metadata/1.root.json'), 'garbage'),
    ]) {
      rmSync(path, { recursive: true, force: true });
      lie();
      assert.match(await refused(feed.publish()), /not this feed as it was published/, String(lie));
      await feed.publish({}, { anew: true });
      assert.deepStrictEqual(await offered(reader(feed)), ['acme/gate 1']);
    }
  });

  test('a root that a Mac would stumble over is found and taken away', async () => {
    using feed = await outWith(await made('acme/gate'));
    const at = (number: number) => join(feed.folder, `metadata/${number}.root.json`);
    writeFileSync(at(2), 'garbage');
    writeFileSync(at(7), readFileSync(at(1)));
    assert.match(await refused(feed.publish()), /no root of this feed: .*2\.root\.json/);
    await feed.publish({}, { anew: true });
    assert.ok(!existsSync(at(2)) && !existsSync(at(7)));
    assert.deepStrictEqual(await offered(reader(feed)), ['acme/gate 1']);
    // One that its keys signed is a newer copy's.
    await feed.root();
    writeFileSync(at(2), feed.roots.pop() as Uint8Array);
    for (const anew of [false, true])
      assert.match(
        await refused(feed.publish({}, { anew })),
        /Root 2 is published, and this folder/,
      );
  });

  test('an old copy repairs nothing, and goes on from no old timestamp', async () => {
    using feed = await outWith(await made('acme/gate'));
    const path = join(feed.folder, 'metadata/timestamp.json');
    const [old, roles, documents] = [readFileSync(path), new Map(feed.roles), feed.documents];
    await feed.approve();
    await feed.publish();
    feed.roles.clear();
    for (const [role, bytes] of roles) feed.roles.set(role, bytes);
    Object.assign(feed, { documents, approvals: feed.approvals.slice(0, 1) });
    for (const lies of ['garbage', old]) {
      writeFileSync(path, lies);
      for (const anew of [false, true])
        assert.match(
          await refused(feed.publish({}, { anew })),
          /Approval 2 is published, and this/,
        );
    }
  });

  test('a stolen online key ends nothing once it was replaced', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const thief = feed.onlineKey;
    const mac = reader(feed);
    /** What the thief puts out for the approval they find there, or one from before. */
    const lie = async (version: number) => {
      const get = (name: string) => readFileSync(join(feed.folder, 'metadata', name));
      const of = (file: Uint8Array) =>
        bodyOf(file) as Body & { meta: Record<string, { version: number }> };
      const write = async (name: string, body: Body) =>
        writeFileSync(join(feed.folder, 'metadata', name), await signed(body, [thief]));
      const timestamp = of(get('timestamp.json'));
      const last = of(get(`${timestamp.meta['snapshot.json']?.version}.snapshot.json`));
      const status = bodyOf(get(`${last.meta['status.json']?.version}.status.json`));
      await write(`${version}.status.json`, { ...status, version });
      await write(`${version}.snapshot.json`, {
        ...last,
        ...{ version, meta: { ...last.meta, 'status.json': { version } } },
      } as Body);
      await write('timestamp.json', {
        ...timestamp,
        ...{ version, meta: { 'snapshot.json': { version } } },
      } as Body);
    };
    await lie(Number.MAX_SAFE_INTEGER);
    await offered(mac);
    feed.at += DAY;
    assert.match(await refused(feed.publish()), /somebody else has the online key/);
    feed.onlineKey = pemSigner(makeKey('ed25519'));
    await feed.root();
    await feed.approve();
    await feed.publish();
    for (const each of [mac, reader(feed)])
      assert.deepStrictEqual(await offered(each), ['acme/gate 1']);
    // They have the place as well, and the key that no longer counts.
    await lie(Number.MAX_SAFE_INTEGER - 1);
    feed.at += DAY;
    assert.match(await refused(feed.publish()), /an online key that was replaced/);
    await feed.publish({}, { anew: true });
    assert.deepStrictEqual(await offered(reader(feed)), ['acme/gate 1']);
  });

  test('a file that was damaged where it lies is put again', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const path = join(feed.folder, 'targets', storedAt(gate.file.path, gate.file.sha256).slice(8));
    const right = readFileSync(path);
    writeFileSync(path, right.fill(0, 0, 9));
    await feed.publish();
    assert.strictEqual(
      createHash('sha256').update(readFileSync(path)).digest('hex'),
      gate.file.sha256,
    );
  });

  test('a store keeps no file under a digest it doesn’t have, and lists what it has', async () => {
    using feed = await outWith(await made('acme/gate'));
    const store = folderStore(`${feed.folder}/`);
    await assert.rejects(store.put('targets/x', Buffer.from('a'), 'b'.repeat(64)), /not the file/);
    const all = (await Array.fromAsync(store.list())).map(({ path }) => path);
    assert.ok(!all.includes('targets/x') && all.includes('metadata/timestamp.json'));
  });

  test('two at once go one after the other', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed);
    await Promise.all([1, 2, 3].map(() => feed.publish()));
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);
  });

  test('nothing is out when a Mac would refuse it', async () => {
    using feed = await outWith(await made('acme/gate'));
    const before = readFileSync(join(feed.folder, 'metadata/timestamp.json'), 'utf8');
    // Signed by somebody else’s key.
    const right = feed.approvalKey;
    feed.approvalKey = pemSigner(makeKey('p256'));
    await feed.approve();
    assert.match(await refused(feed.publish()), /signed by the approval key before/);
    // The approval itself by the right one, and the bins with something in them by nobody of the feed's.
    const thief = feed.approvalKey;
    feed.approvalKey = right;
    feed.files.push(await made('acme/echo'));
    await feed.approve();
    for (const [name, bytes] of feed.roles)
      if (name.startsWith('bin-') && Object.keys(bodyOf(bytes).targets as object).length)
        feed.roles.set(name, await signed(bodyOf(bytes), [thief]));
    assert.strictEqual(await refused(feed.publish()), 'signature');
    assert.strictEqual(readFileSync(join(feed.folder, 'metadata/timestamp.json'), 'utf8'), before);
    assert.ok(!readdirSync(join(feed.folder, 'metadata')).includes('2.targets.json'));
  });
});

describe('an approval', () => {
  test('takes nothing back: no revision, no floor, no withdrawal', async () => {
    const gate = await made('acme/gate', 2);
    using feed = await outWith(gate);
    const composes = (files: typeof feed.files, over: Parameters<typeof feed.policy>[0] = {}) => {
      feed.files = files;
      return () => feed.compose(feed.policy(over));
    };
    const other = { ...gate, file: { ...gate.file, sha256: '0'.repeat(64) } };
    assert.throws(composes([other]), /was changed/);
    assert.throws(composes([gate, await made('acme/gate', 1)]), /is not above 2/);
    composes([gate])();
    const [its] = Object.values(feed.policy().packages);
    if (!its) throw new Error('lost');
    const at = '2027-01-10T08:00:00Z';
    const one = { sha256: 'a'.repeat(64), id: null, revision: null, say: 'Harmful', at };
    await feed.approve(
      feed.policy({ packages: { 'acme/gate': { ...its, floor: 2 } }, withdrawn: [one] }),
    );
    assert.throws(composes([gate], { withdrawn: [one] }), /floor of acme\/gate was 2/);
    const floor = { packages: { 'acme/gate': { ...its, floor: 2 } } };
    assert.throws(composes([gate], floor), /withdrawn for ever/);
    composes([gate], { ...floor, withdrawn: [one] })();
  });

  test('and a status say nothing that readers would pass over', async () => {
    using feed = await outWith(await made('acme/gate'));
    const [its] = Object.values(feed.policy().packages);
    const packages = { 'acme/gate': { ...its, flor: 9 } } as never;
    assert.throws(() => feed.compose(feed.policy({ packages })), /no reader knows/);
    const since = '2027-01-10T08:00:00Z';
    const paused = [{ id: 'acme/gate', revision: 1, way: 'makers', reason: 'Gone', since }];
    assert.match(await refused(feed.publish({ paused })), /malformed/);
  });

  test('made again says the same, to the digest', async () => {
    using feed = await outWith(await made('acme/gate'), await made('acme/echo'));
    feed.at += DAY;
    feed.files.push(await made('acme/echo', 2));
    const digests = () =>
      [...feed.compose().roles].map(([name, of]) => [name, of.version, bodyDigest(of)]);
    const first = digests();
    feed.files.reverse();
    assert.deepStrictEqual(digests(), first);
    await feed.approve();
    const after = [...feed.roles]
      .filter(([name]) => first.some(([one]) => one === name))
      .map(([name, file]) => [name, bodyOf(file).version, bodyDigest(bodyOf(file))]);
    assert.deepStrictEqual(after.sort(), first.sort());
  });

  test('signs every bin again before it ends sooner than the approval', async () => {
    using feed = await outWith(await made('acme/gate'));
    feed.at += 100 * DAY;
    assert.deepStrictEqual(await feed.approve(), ['targets']);
    feed.at += 100 * DAY;
    assert.strictEqual((await feed.approve()).length, 2 ** 3 + 2);
    await feed.publish();
    assert.deepStrictEqual(await offered(reader(feed)), ['acme/gate 1']);
  });

  test('refuses other bits, a file twice and a path no plugin has', async () => {
    using feed = await outWith(await made('acme/gate'));
    const [gate] = feed.files;
    if (!gate) throw new Error('lost');
    feed.files.push(gate);
    assert.throws(() => feed.compose(feed.policy()), /twice/);
    const file = { ...gate.file, path: 'files/acme/gate/../x.zip' };
    feed.files = [{ ...gate, file }];
    assert.throws(() => feed.compose(), /no path/);
    feed.files = [gate];
    assert.throws(
      () => composeApproval({ ...feed.plan(), bits: 4 }),
      /counted by 3 bits, for its life/,
    );
  });
});

describe('the keys', () => {
  test('are replaced, each by a new root, and a Mac follows', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed);
    await offered(mac);

    feed.approvalKey = pemSigner(makeKey('ed25519'));
    await feed.root();
    // With a new key, `plugins` and every bin are signed again.
    assert.strictEqual((await feed.approve()).length, 2 ** 3 + 2);
    await feed.publish();
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);

    feed.onlineKey = pemSigner(makeKey('ed25519'));
    await feed.root();
    assert.match(await refused(feed.publish()), /still names the online key before/);
    await feed.approve();
    await feed.publish();
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);
  });

  test('a Mac that was away for years follows every root there was', async () => {
    using feed = await outWith(await made('acme/gate'));
    const mac = reader(feed);
    await offered(mac);
    for (let year = 0; year < 40; year += 1) await feed.root();
    await feed.publish();
    assert.deepStrictEqual(await offered(mac), ['acme/gate 1']);
  });

  test('a root takes two, who sign one after the other', async () => {
    using feed = await outWith(await made('acme/gate'));
    const [one, two] = feed.rootKeys;
    if (!one || !two) throw new Error('lost');
    const before = feed.roots.at(-1) ?? null;
    const body = composeRoot({ name: 'Studio', keepers: feed.keepers, before, at: START });
    const half = await signed(body, [one]);
    // A name under it is no signature.
    const forged = JSON.parse(new TextDecoder().decode(half));
    forged.signatures.push({ keyid: two.public.id, sig: '00' });
    const lie = new TextEncoder().encode(JSON.stringify(forged));
    assert.ok(!areRoots([...feed.roots, lie]));
    feed.roots.push(half);
    assert.strictEqual(await refused(feed.publish()), 'signature');
    feed.roots.pop();
    feed.roots.push(await signMore(await signMore(half, two), two));
    assert.ok(areRoots(feed.roots));
    await feed.publish();
    assert.deepStrictEqual(await offered(reader(feed)), ['acme/gate 1']);
  });

  test('the online key is no other key, and a threshold is one that can be met', () => {
    const [a, b] = [pemSigner(makeKey('p256')).public, pemSigner(makeKey('ed25519')).public];
    const root = (keepers: Parameters<typeof composeRoot>[0]['keepers']) => () =>
      composeRoot({ name: 'x', before: null, at: START, keepers });
    const one = { keys: [a], threshold: 1 };
    const other = { keys: [pemSigner(makeKey('p256')).public], threshold: 1 };
    assert.throws(root({ root: one, approval: other, online: a }), /online key/);
    assert.throws(root({ root: other, approval: one, online: a }), /online key/);
    assert.throws(
      root({ root: { keys: [a, a], threshold: 2 }, approval: one, online: b }),
      /signatures/,
    );
  });

  test('one behind a program signs, and a wrong one is found', async () => {
    const { createPublicKey, generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = String(privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const signing = (key: string) => [
      ...[process.execPath, '-e'],
      `const c = require('crypto'); const b = []; process.stdin.on('data', (x) => b.push(x)).on('end', () =>
        process.stdout.write(c.sign('sha256', Buffer.concat(b), ${JSON.stringify(key)})));`,
    ];
    const half = String(createPublicKey(pem).export({ type: 'spki', format: 'pem' }));
    const signer = programSigner(half, signing(pem));
    assert.deepStrictEqual(signer.public, publicKeyOf(half));
    assert.match(await signer.sign(Buffer.from('hello')), /^30/);
    const other = programSigner(half, signing(makeKey('p256')));
    await assert.rejects(other.sign(Buffer.from('hello')), /another key/);
  });

  test('a passphrase is asked of the one that has one', async () => {
    const pem = lockKey(makeKey('p256'), 'open sesame');
    assert.match(pem, /ENCRYPTED/);
    assert.throws(() => pemSigner(pem));
    assert.throws(() => pemSigner(pem, 'open'));
    assert.match(await pemSigner(pem, 'open sesame').sign(Buffer.from('x')), /^30/);
  });
});
