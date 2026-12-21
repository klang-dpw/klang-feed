// A small klang-feed/1 writer for making conformance vectors: every role, and the ways a feed can be wrong. Test keys
// only; nothing here is a tool for a real feed (that is cli/klang-feed, from F3).
import { createHash, sign as cryptoSign, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import canonical from '@tufjs/canonical-json';
import { Metadata, MetadataKind, Signature } from '@tufjs/models';
import { Delegations } from '@tufjs/models/dist/delegations.js';
import { realPackage } from './packer.mjs';

const { canonicalize } = canonical;
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');
export const bodyDigest = (signed) => sha256(Buffer.from(canonicalize(signed)));
const DAY = 86_400_000;
export const PLUGIN_PATHS = ['packages/*/*/*', 'media/*/*/*', 'files/*/*/*'];
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** A test key: P-256 (DER signatures over SHA-256) or Ed25519. */
export function makeKey(kind = 'p256') {
  const p256 = kind === 'p256';
  const { publicKey, privateKey } = p256
    ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : generateKeyPairSync('ed25519');
  const json = p256
    ? {
        keytype: 'ecdsa',
        scheme: 'ecdsa-sha2-nistp256',
        keyval: { public: publicKey.export({ format: 'pem', type: 'spki' }).toString() },
      }
    : {
        keytype: 'ed25519',
        scheme: 'ed25519',
        keyval: {
          public: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'),
        },
      };
  const id = sha256(Buffer.from(canonicalize(json)));
  return {
    id,
    json,
    sign: (data) =>
      new Signature({
        keyID: id,
        sig: cryptoSign(p256 ? 'sha256' : null, data, privateKey).toString('hex'),
      }),
  };
}

function signed(kind, body, keys) {
  const m = Metadata.fromJSON(kind, { signed: body, signatures: [] });
  for (const k of keys) m.sign(k.sign, true);
  return Buffer.from(JSON.stringify(m.toJSON()));
}
const base = (type, version, expires) => ({
  _type: type,
  spec_version: '1.0.31',
  version,
  expires,
});

/**
 * One feed being written into `dir` (metadata/ and targets/), on a clock `now` (ms) the caller moves. Options let a
 * vector make it wrong on purpose: `lie` in the snapshot, other `delegations`, top-level extras, and so on.
 */
export class FeedWriter {
  constructor(dir, { now, name = 'Example Feed', bits = 4, hw = 'p256' } = {}) {
    this.dir = dir;
    this.now = now;
    this.name = name;
    this.bits = bits;
    mkdirSync(join(dir, 'metadata'), { recursive: true });
    this.rootKeys = [makeKey(hw), makeKey(hw), makeKey(hw)];
    this.rootThreshold = 2;
    this.targetsKey = makeKey(hw);
    this.onlineKey = makeKey('ed25519');
    this.v = { root: 0, targets: 0, status: 0, snapshot: 0, timestamp: 0 };
    this.bins = new Map();
    this.files = new Map();
    this.pending = [];
  }
  in(days) {
    return iso(this.now + days * DAY);
  }
  put(path, bytes) {
    const digest = sha256(bytes);
    const at = join(this.dir, 'targets', dirname(path), `${digest}.${basename(path)}`);
    mkdirSync(dirname(at), { recursive: true });
    if (!existsSync(at)) writeFileSync(at, bytes);
    return { length: bytes.length, hashes: { sha256: digest } };
  }
  /** A target's stored bytes changed under its name, as a host could. */
  overwrite(path, bytes) {
    writeFileSync(join(this.dir, 'targets', path), bytes);
  }
  write(name, bytes) {
    writeFileSync(join(this.dir, 'metadata', name), bytes);
  }
  remove(name) {
    rmSync(join(this.dir, 'metadata', name));
  }
  read(name) {
    return readFileSync(join(this.dir, 'metadata', name));
  }

  root({
    expires = this.in(365),
    signers = this.rootKeys.slice(0, this.rootThreshold),
    extraSigners = [],
    feed = 'klang-feed/1',
    consistent = true,
    pad = 0,
  } = {}) {
    this.v.root++;
    const keys = {};
    for (const k of [...this.rootKeys, this.targetsKey, this.onlineKey]) keys[k.id] = k.json;
    const role = (ks, t = 1) => ({ keyids: ks.map((k) => k.id), threshold: t });
    const bytes = signed(
      MetadataKind.Root,
      {
        ...base('root', this.v.root, expires),
        consistent_snapshot: consistent,
        keys,
        roles: {
          root: role(this.rootKeys, this.rootThreshold),
          targets: role([this.targetsKey]),
          snapshot: role([this.onlineKey]),
          timestamp: role([this.onlineKey]),
        },
        'x-klang': { feed, name: this.name },
        ...(pad ? { 'x-pad': 'x'.repeat(pad) } : {}),
      },
      [...signers, ...extraSigners],
    );
    this.write(`${this.v.root}.root.json`, bytes);
    return bytes;
  }

  /**
   * An approval of `packages` (each { id, revision, bytes, manifest digest }) plus media and files, with the catalog,
   * policy and bin index made from them. `all`: sign every bin again (a new approval key).
   */
  approve({
    packages,
    media = [],
    files = [],
    catalog,
    policy,
    extraTop = [],
    statusPaths = ['status/now.json'],
    expires = this.in(182),
    binExpires = this.in(365),
    all = false,
    binVersionsFrom = null,
    custom = {},
    swapped = false,
    terminating = true,
    without = [],
    index: indexed = (x) => x,
    binDelegates = false,
    hashes = {},
    plugins: shape = {},
    pad = 0,
  }) {
    this.v.targets++;
    const tk = this.targetsKey;
    const map = (list) =>
      Object.fromEntries(
        list.map((t) => [
          t.path,
          {
            ...withHashes(this.put(t.path, t.bytes), hashes[t.path]),
            ...(t.custom ? { custom: t.custom } : {}),
          },
        ]),
      );
    const plugins = [
      ...packages.map((p) => ({
        path: `packages/${p.id}/${p.revision}.klang-package`,
        bytes: p.bytes,
        custom: {
          klang: { id: p.id, revision: p.revision, manifest: p.manifest, ...custom[p.id] },
        },
      })),
      ...media,
      ...files,
    ];
    const succinct = { keyids: [tk.id], threshold: 1, bit_length: this.bits, name_prefix: 'bin' };
    const roles = Delegations.fromJSON({
      keys: { [tk.id]: tk.json },
      succinct_roles: succinct,
    }).succinctRoles;
    const lists = new Map(roles.getRoles().map((n) => [n, []]));
    for (const p of plugins) lists.get(roles.getRoleForTarget(p.path)).push(p);
    for (const [name, list] of lists) {
      const key = JSON.stringify(list.map((p) => [p.path, sha256(p.bytes)]));
      const was = this.bins.get(name);
      if (!all && was && was.key === key) continue;
      const version = binVersionsFrom?.[name] ?? (was?.version ?? 0) + 1;
      const bytes = signed(
        MetadataKind.Targets,
        {
          ...base('targets', version, binExpires),
          targets: map(list),
          ...(binDelegates ? { delegations: { keys: {}, roles: [] } } : {}),
        },
        [tk],
      );
      this.bins.set(name, { version, bytes, key });
      this.pending.push([`${version}.${name}.json`, bytes]);
    }
    if (all || !this.plugins) {
      const version = (this.plugins?.version ?? 0) + 1;
      const bytes = signed(
        MetadataKind.Targets,
        {
          ...base('targets', version, this.in(365)),
          targets: map(shape.targets ?? []),
          delegations: {
            keys: { [tk.id]: tk.json },
            succinct_roles: { ...succinct, ...shape.succinct },
          },
          ...(shape.pad ? { 'x-pad': 'x'.repeat(shape.pad) } : {}),
        },
        [tk],
      );
      this.plugins = { version, bytes };
      this.pending.push([`${version}.plugins.json`, bytes]);
    }
    const id = (b) => ({ version: b.version, signed: bodyDigest(JSON.parse(b.bytes).signed) });
    const index = Buffer.from(
      JSON.stringify(
        indexed({
          format: 'klang-bins/1',
          plugins: id(this.plugins),
          bins: Object.fromEntries([...this.bins].map(([n, b]) => [n, id(b)])),
        }),
      ),
    );
    const top = [
      {
        path: 'catalog/1.json',
        bytes: Buffer.from(JSON.stringify(catalog ?? catalogOf(packages))),
      },
      {
        path: 'policy.json',
        bytes: Buffer.from(JSON.stringify(policy ?? policyOf(packages, iso(this.now)))),
      },
      { path: 'bins/index.json', bytes: index },
      ...extraTop,
    ].filter((t) => !without.includes(t.path));
    const keys = { [tk.id]: tk.json, [this.onlineKey.id]: this.onlineKey.json };
    const roles_ = [
      {
        name: 'status',
        keyids: [this.onlineKey.id],
        threshold: 1,
        terminating,
        paths: statusPaths,
      },
      { name: 'plugins', keyids: [tk.id], threshold: 1, terminating: true, paths: PLUGIN_PATHS },
    ];
    this.pending.push([
      `${this.v.targets}.targets.json`,
      signed(
        MetadataKind.Targets,
        {
          ...base('targets', this.v.targets, expires),
          targets: map(top),
          delegations: { keys, roles: swapped ? roles_.reverse() : roles_ },
          'x-klang': {
            feed: 'klang-feed/1',
            source: null,
            tool: { name: 'conformance-maker', version: '1' },
          },
          // The two canonical forms write these differently: a signed body's digest is over TUF's.
          'x-forms': 'é \n \u0001 "\\"',
          ...(pad ? { 'x-pad': 'x'.repeat(pad) } : {}),
        },
        [tk],
      ),
    ]);
  }

  /** What the online status role signs: `now` is the body of status/now.json; `extra` targets beyond its path. */
  status({ now = {}, extra = [], expires = this.in(7), omitNow = false, delegates = false } = {}) {
    this.v.status++;
    const body = {
      format: 'klang-status/1',
      at: iso(this.now),
      paused: [],
      withdrawn: [],
      unfit: [],
      ...now,
    };
    const list = [
      ...(omitNow ? [] : [{ path: 'status/now.json', bytes: Buffer.from(JSON.stringify(body)) }]),
      ...extra,
    ];
    this.pending.push([
      `${this.v.status}.status.json`,
      signed(
        MetadataKind.Targets,
        {
          ...base('targets', this.v.status, expires),
          targets: Object.fromEntries(list.map((t) => [t.path, this.put(t.path, t.bytes)])),
          ...(delegates ? { delegations: { keys: {}, roles: [] } } : {}),
        },
        [this.onlineKey],
      ),
    ]);
  }

  /** Snapshot and timestamp; everything pending made visible. `lie` overrides what the snapshot says of a role. */
  publish({
    snapshotExpires = this.in(7),
    timestampExpires = this.in(7),
    lie = {},
    timestampVersion = null,
    pad = 0,
    drop = [],
    snapshotPad = 0,
    badTimestamp = null,
  } = {}) {
    this.v.snapshot++;
    this.v.timestamp = timestampVersion ?? this.v.timestamp + 1;
    for (const [n, b] of this.pending) this.write(n, b);
    for (const [n, b] of this.pending)
      this.files.set(n.replace(/^\d+\./, ''), {
        version: Number(n.split('.')[0]),
        length: b.length,
      });
    this.pending = [];
    const meta = Object.fromEntries(
      [...this.files].map(([n, f]) => [n, lie[n] ?? { version: f.version, length: f.length }]),
    );
    for (const n of drop) delete meta[n];
    const snap = signed(
      MetadataKind.Snapshot,
      {
        ...base('snapshot', this.v.snapshot, snapshotExpires),
        meta,
        ...(snapshotPad ? { 'x-pad': 'x'.repeat(snapshotPad) } : {}),
      },
      [this.onlineKey],
    );
    const ts = signed(
      MetadataKind.Timestamp,
      {
        ...base('timestamp', this.v.timestamp, timestampExpires),
        meta: {
          'snapshot.json': {
            version: this.v.snapshot,
            length: snap.length,
            hashes: { sha256: sha256(snap) },
          },
        },
        ...(pad ? { 'x-pad': 'x'.repeat(pad) } : {}),
      },
      [this.onlineKey],
    );
    this.write(`${this.v.snapshot}.snapshot.json`, snap);
    this.write('timestamp.json', badTimestamp ?? ts);
  }
}

const withHashes = (info, more) => (more ? { ...info, hashes: { ...info.hashes, ...more } } : info);

export { realPackage };
export const catalogOf = (packages) => {
  const newest = new Map();
  for (const p of packages) if ((newest.get(p.id)?.revision ?? 0) < p.revision) newest.set(p.id, p);
  return {
    format: 'klang-catalog/1',
    part: 1,
    packages: [...newest.values()].map((p) => ({ digest: p.manifest, manifest: p.manifestObject })),
  };
};
export const policyOf = (packages, at, floors = {}) => {
  const by = new Map();
  for (const p of packages)
    by.set(
      p.id,
      [...(by.get(p.id) ?? []), p.revision].sort((a, b) => a - b),
    );
  return {
    format: 'klang-policy/1',
    withdrawn: [],
    packages: Object.fromEntries(
      [...by].map(([id, revs]) => [
        id,
        {
          offered: revs.at(-1),
          earlier: revs.slice(0, -1),
          floor: floors[id] ?? revs[0],
          since: at,
          byItself: [],
        },
      ]),
    ),
  };
};
