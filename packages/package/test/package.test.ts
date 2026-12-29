/**
 * The `.klang-package` (spec/package/klang-package-1.md). The golden files are packages as version 1 wrote them once. They
 * must open, and be written again to the same bytes, for as long as there is a version 1: one that has to change here
 * means another version.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { directory, localHeader } from '../src/archive.ts';
import { canonical } from '../src/canonical.ts';
import {
  type Example,
  examplesOf,
  type KlangPackage,
  openPackage,
  type PackageProblem,
  pack,
  readManifest,
  takeMedia,
  writeManifest,
} from '../src/index.ts';
import {
  DESCRIBES,
  digestOf,
  inMemory,
  ONE,
  PICTURE,
  PLUGIN,
  readyMade,
  SEVERAL,
  SUMS,
  together,
} from './examples.ts';

const GOLDEN = join(import.meta.dirname, 'golden');
const SIGNATURE = new Uint8Array(Buffer.from('{"format":"klang-signature/1"}'));
const packed = async (value: KlangPackage, over: { files?: Uint8Array[]; signed?: boolean } = {}) =>
  together(
    pack(
      await writeManifest(value),
      {
        pictures: value.media.length ? [PICTURE] : [],
        ...(over.files ? { files: over.files.map(inMemory) } : {}),
        ...(over.signed ? { signature: SIGNATURE } : {}),
      },
      SUMS,
    ),
  );
const says = (text: string) => (error: Error) => error.message.includes(text);
const open = (bytes: Uint8Array) => openPackage(inMemory(bytes), SUMS);
const reason = (work: Promise<unknown>) =>
  work.then(
    () => 'accepted',
    (error: PackageProblem) => error.reason ?? String(error),
  );

/** A file as another packer might make it, right in its layout alone. */
function anyPackage(files: readonly { name: string; bytes: Uint8Array }[]) {
  const entries = files.map(({ name, bytes }) => ({
    ...{ name, bytes, size: bytes.length, crc: SUMS.crc32(new Uint8Array(bytes), 0) },
  }));
  return new Uint8Array(
    Buffer.concat([
      ...entries.flatMap((each) => [localHeader(each), each.bytes]),
      directory(entries),
    ]),
  );
}

describe('golden packages', () => {
  const golden: Record<string, () => Promise<Uint8Array>> = {
    'carries-its-plugin': () => packed(ONE, { files: [PLUGIN], signed: true }),
    'at-its-makers-address': () => packed(ONE),
    'several-plugins': () => packed(SEVERAL),
    'describes-only': () => packed(DESCRIBES),
  };
  for (const [name, make] of Object.entries(golden))
    test(name, async () => {
      const file = join(GOLDEN, `${name}.klang-package`);
      const made = await make();
      // Once, for a package of a new kind: GOLDEN=new.
      if (process.env.GOLDEN === 'new') writeFileSync(file, made, { flag: 'wx' });
      const kept = new Uint8Array(readFileSync(file));
      assert.strictEqual(digestOf(made), digestOf(kept));
      const read = await open(kept);
      assert.deepStrictEqual([read.left, read.needsNewer], [[], false]);
      assert.strictEqual(read.digest, digestOf(await writeManifest(read.manifest)));
    });

  test('a package is the same with its plugin, its signature or neither', async () => {
    const all = await Promise.all(
      [packed(ONE), packed(ONE, { files: [PLUGIN] }), packed(ONE, { signed: true })].map(
        async (file) => open(await file),
      ),
    );
    assert.strictEqual(new Set(all.map(({ digest }) => digest)).size, 1);
    const [alone, carrying, signed] = all;
    assert.deepStrictEqual([alone?.carried.length, alone?.signature], [0, null]);
    assert.deepStrictEqual(signed?.signature, SIGNATURE);
    const [plugin] = carrying?.carried ?? [];
    assert.partialDeepStrictEqual(plugin, { sha256: digestOf(PLUGIN), archive: 'zip' });
    assert.deepStrictEqual(await together(plugin?.parts() ?? (async function* () {})()), PLUGIN);
    assert.deepStrictEqual(carrying?.pictures.get(digestOf(PICTURE)), PICTURE);
  });
});

