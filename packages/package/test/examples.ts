/** Made-up packages of every kind, and what reads and writes files for them. */
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import type { KlangPackage, ReadyMade, Source, Sums } from '../src/index.ts';

export const SUMS: Sums = {
  sha256: () => {
    const hash = createHash('sha256');
    return { update: (bytes) => void hash.update(bytes), hex: () => hash.digest('hex') };
  },
  crc32,
};
export const digestOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const inMemory = (bytes: Uint8Array): Source => ({
  size: bytes.length,
  read: async (offset, length) => new Uint8Array(bytes.slice(offset, offset + length)),
});
export async function together(parts: AsyncIterable<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const all: Uint8Array[] = [];
  for await (const part of parts) all.push(part);
  return new Uint8Array(Buffer.concat(all));
}
const made = (text: string) => new Uint8Array(new TextEncoder().encode(text));
/** One grey point, as WebP. */
export const PICTURE = new Uint8Array(
  Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'),
);
/** Not a plugin that opens: a package only says which bytes it is. */
export const PLUGIN = made('made-up plugin '.repeat(200));

const URL = 'https://github.com/example/gate';
export const readyMade: ReadyMade = {
  how: 'ready-made',
  data: [],
  files: [
    {
      for: ['arm64', 'x86_64'],
      archive: 'zip',
      bytes: PLUGIN.length,
      sha256: digestOf(PLUGIN),
      url: `${URL}/releases/download/v1.2.0/gate-macos.zip`,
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
  permission: { basis: 'own', reference: null, source: null },
};
export const ONE: KlangPackage = {
  format: 'klang-package/1',
  id: 'example-audio/example-gate',
  revision: 4,
  product: {
    name: 'Example Gate',
    maker: 'Example Audio',
    tagline: 'A gate with two thresholds.',
    summary: 'A gate that opens and closes at levels of your choosing.',
    description: 'Set the opening threshold just below the quietest hit.\n\nThen listen.',
    features: ['Hold time up to two seconds'],
    categories: ['Gate'],
    notes: [],
  },
  links: { website: 'https://example.org/gate', manual: null, source: URL },
  licence: {
    plugin: 'GPL-3.0',
    source: 'GPL-3.0',
    texts: [`${URL}/blob/v1.2.0/LICENSE`],
    mustAccept: false,
    copyright: 'Copyright 2026 Example Audio',
    thirdParty: [{ name: 'Example font', licence: null }],
  },
  media: [
    {
      sha256: digestOf(PICTURE),
      bytes: PICTURE.length,
      type: 'image/webp',
      role: 'interface',
      width: 1,
      height: 1,
      alt: 'The window at its default settings',
      credit: 'Klang',
    },
  ],
  release: {
    version: '1.2.0',
    tag: 'v1.2.0',
    publishedAt: '2026-11-02',
    notes: null,
    askFirst: null,
    alsoOffers: ['LV2'],
  },
  contents: {
    plugins: [{ name: 'Example Gate', kind: 'effect' }],
    bundles: [
      {
        name: 'Example Gate.vst3',
        format: 'VST3',
        minimumMacos: '11.0',
        bytes: 10_963_817,
        reportedVersion: '1.2.0',
        components: [
          {
            nativeId: 'abcdef019182faeb54696c7267743132',
            name: 'Example Gate',
            plugin: 'Example Gate',
          },
        ],
      },
    ],
    data: [],
  },
  install: [readyMade],
  updates: { repository: URL, tagPrefix: 'v', rolling: false },
  provenance: { origin: 'human', madeWith: { name: 'a test', version: '1' }, sources: [] },
};

/** Two plugins, with files of their own for each processor and factory presets, and the source after them. */
export const SEVERAL: KlangPackage = {
  ...ONE,
  id: 'example-audio/example-suite',
  revision: 1,
  product: { ...ONE.product, name: 'Example Suite' },
  contents: {
    plugins: [
      { name: 'Example Synth', kind: 'instrument' },
      { name: 'Example Chorus', kind: 'effect' },
    ],
    bundles: [
      {
        name: 'Example Synth.component',
        format: 'AU',
        minimumMacos: '10.13',
        bytes: 9_000_000,
        reportedVersion: null,
        components: [
          {
            nativeId: '61756d75:45786d70:45786175',
            name: 'Example Synth',
            plugin: 'Example Synth',
          },
        ],
      },
      {
        name: 'Example Chorus.clap',
        format: 'CLAP',
        minimumMacos: '10.13',
        bytes: 3_000_000,
        reportedVersion: '1.2.0',
        components: [
          { nativeId: 'org.example.Chorus', name: 'Example Chorus', plugin: 'Example Chorus' },
        ],
      },
    ],
    data: [{ to: 'Application Support/Example Suite', purpose: 'Factory presets' }],
  },
  install: [
    {
      ...readyMade,
      data: [{ from: 'Resources.pkg/Payload', to: 'Application Support/Example Suite' }],
      files: (['arm64', 'x86_64'] as const).map((mac, index) => ({
        for: [mac],
        archive: 'dmg' as const,
        bytes: 24_954_281,
        sha256: String(index + 1).repeat(64),
        url: `${URL}/releases/download/v1.2.0/suite-${mac}.dmg`,
      })),
      signing: [
        // Linked for Apple silicon, so signed there and nowhere else.
        {
          bundle: 'Example Synth.component',
          for: ['arm64'],
          level: 'ad-hoc',
          sealed: false,
          team: null,
        },
        {
          bundle: 'Example Synth.component',
          for: ['x86_64'],
          level: 'none',
          sealed: false,
          team: null,
        },
        {
          bundle: 'Example Chorus.clap',
          for: ['arm64', 'x86_64'],
          level: 'ad-hoc',
          sealed: true,
          team: null,
        },
      ],
      permission: null,
    },
    {
      how: 'source',
      data: [{ from: 'assets/presets', to: 'Application Support/Example Suite' }],
      gives: ['CLAP'],
      repository: URL,
      commit: '9f1c2b7e0d4a6c8b1e3f5a7092b4d6e8f0a1c3d5',
      recipe: {
        system: 'cmake',
        minimum: '3.22',
        options: { EXAMPLE_FORMATS: 'CLAP' },
        targets: ['ExampleChorus_CLAP'],
      },
    },
  ],
};

/** A plugin somebody has: its page alone. */
export const DESCRIBES: KlangPackage = {
  ...ONE,
  id: 'example-audio/example-limiter',
  media: [],
  licence: { ...ONE.licence, plugin: null, source: null, texts: [], copyright: null },
  release: null,
  install: [],
  updates: null,
};
