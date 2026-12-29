// Makes the package vectors with the packer of packer.mjs, then breaks copies of them. Each vector's answer is in
// answers.json.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  archive,
  bundle,
  canonical,
  describing,
  flac,
  installing,
  midi,
  pack,
  readyMade,
  sha256,
  webp,
  zip,
} from './packer.mjs';

const OUT = join(import.meta.dirname, '..', 'vectors', 'package');

const picture = webp(1280, 800, 7);
const pictureItem = {
  sha256: sha256(picture),
  bytes: picture.length,
  type: 'image/webp',
  role: 'interface',
  width: 1280,
  height: 800,
  alt: 'The window at its default settings',
  credit: 'Example Audio',
};
const pictureEntry = { name: `media/${sha256(picture)}.webp`, bytes: picture };
const withPicture = () => {
  const m = describing();
  m.media = [pictureItem];
  return m;
};

const vectors = [];
const add = (file, says, made, answer) => {
  vectors.push({ file, says, made, ...answer });
};
const good = (file, says, made, left = []) => add(file, says, made, { digest: made.digest, left });
const bad = (file, says, made, refused) => add(file, says, made, { refused });

good(
  'describes.klang-package',
  'A package that only describes: no install, no media',
  pack(describing()),
);
good('picture.klang-package', 'One picture', pack(withPicture(), [pictureEntry]));
good('ready-made.klang-package', "A ready-made way at its maker's address", pack(installing()));
{
  const m = describing();
  const video = {
    ...{ title: 'A snare, tightened', by: 'Example Audio', language: 'en', start: 42 },
    url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
  };
  m.links.videos = [video];
  good('video.klang-package', 'A video, at its address', pack(m));
  m.links.videos = Array(5).fill({ ...video, url: 'https://video.example.org/w/7' });
  good(
    'videos-later.klang-package',
    'More videos than a writer of today names, and of a site it doesn’t know',
    pack(m),
  );
}
{
  const m = describing();
  m.links.support = ['https://ko-fi.example.org/acme', 'https://acme.example.com/support'];
  good('support.klang-package', 'Where its maker asks to be supported', pack(m));
  m.links.support = [1, 2, 3, 4, 5].map((n) => `https://acme.example.com/${n}`);
  good('support-later.klang-package', 'More of them than a writer of today names', pack(m));
}
{
  const m = installing(
    readyMade({
      files: [{ ...readyMade().files[0], url: null }],
      permission: { basis: 'licence', reference: null, source: null },
    }),
  );
  good(
    'carried.klang-package',
    'A ready-made file carried inside, with a permission',
    pack(m, [{ name: `plugin/${sha256(archive)}.zip`, bytes: archive }]),
  );
}
good(
  'source.klang-package',
  'A way to build from source',
  pack(
    installing({
      how: 'source',
      data: [],
      repository: 'https://github.com/example/gate',
      commit: '9f1c2b7e0d4a6c8b1e3f5a7092b4d6e8f0a1c3d5',
      recipe: {
        system: 'cmake',
        minimum: '3.22',
        options: { GATE_FORMATS: 'VST3' },
        targets: ['Gate_VST3'],
      },
    }),
  ),
);
{
  const m = installing();
  m['x-later'] = { anything: true };
  m.contents.bundles.push(
    bundle({
      name: 'Example Gate.lv2',
      format: 'LV2',
      components: [{ nativeId: 'urn:example:gate', name: 'Example Gate', plugin: 'Example Gate' }],
    }),
  );
  m.install.push({ how: 'registry', data: [] });
  const sound = Buffer.from('a sound');
  m.media = [
    {
      sha256: sha256(sound),
      bytes: sound.length,
      type: 'audio/ogg',
      role: 'example',
      width: 1,
      height: 1,
      alt: 'A sound',
      credit: 'Example Audio',
    },
  ];
  good(
    'later-words.klang-package',
    'Words of a later writer: a field, a bundle format, a way, a media type, all left out and named',
    pack(m, [{ name: `media/${sha256(sound)}.ogg`, bytes: sound }]),
    ['bundle:LV2', 'way:registry', 'media:audio/ogg'],
  );
}

