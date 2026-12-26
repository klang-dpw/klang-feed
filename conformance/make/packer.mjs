// A packer of klang-package/1 for making vectors, written from spec/package/klang-package-1.md alone, and the made-up
// manifests they start from. Not a tool for real packages (that is packages/package, from F3).
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';

export const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** RFC 8785 for what manifests hold: objects, arrays, strings, integers, booleans, null. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

/** A WebP header of the given size (VP8L), with filler: all a reader looks at is the header. */
export function webp(width, height, fill = 0) {
  const body = Buffer.alloc(32, fill);
  body.writeUInt8(0x2f, 0);
  body.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 1);
  const chunk = Buffer.concat([Buffer.from('VP8L'), u32(body.length), body]);
  return Buffer.concat([Buffer.from('RIFF'), u32(4 + chunk.length), Buffer.from('WEBP'), chunk]);
}
/** A FLAC's head (STREAMINFO alone) with filler after it: all a reader looks at is the head. */
export function flac({
  rate = 48_000,
  channels = 2,
  frames = 96_000,
  fill = 0,
  more = false,
} = {}) {
  const b = Buffer.alloc(80, fill);
  b.write('fLaC', 0, 'latin1');
  b.writeUInt32BE(((more ? 0 : 0x80000000) | 34) >>> 0, 4);
  b.writeBigUInt64BE(
    (BigInt(rate) << 44n) | (BigInt(channels - 1) << 41n) | (15n << 36n) | BigInt(frames),
    18,
  );
  return b;
}
/** A MIDI file's head with an end of its track after it: all a reader looks at is the head. */
export function midi({ format = 0, tracks = 1, division = 480, fill = 0 } = {}) {
  const b = Buffer.alloc(26);
  b.write('MThd', 0, 'latin1');
  b.writeUInt32BE(6, 4);
  b.writeUInt16BE(format, 8);
  b.writeUInt16BE(tracks, 10);
  b.writeUInt16BE(division, 12);
  b.write('MTrk', 14, 'latin1');
  b.writeUInt32BE(4, 18);
  Buffer.from([fill, 0xff, 0x2f, 0]).copy(b, 22);
  return b;
}
function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}

/** The archive of §1.2, from entries [{ name, bytes }] in the order given. `tweak` changes headers to break them. */
export function zip(entries, tweak = {}) {
  const locals = [],
    central = [];
  let offset = 0;
  for (const { name, bytes } of entries) {
    const n = Buffer.from(name, 'latin1');
    const crc = (crc32(bytes) + (tweak.crcOf === name ? 1 : 0)) >>> 0;
    const common = (time) =>
      Buffer.concat([
        u16(10),
        u16(tweak.flags ?? 0),
        u16(tweak.method ?? 0),
        u16(time ?? tweak.time ?? 0),
        u16(0x0021),
        u32(crc),
        u32(bytes.length),
        u32(bytes.length),
        u16(n.length),
      ]);
    const extra = tweak.extra ?? Buffer.alloc(0);
    const local = Buffer.concat([
      u32(0x04034b50),
      common(tweak.localTime),
      u16(extra.length),
      n,
      extra,
    ]);
    central.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(0x030a),
        common(tweak.directoryTime),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0x81a40000),
        u32(offset),
        n,
      ]),
    );
    locals.push(local, bytes);
    offset += local.length + bytes.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(dir.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...locals, dir, end, tweak.trailing ?? Buffer.alloc(0)]);
}

/** A package: the manifest first, then the rest sorted. */
export function pack(manifest, rest = [], { raw = null, unsorted = false, tweak } = {}) {
  const bytes = raw ?? Buffer.from(canonical(manifest));
  const others = unsorted
    ? rest
    : [...rest].sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
  return { file: zip([{ name: 'manifest.json', bytes }, ...others], tweak), digest: sha256(bytes) };
}

export const archive = Buffer.from('the bytes of a ready-made plugin archive');

export const describing = () => ({
  format: 'klang-package/1',
  id: 'example-audio/example-gate',
  revision: 1,
  product: {
    name: 'Example Gate',
    maker: 'Example Audio',
    tagline: 'A gate with two thresholds.',
    summary: 'A gate that opens and closes at levels of your choosing.',
    description: 'Set the threshold.\nThen play.',
    features: ['Hold time up to two seconds'],
    categories: ['Gate'],
    notes: [],
  },
  links: { website: 'https://example.org/gate', manual: null, source: null },
  licence: {
    plugin: null,
    source: null,
    texts: [],
    mustAccept: false,
    copyright: null,
    thirdParty: [],
  },
  media: [],
  release: null,
  contents: { plugins: [{ name: 'Example Gate', kind: 'effect' }], bundles: [], data: [] },
  install: [],
  updates: null,
  provenance: {
    origin: 'human',
    madeWith: { name: 'conformance-maker', version: '1' },
    sources: [],
  },
});
export const bundle = (o = {}) => ({
  name: 'Example Gate.vst3',
  format: 'VST3',
  minimumMacos: '11.0',
  bytes: 1000,
  reportedVersion: '1.2.0',
  components: [
    { nativeId: 'abcdef019182faeb54696c7267743132', name: 'Example Gate', plugin: 'Example Gate' },
  ],
  ...o,
});
export const readyMade = (o = {}) => ({
  how: 'ready-made',
  data: [],
  files: [
    {
      for: ['arm64', 'x86_64'],
      archive: 'zip',
      bytes: archive.length,
      sha256: sha256(archive),
      url: 'https://github.com/example/gate/releases/download/v1.2.0/gate-macos.zip',
    },
  ],
  signing: [
    {
      bundle: 'Example Gate.vst3',
      for: ['arm64', 'x86_64'],
      level: 'notarized',
      sealed: true,
      team: 'ABCDE12345',
    },
  ],
  permission: null,
  ...o,
});
export const installing = (way = readyMade()) => {
  const m = describing();
  m.licence = {
    ...m.licence,
    plugin: 'GPL-3.0-only',
    source: 'GPL-3.0-only',
    texts: ['https://example.org/gate/LICENSE'],
  };
  m.release = {
    version: '1.2.0',
    tag: 'v1.2.0',
    publishedAt: '2026-11-02',
    notes: null,
    askFirst: null,
    alsoOffers: [],
  };
  m.contents.bundles = [bundle()];
  m.install = [way];
  return m;
};

/** A whole package as a feed offers it: installing one ready-made file from its maker's address. */
export function realPackage(id, revision, change = () => {}, carry = false) {
  const m = installing();
  m.id = id;
  m.revision = revision;
  const file = Buffer.from(`the plugin ${id} at ${revision}`);
  m.install[0].files[0].bytes = file.length;
  m.install[0].files[0].sha256 = sha256(file);
  change(m);
  const made = pack(m, carry ? [{ name: `plugin/${sha256(file)}.zip`, bytes: file }] : []);
  return {
    id,
    revision,
    manifest: made.digest,
    manifestObject: m,
    bytes: made.file,
    file: sha256(file),
    fileBytes: file,
  };
}