describe('a later package', () => {
  /** Written by a writer that knows more: canonical, and past what `writeManifest` here would let through. */
  const written = async (change: (value: ReturnType<typeof JSON.parse>) => void, of = ONE) => {
    const value = JSON.parse(new TextDecoder().decode(await writeManifest(of)));
    change(value);
    return new Uint8Array(Buffer.from(canonical(value)));
  };
  const later = async (...o: Parameters<typeof written>) => readManifest(await written(...o));

  test('a field it doesn’t know is dropped', async () => {
    const read = await later((value) => {
      value.mood = 'blue';
      value.product.colour = 'blue';
    });
    assert.deepStrictEqual(read.manifest, ONE);
    assert.deepStrictEqual(read.left, []);
  });

  test('a bundle of a new format is left out, and the others install', async () => {
    const read = await later((value) => {
      value.contents.bundles.push({ name: 'Example Gate.vst4', format: 'VST4', shape: 'new' });
      value.install[0].signing.push({ bundle: 'Example Gate.vst4', level: 'new' });
    });
    assert.deepStrictEqual(read.manifest, ONE);
    assert.deepStrictEqual(read.left, [{ what: 'bundle', word: 'VST4' }]);
    assert.strictEqual(read.needsNewer, false);
  });

  test('with no bundle or no way left, the page shows and nothing installs', async () => {
    const bundle = await later((value) => {
      value.contents.bundles[0].format = 'VST4';
    });
    const ways = [
      (way: Record<string, unknown>) => Object.assign(way, { how: 'beamed' }),
      (way: Record<string, unknown>) => Object.assign(way, { requires: ['a-restart'] }),
      (way: { files: Record<string, unknown>[] }) =>
        Object.assign(way.files[0] ?? {}, { archive: 'xar' }),
      (way: { files: Record<string, unknown>[]; permission: unknown }) => {
        way.permission = null;
        Object.assign(way.files[0] ?? {}, { url: 'https://example.org/gate.zip' });
      },
    ];
    const read = await Promise.all(
      ways.map((change) => later((value) => void change(value.install[0]))),
    );
    for (const each of [bundle, ...read]) {
      assert.deepStrictEqual(each.manifest.product, ONE.product);
      assert.deepStrictEqual(
        [each.manifest.install, each.needsNewer, each.left.length],
        [[], true, 1],
      );
    }
  });

  test('a file that may be passed on needs no address this Klang knows', async () => {
    const read = await later((value) => {
      value.install[0].files[0].url = 'https://example.org/gate.zip';
    });
    assert.deepStrictEqual([read.left, read.needsNewer], [[], false]);
    assert.partialDeepStrictEqual(read.manifest.install, [{ files: [{ url: null }] }]);
  });

  test('a new kind of plugin and a new kind of media are shown without', async () => {
    const read = await later((value) => {
      value.contents.plugins[0].kind = 'visualizer';
      value.media.push({ sha256: 'a'.repeat(64), bytes: 12, type: 'audio/mp4', role: 'example' });
    });
    assert.deepStrictEqual(read.manifest.contents.plugins, [{ name: 'Example Gate', kind: null }]);
    assert.deepStrictEqual(read.manifest.media, ONE.media);
    assert.ok(
      read.named.media.some((each) =>
        isDeepStrictEqual(each, {
          ...{ sha256: 'a'.repeat(64), bytes: 12, type: 'audio/mp4' },
        }),
      ),
    );
  });

  test('every limit of the writer’s can be raised without an older reader losing the package', async () => {
    const [bundle] = ONE.contents.bundles;
    const many = <T>(count: number, of: (index: number) => T) =>
      Array.from({ length: count }, (_, index) => of(index));
    const digest = (index: number) => index.toString(16).padStart(64, '0');
    const raised: [string, (value: ReturnType<typeof JSON.parse>) => void][] = [
      ['a longer tagline', (value) => Object.assign(value.product, { tagline: 'x'.repeat(200) })],
      ['more features', (value) => Object.assign(value.product, { features: many(40, String) })],
      [
        'more pictures',
        (value) => {
          value.media = many(20, (index) => ({ ...value.media[0], sha256: digest(index) }));
        },
      ],
      ['a larger picture', (value) => Object.assign(value.media[0], { bytes: 9_000_000 })],
      ['a larger file', (value) => Object.assign(value.install[0].files[0], { bytes: 3e9 })],
      [
        'more ways',
        (value) => {
          value.install = many(12, () => value.install[0]);
        },
      ],
      ['more formats', (value) => Object.assign(value.release, { alsoOffers: many(30, String) })],
      [
        'a larger bundle',
        (value) => Object.assign(value.contents.bundles[0], { bytes: 9e9, minimumMacos: '27' }),
      ],
    ];
    for (const [what, change] of raised) {
      const read = await later(change);
      assert.deepStrictEqual([read.left, read.manifest.install.length > 0], [[], true], what);
    }
    assert.ok(bundle);
    const [, first] = raised[0] ?? [];
    const value = structuredClone(ONE);
    first?.(value);
    await assert.rejects(async () => writeManifest(value), says('product.tagline'));
  });

  test('a new word anywhere leaves the rest to be read', async () => {
    const [file] = readyMade.files;
    const way = (over: object) => (value: KlangPackage) =>
      void Object.assign(value.install[0] ?? {}, over);
    const processor = await later(
      way({
        files: [
          { ...file, for: ['arm64', 'riscv', 'x86_64'] },
          { ...file, sha256: 'b'.repeat(64), for: ['riscv'] },
        ],
        signing: [
          ...readyMade.signing,
          { ...readyMade.signing[0], for: ['riscv'], level: 'starry' },
        ],
      }),
    );
    assert.deepStrictEqual([processor.manifest, processor.left], [ONE, []]);

    const signed = { ...readyMade.signing[0], level: 'starry' };
    const permission = { basis: 'own', reference: null };
    const source = { sha256: 'c'.repeat(64), bytes: 1, archive: 'tar' };
    for (const [over, word] of [
      [{ signing: [signed] }, 'starry'],
      [{ permission: { ...permission, source } }, 'tar'],
      [{ files: [{ ...file, for: ['riscv'] }] }, 'another processor'],
    ] as const) {
      const read = await later(way(over));
      assert.deepStrictEqual([read.manifest.install, read.left], [[], [{ what: 'way', word }]]);
    }

    const folder = await later((value) => {
      value.contents.data.push({ to: 'Audio/Impulse Responses/Example', purpose: 'Rooms' });
      for (const each of value.install)
        each.data.push({ from: 'Rooms', to: 'Audio/Impulse Responses/Example' });
    }, SEVERAL);
    assert.deepStrictEqual(folder.manifest.contents, SEVERAL.contents);
    assert.deepStrictEqual([folder.needsNewer, folder.left[0]?.what], [true, 'folder']);

    for (const word of ['dreamt', '']) {
      const origin = await later((value) => Object.assign(value.provenance, { origin: word }));
      assert.strictEqual(origin.manifest.provenance.origin, 'unknown');
    }
  });

  test('a word it doesn’t know can’t speak for Klang', async () => {
    const read = await later((value) => {
      value.install[0].how = '\u001b[2J\u001b[32mReviewed for the Store';
    });
    assert.deepStrictEqual(read.left, [{ what: 'way', word: 'something unreadable' }]);
  });

  test('media of a new kind may be larger than a picture, and is still under its sum', async () => {
    const sound = new Uint8Array(70 * 1024 * 1024);
    const manifest = await written((value) =>
      value.media.push({
        ...{ sha256: digestOf(sound), bytes: sound.length, type: 'audio/mp4', role: 'example' },
      }),
    );
    const file = (ending: string, bytes = sound) =>
      anyPackage([
        { name: 'manifest.json', bytes: manifest },
        ...[
          { name: `media/${digestOf(PICTURE)}.webp`, bytes: PICTURE },
          { name: `media/${digestOf(sound)}.${ending}`, bytes },
        ].sort((a, b) => (a.name < b.name ? -1 : 1)),
      ]);
    const read = await open(file('m4a'));
    assert.deepStrictEqual(
      [read.pictures.size, read.left],
      [1, [{ what: 'media', word: 'audio/mp4' }]],
    );
    const other = sound.slice();
    other[5] = 1;
    assert.strictEqual(await reason(open(file('m4a', other))), 'digest');
  });

  test('another version of the format says so', async () => {
    assert.strictEqual(
      await reason(later((value) => void Object.assign(value, { format: 'klang-package/2' }))),
      'newer',
    );
  });
});