bad(
  'not-a-zip.klang-package',
  'Not a ZIP',
  { file: Buffer.from('This is a text file, and not a package at all.') },
  'not-a-package',
);
bad(
  'no-manifest-first.klang-package',
  "The first entry isn't manifest.json",
  { file: zip([pictureEntry]) },
  'not-a-package',
);
{
  const m = describing();
  m.format = 'klang-package/2';
  bad('newer.klang-package', 'klang-package/2', pack(m), 'newer');
  const n = describing();
  delete n.format;
  bad('no-format.klang-package', 'No format', pack(n), 'not-a-package');
}
bad(
  'compressed.klang-package',
  'An entry marked compressed',
  pack(describing(), [], { tweak: { method: 8 } }),
  'layout',
);
bad(
  'dated.klang-package',
  'An entry with a time',
  pack(describing(), [], { tweak: { time: 0x6000 } }),
  'layout',
);
bad(
  'trailing.klang-package',
  'Bytes after the end record',
  pack(describing(), [], { tweak: { trailing: Buffer.from('hidden') } }),
  'layout',
);
{
  const a = webp(64, 64, 1),
    b = webp(64, 64, 2);
  const m = describing();
  m.media = [a, b].map((p) => ({
    ...pictureItem,
    sha256: sha256(p),
    bytes: p.length,
    width: 64,
    height: 64,
  }));
  const entries = [a, b]
    .map((p) => ({ name: `media/${sha256(p)}.webp`, bytes: p }))
    .sort((x, y) => (x.name < y.name ? 1 : -1));
  bad(
    'out-of-order.klang-package',
    'Entries not in order',
    pack(m, entries, { unsorted: true }),
    'layout',
  );
}
bad(
  'not-canonical.klang-package',
  'A manifest not written canonically',
  pack(null, [], { raw: Buffer.from(JSON.stringify(describing(), null, 1)) }),
  'manifest',
);
{
  const m = describing();
  delete m.provenance;
  bad('missing-field.klang-package', 'A required field missing', pack(m), 'manifest');
  const t = describing();
  t.product.tagline = 'A <b>bold</b> gate';
  bad('markup.klang-package', 'Markup in text', pack(t), 'manifest');
  const w = describing();
  w.links.website = 'https://example.org:8443/gate';
  bad('port.klang-package', 'An address with a port', pack(w), 'manifest');
  const r = installing();
  r.release = null;
  bad(
    'install-no-release.klang-package',
    'A way to install without a release',
    pack(r),
    'manifest',
  );
  const d = installing();
  d.contents.bundles.push(bundle({ name: 'Other Gate.vst3' }));
  bad('native-id-twice.klang-package', 'A native ID named twice', pack(d), 'manifest');
  const s = installing(
    readyMade({
      signing: [
        {
          bundle: 'Example Gate.vst3',
          for: ['arm64', 'x86_64'],
          level: 'ad-hoc',
          sealed: true,
          team: 'ABCDE12345',
        },
      ],
    }),
  );
  bad('team-ad-hoc.klang-package', 'A team on an ad hoc signature', pack(s), 'manifest');
  const p = installing(
    readyMade({ data: [{ from: '../outside', to: 'Audio/Presets/Example Audio/Gate' }] }),
  );
  p.contents.data = [{ to: 'Audio/Presets/Example Audio/Gate', purpose: 'Presets' }];
  bad('path-escapes.klang-package', 'A path that leads out of its folder', pack(p), 'manifest');
}
bad(
  'unnamed-entry.klang-package',
  "An entry the manifest doesn't name",
  pack(describing(), [pictureEntry]),
  'unnamed',
);
bad(
  'missing-picture.klang-package',
  "A picture the manifest names isn't there",
  pack(withPicture()),
  'missing',
);
bad(
  'picture-changed.klang-package',
  "A picture whose bytes aren't its digest",
  pack(withPicture(), [{ name: pictureEntry.name, bytes: webp(1280, 800, 9) }]),
  'digest',
);
{
  const m = withPicture();
  m.media = [{ ...pictureItem, width: 640 }];
  bad(
    'picture-size.klang-package',
    'A picture other than the size its manifest states',
    pack(m, [pictureEntry]),
    'digest',
  );
}
{
  const m = installing(readyMade({ permission: { basis: 'own', reference: null, source: null } }));
  bad(
    'carried-wrong-ending.klang-package',
    'A carried file under another ending than its archive',
    pack(m, [{ name: `plugin/${sha256(archive)}.dmg`, bytes: archive }]),
    'unnamed',
  );
}
bad(
  'carried-no-permission.klang-package',
  'A ready-made file carried by a way with no permission',
  pack(installing(), [{ name: `plugin/${sha256(archive)}.zip`, bytes: archive }]),
  'permission',
);
{
  const m = describing();
  m.product.description = 'A long description. '.repeat(3500);
  bad('manifest-too-large.klang-package', 'A manifest over 64 KiB', pack(m), 'too-large');
}

