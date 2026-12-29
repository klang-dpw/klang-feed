// The reference reader of klang-feed/1 for the conformance harness: tuf-js for TUF's steps, and the rules of
// spec/feed/klang-feed-1.md §5 where the spec puts them (on bytes as they arrive, or on the roles held in memory).
// packages/feed (F3) replaces it and must pass the same vectors.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import canonical from '@tufjs/canonical-json';
import { Metadata, MetadataKind } from '@tufjs/models';
import { BaseFetcher, Updater } from 'tuf-js';
import { DownloadHTTPError } from 'tuf-js/dist/error.js';
import { canonical as jcs, manifestIn, open as openPackage } from './package.mjs';
import { valid } from './schema.mjs';

const { canonicalize } = canonical;
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
/** The digest of a signed body: over TUF's canonical form, not RFC 8785 (spec/README.md, Conventions). */
const bodyDigest = (signed) => sha256(Buffer.from(canonicalize(signed)));
const DAY = 86_400_000;
const CEILING_DAYS = 8;
const KiB = 1024,
  MiB = 1024 * KiB;
const PLUGIN_PATHS = ['packages/*/*/*', 'media/*/*/*', 'files/*/*/*'];
const FORBIDDEN_TOP = /^(status|packages|media|files)\//;
const ID = '[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?';
/** §3.2: the paths of a plugin's files; a digest in the name is the file's own. */
const PLUGIN_FILE = new RegExp(
  `^(?:packages/${ID}/${ID}/[1-9]\\d{0,9}\\.klang-package|(?:media|files)/${ID}/${ID}/([0-9a-f]{64})\\.[a-z0-9]{1,8})$`,
);
const schema = (name) =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../../../spec/feed/schemas', `${name}.schema.json`),
      'utf8',
    ),
  );
const SCHEMAS = {
  catalog: schema('catalog'),
  policy: schema('policy'),
  bins: schema('bins'),
  status: schema('status'),
};

/** A refusal of this specification, by kind; it survives tuf-js wrapping it in its own errors' messages. */
class Refusal extends Error {
  constructor(kind, message) {
    super(`klang[${kind}]: ${message}`);
    this.kind = kind;
  }
}
/** The kind a reader must answer, from whatever was thrown. */
export function kindOf(error) {
  const text = `${error?.constructor?.name}: ${error?.message} ${error?.cause?.message ?? ''}`;
  const tagged = /klang\[([a-z-]+)\]/.exec(text);
  if (tagged) return tagged[1];
  if (/Failed to download/.test(text)) return 'missing';
  if (/Unsigned|signed by/i.test(text)) return 'signature';
  if (/expired/i.test(text)) return 'expired';
  if (
    /BadVersion|Missing file|less than current|does not match snapshot version|Expected version/i.test(
      text,
    )
  )
    return 'version';
  // The ceilings are this reader's own (Source): what tuf-js finds too long is longer than its signer states.
  if (/LengthMismatch|LengthOrHashMismatch|hash|length/i.test(text)) return 'digest';
  if (/ValueError|TypeError|SyntaxError/.test(text)) return 'malformed';
  return `unexpected: ${text.slice(0, 300)}`;
}

/** The most a file may be (§3.4): metadata by its name; a target of the feed's own by its path, the digest left out. */
function mostFor(name, path) {
  const at = path.split('/targets/')[1]?.replace(/[^/]+$/, (n) => n.slice(65));
  if (at !== undefined)
    return /^catalog\/|^policy\.json$/.test(at)
      ? 16 * MiB
      : at === 'bins/index.json'
        ? 4 * MiB
        : at === 'status/now.json'
          ? MiB
          : Infinity;
  if (/^\d+\.root\.json$/.test(name)) return 512 * KiB;
  if (name === 'timestamp.json') return 16 * KiB;
  if (/^\d+\.snapshot\.json$/.test(name)) return 4 * MiB;
  if (/^\d+\.(targets|status)\.json$/.test(name)) return MiB;
  if (/^\d+\.plugins\.json$/.test(name)) return 64 * KiB;
  if (/^\d+\.bin-[0-9a-f]+\.json$/.test(name)) return 8 * MiB;
  return Infinity;
}
const withinCeiling = (bytes, now) =>
  (Date.parse(JSON.parse(bytes).signed.expires) - now) / DAY <= CEILING_DAYS;