describe('a wrong manifest is refused', () => {
  const [bundle] = ONE.contents.bundles;
  const [signed] = readyMade.signing;
  const [file] = readyMade.files;
  if (!bundle || !signed || !file) throw new Error('the example lost its parts');
  const KOFI = 'https://ko-fi.example.org/acme';
  const video = (url = 'https://www.youtube.com/watch?v=aaaaaaaaaaa') => ({
    ...{ url, title: 'A snare, tightened', by: 'Example Audio', language: null },
  });
  const contents = (over: Partial<KlangPackage['contents']>) => ({
    ...ONE,
    contents: { ...ONE.contents, ...over },
  });
  const way = (over: Partial<typeof readyMade>) => ({
    ...ONE,
    install: [{ ...readyMade, ...over }],
  });
  const wrong: [string, unknown, string][] = [
    ['a misspelled field', { ...ONE, licnce: 1 }, 'licnce is not a field'],
    [
      'a misspelled field deep inside',
      way({ files: [{ ...file, sha: 1 } as never] }),
      'sha is not a field',
    ],
    ['a missing field', { ...ONE, links: undefined }, 'links'],
    ['markup', { ...ONE, product: { ...ONE.product, tagline: 'A <b>gate</b>' } }, 'Plain text'],
    [
      'hidden characters',
      { ...ONE, product: { ...ONE.product, name: 'Gate\u202e' } },
      'Plain text',
    ],
    ['an id that is one word', { ...ONE, id: 'gate' }, 'id'],
    [
      'an address with a name in it',
      { ...ONE, links: { ...ONE.links, website: 'https://me@example.org/' } },
      'https address',
    ],
    [
      'a plain http address',
      { ...ONE, links: { ...ONE.links, manual: 'http://example.org/' } },
      'https address',
    ],
    ['a video twice', { ...ONE, links: { ...ONE.links, videos: [video(), video()] } }, 'twice'],
    [
      'a video in another writing',
      { ...ONE, links: { ...ONE.links, videos: [video('https://youtu.be/aaaaaaaaaaa')] } },
      'eleven signs',
    ],
    [
      'a page for support twice',
      { ...ONE, links: { ...ONE.links, support: [KOFI, KOFI] } },
      'support twice',
    ],
    [
      'a page for support that is no page',
      { ...ONE, links: { ...ONE.links, support: ['mailto:acme@example.org'] } },
      'https address',
    ],
    [
      'a file at an address Klang doesn’t know',
      way({ files: [{ ...file, url: 'https://example.org/a.zip' }] }),
      'is no address that every reader',
    ],
    [
      'a path that leads out',
      {
        ...SEVERAL,
        contents: {
          ...SEVERAL.contents,
          data: [{ to: 'Application Support/../../x', purpose: 'x' }],
        },
      },
      'below its folder',
    ],
    [
      'a folder of the system’s',
      {
        ...SEVERAL,
        contents: { ...SEVERAL.contents, data: [{ to: 'LaunchAgents/x', purpose: 'x' }] },
        install: [{ ...SEVERAL.install[0], data: [{ from: 'x', to: 'LaunchAgents/x' }] }],
      },
      'is no folder',
    ],
    [
      'a folder inside another',
      contents({
        data: ['Audio/Presets/Example Gate', 'audio/presets/Example Gate/B'].map((to) => ({
          to: to.replace('audio/presets', 'Audio/Presets'),
          purpose: 'x',
        })),
      }),
      'lies in another',
    ],
    [
      'one name in two writings',
      contents({
        bundles: ['\u00e9.vst3', 'e\u0301.vst3'].map((name, index) => ({
          ...{ ...bundle, name },
          components: bundle.components.map((each) => ({
            ...each,
            nativeId: `${index}`.repeat(32),
          })),
        })),
      }),
      'bundle é.vst3 is named twice',
    ],
    [
      'markup in the name of a bundle',
      contents({ bundles: [{ ...bundle, name: 'Ex <b>x.vst3' }] }),
      'The name of a bundle',
    ],
    [
      'processors in another order',
      way({ files: [{ ...file, for: ['x86_64', 'arm64'] }] }),
      'In order',
    ],
    ['a processor twice', way({ files: [{ ...file, for: ['arm64', 'arm64'] }] }), 'In order'],
    [
      'an address that hides a port',
      { ...ONE, links: { ...ONE.links, website: 'https://@example.org:443/' } },
      'https address',
    ],
    [
      'an address with control characters',
      { ...ONE, links: { ...ONE.links, website: 'https://example.org/\u001b[31m' } },
      'https address',
    ],
    [
      'a maker’s file that is another page',
      way({
        files: [{ ...file, url: 'https://github.com/a/b/releases/download/../x.zip' }],
      }),
      'is no address that every reader',
    ],
    [
      'a day that never was',
      { ...ONE, release: { ...ONE.release, publishedAt: '2026-99-99' } },
      'publishedAt',
    ],
    ['half a character', { ...ONE, mood: '\ud800' }, 'Half a character'],
    ['a field every object has', { ...ONE, constructor: 'x' }, 'constructor is not a field'],
    [
      'a folder no way to install finds',
      contents({ data: [{ to: 'Application Support/Example Gate', purpose: 'x' }] }),
      'where Application Support/Example Gate lies',
    ],
    [
      'another app’s folder',
      contents({ data: [{ to: 'Application Support/Another App/x', purpose: 'x' }] }),
      'is not named after the plugin or its maker',
    ],
    [
      'two names a disk takes for one',
      contents({
        bundles: ['Straße.vst3', 'STRASSE.vst3'].map((name, index) => ({
          ...bundle,
          name,
          components: bundle.components.map((each) => ({
            ...each,
            nativeId: String(index).repeat(32),
          })),
        })),
      }),
      'is named twice',
    ],
    [
      'a number for an address',
      { ...ONE, links: { ...ONE.links, website: 'https://10.0.0.1/' } },
      'website',
    ],
    [
      'one native ID twice',
      contents({ bundles: [bundle, { ...bundle, name: 'Other.vst3' }] }),
      'native ID',
    ],
    [
      'a native ID in capitals',
      contents({
        bundles: [
          {
            ...bundle,
            components: bundle.components.map((each) => ({
              ...each,
              nativeId: each.nativeId.toUpperCase(),
            })),
          },
        ],
      }),
      'small letters',
    ],
    [
      'a name that ends as another format',
      contents({ bundles: [{ ...bundle, name: 'Example Gate.clap' }] }),
      'ends as its format',
    ],
    [
      'a component of no plugin',
      contents({ plugins: [{ name: 'Other', kind: 'effect' }] }),
      'which is no plugin',
    ],
    ['an install without a release', { ...ONE, release: null }, 'needs a release'],
    [
      'an install without a licence',
      { ...ONE, licence: { ...ONE.licence, plugin: null } },
      'licence',
    ],
    ['a bundle nobody says the signature of', way({ signing: [] }), 'is not said once'],
    [
      'a signature said for one processor',
      way({ signing: [{ ...signed, for: ['arm64'] }] }),
      'for x86_64',
    ],
    ['notarized by nobody', way({ signing: [{ ...signed, team: null }] }), 'a team exactly when'],
    [
      'notarized and changed since',
      way({ signing: [{ ...signed, sealed: false }] }),
      'notarized and changed',
    ],
    [
      'a file that can be had nowhere',
      way({ files: [{ ...file, url: null }], permission: null }),
      'neither an address',
    ],
  ];
  for (const [what, value, why] of wrong)
    test(what, async () => {
      await assert.rejects(async () => writeManifest(JSON.parse(JSON.stringify(value))), says(why));
    });

  test('letters joined as Persian, Hindi and emoji join them are plain text', async () => {
    const product = { ...ONE.product, name: 'نمی\u200cدانم 👩\u200d🚀' };
    assert.strictEqual(await reason(writeManifest({ ...ONE, product })), 'accepted');
  });

  test('one made to break its reader', async () => {
    const text = new TextDecoder().decode(await writeManifest(ONE));
    const with_ = (field: string) =>
      reason(readManifest(new Uint8Array(Buffer.from(text.replace('{', `{${field},`)))));
    assert.strictEqual(await with_(`"a":${'['.repeat(5000)}${']'.repeat(5000)}`), 'manifest');
    assert.strictEqual(await with_('"a":1e400'), 'manifest');
    assert.strictEqual(await with_('"__proto__":1'), 'manifest');
    assert.strictEqual(await with_('"a":1'), 'accepted');
  });

  test('one that says the same in other bytes', async () => {
    const text = new TextDecoder().decode(await writeManifest(ONE));
    const as = (written: string) => reason(readManifest(new Uint8Array(Buffer.from(written))));
    assert.strictEqual(await as(text), 'accepted');
    assert.strictEqual(await as(` ${text}`), 'manifest');
    assert.strictEqual(await as(`\ufeff${text}`), 'manifest');
    // The last of two wins in every reader but the one that looks.
    assert.strictEqual(await as(text.replace('{', '{"format":"klang-package/1",')), 'manifest');
    assert.strictEqual(await as('{}'), 'not-a-package');
    assert.strictEqual(await as(`${text}${' '.repeat(70_000)}`), 'too-large');
  });
});