// Words of a later writer, one at a time (§4).
const later = (file, says, change, left, entries = []) => {
  const m = installing();
  change(m);
  good(file, says, pack(m, entries), left);
};
const way = (m) => m.install[0];
later(
  'later-kind.klang-package',
  "A plugin of a kind a reader doesn't know: named, and kept",
  (m) => {
    m.contents.plugins[0].kind = 'analyzer';
  },
  ['kind:analyzer'],
);
later(
  'later-requires.klang-package',
  'A way that requires something',
  (m) => {
    way(m).requires = ['a-later-ability', 'another'];
  },
  ['way:a-later-ability'],
);
later(
  'later-archive.klang-package',
  "An archive a reader doesn't know",
  (m) => {
    way(m).files[0].archive = 'tar';
  },
  ['way:tar'],
);
later(
  'later-basis.klang-package',
  'Two unknown words in one way: the first in the order of §4 is named',
  (m) => {
    way(m).permission = { basis: 'treaty', reference: null, source: null };
    way(m).signing[0].level = 'blessed';
  },
  ['way:treaty'],
);
later(
  'later-system.klang-package',
  "A build system a reader doesn't know",
  (m) => {
    m.install = [
      {
        how: 'source',
        data: [],
        repository: 'https://example.org/gate',
        commit: 'a'.repeat(40),
        recipe: { system: 'meson' },
      },
    ];
  },
  ['way:meson'],
);
later(
  'later-processor.klang-package',
  'One more processor beside the known ones: dropped, and not named',
  (m) => {
    way(m).files[0].for = ['arm64', 'riscv64', 'x86_64'];
    way(m).signing[0].for = ['arm64', 'riscv64', 'x86_64'];
  },
  [],
);
later(
  'another-processor.klang-package',
  'Files for an unknown processor alone',
  (m) => {
    way(m).files[0].for = ['riscv64'];
  },
  ['way:another processor'],
);
later(
  'later-gives.klang-package',
  'A way that also gives an unknown format',
  (m) => {
    way(m).gives = ['LV2', 'VST3'];
  },
  [],
);
later(
  'gives-only-later.klang-package',
  'A way that gives only an unknown format: gone, and not named',
  (m) => {
    way(m).gives = ['LV2'];
  },
  [],
);
later(
  'later-origin.klang-package',
  "An origin a reader doesn't know reads as unknown",
  (m) => {
    m.provenance.origin = 'dreamt';
  },
  [],
);
const LOOK = {
  by: 'reviewer',
  version: '1.2.0',
  found: [
    {
      kind: 'sends.usage',
      tell: 'page',
      what: 'Sends usage reports if you allow it.',
      details: { when: 'if-allowed' },
    },
  ],
};
const looking = (change) => (m) => {
  m.looked = [structuredClone(LOOK)];
  change(m.looked[0], m.looked[0].found[0]);
};
later(
  'looked.klang-package',
  'What somebody found that the plugin does',
  looking(() => {}),
  [],
);
later(
  'later-look.klang-package',
  "Somebody who looked, a kind, a way to tell and a detail a reader doesn't know: nothing is left out",
  looking((look, trait) => {
    look.by = 'an-ear';
    Object.assign(trait, { kind: 'hums.quietly', tell: 'by-letter', details: { pitch: [50, 60] } });
  }),
  [],
);
{
  const wrong = (file, says, change) => {
    const m = installing();
    looking(change)(m);
    bad(file, says, pack(m), 'manifest');
  };
  wrong('look-no-words.klang-package', 'A trait without words of its own', (_, trait) => {
    delete trait.what;
  });
  wrong('look-odd-kind.klang-package', 'A trait whose kind is no two words', (_, trait) => {
    trait.kind = 'Sends usage';
  });
}
later(
  'empty-origin.klang-package',
  'An empty origin is a word like any other',
  (m) => {
    m.provenance.origin = '';
  },
  [],
);
later(
  'later-folder.klang-package',
  "A plugin's folder in a place a reader doesn't know: the folder, and the way that needs it",
  (m) => {
    m.contents.data = [{ to: 'Services/Gate', purpose: 'A service' }];
    way(m).data = [{ from: 'Service', to: 'Services/Gate' }];
  },
  ['folder:Services/Gate', 'way:Services/Gate'],
);
later(
  'unreadable-word.klang-package',
  'An unknown word with a control character is never given',
  (m) => {
    m.contents.plugins[0].kind = 'a\u0007bell';
  },
  ['kind:something unreadable'],
);
later(
  'long-word.klang-package',
  'An unknown word is given with 80 characters at most',
  (m) => {
    m.contents.plugins[0].kind = 'k'.repeat(100);
  },
  [`kind:${'k'.repeat(80)}`],
);
{
  const m = withPicture();
  m.media[0] = { ...pictureItem, role: 'icon' };
  good(
    'later-role.klang-package',
    "A picture in a role a reader doesn't know",
    pack(m, [pictureEntry]),
    ['media:icon'],
  );
  const nest = (levels) => {
    let v = 'deep';
    for (let i = 0; i < levels; i++) v = [v];
    return v;
  };
  const a = describing();
  a['x-deep'] = nest(31);
  good('deep-32.klang-package', 'A value at level 32, the deepest there may be', pack(a));
  const b = describing();
  b['x-deep'] = nest(32);
  bad('deep-33.klang-package', 'A value at level 33', pack(b), 'manifest');
}