/** A metadata file's signed part; what is no metadata is `malformed` (§6). */
function signedOf(bytes, name) {
  let signed;
  try {
    ({ signed } = JSON.parse(bytes));
  } catch {
    /* below */
  }
  const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  if (
    signed === null ||
    typeof signed !== 'object' ||
    !time.test(signed.expires) ||
    Number.isNaN(Date.parse(signed.expires))
  )
    throw new Refusal('malformed', `${name} is not metadata`);
  return signed;
}
/** Whether a catalog's manifest is one that this reader reads (§3.1). */
function readable(manifest) {
  try {
    manifestIn(Buffer.from(jcs(manifest)));
    return true;
  } catch (e) {
    if (e.kind) return false;
    throw e;
  }
}
/** A JSON target against its schema (§3). */
function document(bytes, kind) {
  let v;
  try {
    v = JSON.parse(bytes);
  } catch {
    throw new Refusal('malformed', `the ${kind} is not JSON`);
  }
  const format = SCHEMAS[kind].properties.format.const;
  if (
    typeof v?.format === 'string' &&
    v.format !== format &&
    new RegExp(`^${format.split('/')[0]}/\\d{1,6}$`).test(v.format)
  )
    throw new Refusal('newer', v.format);
  if (Array.isArray(v?.requires) && v.requires.some((w) => typeof w === 'string'))
    throw new Refusal('newer', `the ${kind} requires ${v.requires}`);
  if (!valid(SCHEMAS[kind], v)) throw new Refusal('malformed', `the ${kind} is not of its schema`);
  return v;
}

/** §1.3: every root names this version of the protocol. */
function isFeed(bytes) {
  const root = signedOf(bytes, 'root');
  if (root.consistent_snapshot !== true)
    throw new Refusal('malformed', 'the root has no consistent snapshots');
  const feed = root['x-klang']?.feed;
  if (typeof feed !== 'string' || !/^klang-feed\/\d{1,6}$/.test(feed))
    throw new Refusal('not-a-feed', 'the root names no klang-feed version');
  if (feed !== 'klang-feed/1') throw new Refusal('newer', `the feed is ${feed}`);
}
/** §1.1: `plugins` signs nothing itself and delegates to its bins alone. */
function isPlugins(signed) {
  const s = signed.delegations?.succinct_roles;
  if (
    Object.keys(signed.targets).length ||
    signed.delegations?.roles ||
    s?.name_prefix !== 'bin' ||
    !(s.bit_length >= 1 && s.bit_length <= 14)
  )
    throw new Refusal('delegations', 'plugins is not of the shape the specification gives');
}

/** §1.1: status and the bins sign files, and delegate nothing. */
function isLeaf(signed, role) {
  if (signed.delegations) throw new Refusal('delegations', `${role} delegates further`);
}