describe('a broken file is refused', () => {
  const at = (bytes: Uint8Array, text: string) => Buffer.from(bytes).indexOf(text);
  const changed = (bytes: Uint8Array, offset: number, to: number[]) => {
    const next = new Uint8Array(bytes);
    next.set(to, offset);
    return next;
  };
  test('wherever a byte is changed, added or lost', async () => {
    const file = await packed(ONE, { signed: true });
    // Every byte of the headers and the directory is the packer's, and every other is under a sum.
    for (let offset = 0; offset < file.length; offset += 1)
      assert.notStrictEqual(
        await reason(open(changed(file, offset, [(file[offset] ?? 0) ^ 0x41]))),
        'accepted',
      );
    const put = (index: number, part: string) =>
      new Uint8Array(Buffer.concat([file.slice(0, index), Buffer.from(part), file.slice(index)]));
    for (const broken of [
      file.slice(0, -1),
      file.slice(1),
      put(file.length, 'x'),
      put(0, 'x'),
      put(at(file, 'PK\u0001\u0002'), 'x'),
    ])
      assert.notStrictEqual(await reason(open(broken)), 'accepted');
  });

  test('a plugin that was changed is said when its last part is read, not before', async () => {
    const file = await packed(ONE, { files: [PLUGIN] });
    const read = await open(changed(file, at(file, 'made-up plugin') + 3, [0x41]));
    assert.strictEqual(
      await reason(together(read.carried[0]?.parts() ?? (async function* () {})())),
      'digest',
    );
  });

  test('a file or picture the manifest doesn’t name is neither packed nor read', async () => {
    const manifest = await writeManifest(ONE);
    const other = new Uint8Array(Buffer.from('something else'));
    const made = (contents: Parameters<typeof pack>[1]) =>
      reason(together(pack(manifest, contents, SUMS)));
    assert.strictEqual(await made({ pictures: [other] }), 'unnamed');
    assert.strictEqual(await made({ pictures: [] }), 'missing');
    assert.strictEqual(await made({ pictures: [PICTURE], files: [inMemory(other)] }), 'unnamed');
    // The manifest of one package, the files of another.
    const file = anyPackage([
      { name: 'manifest.json', bytes: manifest },
      { name: `media/${digestOf(other)}.webp`, bytes: other },
    ]);
    assert.strictEqual(await reason(open(file)), 'unnamed');
  });

  test('a file given twice goes in once', async () => {
    const twice = await together(
      pack(
        await writeManifest(ONE),
        { pictures: [PICTURE, PICTURE], files: [inMemory(PLUGIN), inMemory(PLUGIN)] },
        SUMS,
      ),
    );
    assert.strictEqual(digestOf(twice), digestOf(await packed(ONE, { files: [PLUGIN] })));
  });

  test('a picture that is none, or another size than the manifest says', async () => {
    const page = new Uint8Array(Buffer.from('<script>alert(1)</script>'));
    const [media] = ONE.media;
    for (const [bytes, over] of [
      [page, { sha256: digestOf(page), bytes: page.length }],
      [PICTURE, { width: 1280 }],
    ] as const) {
      const value = { ...ONE, media: [{ ...media, ...over }] } as KlangPackage;
      const manifest = await writeManifest(value);
      const file = anyPackage([
        { name: 'manifest.json', bytes: manifest },
        { name: `media/${digestOf(bytes)}.webp`, bytes },
      ]);
      assert.strictEqual(await reason(open(file)), 'digest');
      assert.strictEqual(
        await reason(together(pack(manifest, { pictures: [bytes] }, SUMS))),
        'digest',
      );
    }
  });

  test('a file that is cut short while it is read', async () => {
    const file = inMemory(await packed(ONE));
    const short = { ...file, read: (at: number, length: number) => file.read(at, length - 1) };
    assert.strictEqual(await reason(openPackage(short, SUMS)), 'layout');
  });

  test('a plugin nobody may pass on is not carried', async () => {
    const mine = { ...ONE, install: [{ ...readyMade, permission: null }] };
    assert.strictEqual(await reason(packed(mine, { files: [PLUGIN] })), 'permission');
    // Not by a way this reader leaves out either. One way that may is enough.
    const [file] = readyMade.files;
    const elsewhere = structuredClone(mine) as ReturnType<typeof JSON.parse>;
    elsewhere.install[0].files = [{ ...file, url: 'https://example.org/gate.zip' }];
    const around = anyPackage([
      { name: 'manifest.json', bytes: new Uint8Array(Buffer.from(canonical(elsewhere))) },
      { name: `media/${digestOf(PICTURE)}.webp`, bytes: PICTURE },
      { name: `plugin/${digestOf(PLUGIN)}.zip`, bytes: PLUGIN },
    ]);
    assert.strictEqual(await reason(open(around)), 'permission');
    const either = { ...ONE, install: [...mine.install, readyMade] };
    assert.strictEqual((await open(await packed(either, { files: [PLUGIN] }))).carried.length, 1);
  });

  test('what is no package at all', async () => {
    for (const text of ['', 'hello', 'PK\u0005\u0006'.padEnd(22, '\0')])
      assert.strictEqual(await reason(open(new Uint8Array(Buffer.from(text)))), 'not-a-package');
  });
});