// The archive (§1.2, §6 steps 4 to 8).
bad(
  'dated-local.klang-package',
  'A time in a local header alone',
  pack(describing(), [], { tweak: { localTime: 0x6000 } }),
  'layout',
);
bad(
  'dated-directory.klang-package',
  'A time in the directory alone',
  pack(describing(), [], { tweak: { directoryTime: 0x6000 } }),
  'layout',
);
bad(
  'flags.klang-package',
  'An entry that announces a data descriptor',
  pack(describing(), [], { tweak: { flags: 8 } }),
  'layout',
);
bad(
  'extra-field.klang-package',
  'An extra field in a local header',
  pack(describing(), [], { tweak: { extra: Buffer.from([1, 0, 0, 0]) } }),
  'layout',
);
bad(
  'name-twice.klang-package',
  'One name for two entries',
  pack(withPicture(), [pictureEntry, pictureEntry]),
  'layout',
);
bad(
  'odd-name.klang-package',
  "An entry's name with a character that isn't allowed",
  pack(describing(), [{ name: 'media/a b', bytes: picture }]),
  'layout',
);
bad(
  'too-many-entries.klang-package',
  'More than 1,024 entries',
  pack(
    describing(),
    Array.from({ length: 1024 }, (_, i) => ({
      name: `media/${String(i).padStart(4, '0')}`,
      bytes: Buffer.alloc(0),
    })),
  ),
  'layout',
);
bad(
  'manifest-crc.klang-package',
  "A manifest whose CRC-32 doesn't fit",
  pack(describing(), [], { tweak: { crcOf: 'manifest.json' } }),
  'digest',
);
bad(
  'picture-crc.klang-package',
  "A picture whose CRC-32 doesn't fit",
  pack(withPicture(), [pictureEntry], { tweak: { crcOf: pictureEntry.name } }),
  'digest',
);
bad(
  'signature-too-large.klang-package',
  'A signature over 64 KiB',
  pack(describing(), [{ name: 'signature.json', bytes: Buffer.alloc(65_537, 0x20) }]),
  'too-large',
);
bad(
  'other-file.klang-package',
  'An entry of no form a package has',
  pack(describing(), [{ name: 'readme.txt', bytes: Buffer.from('hello') }]),
  'unnamed',
);
bad(
  'wrong-ending.klang-package',
  'A picture under another ending',
  pack(withPicture(), [{ name: pictureEntry.name.replace('.webp', '.png'), bytes: picture }]),
  'unnamed',
);
{
  const m = withPicture();
  m.media[0] = { ...pictureItem, bytes: picture.length + 1 };
  bad(
    'other-size.klang-package',
    'A picture of another size in bytes than its item says',
    pack(m, [pictureEntry]),
    'unnamed',
  );
}

// The manifest's bytes and shape (§2, §6 steps 9 to 13).
const raw = (file, says, text, refused = 'manifest') =>
  bad(
    file,
    says,
    pack(null, [], { raw: Buffer.isBuffer(text) ? text : Buffer.from(text) }),
    refused,
  );
