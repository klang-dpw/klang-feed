// Makes the package vectors with a packer written from spec/package/klang-package-1.md alone, then breaks copies of
// them byte by byte. Each vector's answer is in answers.json.
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

const OUT = join(import.meta.dirname, '..', 'vectors', 'package');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** RFC 8785 for what manifests hold: objects, arrays, strings, integers, booleans, null. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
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
function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }

/** The archive of §1.2, from entries [{ name, bytes }] in the order given. `tweak` changes headers to break them. */
export function zip(entries, tweak = {}) {
  const locals = [], central = [];
  let offset = 0;
  for (const { name, bytes } of entries) {
    const n = Buffer.from(name, 'ascii');
    const crc = crc32(bytes);
    const common = Buffer.concat([u16(10), u16(0), u16(tweak.method ?? 0), u16(tweak.time ?? 0), u16(0x0021), u32(crc), u32(bytes.length), u32(bytes.length), u16(n.length), u16(0)]);
    const local = Buffer.concat([u32(0x04034b50), common, n]);
    central.push(Buffer.concat([u32(0x02014b50), u16(0x030a), common, u16(0), u16(0), u16(0), u32(0x81a40000), u32(offset), n]));
    locals.push(local, bytes);
    offset += local.length + bytes.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(dir.length), u32(offset), u16(0)]);
  return Buffer.concat([...locals, dir, end, tweak.trailing ?? Buffer.alloc(0)]);
}

/** A package: the manifest first, then the rest sorted. */
export function pack(manifest, rest = [], { raw = null, unsorted = false, tweak } = {}) {
  const bytes = raw ?? Buffer.from(canonical(manifest));
  const others = unsorted ? rest : [...rest].sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
  return { file: zip([{ name: 'manifest.json', bytes }, ...others], tweak), digest: sha256(bytes) };
}

const picture = webp(1280, 800, 7);
const pictureItem = { sha256: sha256(picture), bytes: picture.length, type: 'image/webp', role: 'interface', width: 1280, height: 800,
  alt: 'The window at its default settings', credit: 'Example Audio' };
const pictureEntry = { name: `media/${sha256(picture)}.webp`, bytes: picture };
const archive = Buffer.from('the bytes of a ready-made plugin archive');

const describing = () => ({
  format: 'klang-package/1', id: 'example-audio/example-gate', revision: 1,
  product: { name: 'Example Gate', maker: 'Example Audio', tagline: 'A gate with two thresholds.',
    summary: 'A gate that opens and closes at levels of your choosing.', description: 'Set the threshold.\nThen play.',
    features: ['Hold time up to two seconds'], categories: ['Gate'], notes: [] },
  links: { website: 'https://example.org/gate', manual: null, source: null },
  licence: { plugin: null, source: null, texts: [], mustAccept: false, copyright: null, thirdParty: [] },
  media: [], release: null,
  contents: { plugins: [{ name: 'Example Gate', kind: 'effect' }], bundles: [], data: [] },
  install: [], updates: null,
  provenance: { origin: 'human', madeWith: { name: 'conformance-maker', version: '1' }, sources: [] },
});
const bundle = (o = {}) => ({ name: 'Example Gate.vst3', format: 'VST3', minimumMacos: '11.0', bytes: 1000, reportedVersion: '1.2.0',
  components: [{ nativeId: 'abcdef019182faeb54696c7267743132', name: 'Example Gate', plugin: 'Example Gate' }], ...o });
const readyMade = (o = {}) => ({ how: 'ready-made', data: [],
  files: [{ for: ['arm64', 'x86_64'], archive: 'zip', bytes: archive.length, sha256: sha256(archive),
    url: 'https://github.com/example/gate/releases/download/v1.2.0/gate-macos.zip' }],
  signing: [{ bundle: 'Example Gate.vst3', for: ['arm64', 'x86_64'], level: 'notarized', sealed: true, team: 'ABCDE12345' }],
  permission: null, ...o });
const installing = (way = readyMade()) => {
  const m = describing();
  m.licence = { ...m.licence, plugin: 'GPL-3.0-only', source: 'GPL-3.0-only', texts: ['https://example.org/gate/LICENSE'] };
  m.release = { version: '1.2.0', tag: 'v1.2.0', publishedAt: '2026-11-02', notes: null, askFirst: null, alsoOffers: [] };
  m.contents.bundles = [bundle()];
  m.install = [way];
  return m;
};
const withPicture = () => { const m = describing(); m.media = [pictureItem]; return m; };

const vectors = [];
const add = (file, says, made, answer) => { vectors.push({ file, says, made, ...answer }); };
const good = (file, says, made, left = []) => add(file, says, made, { digest: made.digest, left });
const bad = (file, says, made, refused) => add(file, says, made, { refused });

