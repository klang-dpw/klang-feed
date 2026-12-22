// Makes the feed vectors: each a sequence of feed states served to one reader, with the answer it must give at every
// step. Run by `npm run vectors`; the vectors are committed, and a change to what one answers is a new version.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bodyDigest,
  catalogOf,
  FeedWriter,
  makeKey,
  policyOf,
  realPackage,
  sha256,
} from './feed-writer.mjs';
import { canonical } from './packer.mjs';

const OUT = join(import.meta.dirname, '..', 'vectors', 'feed');
const WORK = join(import.meta.dirname, '..', '.work');
const T0 = Date.parse('2030-01-01T00:00:00Z');
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

const gate1 = realPackage('example-audio/example-gate', 1);
const eq3 = realPackage('example-audio/example-eq', 3);
const comp2 = realPackage('example-audio/example-comp', 2);
const BASIC = [gate1, eq3, comp2];
const hosted = (folder, id, bytes, ending) => ({
  path: `${folder}/${id}/${sha256(bytes)}.${ending}`,
  bytes,
});
const picture = hosted('media', gate1.id, Buffer.from('a picture'), 'webp');
const EVIL = hosted('media', gate1.id, Buffer.from('evil'), 'webp').path;
const E = 'packages/example-audio/example-eq/3.klang-package';

// `node conformance/make/feeds.mjs <name> …` makes those alone. All of them: one that was renamed leaves nothing behind.
const only = process.argv.slice(2);
if (!only.length) rmSync(OUT, { recursive: true, force: true });