raw('not-json.klang-package', "A manifest that isn't JSON", 'a manifest');
raw(
  'byte-order-mark.klang-package',
  'A manifest behind a byte order mark',
  `\ufeff${canonical(describing())}`,
);
raw(
  'not-utf8.klang-package',
  "A manifest that isn't UTF-8",
  Buffer.concat([Buffer.from(canonical(describing())), Buffer.from([0xff])]),
);
raw(
  'proto.klang-package',
  'A member named __proto__',
  `{"__proto__":{},${canonical(describing()).slice(1)}`,
);
raw(
  'half-a-character.klang-package',
  'An unpaired surrogate',
  canonical(describing()).replace('A gate with', '\\ud800 gate with'),
);
raw(
  'member-twice.klang-package',
  'A member named twice',
  canonical(describing()).replace('"format":', '"format":"klang-package/1","format":'),
);
{
  const m = describing();
  m.format = 'klang-package/1234567';
  bad('odd-format.klang-package', 'A format number of seven digits', pack(m), 'not-a-package');
}
const wrong = (file, says, change) => {
  const m = installing();
  change(m);
  bad(file, says, pack(m), 'manifest');
};
wrong('empty-name.klang-package', 'A plugin without a name', (m) => {
  m.product.name = '';
});
wrong('gives-order.klang-package', 'The formats a way gives, not in order', (m) => {
  m.contents.bundles.push(
    bundle({
      name: 'Example Gate.clap',
      format: 'CLAP',
      components: [{ nativeId: 'example.gate', name: 'Example Gate', plugin: 'Example Gate' }],
    }),
  );
  way(m).gives = ['VST3', 'CLAP'];
  way(m).signing.push({ ...way(m).signing[0], bundle: 'Example Gate.clap' });
});
wrong('signing-order.klang-package', 'The processors of a signing entry, not in order', (m) => {
  way(m).signing[0].for = ['x86_64', 'arm64'];
});
wrong('folder-unknown.klang-package', "A way with a folder the contents don't name", (m) => {
  way(m).data = [{ from: 'x', to: 'Audio/Presets/Example Gate' }];
});
wrong('signs-nothing.klang-package', "A signing entry for a bundle that isn't there", (m) => {
  way(m).signing.push({ ...way(m).signing[0], bundle: 'Another.vst3' });
});
wrong('huge-number.klang-package', 'A size past 2^53 - 1', (m) => {
  m.contents.bundles[0].bytes = 1e21;
});
wrong('set-order.klang-package', 'A set not in order', (m) => {
  way(m).files[0].for = ['x86_64', 'arm64'];
});
wrong('native-id-capitals.klang-package', 'A native ID in capitals', (m) => {
  m.contents.bundles[0].components[0].nativeId = 'ABCDEF019182FAEB54696C7267743132';
});
wrong('bundle-ending.klang-package', 'A bundle whose name ends as another format', (m) => {
  m.contents.bundles[0].format = 'CLAP';
  m.contents.bundles[0].components[0].nativeId = 'example.gate';
});
wrong('one-name-on-disk.klang-package', 'Two bundle names the disk takes for one', (m) => {
  m.contents.bundles = ['G\u00e4te.vst3', 'ga\u0308te.vst3'].map((name, i) =>
    bundle({
      name,
      components: [{ nativeId: String(i).repeat(32), name: 'Gate', plugin: 'Example Gate' }],
    }),
  );
  way(m).signing = m.contents.bundles.map(({ name }) => ({ ...way(m).signing[0], bundle: name }));
});
wrong('folder-in-folder.klang-package', 'A data folder inside another', (m) => {
  m.contents.data = [
    { to: 'Audio/Presets/Example Gate', purpose: 'Presets' },
    { to: 'Audio/Presets/example gate/More', purpose: 'More' },
  ];
  way(m).data = m.contents.data.map(({ to }) => ({ from: 'x', to }));
});
wrong('data-unsaid.klang-package', "A way that doesn't say where a folder lies", (m) => {
  m.contents.data = [{ to: 'Audio/Presets/Example Gate', purpose: 'Presets' }];
});
wrong('no-such-plugin.klang-package', "A component of a plugin that isn't there", (m) => {
  m.contents.bundles[0].components[0].plugin = 'Another';
});
wrong('gives-nothing.klang-package', 'A way that gives a format no bundle has', (m) => {
  way(m).gives = ['AU'];
  way(m).signing = [];
});
wrong(
  'unsigned-for-one.klang-package',
  "How a bundle is signed isn't said for one processor",
  (m) => {
    way(m).signing[0].for = ['arm64'];
  },
);
wrong('sealed-unsigned.klang-package', 'Sealed without a signature', (m) => {
  way(m).signing[0] = { ...way(m).signing[0], level: 'none', team: null };
});
wrong('notarized-broken.klang-package', 'Notarized, and changed since', (m) => {
  way(m).signing[0].sealed = false;
});
wrong('nowhere-to-get.klang-package', 'A file with neither an address nor a permission', (m) => {
  way(m).files[0].url = null;
});