/** A FeedSource over a folder, as tuf-js's fetcher, with the rules on bytes as they arrive. */
class Source extends BaseFetcher {
  constructor(now) {
    super();
    this.now = now;
    this.index = null;
  }
  async fetch(url) {
    const path = fileURLToPath(url);
    if (!existsSync(path)) throw new DownloadHTTPError('Failed to download', 404);
    const name = basename(path);
    if (statSync(path).size > mostFor(name, path))
      throw new Refusal('too-large', `${name} is larger than allowed`);
    const bytes = readFileSync(path);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(bytes));
        c.close();
      },
    });
    if (path.includes('/targets/')) return stream;
    const signed = signedOf(bytes, name);
    if (
      (name === 'timestamp.json' || /^\d+\.(snapshot|status)\.json$/.test(name)) &&
      !withinCeiling(bytes, this.now)
    )
      throw new Refusal('ceiling', `${name} lasts more than ${CEILING_DAYS} days`);
    if (/^\d+\.root\.json$/.test(name) && this.signed?.(bytes)) isFeed(bytes);
    const role = name.match(/^\d+\.(plugins|bin-[0-9a-f]+)\.json$/)?.[1];
    if (role && this.index) {
      const want = role === 'plugins' ? this.index.plugins : this.index.bins[role];
      if (bodyDigest(signed) !== want?.signed)
        throw new Refusal('bins', `${role} is not the one the approval signed`);
      if (role === 'plugins') isPlugins(signed);
      else isLeaf(signed, role);
    }
    if (/^\d+\.status\.json$/.test(name)) isLeaf(signed, 'status');
    return stream;
  }
}

/** The digest of a manifest found in a catalog: over RFC 8785, as in its package. */
const manifestDigest = (manifest) => {
  try {
    return sha256(Buffer.from(jcs(manifest)));
  } catch {
    return null;
  }
};