/** One vector: `make` writes feed states with `serve(label)` and adds steps with `step(...)`. */
function vector(name, says, make) {
  if (only.length && !only.includes(name)) return;
  const dir = join(OUT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const work = join(WORK, name);
  rmSync(work, { recursive: true, force: true });
  const steps = [];
  let served = 0;
  const ctx = {
    now: T0,
    feed(o = {}) {
      const w = new FeedWriter(work, { now: T0, ...o });
      this.w = w;
      this.root1 = w.root();
      return w;
    },
    serve() {
      const label = `s${++served}`;
      cpSync(work, join(dir, label), { recursive: true });
      return label;
    },
    step(serve, action, expect, o = {}) {
      steps.push({
        serve,
        at: iso(o.now ?? this.now),
        action,
        ...(o.path ? { path: o.path } : {}),
        ...(o.id
          ? {
              id: o.id,
              revision: o.revision,
              place: o.place ?? 'maker',
              ...Object.fromEntries(
                ['installed', 'processor', 'goingBack', 'byItself']
                  .filter((k) => k in o)
                  .map((k) => [k, o[k]]),
              ),
            }
          : {}),
        expect,
      });
    },
    floor: null,
  };
  make(ctx);
  writeFileSync(join(dir, 'root.json'), ctx.root1);
  writeFileSync(
    join(dir, 'vector.json'),
    `${JSON.stringify({ says, floor: ctx.floor, ...(ctx.built ? { built: iso(ctx.built) } : {}), steps }, null, 2)}\n`,
  );
}
const basic = (c, o = {}, s = {}) => {
  c.w.approve({ packages: BASIC, media: [picture], ...o });
  c.w.status(s);
  c.w.publish();
};
/** The bin that holds a path now. */
const binOf = (w, path) => [...w.bins].find(([, b]) => JSON.parse(b.bytes).signed.targets[path])[0];
const install = (p) => ({ id: p.id, revision: p.revision });

vector(
  'good',
  'A whole feed: refresh, the catalog, installing, a picture, a path no role names',
  (c) => {
    c.feed();
    basic(c);
    const s = c.serve();
    c.step(s, 'refresh', { ok: true });
    c.step(s, 'offered', { offered: [comp2.id, eq3.id, gate1.id].sort(), status: 'current' });
    c.step(s, 'install', { ok: true, sha256: sha256(eq3.bytes) }, install(eq3));
    c.step(s, 'lookup', { found: true, sha256: sha256(picture.bytes) }, { path: picture.path });
    c.step(s, 'lookup', { found: false }, { path: 'packages/example-audio/none/1.klang-package' });
  },
);
vector('good-ed25519', 'Every role on Ed25519 keys', (c) => {
  c.feed({ hw: 'ed25519' });
  basic(c);
  const s = c.serve();
  c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
});
vector(
  'status-adds',
  'The status role signs a package, a picture and status/other.json: none is found',
  (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    c.w.status({
      extra: ['packages/evil/x/1.klang-package', EVIL, 'status/other.json'].map((path) => ({
        path,
        bytes: Buffer.from('evil'),
      })),
    });
    c.w.publish();
    const s = c.serve();
    c.step(s, 'lookup', { found: false }, { path: 'packages/evil/x/1.klang-package' });
    c.step(s, 'lookup', { found: false }, { path: EVIL });
  },
);
vector('top-status', 'The approval signs status/now.json itself', (c) => {
  c.feed();
  c.w.approve({
    packages: BASIC,
    extraTop: [{ path: 'status/now.json', bytes: Buffer.from('{}') }],
  });
  c.w.status();
  c.w.publish();
  c.step(c.serve(), 'refresh', { refused: 'top' });
});
vector('top-package', 'The approval signs a package at the top, outside the bins', (c) => {
  c.feed();
  c.w.approve({
    packages: BASIC,
    extraTop: [{ path: 'packages/example-audio/top/1.klang-package', bytes: Buffer.from('x') }],
  });
  c.w.status();
  c.w.publish();
  c.step(c.serve(), 'refresh', { refused: 'top' });
});
vector(
  'delegations-wide',
  'The status delegation names status/* instead of exactly status/now.json',
  (c) => {
    c.feed();
    c.w.approve({ packages: BASIC, statusPaths: ['status/*'] });
    c.w.status();
    c.w.publish();
    c.step(c.serve(), 'refresh', { refused: 'delegations' });
  },
);
vector('timestamp-rollback', 'An older timestamp after a newer one', (c) => {
  c.feed();
  basic(c);
  const s1 = c.serve();
  c.w.status();
  c.w.publish();
  const s2 = c.serve();
  c.step(s2, 'refresh', { ok: true });
  c.step(s1, 'refresh', { refused: 'version' });
});
vector('bin-rollback', 'The online snapshot names an older bin than the reader trusts', (c) => {
  c.feed();
  basic(c);
  c.w.approve({ packages: [...BASIC, realPackage(eq3.id, 4)] });
  c.w.status();
  c.w.publish();
  const s1 = c.serve();
  const bin = [...c.w.bins].find(([, b]) => b.version === 2)[0];
  c.w.status();
  c.w.publish({
    lie: { [`${bin}.json`]: { version: 1, length: c.w.read(`1.${bin}.json`).length } },
  });
  const s2 = c.serve();
  c.step(
    s1,
    'install',
    { ok: true, sha256: sha256(realPackage(eq3.id, 4).bytes) },
    install(realPackage(eq3.id, 4)),
  );
  c.step(s2, 'refresh', { refused: 'version' });
});
vector(
  'fresh-old-bin',
  'A fresh reader at the floor; the online snapshot names an older bin still holding a withdrawn revision',
  (c) => {
    c.feed();
    basic(c);
    const bin = binOf(c.w, E);
    c.w.approve({ packages: [gate1, comp2], media: [picture] });
    c.w.status();
    c.w.publish();
    c.floor = { version: 2, signed: bodyDigest(JSON.parse(c.w.read('2.targets.json')).signed) };
    c.w.status();
    c.w.publish({
      lie: { [`${bin}.json`]: { version: 1, length: c.w.read(`1.${bin}.json`).length } },
    });
    c.step(c.serve(), 'lookup', { refused: 'bins' }, { path: E });
  },
);
vector(
  'held-old-bin',
  'A reader holds a bin; the approval withdraws a revision from it; the online snapshot keeps naming the old bin',
  (c) => {
    c.feed();
    basic(c);
    const s1 = c.serve();
    const bin = binOf(c.w, E);
    c.w.approve({ packages: [gate1, comp2], media: [picture] });
    c.w.status();
    c.w.publish();
    c.w.status();
    c.w.publish({
      lie: { [`${bin}.json`]: { version: 1, length: c.w.read(`1.${bin}.json`).length } },
    });
    const s2 = c.serve();
    c.step(s1, 'lookup', { found: true, sha256: sha256(eq3.bytes) }, { path: E });
    c.step(s2, 'lookup', { refused: 'bins' }, { path: E });
  },
);
vector(
  'held-same-version',
  'A reader holds a bin; the approval key signs another bin at the same version',
  (c) => {
    c.feed();
    basic(c);
    const s1 = c.serve();
    const bin = binOf(c.w, E);
    const oldLength = c.w.read(`1.${bin}.json`).length;
    c.w.approve({ packages: [gate1, comp2], media: [picture], binVersionsFrom: { [bin]: 1 } });
    c.w.status();
    c.w.publish({ lie: { [`${bin}.json`]: { version: 1, length: oldLength } } });
    const s2 = c.serve();
    c.step(s1, 'lookup', { found: true, sha256: sha256(eq3.bytes) }, { path: E });
    c.step(s2, 'lookup', { refused: 'bins' }, { path: E });
  },
);
vector('floor-older', 'A fresh reader served an older, correctly signed approval', (c) => {
  c.feed();
  basic(c);
  const s1 = c.serve();
  c.w.approve({ packages: [...BASIC, realPackage('example-audio/new', 1)] });
  c.w.status();
  c.w.publish();
  c.floor = { version: 2, signed: bodyDigest(JSON.parse(c.w.read('2.targets.json')).signed) };
  c.step(s1, 'refresh', { refused: 'floor' });
});
vector('floor-other', "A fresh reader served another approval at the floor's version", (c) => {
  c.feed();
  basic(c);
  c.floor = { version: 1, signed: sha256(Buffer.from('another approval')) };
  c.step(c.serve(), 'refresh', { refused: 'floor' });
});
vector(
  'mix-and-match',
  'The snapshot names targets 2; the host serves targets 1, of another length, under that name',
  (c) => {
    c.feed();
    basic(c);
    const t1 = c.w.read('1.targets.json');
    basic(c, { pad: 1000 });
    c.w.write('2.targets.json', t1);
    c.step(c.serve(), 'refresh', { refused: 'digest' });
  },
);
vector('mix-and-match-alike', 'The same with two targets of one length', (c) => {
  // Ed25519 signatures all have one length, so the two differ in a version's digit alone.
  c.feed({ hw: 'ed25519' });
  basic(c);
  const t1 = c.w.read('1.targets.json');
  basic(c);
  if (c.w.read('2.targets.json').length !== t1.length) throw new Error('not of one length');
  c.w.write('2.targets.json', t1);
  c.step(c.serve(), 'refresh', { refused: 'version' });
});
vector(
  'status-missing',
  'The status role signs no status/now.json: installing is refused, browsing is not',
  (c) => {
    c.feed();
    basic(c, {}, { omitNow: true });
    const s = c.serve();
    c.step(s, 'refresh', { ok: true });
    c.step(s, 'offered', { offered: [comp2.id, eq3.id, gate1.id].sort(), status: 'unknown' });
    c.step(s, 'install', { refused: 'status' }, install(gate1));
  },
);
vector('status-expires', 'The status expires between two installs', (c) => {
  c.feed();
  basic(c, {}, { expires: iso(T0 + 2 * DAY) });
  const s = c.serve();
  c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  c.step(s, 'install', { refused: 'expired' }, { ...install(eq3), now: T0 + 3 * DAY });
});
vector('expired-timestamp', 'The timestamp has expired', (c) => {
  c.feed();
  basic(c);
  const s = c.serve();
  c.step(s, 'refresh', { refused: 'expired' }, { now: T0 + 8 * DAY });
});
vector(
  'ceiling',
  'A timestamp that lasts 60 days is refused, and the one before stays trusted',
  (c) => {
    c.feed();
    basic(c);
    const s1 = c.serve();
    c.w.status();
    c.w.publish({ timestampExpires: iso(T0 + 60 * DAY) });
    const s2 = c.serve();
    c.step(s1, 'refresh', { ok: true });
    c.step(s2, 'refresh', { refused: 'ceiling' });
    c.step(s1, 'refresh', { ok: true });
  },
);
vector(
  'clock-behind',
  'A reader whose clock fell 1.5 days behind is served a day-old timestamp',
  (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    c.w.status();
    c.w.publish({ timestampExpires: iso(T0 + 6 * DAY) });
    const dayOld = c.serve();
    c.w.status({
      now: {
        paused: [{ id: eq3.id, revision: 3, way: 'maker', reason: 'Found broken', since: iso(T0) }],
      },
    });
    c.w.publish();
    const today = c.serve();
    c.step(today, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
    c.step(dayOld, 'install', { refused: 'clock' }, { ...install(eq3), now: T0 - 1.5 * DAY });
  },
);
vector(
  'approval-key-replaced',
  'Root replaces the approval key; targets signed by the old key are refused',
  (c) => {
    const w = c.feed();
    basic(c);
    const s1 = c.serve();
    const oldRoot = w.rootKeys,
      oldTargets = w.targetsKey;
    w.rootKeys = [oldRoot[0], makeKey(), makeKey()];
    w.targetsKey = makeKey();
    w.root({ signers: w.rootKeys.slice(0, 2), extraSigners: [oldRoot[1]] });
    c.w.approve({ packages: BASIC, all: true });
    c.w.status();
    c.w.publish();
    const s2 = c.serve();
    w.targetsKey = oldTargets;
    c.w.approve({ packages: [...BASIC, realPackage('example-audio/new', 1)], all: true });
    c.w.status();
    c.w.publish();
    const s3 = c.serve();
    c.step(s1, 'refresh', { ok: true });
    c.step(s2, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
    c.step(s3, 'refresh', { refused: 'signature' });
  },
);
vector(
  'online-key-replaced',
  'Root and a new approval replace the online key; a timestamp by the old one is refused',
  (c) => {
    const w = c.feed();
    basic(c);
    const s1 = c.serve();
    const old = w.onlineKey;
    w.onlineKey = makeKey('ed25519');
    w.root();
    c.w.approve({ packages: BASIC });
    c.w.status();
    c.w.publish();
    const s2 = c.serve();
    w.onlineKey = old;
    c.w.status();
    c.w.publish();
    const s3 = c.serve();
    c.step(s1, 'refresh', { ok: true });
    c.step(s2, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
    c.step(s3, 'refresh', { refused: 'signature' });
  },
);
vector(
  'far-ahead-recovered',
  'A thief signs a timestamp far ahead; root and a new approval replace the online key, and the feed reads again',
  (c) => {
    const w = c.feed();
    basic(c);
    const s1 = c.serve();
    c.w.status();
    c.w.publish({ timestampVersion: 1_000_000 });
    const thief = c.serve();
    w.onlineKey = makeKey('ed25519');
    w.root();
    c.w.approve({ packages: BASIC });
    c.w.status();
    c.w.publish({ timestampVersion: 3 });
    const s3 = c.serve();
    c.step(s1, 'refresh', { ok: true });
    c.step(thief, 'refresh', { ok: true });
    c.step(s3, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  },
);
vector('root-threshold', 'A new root signed by one of three old root keys', (c) => {
  const w = c.feed();
  basic(c);
  const s1 = c.serve();
  w.rootKeys = [w.rootKeys[0], makeKey(), makeKey()];
  w.root({ signers: w.rootKeys.slice(0, 2) });
  const s2 = c.serve();
  c.step(s1, 'refresh', { ok: true });
  c.step(s2, 'refresh', { refused: 'signature' });
});
vector('not-a-feed', 'A root that names no klang-feed version', (c) => {
  c.feed();
  c.w.v.root = 0;
  c.root1 = c.w.root({ feed: 'something-else' });
  basic(c);
  c.step(c.serve(), 'refresh', { refused: 'not-a-feed' });
});
vector('newer-feed', 'A root that names klang-feed/2', (c) => {
  c.feed();
  c.w.v.root = 0;
  c.root1 = c.w.root({ feed: 'klang-feed/2' });
  basic(c);
  c.step(c.serve(), 'refresh', { refused: 'newer' });
});
vector('timestamp-too-large', 'A timestamp larger than 16 KiB', (c) => {
  c.feed();
  c.w.approve({ packages: BASIC });
  c.w.status();
  c.w.publish({ pad: 20_000 });
  c.step(c.serve(), 'refresh', { refused: 'too-large' });
});
vector(
  'disagrees',
  "The catalog holds a manifest whose digest isn't its package target's: that package is left out",
  (c) => {
    c.feed();
    const cat = catalogOf(BASIC);
    cat.packages = cat.packages.map((e) =>
      e.manifest.id === eq3.id ? { ...e, manifest: { ...e.manifest, 'x-changed': true } } : e,
    );
    c.w.approve({ packages: BASIC, catalog: cat });
    c.w.status();
    c.w.publish();
    c.step(c.serve(), 'offered', { offered: [comp2.id, gate1.id].sort(), status: 'current' });
  },
);
vector('withdrawn', 'A revision withdrawn in the policy, and one withdrawn by status', (c) => {
  c.feed();
  const policy = policyOf(BASIC, iso(T0));
  policy.withdrawn = [
    {
      sha256: sha256(eq3.bytes),
      id: eq3.id,
      revision: 3,
      say: 'Withdrawn: it damages projects',
      at: iso(T0),
    },
  ];
  c.w.approve({ packages: BASIC, policy });
  c.w.status({
    now: { withdrawn: [{ sha256: sha256(comp2.bytes), reason: 'Found harmful', since: iso(T0) }] },
  });
  c.w.publish();
  const s = c.serve();
  c.step(s, 'install', { refused: 'withdrawn' }, install(eq3));
  c.step(s, 'install', { refused: 'withdrawn' }, install(comp2));
  c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
});
vector(
  'paused-and-floor',
  'Status pauses the newest revision; an older one below the floor is never offered instead',
  (c) => {
    c.feed();
    const eq2 = realPackage(eq3.id, 2);
    c.w.approve({
      packages: [gate1, eq2, eq3, comp2],
      policy: policyOf([gate1, eq2, eq3, comp2], iso(T0), { [eq3.id]: 3 }),
    });
    c.w.status({
      now: {
        paused: [
          {
            id: eq3.id,
            revision: 3,
            way: 'maker',
            reason: 'The file is unavailable',
            since: iso(T0),
          },
        ],
      },
    });
    c.w.publish();
    const s = c.serve();
    c.step(s, 'install', { refused: 'paused' }, install(eq3));
    c.step(s, 'install', { refused: 'below-floor' }, install(eq2));
  },
);

// What the catalog, the policy and the targets say of each other (§3.1), and of the package itself (§5.6, step 6).
vector(
  'policy-disagrees',
  'The policy offers another revision than the catalog holds: that package is left out',
  (c) => {
    c.feed();
    const policy = policyOf(BASIC, iso(T0));
    policy.packages[eq3.id].offered = 2;
    c.w.approve({ packages: BASIC, policy });
    c.w.status();
    c.w.publish();
    c.step(c.serve(), 'offered', { offered: [comp2.id, gate1.id].sort(), status: 'current' });
  },
);
vector(
  'custom-disagrees',
  'A target whose custom names another package, or another manifest than the package has',
  (c) => {
    c.feed();
    c.w.approve({
      packages: BASIC,
      custom: { [eq3.id]: { id: gate1.id }, [comp2.id]: { manifest: gate1.manifest } },
    });
    c.w.status();
    c.w.publish();
    const s = c.serve();
    c.step(s, 'install', { refused: 'disagrees' }, install(eq3));
    c.step(s, 'install', { refused: 'disagrees' }, install(comp2));
    c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  },
);
vector(
  'not-its-package',
  'A package that names another revision than its path, and one no reader opens',
  (c) => {
    c.feed();
    const other = { ...eq3, revision: 9 };
    const broken = { ...comp2, bytes: Buffer.from('not a package') };
    c.w.approve({ packages: [gate1, other, broken] });
    c.w.status();
    c.w.publish();
    const s = c.serve();
    c.step(s, 'install', { refused: 'disagrees' }, { id: eq3.id, revision: 9 });
    c.step(s, 'install', { refused: 'disagrees' }, install(comp2));
  },
);
vector(
  'offered-or-not',
  'What a feed offers: not what is withdrawn or below its floor, but what is paused or unfit, to look at',
  (c) => {
    c.feed();
    const delay = realPackage('example-audio/example-delay', 2);
    const all = [...BASIC, delay];
    const policy = policyOf(all, iso(T0), { [delay.id]: 3 });
    policy.withdrawn = [
      { sha256: comp2.manifest, id: comp2.id, revision: 2, say: 'Withdrawn', at: iso(T0) },
    ];
    c.w.approve({ packages: all, policy });
    c.w.status({
      now: {
        paused: [{ id: eq3.id, revision: 3, way: 'maker', reason: 'Gone', since: iso(T0) }],
        unfit: [{ id: gate1.id, revision: 1, reason: 'A song opens otherwise', since: iso(T0) }],
      },
    });
    c.w.publish();
    const s = c.serve();
    c.step(s, 'offered', { offered: [eq3.id, gate1.id].sort(), status: 'current' });
    c.step(s, 'install', { refused: 'withdrawn' }, install(comp2));
  },
);
vector(
  'pages-gone',
  'Pages that don’t answer are said of the packages that name them, a licence too; one that nobody names changes nothing',
  (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    const { links, licence } = gate1.manifestObject;
    const gone = [links.website, licence.texts[0]];
    const since = iso(T0);
    c.w.status({
      now: { gone: [...gone, 'https://example.org/nobody'].map((url) => ({ url, since })) },
    });
    c.w.publish();
    const s = c.serve();
    const offered = [comp2.id, eq3.id, gate1.id].sort();
    // All three name the same pages.
    const each = Object.fromEntries(offered.map((id) => [id, gone]));
    c.step(s, 'offered', { offered, status: 'current', gone: each });
    c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  },
);
vector('withdrawn-file', "A withdrawal that names the plugin's file, not its package", (c) => {
  c.feed();
  c.w.approve({ packages: BASIC });
  c.w.status({
    now: { withdrawn: [{ sha256: eq3.file, reason: 'Found harmful', since: iso(T0) }] },
  });
  c.w.publish();
  const s = c.serve();
  c.step(s, 'install', { refused: 'withdrawn' }, install(eq3));
});
vector(
  'paused-elsewhere',
  'A revision paused for one place installs from another; a pause for an unknown package or place changes nothing',
  (c) => {
    c.feed();
    c.w.approve({ packages: BASIC, files: [hosted('files', eq3.id, eq3.fileBytes, 'zip')] });
    const p = (id, revision, way) => ({ id, revision, way, reason: 'Unavailable', since: iso(T0) });
    c.w.status({
      now: {
        paused: [
          p(eq3.id, 3, 'maker'),
          p('example-audio/nothing', 1, 'maker'),
          p(gate1.id, 1, 'by-post'),
        ],
      },
    });
    c.w.publish();
    const s = c.serve();
    c.step(s, 'install', { refused: 'paused' }, install(eq3));
    c.step(
      s,
      'install',
      { ok: true, sha256: sha256(eq3.bytes) },
      { ...install(eq3), place: 'feed' },
    );
    c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  },
);
vector('older', 'A lower revision than the one installed; the same one is a repair', (c) => {
  c.feed();
  basic(c);
  const s = c.serve();
  c.step(s, 'install', { refused: 'older' }, { ...install(eq3), installed: 4 });
  c.step(s, 'install', { ok: true, sha256: sha256(eq3.bytes) }, { ...install(eq3), installed: 3 });
  c.step(
    s,
    'install',
    { ok: true, sha256: sha256(eq3.bytes) },
    { ...install(eq3), installed: 4, goingBack: true },
  );
});

// The shape (§1.1), root by root (§1.3).
vector('delegations-swapped', 'The two delegations in the other order', (c) => {
  c.feed();
  basic(c, { swapped: true });
  c.step(c.serve(), 'refresh', { refused: 'delegations' });
});
vector('plugins-shape', 'A plugins role whose bins have another prefix', (c) => {
  c.feed();
  basic(c, { plugins: { succinct: { name_prefix: 'box' } } });
  c.step(c.serve(), 'install', { refused: 'delegations' }, install(gate1));
});
vector('plugins-targets', 'A plugins role that signs a target itself', (c) => {
  c.feed();
  basic(c, {
    plugins: { targets: [{ path: 'packages/evil/x/1.klang-package', bytes: Buffer.from('evil') }] },
  });
  c.step(c.serve(), 'install', { refused: 'delegations' }, install(gate1));
});
vector(
  'later-root-newer',
  'A feed whose second root names klang-feed/2: refused, and nothing of it is believed',
  (c) => {
    const w = c.feed();
    basic(c);
    const s1 = c.serve();
    w.root({ feed: 'klang-feed/2' });
    const s2 = c.serve();
    c.step(s1, 'refresh', { ok: true });
    c.step(s2, 'refresh', { refused: 'newer' });
    c.step(s1, 'refresh', { ok: true });
  },
);

// Time and length on every role.
for (const role of ['snapshot', 'status'])
  vector(`ceiling-${role}`, `A ${role} that lasts 60 days`, (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    const long = iso(T0 + 60 * DAY);
    c.w.status(role === 'status' ? { expires: long } : {});
    c.w.publish(role === 'snapshot' ? { snapshotExpires: long } : {});
    c.step(c.serve(), 'install', { refused: 'ceiling' }, install(gate1));
  });
vector(
  'ceiling-exact',
  'A timestamp that lasts exactly 8 days is allowed, and has expired at the last of them',
  (c) => {
    c.feed();
    const end = iso(T0 + 8 * DAY);
    c.w.approve({ packages: BASIC });
    c.w.status({ expires: end });
    c.w.publish({ timestampExpires: end, snapshotExpires: end });
    const s = c.serve();
    c.step(s, 'refresh', { ok: true });
    c.step(s, 'refresh', { ok: true }, { now: T0 + 8 * DAY - 1000 });
    c.step(s, 'refresh', { refused: 'expired' }, { now: T0 + 8 * DAY });
  },
);
vector('expired-root', 'The newest root has expired', (c) => {
  c.feed();
  c.w.v.root = 0;
  c.root1 = c.w.root({ expires: iso(T0 + DAY) });
  basic(c);
  c.step(c.serve(), 'refresh', { refused: 'expired' }, { now: T0 + 2 * DAY });
});
vector('expired-approval', 'The approval has expired', (c) => {
  c.feed();
  basic(c, { expires: iso(T0 + DAY) });
  c.step(c.serve(), 'refresh', { refused: 'expired' }, { now: T0 + 2 * DAY });
});
vector('expired-bin', 'The bin a package lies in has expired', (c) => {
  c.feed();
  basic(c, { binExpires: iso(T0 + DAY) });
  const s = c.serve();
  c.step(s, 'refresh', { ok: true }, { now: T0 + 2 * DAY });
  c.step(s, 'install', { refused: 'expired' }, { ...install(gate1), now: T0 + 2 * DAY });
});
vector('approval-too-large', 'Targets over 1 MiB, of the length the snapshot states', (c) => {
  c.feed();
  basic(c, { pad: 1_100_000 });
  c.step(c.serve(), 'refresh', { refused: 'too-large' });
});
vector('package-changed', "A package file other than its target's digest", (c) => {
  c.feed();
  basic(c);
  const at = `${eq3.id}/${sha256(eq3.bytes)}.3.klang-package`;
  const changed = Buffer.from(eq3.bytes);
  changed[60] ^= 1;
  c.w.overwrite(`packages/${at}`, changed);
  c.step(c.serve(), 'install', { refused: 'digest' }, install(eq3));
});

// Settled by the second outside review: installing (§5.6).
vector(
  'not-offered',
  "A revision the policy names nowhere, though a bin signs it; one it names and no bin signs; a package it doesn't know",
  (c) => {
    c.feed();
    const eq2 = realPackage(eq3.id, 2);
    const policy = policyOf([gate1, eq2, eq3, comp2], iso(T0), { [eq3.id]: 1 });
    policy.packages[eq3.id].earlier = [1];
    c.w.approve({ packages: [gate1, eq2, eq3, comp2], policy });
    c.w.status();
    c.w.publish();
    const s = c.serve();
    c.step(s, 'install', { refused: 'not-offered' }, install(eq2));
    c.step(s, 'install', { refused: 'not-found' }, { id: eq3.id, revision: 1 });
    c.step(s, 'install', { refused: 'not-offered' }, { id: 'example-audio/nothing', revision: 1 });
  },
);
vector(
  'places',
  "The four places of a file: each only where the package or the feed has it, for the Mac's processor",
  (c) => {
    const one = (name, change, carry) => realPackage(`example-audio/${name}`, 1, change, carry);
    const own = { basis: 'own', reference: null, source: null };
    const linked = one('linked'),
      carried = one(
        'carried',
        (m) => {
          m.install[0].files[0].url = null;
          m.install[0].permission = own;
        },
        true,
      );
    const intel = one('intel', (m) => {
      m.install[0].files[0].for = ['x86_64'];
      m.install[0].signing[0].for = ['x86_64'];
    });
    const built = one('built', (m) => {
      m.install = [
        {
          how: 'source',
          data: [],
          repository: 'https://example.org/gate',
          commit: 'a'.repeat(40),
          recipe: { system: 'cmake', minimum: '3.20', options: {}, targets: ['Gate'] },
        },
      ];
    });
    const all = [linked, carried, intel, built];
    c.feed();
    c.w.approve({ packages: all, files: [hosted('files', linked.id, linked.fileBytes, 'zip')] });
    c.w.status();
    c.w.publish();
    const s = c.serve();
    const ok = (p) => ({ ok: true, sha256: sha256(p.bytes) }),
      none = { refused: 'no-way' };
    for (const [p, places] of [
      [linked, ['maker', 'feed']],
      [carried, ['package']],
      [built, ['source']],
      [intel, []],
    ])
      for (const place of ['maker', 'feed', 'package', 'source'])
        c.step(s, 'install', places.includes(place) ? ok(p) : none, { ...install(p), place });
    c.step(s, 'install', ok(intel), { ...install(intel), processor: 'x86_64' });
  },
);
vector(
  'withdrawn-any-way',
  'A withdrawal of the source a package names refuses the revision, whichever way is used',
  (c) => {
    const src = sha256(Buffer.from('source'));
    const p = realPackage('example-audio/open', 1, (m) => {
      m.install[0].permission = {
        basis: 'licence',
        reference: null,
        source: { sha256: src, bytes: 6, archive: 'zip' },
      };
    });
    c.feed();
    c.w.approve({ packages: [p] });
    c.w.status({ now: { withdrawn: [{ sha256: src, reason: 'Found harmful', since: iso(T0) }] } });
    c.w.publish();
    c.step(c.serve(), 'install', { refused: 'withdrawn' }, install(p));
  },
);
vector(
  'withdrawn-left-out',
  'A withdrawal of a file that only a way of a later kind names',
  (c) => {
    const file = sha256(Buffer.from('crate'));
    const p = realPackage('example-audio/later', 1, (m) => {
      m.install.push({ how: 'by-post', files: [{ sha256: file, bytes: 5 }] });
    });
    c.feed();
    c.w.approve({ packages: [p] });
    c.w.status({ now: { withdrawn: [{ sha256: file, reason: 'Found harmful', since: iso(T0) }] } });
    c.w.publish();
    c.step(c.serve(), 'install', { refused: 'withdrawn' }, install(p));
  },
);
vector(
  'withdrawal-remembered',
  'The online role takes a withdrawal back: a reader that saw it remembers, until a newer approval',
  (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    c.w.status({
      now: { withdrawn: [{ sha256: eq3.manifest, reason: 'Found harmful', since: iso(T0) }] },
    });
    c.w.publish();
    const s1 = c.serve();
    c.w.status();
    c.w.publish();
    const s2 = c.serve();
    basic(c);
    const s3 = c.serve();
    c.step(s1, 'offered', { offered: [comp2.id, gate1.id].sort(), status: 'current' });
    c.step(s2, 'offered', { offered: [comp2.id, gate1.id].sort(), status: 'current' });
    c.step(s2, 'install', { refused: 'withdrawn' }, install(eq3));
    c.step(s3, 'install', { ok: true, sha256: sha256(eq3.bytes) }, install(eq3));
  },
);
vector(
  'withdrawal-hidden',
  'The host drops the status file: what an earlier one withdrew stays away, and nothing installs',
  (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    c.w.status({
      now: { withdrawn: [{ sha256: sha256(eq3.bytes), reason: 'Found harmful', since: iso(T0) }] },
    });
    c.w.publish();
    const s1 = c.serve();
    c.w.status();
    c.w.publish();
    c.w.remove('2.status.json');
    const s2 = c.serve();
    c.step(s1, 'offered', { offered: [comp2.id, gate1.id].sort(), status: 'current' });
    c.step(s2, 'offered', { offered: [comp2.id, gate1.id].sort(), status: 'unknown' });
    c.step(s2, 'install', { refused: 'missing' }, install(gate1));
  },
);
vector(
  'by-itself',
  'An update installs by itself only as the policy, the status and the package allow',
  (c) => {
    const v = (name, change) => [
      realPackage(`example-audio/${name}`, 1),
      realPackage(`example-audio/${name}`, 2, change),
    ];
    const [fit1, fit2] = v('fit'),
      [ask1, ask2] = v('asks', (m) => {
        m.release.askFirst = 'Songs sound different';
      });
    const [terms1, terms2] = v('terms', (m) => {
        m.licence.mustAccept = true;
      }),
      [odd1, odd2] = v('unfit');
    const all = [fit1, fit2, ask1, ask2, terms1, terms2, odd1, odd2];
    const policy = policyOf(all, iso(T0));
    for (const id of [fit1.id, ask1.id, terms1.id, odd1.id])
      policy.packages[id].byItself = [{ revision: 2, from: [1], for: ['arm64'] }];
    c.feed();
    c.w.approve({ packages: all, policy });
    c.w.status({
      now: { unfit: [{ id: odd1.id, revision: 2, reason: 'Crashes a host', since: iso(T0) }] },
    });
    c.w.publish();
    const s = c.serve();
    const by = { installed: 1, byItself: true },
      ask = { refused: 'ask' };
    c.step(s, 'install', { ok: true, sha256: sha256(fit2.bytes) }, { ...install(fit2), ...by });
    c.step(s, 'install', ask, { ...install(fit2), ...by, processor: 'x86_64' });
    c.step(s, 'install', ask, { ...install(fit1), ...by });
    for (const p of [ask2, terms2, odd2]) c.step(s, 'install', ask, { ...install(p), ...by });
    c.step(
      s,
      'install',
      { ok: true, sha256: sha256(odd2.bytes) },
      { ...install(odd2), installed: 1 },
    );
  },
);
vector('paused-another', 'A pause of another revision', (c) => {
  c.feed();
  c.w.approve({ packages: BASIC });
  c.w.status({
    now: { paused: [{ id: eq3.id, revision: 2, way: 'maker', reason: 'Gone', since: iso(T0) }] },
  });
  c.w.publish();
  c.step(c.serve(), 'install', { ok: true, sha256: sha256(eq3.bytes) }, install(eq3));
});
vector(
  'wrong-name',
  "A picture whose name is another file's digest; a path of no form the specification gives",
  (c) => {
    const at = `media/${gate1.id}/${'0'.repeat(64)}.webp`;
    c.feed();
    basic(c, {
      media: [
        { path: at, bytes: picture.bytes },
        { path: `media/${gate1.id}/window.webp`, bytes: picture.bytes },
      ],
    });
    const s = c.serve();
    c.step(s, 'lookup', { refused: 'disagrees' }, { path: at });
    c.step(s, 'lookup', { found: false }, { path: `media/${gate1.id}/window.webp` });
    c.step(s, 'lookup', { found: false }, { path: 'catalog/1.json' });
  },
);

// Files that aren't there, or aren't what they should be (§6).
for (const [name, gone] of [
  ['timestamp', 'timestamp.json'],
  ['snapshot', '1.snapshot.json'],
  ['approval', '1.targets.json'],
])
  vector(`missing-${name}`, `The host has no ${gone}`, (c) => {
    c.feed();
    basic(c);
    c.w.remove(gone);
    c.step(c.serve(), 'refresh', { refused: 'missing' });
  });
vector('missing-package', "The host doesn't have a package it names", (c) => {
  c.feed();
  basic(c);
  c.w.remove(`../targets/packages/${eq3.id}/${sha256(eq3.bytes)}.3.klang-package`);
  c.step(c.serve(), 'install', { refused: 'missing' }, install(eq3));
});
for (const path of ['catalog/1.json', 'policy.json', 'bins/index.json'])
  vector(`without-${path.split(/[/.]/)[0]}`, `The approval signs no ${path}`, (c) => {
    c.feed();
    basic(c, { without: [path] });
    c.step(c.serve(), 'refresh', { refused: 'missing' });
  });
vector('timestamp-not-json', "A timestamp that isn't JSON", (c) => {
  c.feed();
  c.w.approve({ packages: BASIC });
  c.w.status();
  c.w.publish({ badTimestamp: Buffer.from('<html>') });
  c.step(c.serve(), 'refresh', { refused: 'malformed' });
});
vector('root-loose', 'A root without consistent snapshots', (c) => {
  c.feed();
  c.w.v.root = 0;
  c.root1 = c.w.root({ consistent: false });
  basic(c);
  c.step(c.serve(), 'refresh', { refused: 'malformed' });
});
vector('two-digests', 'A package target with another digest beside its SHA-256', (c) => {
  c.feed();
  basic(c, { hashes: { [E]: { sha512: 'f'.repeat(128) } } });
  c.step(c.serve(), 'install', { refused: 'malformed' }, install(eq3));
});
vector('snapshot-drops', 'A snapshot that drops a name it had', (c) => {
  c.feed();
  basic(c);
  const s1 = c.serve();
  c.w.status();
  c.w.publish({ drop: ['bin-0.json'] });
  const s2 = c.serve();
  c.step(s1, 'refresh', { ok: true });
  c.step(s2, 'refresh', { refused: 'version' });
});
const policyWith = (o) => ({ ...policyOf(BASIC, iso(T0)), ...o });
for (const [name, says, o, refused] of [
  ['policy-newer', 'A policy of another version', { format: 'klang-policy/2' }, 'newer'],
  [
    'policy-requires',
    'A policy that requires a word no reader knows',
    { requires: ['a-later-rule'] },
    'newer',
  ],
  ['policy-malformed', 'A policy without its withdrawals', { withdrawn: undefined }, 'malformed'],
  [
    'policy-hidden-text',
    'A withdrawal whose text turns itself around',
    {
      withdrawn: [
        { sha256: '0'.repeat(64), id: null, revision: null, say: 'safe \u202e not', at: iso(T0) },
      ],
    },
    'malformed',
  ],
])
  vector(name, says, (c) => {
    c.feed();
    basic(c, { policy: policyWith(o) });
    c.step(c.serve(), 'install', { refused }, install(gate1));
  });
vector('policy-more', 'A policy with a member no reader knows', (c) => {
  c.feed();
  basic(c, { policy: policyWith({ mood: 'calm', requires: [] }) });
  c.step(c.serve(), 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
});
vector('status-newer', 'A status of another version', (c) => {
  c.feed();
  basic(c, {}, { now: { format: 'klang-status/2' } });
  c.step(c.serve(), 'install', { refused: 'newer' }, install(gate1));
});
vector('index-malformed', 'A bin index without the plugins role', (c) => {
  c.feed();
  basic(c, { index: ({ plugins, ...rest }) => rest });
  c.step(c.serve(), 'refresh', { refused: 'malformed' });
});
vector('catalog-malformed', 'A catalog without its packages', (c) => {
  c.feed();
  basic(c, { catalog: { format: 'klang-catalog/1', part: 1 } });
  c.step(c.serve(), 'offered', { refused: 'malformed' });
});

// The rest of the shape (§1.1, §3.1).
vector('not-terminating', "A status delegation that doesn't end the search", (c) => {
  c.feed();
  basic(c, { terminating: false });
  c.step(c.serve(), 'refresh', { refused: 'delegations' });
});
vector('bin-delegates', 'A bin that delegates further', (c) => {
  c.feed();
  basic(c, { binDelegates: true });
  c.step(c.serve(), 'install', { refused: 'delegations' }, install(gate1));
});
vector('status-delegates', 'A status role that delegates further', (c) => {
  c.feed();
  basic(c, {}, { delegates: true });
  c.step(c.serve(), 'install', { refused: 'delegations' }, install(gate1));
});
for (const folder of ['media', 'files'])
  vector(`top-${folder}`, `The approval signs a path of ${folder}/ at the top`, (c) => {
    c.feed();
    basic(c, { extraTop: [hosted(folder, gate1.id, Buffer.from('x'), 'zip')] });
    c.step(c.serve(), 'refresh', { refused: 'top' });
  });
vector('too-many-bins', 'A plugins role of 2^15 bins', (c) => {
  c.feed();
  basic(c, { plugins: { succinct: { bit_length: 15 } } });
  c.step(c.serve(), 'install', { refused: 'delegations' }, install(gate1));
});
vector(
  'held-plugins',
  'A reader holds plugins; the approval signs another at the same version; the online snapshot keeps naming the old one',
  (c) => {
    c.feed();
    basic(c);
    const s1 = c.serve();
    const length = c.w.read('1.plugins.json').length;
    basic(c, { index: (x) => ({ ...x, plugins: { version: 1, signed: '0'.repeat(64) } }) });
    const s2 = c.serve();
    void length;
    c.step(s1, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
    c.step(s2, 'install', { refused: 'bins' }, install(gate1));
  },
);

// Clocks and keys (§5.1).
vector('before-built', "A clock earlier than the reader's own build", (c) => {
  c.feed();
  basic(c);
  c.built = T0 + DAY;
  const s = c.serve();
  c.step(s, 'refresh', { refused: 'clock' });
  c.step(s, 'refresh', { ok: true }, { now: T0 + DAY });
});
vector('clock-status', 'A stored status beyond the ceiling, after the clock went back', (c) => {
  c.feed();
  c.w.approve({ packages: BASIC });
  c.w.status();
  c.w.publish({ timestampExpires: iso(T0 + 5 * DAY), snapshotExpires: iso(T0 + 5 * DAY) });
  const s = c.serve();
  c.step(s, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  c.step(s, 'refresh', { ok: true }, { now: T0 - 2 * DAY });
  c.step(s, 'install', { refused: 'clock' }, { ...install(gate1), now: T0 - 2 * DAY });
});
vector(
  'clock-ahead-recovered',
  "A thief's long-lasting files, stored while the clock ran ahead; root and a new approval replace the online key, and the feed reads again",
  (c) => {
    const w = c.feed();
    basic(c);
    const s1 = c.serve();
    const far = iso(T0 + 40 * DAY);
    w.status({ expires: far });
    w.publish({ timestampExpires: far, snapshotExpires: far });
    const thief = c.serve();
    w.onlineKey = makeKey('ed25519');
    w.root();
    w.approve({ packages: BASIC });
    w.status();
    w.publish();
    const s3 = c.serve();
    c.step(
      thief,
      'install',
      { ok: true, sha256: sha256(gate1.bytes) },
      { ...install(gate1), now: T0 + 35 * DAY },
    );
    c.step(s1, 'refresh', { refused: 'clock' });
    c.step(s3, 'install', { ok: true, sha256: sha256(gate1.bytes) }, install(gate1));
  },
);
for (const [name, says, make, action] of [
  [
    'snapshot',
    'A snapshot over 4 MiB',
    (c) => {
      c.w.approve({ packages: BASIC });
      c.w.status();
      c.w.publish({ snapshotPad: 4_200_000 });
    },
    'refresh',
  ],
  [
    'bins-index',
    'A bin index over 4 MiB',
    (c) => basic(c, { index: (x) => ({ ...x, pad: 'x'.repeat(4_200_000) }) }),
    'refresh',
  ],
  [
    'status',
    'A status/now.json over 1 MiB',
    (c) => basic(c, {}, { now: { pad: 'x'.repeat(1_100_000) } }),
    'install',
  ],
])
  vector(`too-large-${name}`, says, (c) => {
    c.feed();
    make(c);
    c.step(c.serve(), action, { refused: 'too-large' }, action === 'install' ? install(gate1) : {});
  });

// Settled when the same reviewer looked at the fixes.
vector(
  'refresh-remembers',
  'A refresh alone sees a status that withdraws and calls unfit; the next status says neither',
  (c) => {
    const two = realPackage(gate1.id, 2);
    const all = [gate1, two, eq3];
    const policy = policyOf(all, iso(T0));
    policy.packages[gate1.id].byItself = [{ revision: 2, from: [1], for: ['arm64'] }];
    c.feed();
    c.w.approve({ packages: all, policy });
    c.w.status({
      now: {
        withdrawn: [{ sha256: eq3.file, reason: 'Found harmful', since: iso(T0) }],
        unfit: [{ id: gate1.id, revision: 2, reason: 'Crashes a host', since: iso(T0) }],
      },
    });
    c.w.publish();
    const s1 = c.serve();
    c.w.status();
    c.w.publish();
    const s2 = c.serve();
    c.step(s1, 'refresh', { ok: true });
    c.step(s2, 'install', { refused: 'withdrawn' }, install(eq3));
    c.step(s2, 'install', { refused: 'ask' }, { ...install(two), installed: 1, byItself: true });
  },
);
vector(
  'one-bad-target',
  'A bin with one target of two digests: the others of that bin install',
  (c) => {
    c.feed({ bits: 1 });
    basic(c, { hashes: { [E]: { sha512: 'f'.repeat(128) } } });
    const s = c.serve();
    const beside = [gate1, comp2].filter(
      (p) => binOf(c.w, `packages/${p.id}/${p.revision}.klang-package`) === binOf(c.w, E),
    );
    if (!beside.length) throw new Error('nothing shares the bin');
    c.step(s, 'install', { refused: 'malformed' }, install(eq3));
    for (const p of beside) c.step(s, 'install', { ok: true, sha256: sha256(p.bytes) }, install(p));
  },
);
vector('unsigned-root', 'A second root nobody signed, naming klang-feed/2', (c) => {
  const w = c.feed();
  basic(c);
  const thief = [makeKey(), makeKey()];
  w.root({ feed: 'klang-feed/2', signers: thief });
  c.step(c.serve(), 'refresh', { refused: 'signature' });
});
for (const [role, action] of [
  ['targets', 'refresh'],
  ['status', 'install'],
  ['plugins', 'install'],
])
  vector(`snapshot-lacks-${role}`, `A snapshot that never named ${role}`, (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    c.w.status();
    c.w.publish({ drop: [`${role}.json`] });
    c.step(c.serve(), action, { refused: 'missing' }, action === 'install' ? install(gate1) : {});
  });
vector('second-way', "The first way hasn't the place, the second has", (c) => {
  const p = realPackage('example-audio/two-ways', 1, (m) => {
    m.install.unshift({
      how: 'source',
      data: [],
      repository: 'https://example.org/gate',
      commit: 'a'.repeat(40),
      recipe: { system: 'cmake', minimum: '3.20', options: {}, targets: ['Gate'] },
    });
  });
  c.feed();
  c.w.approve({ packages: [p] });
  c.w.status();
  c.w.publish();
  c.step(c.serve(), 'install', { ok: true, sha256: sha256(p.bytes) }, install(p));
});
vector(
  'source-by-itself',
  "An update that would be built from source, or comes from a revision it wasn't tried from",
  (c) => {
    const v = [1, 2, 3].map((n) =>
      realPackage('example-audio/built', n, (m) =>
        m.install.push({
          how: 'source',
          data: [],
          repository: 'https://example.org/gate',
          commit: 'a'.repeat(40),
          recipe: { system: 'cmake', minimum: '3.20', options: {}, targets: ['Gate'] },
        }),
      ),
    );
    const policy = policyOf(v, iso(T0));
    policy.packages[v[0].id].byItself = [{ revision: 3, from: [2], for: ['arm64'] }];
    c.feed();
    c.w.approve({ packages: v, policy });
    c.w.status();
    c.w.publish();
    const s = c.serve();
    const by = { ...install(v[2]), byItself: true };
    c.step(s, 'install', { ok: true, sha256: sha256(v[2].bytes) }, { ...by, installed: 2 });
    c.step(s, 'install', { refused: 'ask' }, { ...by, installed: 1 });
    c.step(s, 'install', { refused: 'ask' }, { ...by, installed: 2, place: 'source' });
  },
);
vector('offered-custom', 'A package whose target names another manifest than the catalog', (c) => {
  c.feed();
  basic(c, { custom: { [eq3.id]: { manifest: gate1.manifest } } });
  c.step(c.serve(), 'offered', { offered: [comp2.id, gate1.id].sort(), status: 'current' });
});
vector(
  'catalog-newer-package',
  'A catalog with a package of a later version, and one this version refuses: both are left out',
  (c) => {
    c.feed();
    const cat = catalogOf(BASIC);
    const custom = {};
    for (const [id, change] of [
      [eq3.id, { format: 'klang-package/2' }],
      [comp2.id, { product: 'a word' }],
    ]) {
      const each = cat.packages.find(({ manifest }) => manifest.id === id);
      each.manifest = { ...each.manifest, ...change };
      each.digest = sha256(Buffer.from(canonical(each.manifest)));
      custom[id] = { manifest: each.digest };
    }
    basic(c, { catalog: cat, custom });
    c.step(c.serve(), 'offered', { offered: [gate1.id], status: 'current' });
  },
);
for (const [name, says, expires] of [
  ['expires-a-day', 'A timestamp that ends on a day', '2030-01-05'],
  ['expires-by-no-clock', 'A timestamp that ends at a time of no place', '2030-01-05T00:00:00'],
])
  vector(name, `${says}: a time has one form`, (c) => {
    c.feed();
    c.w.approve({ packages: BASIC });
    c.w.status();
    c.w.publish({ timestampExpires: expires });
    c.step(c.serve(), 'refresh', { refused: 'malformed' });
  });
vector('catalog-twice', 'A catalog that holds a package twice', (c) => {
  c.feed();
  const cat = catalogOf(BASIC);
  cat.packages.push(cat.packages[0]);
  basic(c, { catalog: cat });
  c.step(c.serve(), 'offered', { refused: 'malformed' });
});
vector('catalog-nameless', 'A catalog that holds a manifest without an id', (c) => {
  c.feed();
  const cat = catalogOf(BASIC);
  cat.packages.push({ digest: '0'.repeat(64), manifest: { revision: 1 } });
  basic(c, { catalog: cat });
  c.step(c.serve(), 'offered', { refused: 'malformed' });
});
vector('catalog-part', 'A first catalog part that calls itself the second', (c) => {
  c.feed();
  basic(c, { catalog: { ...catalogOf(BASIC), part: 2 } });
  c.step(c.serve(), 'offered', { refused: 'malformed' });
});
vector('too-large-root', 'A second root over 512 KiB', (c) => {
  const w = c.feed();
  basic(c);
  w.root({ pad: 530_000 });
  c.step(c.serve(), 'refresh', { refused: 'too-large' });
});
vector('too-large-plugins', 'A plugins role over 64 KiB', (c) => {
  c.feed();
  basic(c, { plugins: { pad: 66_000 } });
  c.step(c.serve(), 'install', { refused: 'too-large' }, install(gate1));
});

rmSync(WORK, { recursive: true, force: true });
console.log('feed vectors made');