// Settled by the second outside review.
wrong(
  'sharp-s.klang-package',
  "Two bundle names that differ in ß and SS: one on a Mac's disk",
  (m) => {
    m.contents.bundles = ['Straße.vst3', 'STRASSE.vst3'].map((name, i) =>
      bundle({
        name,
        components: [{ nativeId: String(i).repeat(32), name: 'Gate', plugin: 'Example Gate' }],
      }),
    );
    way(m).signing = m.contents.bundles.map(({ name }) => ({ ...way(m).signing[0], bundle: name }));
  },
);
const folder = (m, to) => {
  m.contents.data = [{ to, purpose: 'Presets' }];
  way(m).data = [{ from: 'x', to }];
};
for (const [name, to, says] of [
  ['maker', 'Application Support/EXAMPLE audio/Gate', 'maker'],
  ['product', 'Audio/Presets/Example Gate', 'product'],
])
  later(
    `own-folder-${name}.klang-package`,
    `A folder named after the ${says}, in other capitals or the same`,
    (m) => folder(m, to),
    [],
  );
wrong('folder-of-another.klang-package', 'A folder of another app', (m) =>
  folder(m, 'Application Support/Another App/Plug-ins'),
);
wrong('folder-climbs.klang-package', 'A folder that climbs out: refused, not left out', (m) =>
  folder(m, 'Application Support/../Example Gate'),
);
wrong(
  'gives-one-of-two.klang-package',
  'A way that gives an unknown format, and a known one no bundle has',
  (m) => {
    way(m).gives = ['CLAP', 'LV2'];
  },
);
wrong('no-bundle-at-all.klang-package', 'A way to install, and no bundle from the outset', (m) => {
  m.contents.bundles = [];
  way(m).signing = [];
});
later(
  'no-bundle-left.klang-package',
  'Every bundle of an unknown format: the way goes with them, and only the bundle is named',
  (m) => {
    m.contents.bundles[0].format = 'LV2';
  },
  ['bundle:LV2'],
);
const site = (file, says, url, right) =>
  right
    ? later(
        file,
        says,
        (m) => {
          m.links.website = url;
        },
        [],
      )
    : wrong(file, says, (m) => {
        m.links.website = url;
      });
