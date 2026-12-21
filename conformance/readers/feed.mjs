// The reference reader of klang-feed/1 for the conformance harness: tuf-js for TUF's steps, and the rules of
// spec/feed/klang-feed-1.md §5 where the spec puts them (on bytes as they arrive, or on the roles held in memory).
// packages/feed (F3) replaces it and must pass the same vectors.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import canonical from '@tufjs/canonical-json';
import { Delegations } from '@tufjs/models/dist/delegations.js';
import { BaseFetcher, Updater } from 'tuf-js';
import { DownloadHTTPError } from 'tuf-js/dist/error.js';
import { createHash } from 'node:crypto';
import { canonical as jcs, open as openPackage } from './package.mjs';

const { canonicalize } = canonical;
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
/** The digest of a signed body: over TUF's canonical form, not RFC 8785 (spec/README.md, Conventions). */
const bodyDigest = (signed) => sha256(Buffer.from(canonicalize(signed)));
const DAY = 86_400_000;
const CEILING_DAYS = 8;
const KiB = 1024, MiB = 1024 * KiB;
const PLUGIN_PATHS = ['packages/*/*/*', 'media/*/*/*', 'files/*/*/*'];
const FORBIDDEN_TOP = /^(status|packages|media|files)\//;

/** A refusal of this specification, by kind; it survives tuf-js wrapping it in its own errors' messages. */
class Refusal extends Error {
  constructor(kind, message) { super(`klang[${kind}]: ${message}`); this.kind = kind; }
}
/** The kind a reader must answer, from whatever was thrown. */
export function kindOf(error) {
  const text = `${error?.constructor?.name}: ${error?.message} ${error?.cause?.message ?? ''}`;
  const tagged = /klang\[([a-z-]+)\]/.exec(text);
  if (tagged) return tagged[1];
  if (/Unsigned|signed by/i.test(text)) return 'signature';
  if (/expired/i.test(text)) return 'expired';
  if (/BadVersion|less than current|does not match snapshot version|Expected version/i.test(text)) return 'version';
  if (/DownloadLengthMismatch|more than/i.test(text)) return 'too-large';
  if (/LengthOrHashMismatch|hash|length/i.test(text)) return 'digest';
  return `unexpected: ${text.slice(0, 300)}`;
}

/** The most a file may be, by its name in metadata/ (spec §3.4). */
function mostFor(name) {
  if (/^\d+\.root\.json$/.test(name)) return 512 * KiB;
  if (name === 'timestamp.json') return 16 * KiB;
  if (/^\d+\.snapshot\.json$/.test(name)) return 4 * MiB;
  if (/^\d+\.(targets|status)\.json$/.test(name)) return MiB;
  if (/^\d+\.plugins\.json$/.test(name)) return 64 * KiB;
  if (/^\d+\.bin-[0-9a-f]+\.json$/.test(name)) return 8 * MiB;
  return Infinity;
}
const withinCeiling = (bytes, now) => (Date.parse(JSON.parse(bytes).signed.expires) - now) / DAY <= CEILING_DAYS;

/** §1.3: every root names this version of the protocol. */
function isFeed(bytes) {
  const feed = JSON.parse(bytes).signed?.['x-klang']?.feed;
  if (typeof feed !== 'string' || !/^klang-feed\/\d{1,6}$/.test(feed)) throw new Refusal('not-a-feed', 'the root names no klang-feed version');
  if (feed !== 'klang-feed/1') throw new Refusal('newer', `the feed is ${feed}`);
}
/** §1.1: `plugins` signs nothing itself and delegates to its bins alone. */
function isPlugins(signed) {
  const s = signed.delegations?.succinct_roles;
  if (Object.keys(signed.targets).length || signed.delegations?.roles || s?.name_prefix !== 'bin' || !(s.bit_length >= 1 && s.bit_length <= 16))
    throw new Refusal('delegations', 'plugins is not of the shape the specification gives');
}

