// The reference reader of klang-package/1 for the conformance harness, first written by a reviewer from the
// specification alone. packages/package (F3) replaces it and must pass the same vectors.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { strip, valid } from './schema.mjs';

const SCHEMA = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../../../spec/package/klang-package-1.reader.schema.json'),
    'utf8',
  ),
);
class Refuse extends Error {
  constructor(kind, why) {
    super(`${kind}: ${why}`);
    this.kind = kind;
  }
}
const no = (kind, why) => {
  throw new Refuse(kind, why);
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
const NAME = /^(media|plugin)\/([0-9a-f]{64})\.([a-z0-9]{1,8})$/;
const NAMECHARS = /^[A-Za-z0-9._/-]{1,160}$/;

function local(name, crc, size) {
  const n = Buffer.from(name, 'ascii');
  const b = Buffer.alloc(30 + n.length);
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(10, 4);
  b.writeUInt16LE(0, 6);
  b.writeUInt16LE(0, 8);
  b.writeUInt16LE(0, 10);
  b.writeUInt16LE(0x0021, 12);
  b.writeUInt32LE(crc, 14);
  b.writeUInt32LE(size, 18);
  b.writeUInt32LE(size, 22);
  b.writeUInt16LE(n.length, 26);
  b.writeUInt16LE(0, 28);
  n.copy(b, 30);
  return b;
}
function central(name, crc, size, offset) {
  const n = Buffer.from(name, 'ascii');
  const b = Buffer.alloc(46 + n.length);
  b.writeUInt32LE(0x02014b50, 0);
  b.writeUInt16LE(0x030a, 4);
  b.writeUInt16LE(10, 6);
  b.writeUInt16LE(0, 8);
  b.writeUInt16LE(0, 10);
  b.writeUInt16LE(0, 12);
  b.writeUInt16LE(0x0021, 14);
  b.writeUInt32LE(crc, 16);
  b.writeUInt32LE(size, 20);
  b.writeUInt32LE(size, 24);
  b.writeUInt16LE(n.length, 28);
  b.writeUInt16LE(0, 30);
  b.writeUInt16LE(0, 32);
  b.writeUInt16LE(0, 34);
  b.writeUInt16LE(0, 36);
  b.writeUInt32LE(0x81a40000, 38);
  b.writeUInt32LE(offset, 42);
  n.copy(b, 46);
  return b;
}

/** Steps 1 to 6 of §6: the entries of a file that is exactly what a packer writes. */
function layout(f) {
  if (f.length < 22) no('not-a-package', 'too short');
  if (f.length > 0xffffffff) no('too-large', 'file');
  if (f.readUInt32LE(0) !== 0x04034b50) no('not-a-package', 'not a zip');
  const e = f.length - 22;
  if (f.readUInt32LE(e) !== 0x06054b50) no('layout', 'no end record at the end');
  const count = f.readUInt16LE(e + 10),
    size = f.readUInt32LE(e + 12);
  if (!count || count > 1024 || size > e) no('layout', 'the end record');
  const entries = [];
  for (let p = e - size; entries.length < count; ) {
    if (p + 46 > e) no('layout', 'directory');
    const length = f.readUInt16LE(p + 28);
    const name = f.toString('latin1', p + 46, Math.min(p + 46 + length, e));
    if (!NAMECHARS.test(name)) no('layout', "an entry's name");
    entries.push({ name, crc: f.readUInt32LE(p + 16), size: f.readUInt32LE(p + 24) });
    p += 46 + length;
  }
  // Write every header and the directory again, and compare.
  const headers = [],
    records = [];
  let at = 0;
  for (const x of entries) {
    const h = local(x.name, x.crc, x.size);
    headers.push([at, h]);
    records.push(central(x.name, x.crc, x.size, at));
    x.data = at + h.length;
    at = x.data + x.size;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  const directory = Buffer.concat(records);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  if (at + directory.length + 22 !== f.length) no('layout', 'length');
  if (headers.some(([o, h]) => !f.subarray(o, o + h.length).equals(h)))
    no('layout', 'a local header');
  if (!f.subarray(at).equals(Buffer.concat([directory, end]))) no('layout', 'directory');
  if (entries[0].name !== 'manifest.json') no('not-a-package', 'the first entry');
  if (entries.some((x, i) => i > 1 && x.name <= entries[i - 1].name)) no('layout', 'order');
  return entries;
}

function body(f, x) {
  // Check CRC and size against the directory (digest check of named entries happens later).
  const b = f.subarray(x.data, x.data + x.size);
  if (crc32(b) >>> 0 !== x.crc) no('digest', `crc ${x.name}`);
  return b;
}

function webpSize(b) {
  if (
    b.length < 30 ||
    b.toString('latin1', 0, 4) !== 'RIFF' ||
    b.toString('latin1', 8, 12) !== 'WEBP'
  )
    return null;
  if (b.readUInt32LE(4) + 8 !== b.length) return null;
  const tag = b.toString('latin1', 12, 16),
    d = 20;
  if (tag === 'VP8X') return [1 + b.readUIntLE(d + 4, 3), 1 + b.readUIntLE(d + 7, 3)];
  if (tag === 'VP8L') {
    if (b[d] !== 0x2f) return null;
    const v = b.readUInt32LE(d + 1);
    return [1 + (v & 0x3fff), 1 + ((v >>> 14) & 0x3fff)];
  }
  if (tag === 'VP8 ') {
    if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return null;
    return [b.readUInt16LE(d + 6) & 0x3fff, b.readUInt16LE(d + 8) & 0x3fff];
  }
  return null;
}

/** §1.4: rate, channels and frames of a FLAC, from its first 42 bytes. */
function flacForm(b) {
  if (b.length < 42 || b.toString('latin1', 0, 4) !== 'fLaC') return null;
  if ((b[4] & 0x7f) !== 0 || b.readUIntBE(5, 3) !== 34) return null;
  const bits = b.readBigUInt64BE(18);
  const frames = Number(bits & 0xfffffffffn);
  return frames ? [Number(bits >> 44n), Number((bits >> 41n) & 7n) + 1, frames] : null;
}
/** §1.4: whether these bytes begin as a MIDI file of one track that tells time in parts of a quarter. */
const isMidi = (b) =>
  b.length >= 14 &&
  b.toString('latin1', 0, 4) === 'MThd' &&
  b.readUInt32BE(4) === 6 &&
  b.readUInt16BE(8) === 0 &&
  b.readUInt16BE(10) === 1 &&
  b.readInt16BE(12) > 0;
const ENDING = { 'image/webp': 'webp', 'audio/flac': 'flac', 'audio/midi': 'mid' };
const MOST = { 'image/webp': 64 << 20, 'audio/flac': 64 << 20, 'audio/midi': 1 << 20 };

const PLAIN = /^(?:[^\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>]|[\u200c\u200d])+$/u;
const shown = (w) => (PLAIN.test(w) ? w.slice(0, 80) : 'something unreadable');
const MAKER =
  /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/releases\/download\/((?:[\w.+-]|%[0-9A-Fa-f]{2})+)\/((?:[\w.+-]|%[0-9A-Fa-f]{2})+)$/;
/** The addresses this reader fetches files from (§3.9): GitHub releases, which every reader accepts. */
const fetchesFrom = (u) =>
  u.length <= 2048 &&
  !!MAKER.exec(u)
    ?.slice(1)
    .every((part) => !/^\.{1,2}$/.test(part.replace(/%2e/gi, '.')));
const OWN = /^(?:Application Support|Audio\/Presets)\//;
const FORMATS = ['AU', 'VST3', 'CLAP'],
  CPUS = ['arm64', 'x86_64'],
  LEVELS = ['notarized', 'developer-id', 'ad-hoc', 'none'];
const isArr = Array.isArray,
  isObj = (o) => o !== null && typeof o === 'object' && !isArr(o);

/** §4: leaves out of `m` what uses words this reader doesn't know, and gives the list of what was left out. */
function leaveOut(m) {
  const left = [];
  const c = isObj(m.contents) ? m.contents : {};
  const items = (v) => (isArr(v) ? v.filter(isObj) : []);
  const unknown = (v, known) => typeof v === 'string' && !known.includes(v);
  const leave = (what, word) => {
    left.push(`${what}:${shown(word)}`);
    return false;
  };
  const elsewhere = (to) => typeof to === 'string' && !OWN.test(to);
  if (isArr(c.data)) c.data = c.data.filter((d) => !elsewhere(d?.to) || leave('folder', d.to));
  const gone = new Set();
  if (isArr(c.bundles))
    c.bundles = c.bundles.filter((b) => {
      if (!unknown(b?.format, FORMATS)) return true;
      gone.add(b.name);
      return leave('bundle', b.format);
    });
  for (const p of items(c.plugins))
    if (unknown(p.kind, ['effect', 'instrument', 'midi'])) {
      leave('kind', p.kind);
      p.kind = null;
    }
  const onlyKnown = (list) =>
    isArr(list)
      ? list.filter((x) => {
          if (!isObj(x) || !isArr(x.for) || !x.for.length) return true;
          x.for = x.for.filter((p) => !unknown(p, CPUS));
          return x.for.length > 0;
        })
      : list;
  if (isArr(m.install))
    m.install = m.install.filter((w) => {
      // With no bundle left (step 2) every way goes, whatever it holds.
      const some = !gone.size || c.bundles.length > 0;
      if (!isObj(w)) return some;
      const hadFiles = isArr(w.files) && w.files.length > 0;
      if ('files' in w) w.files = onlyKnown(w.files);
      if ('signing' in w) {
        w.signing = onlyKnown(w.signing);
        if (isArr(w.signing)) w.signing = w.signing.filter((s) => !gone.has(s?.bundle));
      }
      // Where the file may be passed on, an address this reader doesn't fetch from is none, and no loss.
      if (w.how === 'ready-made' && isObj(w.permission))
        for (const f of items(w.files))
          if (typeof f.url === 'string' && !fetchesFrom(f.url)) f.url = null;
      const permission = w.how === 'ready-made' && isObj(w.permission) ? w.permission : {};
      const words = [
        unknown(w.how, ['ready-made', 'source']) ? w.how : null,
        ...(isArr(w.requires) ? w.requires.filter((r) => typeof r === 'string') : []),
        w.how === 'source' && unknown(w.recipe?.system, ['klang', 'cmake'])
          ? w.recipe.system
          : null,
        unknown(permission.basis, ['licence', 'agreement', 'own']) ? permission.basis : null,
        unknown(permission.source?.archive, ['zip']) ? permission.source.archive : null,
        ...items(w.files).flatMap((f) => [
          unknown(f.archive, ['zip', 'dmg', 'pkg']) ? f.archive : null,
          typeof f.url === 'string' && !fetchesFrom(f.url) ? f.url : null,
        ]),
        hadFiles && !w.files.length ? 'another processor' : null,
        ...items(w.signing).map((s) => (unknown(s.level, LEVELS) ? s.level : null)),
        ...items(w.data).map((d) => (elsewhere(d.to) ? d.to : null)),
      ].filter((x) => x !== null);
      if (words.length) return leave('way', words[0]);
      if (isArr(w.gives) && w.gives.length) {
        w.gives = w.gives.filter((g) => !unknown(g, FORMATS));
        if (!w.gives.length) return false;
      }
      return some;
    });
  if (isArr(m.media)) {
    const roles = {
      'image/webp': ['interface', 'artwork'],
      'audio/flac': ['before', 'example'],
      'audio/midi': ['notes'],
    };
    m.media = m.media.filter((x) => {
      if (unknown(x?.type, Object.keys(roles))) return leave('media', x.type);
      return !unknown(x?.role, roles[x?.type] ?? []) || leave('media', x.role);
    });
    // Step 8: an example whose other side is gone.
    const sides = m.media.filter((x) => x?.role === 'before').map((x) => x.sha256);
    m.media = m.media.filter(
      (x) =>
        x?.role !== 'example' ||
        typeof x.before !== 'string' ||
        sides.includes(x.before) ||
        leave('media', 'example'),
    );
    // Step 12: where an example starts from, in a format nobody here knows.
    for (const x of m.media) if (unknown(x?.start?.format, FORMATS)) delete x.start;
  }
  // Step 10: a caution stays, whatever words it has.
  for (const look of items(m.looked)) {
    if (unknown(look.by, ['maker', 'reviewer', 'measured'])) look.by = null;
    for (const t of items(look.found))
      if (unknown(t.tell, ['page', 'before-installing'])) t.tell = 'before-installing';
  }
  if (unknown(m.provenance?.origin, ['human', 'ai-assisted', 'unknown']))
    m.provenance.origin = 'unknown';
  return left;
}

const isSet = (l) => isArr(l) && l.length >= 1 && l.every((x, i) => i === 0 || l[i - 1] < x);
/** §3.10: one writing for the names a Mac's disk takes for one. */
const onDisk = (s) =>
  s.normalize('NFD').toLowerCase().toUpperCase().normalize('NFD').toLowerCase().normalize('NFC');
const NATIVE = {
  AU: /^[0-9a-f]{8}:[0-9a-f]{8}:[0-9a-f]{8}$/,
  VST3: /^[0-9a-f]{32}$/,
  CLAP: /^[^\p{Cc}]{1,1024}$/u,
};

function rules(m) {
  const bad = (why) => no('manifest', why);
  const c = m.contents;
  const seen = (arr, key, what) => {
    const s = new Set();
    for (const x of arr) {
      const k = key(x);
      if (s.has(k)) bad(`${what} twice`);
      s.add(k);
    }
  };
  // sets
  for (const w of m.install) {
    if (w.gives !== undefined && !isSet(w.gives)) bad('gives not a set');
    for (const f of w.files ?? []) if (!isSet(f.for)) bad('for not a set');
    for (const s of w.signing ?? []) if (!isSet(s.for)) bad('for not a set');
  }
  // native ids by format
  for (const b of c.bundles)
    for (const k of b.components) if (!NATIVE[b.format].test(k.nativeId)) bad('native id');
  for (const b of c.bundles)
    if (!b.name.endsWith({ AU: '.component', VST3: '.vst3', CLAP: '.clap' }[b.format]))
      bad('bundle ending');
  // 1
  seen(
    c.bundles.flatMap((b) => b.components.map((k) => `${b.format}:${k.nativeId}`)),
    (k) => k,
    'native id',
  );
  seen(c.bundles, (b) => onDisk(b.name), 'bundle name');
  seen(c.plugins, (p) => p.name, 'plugin name');
  seen(c.data, (d) => onDisk(d.to), 'data folder');
  for (const a of c.data)
    for (const b of c.data)
      if (a !== b && onDisk(b.to).startsWith(`${onDisk(a.to)}/`)) bad('folder inside another');
  seen(m.media, (x) => x.sha256, 'media digest');
  // 7
  for (const x of m.media.filter((x) => x.role === 'example')) {
    if (!c.plugins.some((p) => p.name === x.plugin)) bad('an example of no plugin');
    const side = m.media.find((y) => y.role === 'before' && y.sha256 === x.before);
    if (side && (side.rate !== x.rate || side.channels !== x.channels || side.frames !== x.frames))
      bad('two sides that differ');
    if (x.start && !NATIVE[x.start.format].test(x.start.nativeId)) bad('a start of no component');
  }
  // 6
  const own = new Set(
    [m.product.maker, m.product.name, ...c.plugins.map((p) => p.name)].map(onDisk),
  );
  for (const d of c.data)
    if (!own.has(onDisk(d.to.replace(OWN, '').split('/')[0]))) bad('a folder of another name');
  // 2
  const pluginNames = new Set(c.plugins.map((p) => p.name));
  for (const b of c.bundles)
    for (const k of b.components) if (!pluginNames.has(k.plugin)) bad('component plugin');
  // 3
  if (m.install.length && (!m.release || m.licence.plugin === null || !c.bundles.length))
    bad('install needs release, licence, bundle');
  // 4, 5
  for (const w of m.install) {
    const given = c.bundles.filter((b) => !w.gives || w.gives.includes(b.format));
    if (!given.length) bad('way gives nothing');
    for (const d of c.data)
      if (w.data.filter((x) => x.to === d.to).length !== 1) bad('data not placed once');
    for (const x of w.data) if (!c.data.some((d) => d.to === x.to)) bad('data unknown folder');
    if (w.how !== 'ready-made') continue;
    seen(w.files, (f) => f.sha256, 'file digest');
    for (const f of w.files)
      if (f.url === null && !w.permission) bad('file without url or permission');
    const cpus = [...new Set(w.files.flatMap((f) => f.for))];
    for (const b of given)
      for (const p of cpus)
        if (w.signing.filter((s) => s.bundle === b.name && s.for.includes(p)).length !== 1)
          bad('signing coverage');
    for (const s of w.signing) {
      if (!given.some((b) => b.name === s.bundle)) bad('signing names no bundle');
      if ((s.team !== null) !== (s.level === 'notarized' || s.level === 'developer-id'))
        bad('team');
      if (s.level === 'notarized' && !s.sealed) bad('notarized not sealed');
      if (s.level === 'none' && s.sealed) bad('none sealed');
    }
  }
}

const lone = /\p{Cs}/u;
export function canonical(v, depth = 0) {
  if (depth > 32) throw new Error('too deep');
  if (v === null || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('number');
    return JSON.stringify(v);
  }
  if (typeof v === 'string') {
    if (lone.test(v)) throw new Error('lone surrogate');
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x, depth + 1)).join(',')}]`;
  const keys = Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const k of keys) {
    if (k === '__proto__') throw new Error('__proto__');
    if (lone.test(k)) throw new Error('lone');
  }
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(v[k], depth + 1)}`).join(',')}}`;
}

/** A package opened: its answer, and its manifest for whoever reads on (klang-feed/1 §5.6). */
/** A manifest's bytes read (§2 to §4): what it said, what a reader keeps of it, and what that leaves out. */
export function manifestIn(own) {
  let text, raw, again;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(own);
    raw = JSON.parse(text);
    again = canonical(raw);
  } catch (e) {
    no('manifest', e.message);
  }
  if (!isObj(raw) || typeof raw.format !== 'string' || !/^klang-package\/\d{1,6}$/.test(raw.format))
    no('not-a-package', 'format');
  if (raw.format !== 'klang-package/1') no('newer', raw.format);
  if (again !== text) no('manifest', 'not canonical');

  const m = structuredClone(raw);
  const left = leaveOut(m);
  const manifest = strip(SCHEMA, m);
  if (!valid(SCHEMA, manifest)) no('manifest', 'schema');
  rules(manifest);
  return { raw, manifest, left };
}

export function open(bytes) {
  const f = Buffer.from(bytes);
  const entries = layout(f);
  if (entries[0].size > 65_536) no('too-large', 'manifest');
  const own = body(f, entries[0]);
  const { raw, manifest, left } = manifestIn(own);

  // Every entry is one the manifest names, as it was before anything was left out.
  const named = (list) => (isArr(list) ? list.filter(isObj) : []);
  const files = named(raw.install)
    .filter((w) => w.how !== 'source')
    .flatMap((w) =>
      named(w.files).map((file) => ({ ...file, how: w.how, permitted: !!w.permission })),
    );
  const kept = new Map(manifest.media.map((x) => [x.sha256, x]));
  const rest = entries.slice(1);
  for (const type of Object.keys(ENDING)) {
    const its = rest.filter(
      (x) => x.name.startsWith('media/') && kept.get(x.name.slice(6).split('.')[0])?.type === type,
    );
    if (its.reduce((sum, x) => sum + x.size, 0) > MOST[type]) no('too-large', type);
  }
  const seen = new Set();
  for (const x of rest) {
    if (x.name === 'signature.json') {
      if (x.size > 65_536) no('too-large', 'signature');
      body(f, x);
      continue;
    }
    const [, folder, digest, ending] = NAME.exec(x.name) ?? [];
    if (!folder || seen.has(`${folder}/${digest}`)) no('unnamed', x.name);
    seen.add(`${folder}/${digest}`);
    const by = (folder === 'plugin' ? files : named(raw.media)).filter(
      (n) => n.sha256 === digest && n.bytes === x.size,
    );
    if (!by.length) no('unnamed', x.name);
    if (folder === 'plugin') {
      const known = by.filter((n) => n.how === 'ready-made');
      const alike = known.filter((n) => n.archive === ending);
      if (known.length && !alike.length) no('unnamed', 'ending');
      if (known.length && !alike.some((n) => n.permitted)) no('permission', x.name);
    } else if (
      by.some((n) => Object.keys(ENDING).some((t) => t === n.type && ENDING[t] !== ending))
    )
      no('unnamed', 'ending');
    const b = body(f, x);
    if (sha(b) !== digest) no('digest', x.name);
    const its = folder === 'media' && kept.get(digest);
    if (its?.type === 'audio/midi') {
      if (!isMidi(b)) no('digest', 'what its header says');
    } else if (its) {
      const sound = its.type === 'audio/flac';
      const says = sound ? [its.rate, its.channels, its.frames] : [its.width, its.height];
      const is = sound ? flacForm(b) : webpSize(b);
      if (says.some((x, i) => x !== is?.[i])) no('digest', 'what its header says');
    }
  }
  if (manifest.media.some((x) => !seen.has(`media/${x.sha256}`)))
    no('missing', 'a picture or sound');
  const carried = new Set([...seen].filter((x) => x.startsWith('plugin/')).map((x) => x.slice(7)));
  // Every file and source any way names, also one left out: what a withdrawal may name (klang-feed/1 §5.6).
  const allNamed = named(raw.install)
    .flatMap((w) => [...named(w.files), ...named([w.permission?.source])])
    .map((x) => x.sha256);
  return { digest: sha(own), left, manifest, carried, names: allNamed };
}

/** The harness's question. This reader checks no maker's signature, so a signed package reads as unsigned (§7). */
export function read(bytes) {
  try {
    const { digest, left } = open(bytes);
    return { ok: true, digest, left };
  } catch (e) {
    if (e instanceof Refuse) return { refused: e.kind };
    throw e;
  }
}