site(
  'address-number.klang-package',
  'An address of four numbers',
  'https://999.999.999.999/',
  false,
);
site('address-one-label.klang-package', 'An address without a dot', 'https://localhost/', false);
site(
  'address-hyphen.klang-package',
  'A label that ends in a hyphen',
  'https://example-.org/',
  false,
);
site(
  'address-odd-name.klang-package',
  "An address whose form is right and whose name isn't registrable: the form decides",
  'https://xn--a.org',
  true,
);
site(
  'address-longest.klang-package',
  'An address of 2,048 characters',
  `https://example.org/${'a'.repeat(2028)}`,
  true,
);
site(
  'address-too-long.klang-package',
  'An address of 2,049 characters',
  `https://example.org/${'a'.repeat(2029)}`,
  false,
);
wrong('path-too-long.klang-package', 'A path of 513 characters', (m) => {
  folder(m, 'Audio/Presets/Example Gate');
  way(m).data[0].from = 'x'.repeat(513);
});
later(
  'climbing-url.klang-package',
  'A GitHub address that climbs: not one a reader fetches from',
  (m) => {
    way(m).files[0].url = 'https://github.com/example/gate/releases/download/%2E%2e/gate.zip';
  },
  ['way:https://github.com/example/gate/releases/download/%2E%2e/gate.zip'],
);
const long = `https://github.com/example/gate/releases/download/v1/${'g'.repeat(2000)}.zip`;
later(
  'url-too-long.klang-package',
  'A GitHub address over 2,048 characters',
  (m) => {
    way(m).files[0].url = long;
  },
  [`way:${long.slice(0, 80)}`],
);
wrong(
  'permission-empty.klang-package',
  'A permission that says nothing, and an address no reader need know',
  (m) => {
    way(m).permission = {};
    way(m).files[0].url = 'https://files.example.org/gate.zip';
  },
);
later(
  'url-no-address.klang-package',
  "A file's address that is none",
  (m) => {
    way(m).files[0].url = 'by post';
  },
  ['way:by post'],
);
{
  const m = installing(readyMade({ permission: { basis: 'own', reference: null, source: null } }));
  way(m).files[0].url = 'https://files.example.org/gate.zip';
  good(
    'other-host-carried.klang-package',
    'A carried file whose address no reader need know: the way stays',
    pack(m, [{ name: `plugin/${sha256(archive)}.zip`, bytes: archive }]),
    [],
  );
}
later(
  'source-permission.klang-package',
  "A way source with a field it doesn't have",
  (m) => {
    m.install = [
      {
        how: 'source',
        data: [],
        repository: 'https://example.org/gate',
        commit: 'a'.repeat(40),
        recipe: { system: 'cmake', minimum: '3.20', options: {}, targets: ['Gate'] },
        permission: { basis: 'treaty' },
      },
    ];
  },
  [],
);
later(
  'twice-named.klang-package',
  'Two ways left out for the same word: named twice',
  (m) => {
    way(m).requires = ['later'];
    m.install.push(structuredClone(way(m)));
  },
  ['way:later', 'way:later'],
);
{
  const m = withPicture();
  m.media[0] = { ...pictureItem, role: 'icon' };
  bad(
    'later-role-ending.klang-package',
    'A WebP in an unknown role, under another ending',
    pack(m, [{ name: pictureEntry.name.replace('.webp', '.png'), bytes: picture }]),
    'unnamed',
  );
  const s = withPicture();
  const sound = Buffer.from('a sound');
  s.media.push({ sha256: sha256(sound), bytes: sound.length, type: 'audio/mp4', role: 'example' });
  good(
    'later-type.klang-package',
    'A media item of an unknown type, under its own ending',
    pack(s, [pictureEntry, { name: `media/${sha256(sound)}.m4a`, bytes: sound }]),
    ['media:audio/mp4'],
  );
  good(
    'later-type-absent.klang-package',
    "A media item of an unknown type that isn't in the file",
    pack(s, [pictureEntry]),
    ['media:audio/mp4'],
  );
}
{
  const m = installing();
  const post = { ...structuredClone(way(m)), how: 'by-post' };
  m.install.push(post);
  post.files[0] = { archive: 'crate', sha256: sha256(archive), bytes: archive.length };
  way(m).files[0].sha256 = '0'.repeat(64);
  good(
    'later-way-carries.klang-package',
    'A file carried for a way of an unknown kind: checked by digest and size alone',
    pack(m, [{ name: `plugin/${sha256(archive)}.zip`, bytes: archive }]),
    ['way:by-post'],
  );
  const n = structuredClone(m);
  n.install[1] = {
    how: 'source',
    data: [],
    repository: 'https://example.org/gate',
    commit: 'a'.repeat(40),
    recipe: { system: 'cmake', minimum: '3.20', options: {}, targets: ['Gate'] },
    files: post.files,
  };
  bad(
    'source-carries.klang-package',
    'A file carried for a way source, which has none',
    pack(n, [{ name: `plugin/${sha256(archive)}.zip`, bytes: archive }]),
    'unnamed',
  );
}