/** Runs `fn` with the clock at `now`: tuf-js reads the time through Date. */
async function at(now, fn) {
  const Real = globalThis.Date;
  class Fixed extends Real {
    constructor(...a) {
      if (a.length) super(...a);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  globalThis.Date = Fixed;
  try {
    return await fn();
  } finally {
    globalThis.Date = Real;
  }
}

/** tuf-js trips over a role the snapshot doesn't name with a bare TypeError; it wraps every other fault it finds. */
const named = (work) =>
  work.catch((e) => {
    throw e instanceof TypeError ? new Refusal('missing', 'the snapshot names no such role') : e;
  });
const trustedSet = (updater) => {
  if (!updater.trustedSet?.targets)
    throw new Refusal('unexpected', 'the TUF client holds no trusted targets');
  return updater.trustedSet;
};
const held = (updater, role) => {
  const r = trustedSet(updater).getRole(role);
  return r && { version: r.signed.version, signed: bodyDigest(r.signed.toJSON()) };
};
const same = (a, b) => !!a && !!b && a.version === b.version && a.signed === b.signed;

/** A reader of one feed, keeping its trust store in `trust` across steps. */
export function open({ trust, root, floor = null, built = 0 }) {
  mkdirSync(join(trust, 'files'), { recursive: true });
  if (!existsSync(join(trust, 'root.json'))) writeFileSync(join(trust, 'root.json'), root);

  /** §5.1: a stored file beyond the ceiling that `by` still signs says that the clock is wrong. */
  function notBeyond(role, by, now) {
    const file = join(trust, `${role}.json`);
    if (!existsSync(file)) return;
    const bytes = readFileSync(file);
    if (withinCeiling(bytes, now)) return;
    const kind = {
      timestamp: MetadataKind.Timestamp,
      snapshot: MetadataKind.Snapshot,
      status: MetadataKind.Targets,
    }[role];
    try {
      by.verifyDelegate(role, Metadata.fromJSON(kind, JSON.parse(bytes)));
    } catch {
      return;
    }
    throw new Refusal('clock', `the stored ${role} lasts beyond the ceiling: check the clock`);
  }
  /** What the statuses accepted since this approval took away (§5.6). */
  const memory = join(trust, 'remembered.json');
  const remembered = (approval) => {
    const m = existsSync(memory) ? JSON.parse(readFileSync(memory)) : null;
    return m?.approval === approval ? m : { approval, withdrawn: [], unfit: [] };
  };
  const remember = (approval, said) => {
    const was = remembered(approval);
    writeFileSync(
      memory,
      JSON.stringify({
        approval,
        withdrawn: [...new Set([...was.withdrawn, ...said.withdrawn.map((w) => w.sha256)])],
        unfit: [...new Set([...was.unfit, ...said.unfit.map((x) => `${x.id} ${x.revision}`)])],
      }),
    );
  };

  async function refresh(served, now) {
    isFeed(readFileSync(join(trust, 'root.json')));
    if (now < built) throw new Refusal('clock', 'the clock is earlier than this reader was built');
    const source = new Source(now);
    const updater = new Updater({
      metadataDir: trust,
      metadataBaseUrl: pathToFileURL(join(served, 'metadata')).href,
      targetBaseUrl: pathToFileURL(join(served, 'targets')).href,
      targetDir: join(trust, 'files'),
      fetcher: source,
      config: {
        maxRootRotations: 256,
        rootMaxLength: 512 * KiB,
        timestampMaxLength: 16 * KiB,
        snapshotMaxLength: 4 * MiB,
        targetsMaxLength: 8 * MiB,
      },
    });
    // What a root says of itself counts only once its signatures hold (§6); the TUF client refuses the others.
    source.signed = (bytes) => {
      try {
        updater.trustedSet.root.verifyDelegate(
          'root',
          Metadata.fromJSON(MetadataKind.Root, JSON.parse(bytes)),
        );
        return true;
      } catch {
        return false;
      }
    };
    // New roots first: a new online key ends what a thief had stored (§5.1).
    await updater.loadRoot();
    for (const role of ['timestamp', 'snapshot']) notBeyond(role, updater.trustedSet.root, now);
    await named(updater.refresh());
    const top = trustedSet(updater).targets.signed;
    if (floor) {
      if (top.version < floor.version)
        throw new Refusal('floor', `targets ${top.version} is below the floor ${floor.version}`);
      if (top.version === floor.version && bodyDigest(top.toJSON()) !== floor.signed)
        throw new Refusal('floor', 'targets at the floor version differ from the floor');
    }
    const roles = top.delegations?.roles ? Object.values(top.delegations.roles) : [];
    const [st, pl] = roles;
    const shape =
      roles.length === 2 &&
      !top.delegations.succinctRoles &&
      st?.name === 'status' &&
      st.terminating &&
      JSON.stringify(st.paths) === JSON.stringify(['status/now.json']) &&
      pl?.name === 'plugins' &&
      pl.terminating &&
      JSON.stringify(pl.paths) === JSON.stringify(PLUGIN_PATHS);
    if (!shape)
      throw new Refusal(
        'delegations',
        'targets delegates other than status and plugins as the specification says',
      );
    if (Object.keys(top.targets).some((p) => FORBIDDEN_TOP.test(p)))
      throw new Refusal('top', "the approval signs status or a plugin's file at the top");
    for (const path of ['catalog/1.json', 'policy.json', 'bins/index.json'])
      if (!top.targets[path]) throw new Refusal('missing', `the approval signs no ${path}`);
    const index = document(await target(updater, 'bins/index.json'), 'bins');
    source.index = index;
    const r = { updater, index, top };
    // Every refresh reads the status, so nothing it takes away passes by; what is wrong with it stops acts alone.
    r.status = await status(r, now).then(
      (said) => ({ said }),
      (fault) => ({ fault }),
    );
    return r;
  }
  const hashed = (info) => {
    if (Object.keys(info.hashes ?? {}).join() !== 'sha256')
      throw new Refusal('malformed', `${info.path} has another digest than one SHA-256`);
  };
  async function target(updater, path) {
    const info = await named(updater.getTargetInfo(path));
    if (!info) return null;
    hashed(info);
    return readFileSync(await updater.downloadTarget(info));
  }
  /** What is signed of a plugin's file, through plugins and its bin, under the bin rule (§5.4); null where none names it. */
  async function pluginInfo(r, path) {
    const form = PLUGIN_FILE.exec(path);
    if (!form) return null;
    const info = await named(r.updater.getTargetInfo(path));
    const plugins = trustedSet(r.updater).getRole('plugins');
    if (!plugins) throw new Refusal('bins', 'no plugins role was used');
    isPlugins(plugins.signed.toJSON());
    const bin = plugins.signed.delegations.succinctRoles.getRoleForTarget(path);
    if (
      !same(held(r.updater, 'plugins'), r.index.plugins) ||
      !same(held(r.updater, bin), r.index.bins[bin])
    )
      throw new Refusal('bins', `${bin} is not the one the approval signed`);
    isLeaf(trustedSet(r.updater).getRole(bin).signed.toJSON(), bin);
    if (!info) return null;
    hashed(info);
    if (form[1] && form[1] !== info.hashes.sha256)
      throw new Refusal('disagrees', `${path} is not named by its digest`);
    return info;
  }
  const fetched = async (r, info) => readFileSync(await r.updater.downloadTarget(info));
  /** The status, as step 2 of §5.6 wants it; what it withdraws is remembered. */
  async function status(r, now) {
    notBeyond('status', trustedSet(r.updater).targets, now);
    const bytes = await target(r.updater, 'status/now.json');
    const role = trustedSet(r.updater).getRole('status');
    if (role && Date.parse(role.signed.expires) <= now)
      throw new Refusal('expired', 'the status has expired');
    if (role) isLeaf(role.signed.toJSON(), 'status');
    if (!bytes) throw new Refusal('status', 'the status role signs no status/now.json');
    const said = document(bytes, 'status');
    remember(r.top.version, said);
    return said;
  }
  const catalogParts = async (r) => {
    const names = Object.keys(r.top.targets).filter((p) => /^catalog\/[1-9]\d*\.json$/.test(p));
    const parts = await Promise.all(
      names.map(async (p) => {
        const part = document(await target(r.updater, p), 'catalog');
        if (`catalog/${part.part}.json` !== p)
          throw new Refusal('malformed', `${p} calls itself part ${part.part}`);
        return part.packages;
      }),
    );
    const all = parts.flat(),
      ids = all.map((e) => e.manifest.id);
    if (new Set(ids).size !== ids.length)
      throw new Refusal('malformed', 'the catalog holds a package twice');
    return all;
  };

  /** §5.6: the first way of the package that has its files from this place, for this processor. */
  async function wayFrom(r, own, id, place, processor) {
    for (const way of own.manifest.install) {
      if (way.how === 'source' && place === 'source') return way;
      const files =
        way.how === 'ready-made' ? way.files.filter((f) => f.for.includes(processor)) : [];
      if (!files.length) continue;
      const has = {
        maker: (f) => f.url !== null,
        package: (f) => own.carried.has(f.sha256),
        feed: async (f) => (await pluginInfo(r, `files/${id}/${f.sha256}.${f.archive}`)) !== null,
      }[place];
      if (has && (await Promise.all(files.map(has))).every(Boolean)) return way;
    }
    throw new Refusal('no-way', `no way of ${id} has its files from ${place}`);
  }

  async function step({
    served,
    now,
    action,
    path,
    id,
    revision,
    place,
    installed,
    processor = 'arm64',
    goingBack = false,
    byItself = false,
  }) {
    return at(now, async () => {
      try {
        const r = await refresh(served, now);
        if (action === 'refresh') return { ok: true };
        if (action === 'lookup') {
          const info = await pluginInfo(r, path);
          if (info) await fetched(r, info);
          return info ? { found: true, sha256: info.hashes.sha256 } : { found: false };
        }
        const policy = document(await target(r.updater, 'policy.json'), 'policy');
        // Those of the policy, and of every status since this approval: the newest is remembered already.
        const withdrawn = (...digests) =>
          digests.some(
            (d) =>
              policy.withdrawn.some((w) => w.sha256 === d) ||
              remembered(r.top.version).withdrawn.includes(d),
          );
        if (action === 'offered') {
          // To look at, a feed needs no fresh status (§3.1): the answer says that the newest isn't known.
          const known = r.status.said ? 'current' : 'unknown';
          const ids = [];
          const isGone = (url) => r.status.said?.gone?.some((each) => each.url === url);
          const gone = {};
          for (const { digest, manifest } of await catalogParts(r)) {
            const p = Object.hasOwn(policy.packages, manifest.id ?? '')
              ? policy.packages[manifest.id]
              : null;
            if (!p || p.offered !== manifest.revision || manifestDigest(manifest) !== digest)
              continue;
            if (!readable(manifest)) continue;
            const info = await pluginInfo(
              r,
              `packages/${manifest.id}/${manifest.revision}.klang-package`,
            );
            if (
              info?.custom?.klang?.manifest !== digest ||
              manifest.revision < p.floor ||
              withdrawn(digest, info.hashes.sha256)
            )
              continue;
            ids.push(manifest.id);
            const { website, manual, source, videos = [], support = [] } = manifest.links;
            const its = [
              website,
              manual,
              source,
              ...manifest.licence.texts,
              ...videos.map(({ url }) => url),
              ...support,
            ].filter(isGone);
            if (its.length) gone[manifest.id] = [...new Set(its)];
          }
          return {
            offered: ids.sort(),
            status: known,
            ...(Object.keys(gone).length ? { gone } : {}),
          };
        }
        if (action === 'install') {
          // The steps of §5.6, in order; the refresh was the first.
          if (r.status.fault) throw r.status.fault;
          const { said } = r.status;
          if (installed !== undefined && revision < installed && !goingBack)
            throw new Refusal('older', `${id} ${installed} is installed`);
          const p = Object.hasOwn(policy.packages, id) ? policy.packages[id] : null;
          if (p && revision < p.floor)
            throw new Refusal('below-floor', `${id} ${revision} is below its floor ${p.floor}`);
          if (revision !== p?.offered && !p?.earlier.includes(revision))
            throw new Refusal('not-offered', `the policy names no ${id} ${revision}`);
          const info = await pluginInfo(r, `packages/${id}/${revision}.klang-package`);
          if (!info) throw new Refusal('not-found', `no package ${id} ${revision}`);
          const custom = info.custom?.klang;
          const bytes = await fetched(r, info);
          let own;
          try {
            own = openPackage(bytes);
          } catch (e) {
            throw new Refusal('disagrees', `the package doesn't open: ${e.message}`);
          }
          if (
            custom?.id !== id ||
            custom.revision !== revision ||
            own.digest !== custom.manifest ||
            own.manifest.id !== id ||
            own.manifest.revision !== revision
          )
            throw new Refusal(
              'disagrees',
              'the target, its path and the package name different things',
            );
          if (withdrawn(info.hashes.sha256, own.digest, ...own.names))
            throw new Refusal('withdrawn', `${id} ${revision} was withdrawn`);
          await wayFrom(r, own, id, place, processor);
          if (said.paused.some((x) => x.id === id && x.revision === revision && x.way === place))
            throw new Refusal('paused', `${id} ${revision} is paused`);
          if (byItself) {
            const fit = p.byItself.some(
              (x) =>
                x.revision === revision && x.from.includes(installed) && x.for.includes(processor),
            );
            const { release, licence } = own.manifest;
            if (
              !fit ||
              remembered(r.top.version).unfit.includes(`${id} ${revision}`) ||
              release.askFirst !== null ||
              licence.mustAccept ||
              place === 'source'
            )
              throw new Refusal('ask', `${id} ${revision} installs only when a person says so`);
          }
          return { ok: true, sha256: info.hashes.sha256 };
        }
        throw new Error(`no action ${action}`);
      } catch (error) {
        return { refused: kindOf(error) };
      }
    });
  }
  return { step };
}