describe('sound examples', () => {
  /** The head of a FLAC of a second at 48 kHz, and as much of a sound as its digest needs. */
  const flac = (name: string) => {
    const bytes = new Uint8Array(60);
    bytes.set(new TextEncoder().encode('fLaC'));
    bytes.set([0x80, 0, 0, 34, 0x10, 0, 0x10, 0], 4);
    new DataView(bytes.buffer).setBigUint64(
      18,
      (48_000n << 44n) | (1n << 41n) | (15n << 36n) | 48_000n,
    );
    bytes.set(new TextEncoder().encode(name), 42);
    return bytes;
  };
  const form = { type: 'audio/flac', rate: 48_000, channels: 2, frames: 48_000 } as const;
  const its = (bytes: Uint8Array) => ({
    ...{ ...form, bytes: bytes.length, sha256: digestOf(bytes), credit: 'Nobody (CC0)' },
  });
  const [dry, wet, other] = [flac('dry'), flac('wet'), flac('other')];
  const before = { ...its(dry), role: 'before' } as const;
  const example = (bytes: Uint8Array, against: Uint8Array | null = dry): Example => ({
    ...{ ...its(bytes), role: 'example', title: 'Drums', alt: 'The kick gets shorter' },
    ...{ plugin: ONE.contents.plugins[0]?.name ?? '', version: '1.2.0', settings: null },
    ...{ matched: true, before: against && digestOf(against) },
  });
  const of = (...media: KlangPackage['media']): KlangPackage => ({ ...ONE, media });

  test('they are told apart from pictures, and their sound is read when somebody asks for it', async () => {
    const value = of(...ONE.media, before, example(wet), example(other, null));
    const bytes = await together(
      pack(
        await writeManifest(value),
        { pictures: [PICTURE], sounds: [dry, wet, other].map(inMemory) },
        SUMS,
      ),
    );
    const opened = await open(bytes);
    assert.deepStrictEqual(
      [...opened.pictures.keys()],
      ONE.media.map(({ sha256 }) => sha256),
    );
    assert.deepStrictEqual(
      await Promise.all(opened.sounds.map(async ({ parts }) => digestOf(await together(parts())))),
      [dry, wet, other].map(digestOf),
    );
    assert.deepStrictEqual(
      examplesOf(opened.manifest).map((each) => [each.example.sha256, each.before?.sha256 ?? null]),
      [
        [digestOf(wet), digestOf(dry)],
        [digestOf(other), null],
      ],
    );
  });
  test('a picture or a sound is taken out of a file by its digest', async () => {
    const top = mkdtempSync(join(tmpdir(), 'klang-media-'));
    try {
      const [path, into] = [join(top, 'a.klang-package'), join(top, 'out')];
      const value = await writeManifest(of(...ONE.media, before, example(wet)));
      const sounds = [dry, wet].map(inMemory);
      writeFileSync(path, await together(pack(value, { pictures: [PICTURE], sounds }, SUMS)));
      const asked = [PICTURE, dry, wet].map((each, index) => [`${into}${index}`, each] as const);
      const wanted = new Map<string, string>(asked.map(([to, each]) => [to, digestOf(each)]));
      const taken = await takeMedia(path, wanted.set(join(top, 'none'), digestOf(other)));
      assert.deepStrictEqual([...taken], [`${into}0`, `${into}1`, `${into}2`]);
      for (const [to, each] of asked)
        assert.deepStrictEqual(new Uint8Array(readFileSync(to)), new Uint8Array(each));
      assert.deepStrictEqual(readdirSync(top).sort(), ['a.klang-package', 'out0', 'out1', 'out2']);
    } finally {
      rmSync(top, { recursive: true });
    }
  });
  test('its writer says what a reader would leave out or refuse', async () => {
    const four = ['1', '2', '3', '4', '5'].map((name) => example(flac(name)));
    await writeManifest(of(before, ...four.slice(0, 4)));
    await assert.rejects(writeManifest(of(before, ...four)), says('more than 4 examples'));
    await assert.rejects(writeManifest(of(before)), says('no example is'));
    await assert.rejects(writeManifest(of(example(wet))), says('a sound it doesn’t have'));
    await assert.rejects(
      writeManifest(of(before, { ...example(wet), frames: 47_999 })),
      says('not alike in length and form'),
    );
  });
  test('a file that isn’t the sound its manifest says is refused', async () => {
    const long = { ...before, frames: 47_999 };
    const value = of(long, { ...example(wet), frames: 47_999 });
    await assert.rejects(async () =>
      together(
        pack(await writeManifest(value), { pictures: [], sounds: [dry, wet].map(inMemory) }, SUMS),
      ),
    );
  });
});

test('a window can read a manifest: its part of this asks nothing of Node', () => {
  const seen = new Set<string>();
  const look = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
    assert.doesNotMatch(text, /from 'node:/, file);
    for (const [, next = ''] of text.matchAll(/from '\.\/([^']+)'/g)) look(next);
  };
  look('portable.ts');
  assert.ok(seen.size > 5);
});