good('describes.klang-package', 'A package that only describes: no install, no media', pack(describing()));
good('picture.klang-package', 'One picture', pack(withPicture(), [pictureEntry]));
good('ready-made.klang-package', 'A ready-made way at its maker\'s address', pack(installing()));
{
  const m = installing(readyMade({ files: [{ ...readyMade().files[0], url: null }], permission: { basis: 'licence', reference: null, source: null } }));
  good('carried.klang-package', 'A ready-made file carried inside, with a permission', pack(m, [{ name: `plugin/${sha256(archive)}.zip`, bytes: archive }]));
}
good('source.klang-package', 'A way to build from source', pack(installing({ how: 'source', data: [], repository: 'https://github.com/example/gate',
  commit: '9f1c2b7e0d4a6c8b1e3f5a7092b4d6e8f0a1c3d5', recipe: { system: 'cmake', minimum: '3.22', options: { GATE_FORMATS: 'VST3' }, targets: ['Gate_VST3'] } })));
{
  const m = installing();
  m['x-later'] = { anything: true };
  m.contents.bundles.push(bundle({ name: 'Example Gate.lv2', format: 'LV2', components: [{ nativeId: 'urn:example:gate', name: 'Example Gate', plugin: 'Example Gate' }] }));
  m.install.push({ how: 'registry', data: [] });
  const sound = Buffer.from('a sound');
  m.media = [{ sha256: sha256(sound), bytes: sound.length, type: 'audio/ogg', role: 'example', width: 1, height: 1, alt: 'A sound', credit: 'Example Audio' }];
  good('later-words.klang-package', 'Words of a later writer: a field, a bundle format, a way, a media type, all left out and named',
    pack(m, [{ name: `media/${sha256(sound)}.ogg`, bytes: sound }]), ['bundle:LV2', 'way:registry', 'media:audio/ogg']);
}

bad('not-a-zip.klang-package', 'Not a ZIP', { file: Buffer.from('This is a text file, and not a package at all.') }, 'not-a-package');
bad('no-manifest-first.klang-package', 'The first entry isn\'t manifest.json', { file: zip([pictureEntry]) }, 'not-a-package');
{
  const m = describing(); m.format = 'klang-package/2';
  bad('newer.klang-package', 'klang-package/2', pack(m), 'newer');
  const n = describing(); delete n.format;
  bad('no-format.klang-package', 'No format', pack(n), 'not-a-package');
}
bad('compressed.klang-package', 'An entry marked compressed', pack(describing(), [], { tweak: { method: 8 } }), 'layout');
bad('dated.klang-package', 'An entry with a time', pack(describing(), [], { tweak: { time: 0x6000 } }), 'layout');
bad('trailing.klang-package', 'Bytes after the end record', pack(describing(), [], { tweak: { trailing: Buffer.from('hidden') } }), 'layout');
{
  const a = webp(64, 64, 1), b = webp(64, 64, 2);
  const m = describing();
  m.media = [a, b].map((p) => ({ ...pictureItem, sha256: sha256(p), bytes: p.length, width: 64, height: 64 }));
  const entries = [a, b].map((p) => ({ name: `media/${sha256(p)}.webp`, bytes: p })).sort((x, y) => (x.name < y.name ? 1 : -1));
  bad('out-of-order.klang-package', 'Entries not in order', pack(m, entries, { unsorted: true }), 'layout');
}
bad('not-canonical.klang-package', 'A manifest not written canonically', pack(null, [], { raw: Buffer.from(JSON.stringify(describing(), null, 1)) }), 'manifest');
{
  const m = describing(); delete m.provenance;
  bad('missing-field.klang-package', 'A required field missing', pack(m), 'manifest');
  const t = describing(); t.product.tagline = 'A <b>bold</b> gate';
  bad('markup.klang-package', 'Markup in text', pack(t), 'manifest');
  const w = describing(); w.links.website = 'https://example.org:8443/gate';
  bad('port.klang-package', 'An address with a port', pack(w), 'manifest');
  const r = installing(); r.release = null;
  bad('install-no-release.klang-package', 'A way to install without a release', pack(r), 'manifest');
  const d = installing(); d.contents.bundles.push(bundle({ name: 'Other Gate.vst3' }));
  bad('native-id-twice.klang-package', 'A native ID named twice', pack(d), 'manifest');
  const s = installing(readyMade({ signing: [{ bundle: 'Example Gate.vst3', for: ['arm64', 'x86_64'], level: 'ad-hoc', sealed: true, team: 'ABCDE12345' }] }));
  bad('team-ad-hoc.klang-package', 'A team on an ad hoc signature', pack(s), 'manifest');
  const p = installing(readyMade({ data: [{ from: '../outside', to: 'Audio/Presets/Example Audio/Gate' }] }));
  p.contents.data = [{ to: 'Audio/Presets/Example Audio/Gate', purpose: 'Presets' }];
  bad('path-escapes.klang-package', 'A path that leads out of its folder', pack(p), 'manifest');
}
bad('unnamed-entry.klang-package', 'An entry the manifest doesn\'t name', pack(describing(), [pictureEntry]), 'unnamed');
bad('missing-picture.klang-package', 'A picture the manifest names isn\'t there', pack(withPicture()), 'missing');
bad('picture-changed.klang-package', 'A picture whose bytes aren\'t its digest', pack(withPicture(), [{ name: pictureEntry.name, bytes: webp(1280, 800, 9) }]), 'digest');
{
  const m = withPicture(); m.media = [{ ...pictureItem, width: 640 }];
  bad('picture-size.klang-package', 'A picture other than the size its manifest states', pack(m, [pictureEntry]), 'digest');
}
bad('carried-no-permission.klang-package', 'A ready-made file carried by a way with no permission',
  pack(installing(), [{ name: `plugin/${sha256(archive)}.zip`, bytes: archive }]), 'permission');
{
  const m = describing(); m.product.description = 'A long description. '.repeat(3500);
  bad('manifest-too-large.klang-package', 'A manifest over 64 KiB', pack(m), 'too-large');
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const v of vectors) writeFileSync(join(OUT, v.file), v.made.file);
writeFileSync(join(OUT, 'answers.json'), `${JSON.stringify(vectors.map(({ made, ...rest }) => rest), null, 2)}\n`);
console.log(`package vectors made: ${vectors.length}`);