/** A FeedSource over a folder, as tuf-js's fetcher, with the rules on bytes as they arrive. */
class Source extends BaseFetcher {
  constructor(now) { super(); this.now = now; this.index = null; }
  async fetch(url) {
    const path = fileURLToPath(url);
    if (!existsSync(path)) throw new DownloadHTTPError('Failed to download', 404);
    const bytes = readFileSync(path);
    const name = basename(path);
    if (path.includes('/metadata/') && bytes.length > mostFor(name)) throw new Refusal('too-large', `${name} is larger than allowed`);
    if ((name === 'timestamp.json' || /^\d+\.(snapshot|status)\.json$/.test(name)) && !withinCeiling(bytes, this.now))
      throw new Refusal('ceiling', `${name} lasts more than ${CEILING_DAYS} days`);
    if (/^\d+\.root\.json$/.test(name)) isFeed(bytes);
    const role = name.match(/^\d+\.(plugins|bin-[0-9a-f]+)\.json$/)?.[1];
    if (role && this.index) {
      const want = role === 'plugins' ? this.index.plugins : this.index.bins[role];
      if (bodyDigest(JSON.parse(bytes).signed) !== want?.signed) throw new Refusal('bins', `${role} is not the one the approval signed`);
      if (role === 'plugins') isPlugins(JSON.parse(bytes).signed);
    }
    return new ReadableStream({ start(c) { c.enqueue(new Uint8Array(bytes)); c.close(); } });
  }
}

/** The digest of a manifest found in a catalog: over RFC 8785, as in its package. */
const manifestDigest = (manifest) => { try { return sha256(Buffer.from(jcs(manifest))); } catch { return null; } };

