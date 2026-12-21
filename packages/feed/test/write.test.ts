import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { bodyDigest } from '../src/form.ts';
import { FeedProblem, openFeed } from '../src/index.ts';
import {
  areRoots,
  bodyOf,
  composeRoot,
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
  openFeed({ root: feed.roots[0] as Uint8Array, source: feed.source, trust, clock: () => feed.at });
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
    assert.match(await refused(feed.publish()), /forgets what was withdrawn.*Harmful/);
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
      ...{ status: { paused: [], withdrawn: [], unfit: [] }, decisions: 0, anew: true },
    });
    assert.match(await refused(over), /Another feed is published there/);
  });

  test('an old copy of its folder brings nothing back', async () => {
    const gate = await made('acme/gate');
    using feed = await outWith(gate);
    const withdrawn = [{ sha256: gate.digest, reason: 'Harmful', since: '2027-01-10T08:00:00Z' }];
    await feed.publish({ withdrawn }, { decisions: 1 });
    feed.at += DAY;
    assert.match(await refused(feed.publish()), /older than the one that was published last/);
    // Nor one where somebody took the line out by hand.
    await feed.publish({}, { decisions: 1 });
    assert.deepStrictEqual(await offered(reader(feed)), []);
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
    assert.strictEqual(await refused(feed.publish()), 'signature');
    assert.strictEqual(readFileSync(join(feed.folder, 'metadata/timestamp.json'), 'utf8'), before);
    assert.ok(!readdirSync(join(feed.folder, 'metadata')).includes('2.targets.json'));
    feed.approvalKey = right;
  });
});

describe('an approval', () => {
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
    assert.throws(root({ root: one, approval: one, online: a }), /online key/);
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
