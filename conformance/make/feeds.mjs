// Makes the feed vectors: each a sequence of feed states served to one reader, with the answer it must give at every
// step. Run by `npm run vectors`; the vectors are committed, and a change to what one answers is a new version.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FeedWriter, bodyDigest, catalogOf, fakePackage, makeKey, policyOf, sha256 } from './feed-writer.mjs';

const OUT = join(import.meta.dirname, '..', 'vectors', 'feed');
const WORK = join(import.meta.dirname, '..', '.work');
const T0 = Date.parse('2030-01-01T00:00:00Z');
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

const gate1 = fakePackage('example-audio/example-gate', 1);
const eq3 = fakePackage('example-audio/example-eq', 3);
const comp2 = fakePackage('example-audio/example-comp', 2);
const BASIC = [gate1, eq3, comp2];
const picture = { path: 'media/example-audio/example-gate/window.webp', bytes: Buffer.from('a picture') };
const E = 'packages/example-audio/example-eq/3.klang-package';

/** One vector: `make` writes feed states with `serve(label)` and adds steps with `step(...)`. */
function vector(name, says, make) {
  const dir = join(OUT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const work = join(WORK, name);
  rmSync(work, { recursive: true, force: true });
  const steps = [];
  let served = 0;
  const ctx = {
    now: T0,
    feed(o = {}) { const w = new FeedWriter(work, { now: T0, ...o }); this.w = w; this.root1 = w.root(); return w; },
    serve() { const label = `s${++served}`; cpSync(work, join(dir, label), { recursive: true }); return label; },
    step(serve, action, expect, o = {}) { steps.push({ serve, at: iso(o.now ?? this.now), action, ...(o.path ? { path: o.path } : {}), ...(o.id ? { id: o.id, revision: o.revision } : {}), expect }); },
    floor: null,
  };
  make(ctx);
  writeFileSync(join(dir, 'root.json'), ctx.root1);
  writeFileSync(join(dir, 'vector.json'), `${JSON.stringify({ says, floor: ctx.floor, steps }, null, 2)}\n`);
}
const basic = (c, o = {}, s = {}) => { c.w.approve({ packages: BASIC, media: [picture], ...o }); c.w.status(s); c.w.publish(); };
/** The bin that holds a path now. */
const binOf = (w, path) => [...w.bins].find(([, b]) => JSON.parse(b.bytes).signed.targets[path])[0];
const install = (p) => ({ id: p.id, revision: p.revision });

vector('good', 'A whole feed: refresh, the catalog, installing, a picture, a path no role names', (c) => {
  c.feed(); basic(c); const s = c.serve();
  c.step(s, 'refresh', { ok: true });
  c.step(s, 'offered', { offered: [comp2.id, eq3.id, gate1.id].sort() });
  c.step(s, 'install', { ok: true, sha256: sha256(eq3.bytes) }, install(eq3));
  c.step(s, 'lookup', { found: true, sha256: sha256(picture.bytes) }, { path: picture.path });
  c.step(s, 'lookup', { found: false }, { path: 'packages/example-audio/none/1.klang-package' });
});
vector('good-ed25519', 'Every role on Ed25519 keys', (c) => {
  c.feed({ hw: 'ed25519' }); basic(c); const s = c.serve();
  c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
});
vector('status-adds', 'The status role signs a package, a picture and status/other.json: none is found', (c) => {
  c.feed(); c.w.approve({ packages: BASIC });
  c.w.status({ extra: ['packages/evil/x/1.klang-package', 'media/example-audio/example-gate/evil.webp', 'status/other.json'].map((path) => ({ path, bytes: Buffer.from('evil') })) });
  c.w.publish(); const s = c.serve();
  c.step(s, 'lookup', { found: false }, { path: 'packages/evil/x/1.klang-package' });
  c.step(s, 'lookup', { found: false }, { path: 'media/example-audio/example-gate/evil.webp' });
});
vector('top-status', 'The approval signs status/now.json itself', (c) => {
  c.feed(); c.w.approve({ packages: BASIC, extraTop: [{ path: 'status/now.json', bytes: Buffer.from('{}') }] }); c.w.status(); c.w.publish();
  c.step(c.serve(), 'refresh', { refused: 'top' });
});
vector('top-package', 'The approval signs a package at the top, outside the bins', (c) => {
  c.feed(); c.w.approve({ packages: BASIC, extraTop: [{ path: 'packages/example-audio/top/1.klang-package', bytes: Buffer.from('x') }] }); c.w.status(); c.w.publish();
  c.step(c.serve(), 'refresh', { refused: 'top' });
});
vector('delegations-wide', 'The status delegation names status/* instead of exactly status/now.json', (c) => {
  c.feed(); c.w.approve({ packages: BASIC, statusPaths: ['status/*'] }); c.w.status(); c.w.publish();
  c.step(c.serve(), 'refresh', { refused: 'delegations' });
});
vector('timestamp-rollback', 'An older timestamp after a newer one', (c) => {
  c.feed(); basic(c); const s1 = c.serve(); c.w.status(); c.w.publish(); const s2 = c.serve();
  c.step(s2, 'refresh', { ok: true });
  c.step(s1, 'refresh', { refused: 'version' });
});
vector('bin-rollback', 'The online snapshot names an older bin than the reader trusts', (c) => {
  c.feed(); basic(c); c.w.approve({ packages: [...BASIC, fakePackage(eq3.id, 4)] }); c.w.status(); c.w.publish(); const s1 = c.serve();
  const bin = [...c.w.bins].find(([, b]) => b.version === 2)[0];
  c.w.status(); c.w.publish({ lie: { [`${bin}.json`]: { version: 1, length: c.w.read(`1.${bin}.json`).length } } }); const s2 = c.serve();
  c.step(s1, 'install', { ok: true, sha256: sha256(fakePackage(eq3.id, 4).bytes) }, install(fakePackage(eq3.id, 4)));
  c.step(s2, 'refresh', { refused: 'version' });
});
vector('fresh-old-bin', 'A fresh reader at the floor; the online snapshot names an older bin still holding a withdrawn revision', (c) => {
  c.feed(); basic(c);
  const bin = binOf(c.w, E);
  c.w.approve({ packages: [gate1, comp2], media: [picture] }); c.w.status(); c.w.publish();
  c.floor = { version: 2, signed: bodyDigest(JSON.parse(c.w.read('2.targets.json')).signed) };
  c.w.status(); c.w.publish({ lie: { [`${bin}.json`]: { version: 1, length: c.w.read(`1.${bin}.json`).length } } });
  c.step(c.serve(), 'lookup', { refused: 'bins' }, { path: E });
});
vector('held-old-bin', 'A reader holds a bin; the approval withdraws a revision from it; the online snapshot keeps naming the old bin', (c) => {
  c.feed(); basic(c); const s1 = c.serve();
  const bin = binOf(c.w, E);
  c.w.approve({ packages: [gate1, comp2], media: [picture] }); c.w.status(); c.w.publish();
  c.w.status(); c.w.publish({ lie: { [`${bin}.json`]: { version: 1, length: c.w.read(`1.${bin}.json`).length } } }); const s2 = c.serve();
  c.step(s1, 'lookup', { found: true, sha256: sha256(eq3.bytes) }, { path: E });
  c.step(s2, 'lookup', { refused: 'bins' }, { path: E });
});
vector('held-same-version', 'A reader holds a bin; the approval key signs another bin at the same version', (c) => {
  c.feed(); basic(c); const s1 = c.serve();
  const bin = binOf(c.w, E);
  const oldLength = c.w.read(`1.${bin}.json`).length;
  c.w.approve({ packages: [gate1, comp2], media: [picture], binVersionsFrom: { [bin]: 1 } }); c.w.status(); c.w.publish({ lie: { [`${bin}.json`]: { version: 1, length: oldLength } } }); const s2 = c.serve();
  c.step(s1, 'lookup', { found: true, sha256: sha256(eq3.bytes) }, { path: E });
  c.step(s2, 'lookup', { refused: 'bins' }, { path: E });
});
vector('floor-older', 'A fresh reader served an older, correctly signed approval', (c) => {
  c.feed(); basic(c); const s1 = c.serve();
  c.w.approve({ packages: [...BASIC, fakePackage('example-audio/new', 1)] }); c.w.status(); c.w.publish();
  c.floor = { version: 2, signed: bodyDigest(JSON.parse(c.w.read('2.targets.json')).signed) };
  c.step(s1, 'refresh', { refused: 'floor' });
});
vector('floor-other', 'A fresh reader served another approval at the floor\'s version', (c) => {
  c.feed(); basic(c); c.floor = { version: 1, signed: sha256(Buffer.from('another approval')) };
  c.step(c.serve(), 'refresh', { refused: 'floor' });
});
vector('mix-and-match', 'The snapshot names targets 2; the host serves targets 1 under that name', (c) => {
  c.feed(); basic(c); const t1 = c.w.read('1.targets.json');
  c.w.approve({ packages: [...BASIC, fakePackage('example-audio/new', 1)] }); c.w.status(); c.w.publish();
  c.w.write('2.targets.json', t1);
  c.step(c.serve(), 'refresh', { refused: 'digest' });
});
vector('status-missing', 'The status role signs no status/now.json: installing is refused, browsing is not', (c) => {
  c.feed(); basic(c, {}, { omitNow: true }); const s = c.serve();
  c.step(s, 'refresh', { ok: true });
  c.step(s, 'install', { refused: 'status' }, install(gate1));
});
vector('status-expires', 'The status expires between two installs', (c) => {
  c.feed(); basic(c, {}, { expires: iso(T0 + 2 * DAY) }); const s = c.serve();
  c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  c.step(s, 'install', { refused: 'expired' }, { ...install(eq3), now: T0 + 3 * DAY });
});
vector('expired-timestamp', 'The timestamp has expired', (c) => {
  c.feed(); basic(c); const s = c.serve();
  c.step(s, 'refresh', { refused: 'expired' }, { now: T0 + 8 * DAY });
});
vector('ceiling', 'A timestamp that lasts 60 days is refused, and the one before stays trusted', (c) => {
  c.feed(); basic(c); const s1 = c.serve(); c.w.status(); c.w.publish({ timestampExpires: iso(T0 + 60 * DAY) }); const s2 = c.serve();
  c.step(s1, 'refresh', { ok: true });
  c.step(s2, 'refresh', { refused: 'ceiling' });
  c.step(s1, 'refresh', { ok: true });
});
vector('clock-behind', 'A reader whose clock fell 1.5 days behind is served a day-old timestamp', (c) => {
  c.feed(); c.w.approve({ packages: BASIC }); c.w.status(); c.w.publish({ timestampExpires: iso(T0 + 6 * DAY) }); const dayOld = c.serve();
  c.w.status({ now: { paused: [{ id: eq3.id, revision: 3, way: 'feed', reason: 'Found broken', since: iso(T0) }] } }); c.w.publish(); const today = c.serve();
  c.step(today, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  c.step(dayOld, 'install', { refused: 'clock' }, { ...install(eq3), now: T0 - 1.5 * DAY });
});
vector('approval-key-replaced', 'Root replaces the approval key; targets signed by the old key are refused', (c) => {
  const w = c.feed(); basic(c); const s1 = c.serve();
  const oldRoot = w.rootKeys, oldTargets = w.targetsKey;
  w.rootKeys = [oldRoot[0], makeKey(), makeKey()]; w.targetsKey = makeKey();
  w.root({ signers: w.rootKeys.slice(0, 2), extraSigners: [oldRoot[1]] });
  c.w.approve({ packages: BASIC, all: true }); c.w.status(); c.w.publish(); const s2 = c.serve();
  w.targetsKey = oldTargets; c.w.approve({ packages: [...BASIC, fakePackage('example-audio/new', 1)], all: true }); c.w.status(); c.w.publish(); const s3 = c.serve();
  c.step(s1, 'refresh', { ok: true });
  c.step(s2, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  c.step(s3, 'refresh', { refused: 'signature' });
});
vector('online-key-replaced', 'Root and a new approval replace the online key; a timestamp by the old one is refused', (c) => {
  const w = c.feed(); basic(c); const s1 = c.serve();
  const old = w.onlineKey; w.onlineKey = makeKey('ed25519'); w.root(); c.w.approve({ packages: BASIC }); c.w.status(); c.w.publish(); const s2 = c.serve();
  w.onlineKey = old; c.w.status(); c.w.publish(); const s3 = c.serve();
  c.step(s1, 'refresh', { ok: true });
  c.step(s2, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  c.step(s3, 'refresh', { refused: 'signature' });
});
vector('far-ahead-recovered', 'A thief signs a timestamp far ahead; root and a new approval replace the online key, and the feed reads again', (c) => {
  const w = c.feed(); basic(c); const s1 = c.serve();
  c.w.status(); c.w.publish({ timestampVersion: 1_000_000 }); const thief = c.serve();
  w.onlineKey = makeKey('ed25519'); w.root(); c.w.approve({ packages: BASIC }); c.w.status(); c.w.publish({ timestampVersion: 3 }); const s3 = c.serve();
  c.step(s1, 'refresh', { ok: true });
  c.step(thief, 'refresh', { ok: true });
  c.step(s3, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
});
vector('root-threshold', 'A new root signed by one of three old root keys', (c) => {
  const w = c.feed(); basic(c); const s1 = c.serve();
  w.rootKeys = [w.rootKeys[0], makeKey(), makeKey()]; w.root({ signers: w.rootKeys.slice(0, 2) }); const s2 = c.serve();
  c.step(s1, 'refresh', { ok: true });
  c.step(s2, 'refresh', { refused: 'signature' });
});
vector('not-a-feed', 'A root that names no klang-feed version', (c) => {
  c.feed(); c.w.v.root = 0; c.root1 = c.w.root({ feed: 'something-else' }); basic(c);
  c.step(c.serve(), 'refresh', { refused: 'not-a-feed' });
});
vector('newer-feed', 'A root that names klang-feed/2', (c) => {
  c.feed(); c.w.v.root = 0; c.root1 = c.w.root({ feed: 'klang-feed/2' }); basic(c);
  c.step(c.serve(), 'refresh', { refused: 'newer' });
});
vector('timestamp-too-large', 'A timestamp larger than 16 KiB', (c) => {
  c.feed(); c.w.approve({ packages: BASIC }); c.w.status(); c.w.publish({ pad: 20_000 });
  c.step(c.serve(), 'refresh', { refused: 'too-large' });
});
vector('disagrees', 'The catalog holds a manifest whose digest isn\'t its package target\'s: that package is left out', (c) => {
  c.feed();
  const cat = catalogOf(BASIC);
  cat.packages = cat.packages.map((e) => (e.manifest.id === eq3.id ? { ...e, manifest: { ...e.manifest, extra: true } } : e));
  c.w.approve({ packages: BASIC, catalog: cat }); c.w.status(); c.w.publish();
  c.step(c.serve(), 'offered', { offered: [comp2.id, gate1.id].sort() });
});
vector('withdrawn', 'A revision withdrawn in the policy, and one withdrawn by status', (c) => {
  c.feed();
  const policy = policyOf(BASIC, iso(T0));
  policy.withdrawn = [{ sha256: sha256(eq3.bytes), id: eq3.id, revision: 3, say: 'Withdrawn: it damages projects', at: iso(T0) }];
  c.w.approve({ packages: BASIC, policy });
  c.w.status({ now: { withdrawn: [{ sha256: sha256(comp2.bytes), reason: 'Found harmful', since: iso(T0) }] } }); c.w.publish(); const s = c.serve();
  c.step(s, 'install', { refused: 'withdrawn' }, install(eq3));
  c.step(s, 'install', { refused: 'withdrawn' }, install(comp2));
  c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
});
vector('paused-and-floor', 'Status pauses the newest revision; an older one below the floor is never offered instead', (c) => {
  c.feed();
  const eq2 = fakePackage(eq3.id, 2);
  c.w.approve({ packages: [gate1, eq2, eq3, comp2], policy: policyOf([gate1, eq2, eq3, comp2], iso(T0), { [eq3.id]: 3 }) });
  c.w.status({ now: { paused: [{ id: eq3.id, revision: 3, way: 'feed', reason: 'The file is unavailable', since: iso(T0) }] } }); c.w.publish(); const s = c.serve();
  c.step(s, 'install', { refused: 'paused' }, install(eq3));
  c.step(s, 'install', { refused: 'below-floor' }, install(eq2));
});

rmSync(WORK, { recursive: true, force: true });
console.log('feed vectors made');