/** Runs `fn` with the clock at `now`: tuf-js reads the time through Date. */
async function at(now, fn) {
  const Real = globalThis.Date;
  class Fixed extends Real {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  globalThis.Date = Fixed;
  try { return await fn(); } finally { globalThis.Date = Real; }
}

const trustedSet = (updater) => {
  if (!updater.trustedSet?.targets) throw new Refusal('unexpected', 'the TUF client holds no trusted targets');
  return updater.trustedSet;
};
const held = (updater, role) => { const r = trustedSet(updater).getRole(role); return r && { version: r.signed.version, signed: bodyDigest(r.signed.toJSON()) }; };
const same = (a, b) => !!a && !!b && a.version === b.version && a.signed === b.signed;

/** A reader of one feed, keeping its trust store in `trust` across steps. */
export function open({ trust, root, floor = null }) {
  mkdirSync(join(trust, 'files'), { recursive: true });
  if (!existsSync(join(trust, 'root.json'))) writeFileSync(join(trust, 'root.json'), root);

  async function refresh(served, now) {
    isFeed(readFileSync(join(trust, 'root.json')));
    for (const n of ['timestamp', 'snapshot', 'status']) {
      const f = join(trust, `${n}.json`);
      if (existsSync(f) && !withinCeiling(readFileSync(f), now)) throw new Refusal('clock', `the stored ${n} lasts beyond the ceiling: check the clock`);
    }
    const source = new Source(now);
    const updater = new Updater({ metadataDir: trust, metadataBaseUrl: pathToFileURL(join(served, 'metadata')).href,
      targetBaseUrl: pathToFileURL(join(served, 'targets')).href, targetDir: join(trust, 'files'), fetcher: source,
      config: { rootMaxLength: 512 * KiB, timestampMaxLength: 16 * KiB, snapshotMaxLength: 4 * MiB, targetsMaxLength: 8 * MiB } });
    await updater.refresh();
    const top = trustedSet(updater).targets.signed;
    if (floor) {
      if (top.version < floor.version) throw new Refusal('floor', `targets ${top.version} is below the floor ${floor.version}`);
      if (top.version === floor.version && bodyDigest(top.toJSON()) !== floor.signed) throw new Refusal('floor', 'targets at the floor version differ from the floor');
    }
    const roles = top.delegations?.roles ? Object.values(top.delegations.roles) : [];
    const [st, pl] = roles;
    const shape = roles.length === 2 && !top.delegations.succinctRoles
      && st?.name === 'status' && st.terminating && JSON.stringify(st.paths) === JSON.stringify(['status/now.json'])
      && pl?.name === 'plugins' && pl.terminating && JSON.stringify(pl.paths) === JSON.stringify(PLUGIN_PATHS);
    if (!shape) throw new Refusal('delegations', 'targets delegates other than status and plugins as the specification says');
    if (Object.keys(top.targets).some((p) => FORBIDDEN_TOP.test(p))) throw new Refusal('top', 'the approval signs status or a plugin\'s file at the top');
    const index = JSON.parse(await target(updater, 'bins/index.json'));
    source.index = index;
    return { updater, index, top };
  }
  async function target(updater, path) {
    const info = await updater.getTargetInfo(path);
    if (!info) return null;
    return readFileSync(await updater.downloadTarget(info));
  }
  /** What is signed of a plugin's file, through plugins and its bin, under the bin rule (§5.4); null where none names it. */
  async function pluginInfo(r, path) {
    const info = await r.updater.getTargetInfo(path);
    const plugins = trustedSet(r.updater).getRole('plugins');
    if (!plugins) throw new Refusal('bins', 'no plugins role was used');
    isPlugins(plugins.signed.toJSON());
    const bin = plugins.signed.delegations.succinctRoles.getRoleForTarget(path);
    if (!same(held(r.updater, 'plugins'), r.index.plugins) || !same(held(r.updater, bin), r.index.bins[bin]))
      throw new Refusal('bins', `${bin} is not the one the approval signed`);
    return info ?? null;
  }
  const fetched = async (r, info) => readFileSync(await r.updater.downloadTarget(info));
  async function status(r, now) {
    const bytes = await target(r.updater, 'status/now.json');
    const role = trustedSet(r.updater).getRole('status');
    if (role && Date.parse(role.signed.expires) <= now) throw new Refusal('expired', 'the status has expired');
    if (!bytes) throw new Refusal('status', 'the status role signs no status/now.json');
    return JSON.parse(bytes);
  }
  const catalogParts = async (r) => {
    const parts = Object.keys(r.top.targets).filter((p) => /^catalog\/[1-9]\d*\.json$/.test(p)).sort();
    return (await Promise.all(parts.map(async (p) => JSON.parse(await target(r.updater, p))))).flatMap((c) => c.packages ?? []);
  };

  async function step({ served, now, action, path, id, revision, place, installed }) {
    return at(now, async () => {
      try {
        const r = await refresh(served, now);
        if (action === 'refresh') return { ok: true };
        if (action === 'lookup') {
          const info = await pluginInfo(r, path);
          if (info) await fetched(r, info);
          return info ? { found: true, sha256: info.hashes.sha256 } : { found: false };
        }
        const policy = JSON.parse(await target(r.updater, 'policy.json'));
        const withdrawnBy = (said) => { const all = new Set([...(policy.withdrawn ?? []), ...(said.withdrawn ?? [])].map((w) => w.sha256)); return (...digests) => digests.some((d) => all.has(d)); };
        if (action === 'offered') {
          // To look at, a feed needs no fresh status (§5.6): what an expired one said is left aside.
          const withdrawn = withdrawnBy(await status(r, now).catch(() => ({})));
          const ids = [];
          for (const { digest, manifest } of await catalogParts(r)) {
            const p = policy.packages?.[manifest?.id];
            if (!p || p.offered !== manifest.revision || manifestDigest(manifest) !== digest) continue;
            const info = await pluginInfo(r, `packages/${manifest.id}/${manifest.revision}.klang-package`);
            if (info?.custom?.klang?.manifest !== digest || manifest.revision < p.floor || withdrawn(digest, info.hashes.sha256)) continue;
            ids.push(manifest.id);
          }
          return { offered: ids.sort() };
        }
        if (action === 'install') {
          // The steps of §5.6, in order; the refresh was the first.
          const said = await status(r, now);
          if (installed !== undefined && revision < installed) throw new Refusal('older', `${id} ${installed} is installed`);
          const p = policy.packages?.[id];
          if (p && revision < p.floor) throw new Refusal('below-floor', `${id} ${revision} is below its floor ${p.floor}`);
          const info = await pluginInfo(r, `packages/${id}/${revision}.klang-package`);
          if (!info) throw new Refusal('not-found', `no package ${id} ${revision}`);
          const custom = info.custom?.klang;
          const bytes = await fetched(r, info);
          let own;
          try { own = openPackage(bytes); } catch (e) { throw new Refusal('disagrees', `the package doesn't open: ${e.message}`); }
          if (custom?.id !== id || custom.revision !== revision || own.digest !== custom.manifest || own.manifest.id !== id || own.manifest.revision !== revision)
            throw new Refusal('disagrees', 'the target, its path and the package name different things');
          const how = place === 'source' ? 'source' : 'ready-made';
          const files = (own.manifest.install.find((w) => w.how === how)?.files ?? []).map((x) => x.sha256);
          if (withdrawnBy(said)(info.hashes.sha256, own.digest, ...files)) throw new Refusal('withdrawn', `${id} ${revision} was withdrawn`);
          if ((said.paused ?? []).some((x) => x.id === id && x.revision === revision && x.way === place)) throw new Refusal('paused', `${id} ${revision} is paused`);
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