{
  const [dry, wet, other] = [1, 2, 3].map((fill) => flac({ fill }));
  const form = { type: 'audio/flac', rate: 48_000, channels: 2, frames: 96_000 };
  const its = (bytes) => ({ ...form, sha256: sha256(bytes), bytes: bytes.length });
  const before = { ...its(dry), role: 'before', credit: 'A player (CC0)' };
  const example = (bytes, over = {}) => ({
    ...its(bytes),
    role: 'example',
    title: 'Drums',
    alt: 'The room goes away between the hits',
    plugin: 'Example Gate',
    version: '1.2.0',
    settings: 'Threshold -24 dB',
    matched: true,
    credit: 'Example Audio',
    before: sha256(dry),
    ...over,
  });
  const entry = (bytes, ending = 'flac') => ({ name: `media/${sha256(bytes)}.${ending}`, bytes });
  const heard = (media, files) => {
    const m = withPicture();
    m.media.push(...media);
    return pack(m, [pictureEntry, ...files]);
  };
  good(
    'example.klang-package',
    'A sound example, and what it is heard against',
    heard([before, example(wet)], [entry(dry), entry(wet)]),
  );
  good(
    'example-alone.klang-package',
    'An example with nothing before it, as of an instrument',
    heard([example(wet, { before: null, settings: null })], [entry(wet)]),
  );
  good(
    'examples-share.klang-package',
    'Two examples heard against one sound',
    heard([before, example(wet), example(other)], [entry(dry), entry(wet), entry(other)]),
  );
  good(
    'before-alone.klang-package',
    'A sound to be heard against that no example names: a reader takes it',
    heard([before], [entry(dry)]),
  );
  good(
    'example-lost.klang-package',
    'An example whose other side is in a role this version has not: both left out',
    heard([{ ...before, role: 'stem' }, example(wet)], [entry(dry), entry(wet)]),
    ['media:stem', 'media:example'],
  );
  good(
    'example-against-picture.klang-package',
    'An example heard against a picture: left out',
    heard([example(wet, { before: sha256(picture) })], [entry(wet)]),
    ['media:example'],
  );
  good(
    'role-of-another-type.klang-package',
    "A sound in a picture's role: a word this type has not",
    heard([{ ...before, role: 'interface' }], [entry(dry)]),
    ['media:interface'],
  );
  const wrong = (file, says, media, refused, files = [entry(dry), entry(wet)]) =>
    bad(file, says, heard(media, files), refused);
  wrong(
    'example-other-length.klang-package',
    'Two sides that say they differ in length',
    [{ ...before, frames: 95_999 }, example(wet)],
    'manifest',
  );
  wrong(
    'example-no-plugin.klang-package',
    'An example of a plugin the package has not',
    [before, example(wet, { plugin: 'Another' })],
    'manifest',
  );
  wrong(
    'sound-other-frames.klang-package',
    'Both sides say another length than their headers',
    [{ ...before, frames: 48_000 }, example(wet, { frames: 48_000 })],
    'digest',
  );
  wrong(
    'sound-ending.klang-package',
    'A FLAC under another ending',
    [before, example(wet)],
    'unnamed',
    [entry(dry), entry(wet, 'webp')],
  );
  wrong(
    'sound-missing.klang-package',
    'A side is not in the file',
    [before, example(wet)],
    'missing',
    [entry(wet)],
  );
  wrong(
    'sound-is-picture.klang-package',
    'A WebP that says it is a FLAC',
    [{ ...before, ...its(webp(4, 4)) }],
    'digest',
    [entry(webp(4, 4))],
  );
  const phrase = midi();
  const notes = {
    ...{ sha256: sha256(phrase), bytes: phrase.length, type: 'audio/midi', role: 'notes' },
    credit: 'Example Audio (CC0)',
  };
  const start = {
    ...{ program: 'Night', format: 'VST3', nativeId: 'abcdef019182faeb54696c7267743132' },
    set: [{ id: '7', name: 'Threshold', value: 0.25, says: '-24 dB' }],
  };
  const played = (over = {}) =>
    example(wet, { before: null, notes: sha256(phrase), start, ...over });
  good(
    'example-notes.klang-package',
    'An example that plays notes, and says where its controls were',
    heard([played(), notes], [entry(wet), entry(phrase, 'mid')]),
  );
  good(
    'example-notes-lost.klang-package',
    'An example whose notes are not there: it is heard all the same',
    heard([played()], [entry(wet)]),
  );
  good(
    'example-start-later.klang-package',
    'A start in a format this version has not, with an ID of its own form: the start alone goes',
    heard(
      [played({ start: { ...start, format: 'LV2', nativeId: '' } }), notes],
      [entry(wet), entry(phrase, 'mid')],
    ),
  );
  wrong(
    'example-start-no-id.klang-package',
    'A start of a component whose native ID is none of its format',
    [played({ start: { ...start, nativeId: 'gate' } }), notes],
    'manifest',
    [entry(wet), entry(phrase, 'mid')],
  );
  for (const [name, says, over] of [
    ['notes-of-two-tracks', 'A MIDI file of more than one track', { format: 1, tracks: 2 }],
    ['notes-in-film-time', 'A MIDI file that tells time in frames of film', { division: 0xe728 }],
  ]) {
    const other = midi(over);
    wrong(
      `${name}.klang-package`,
      says,
      [{ ...notes, sha256: sha256(other), bytes: other.length }],
      'digest',
      [entry(other, 'mid')],
    );
  }
  const endless = flac({ frames: 0 });
  wrong(
    'sound-endless.klang-package',
    "A FLAC that doesn't know its length",
    [{ ...before, ...its(endless) }],
    'digest',
    [entry(endless)],
  );
  const seven = flac({ rate: 96_000, channels: 6, more: true });
  good(
    'sound-later-form.klang-package',
    'A rate and channels only a later writer may use, with other parts in the file',
    heard([{ ...before, ...its(seven), rate: 96_000, channels: 6 }], [entry(seven)]),
  );
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const v of vectors) writeFileSync(join(OUT, v.file), v.made.file);
writeFileSync(
  join(OUT, 'answers.json'),
  `${JSON.stringify(
    vectors.map(({ made, ...rest }) => rest),
    null,
    2,
  )}\n`,
);
console.log(`package vectors made: ${vectors.length}`);
