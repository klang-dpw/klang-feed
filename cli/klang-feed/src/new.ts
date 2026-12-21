/**
 * A draft of a package, from the plugin's own files: everything that can be measured is, and everything that takes a
 * person says so. For a plugin the feed has already it is the next revision, with the words of the last one.
 *
 * This opens the files, and loads each plug-in once, to ask it for its native IDs: it is for plugins one would run.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { ID } from '@klang-feed/feed';
import {
  type Architecture,
  type KlangPackage,
  type ReadyMade,
  readManifest,
  webpSize,
  writeManifest,
} from '@klang-feed/package';
import {
  bundleDigest,
  fileDigest,
  foldersOfBundles,
  type Measured,
  measure,
  openFiles,
  run,
  signingOf,
} from '@klang-feed/verify';
import { type FeedFolder, Wrong } from './folder.ts';
import type { TestHost } from './host.ts';
import { TO_WRITE } from './made.ts';

type Component = KlangPackage['contents']['bundles'][number]['components'][number];
type Plugin = KlangPackage['contents']['plugins'][number];
type Signing = ReadyMade['signing'][number];
export interface NewOptions {
  readonly id: string;
  readonly files: readonly {
    readonly path: string;
    /** Its maker's own address for it; null: the feed serves it. */
    readonly url: string | null;
  }[];
  readonly pictures: readonly string[];
  readonly host: TestHost;
  readonly now: Date;
}
export interface Draft {
  readonly folder: string;
  readonly manifest: KlangPackage;
  /** What a person should know of what was measured. */
  readonly notes: readonly string[];
}
interface Bundle extends Measured {
  readonly at: string;
  readonly digest: string;
}
const write = (what: string) => `${TO_WRITE}: ${what}`;

export async function draft(folder: FeedFolder, o: NewOptions): Promise<Draft> {
  await folder.settings();
  if (!ID.test(o.id))
    throw new Wrong(`${o.id} is no id: it is <publisher>/<plugin>, in a–z, 0–9 and -.`);
  if (!o.files.length) throw new Wrong('Give the plugin’s own file: --file <zip, dmg or pkg>.');
  const into = join(folder.path, 'drafts', o.id);
  if (await stat(into).catch(() => null))
    throw new Wrong(`There is a draft at ${into} already. Add it, or delete it.`);
  const work = await mkdtemp(join(tmpdir(), 'klang-feed-new-'));
  const notes: string[] = [];
  try {
    const before = await lastOf(folder, o.id);
    const measured = await measureFiles(o, work);
    const bundles = oneOfEach(measured.flatMap((each) => each.bundles));
    const { listed, plugins } = await listedBy(bundles, o.host, before?.manifest ?? null, notes);
    const signing = await signingFor(measured.flatMap((each) => each.bundles));
    const [first] = bundles as [Bundle];
    const way = before?.manifest.install.find((each) => each.how === 'ready-made');
    if (before && before.manifest.install.length > 1)
      notes.push('Its other ways to install are left out: write them again for this release.');
    notes.push(`It says that it came out today: if it didn’t, change “release.publishedAt”.`);
    const own = o.files.some(({ url }) => url === null);
    if (own && !way?.permission)
      notes.push('It says that the file is yours to pass on: if it isn’t, change “permission”.');
    const pictures = before && !o.pictures.length ? before.pictures : await webps(o.pictures, work);

    const from = releaseOf(o.files.find(({ url }) => url)?.url ?? null);
    const manifest: KlangPackage = {
      ...(before?.manifest ?? wordsFor(o.id, plugins, from)),
      ...{ format: 'klang-package/1', id: o.id, revision: (before?.manifest.revision ?? 0) + 1 },
      media:
        before && !o.pictures.length
          ? before.manifest.media
          : pictures.map((bytes) => mediaOf(bytes, before?.manifest.product.maker)),
      release: {
        ...{ version: first.reportedVersion ?? write('its version'), tag: from?.tag ?? null },
        ...{ publishedAt: o.now.toISOString().slice(0, 10), notes: null, askFirst: null },
        alsoOffers: before?.manifest.release?.alsoOffers ?? [],
      },
      contents: {
        plugins,
        bundles: bundles.map(({ name, format, minimumMacos, bytes, reportedVersion }) => ({
          ...{ name, format, bytes, reportedVersion, components: listed.get(name) ?? [] },
          minimumMacos: minimumMacos ?? '10.13',
        })),
        data: before?.manifest.contents.data ?? [],
      },
      install: [
        {
          ...{ how: 'ready-made', data: way?.data ?? [] },
          files: measured.map(({ bundles: _, ...file }) => file),
          signing,
          permission:
            way?.permission ?? (own ? { basis: 'own', reference: null, source: null } : null),
        },
      ],
    };
    // Held against the format now, and written as it is read.
    const { manifest: right } = await readManifest(await writeManifest(manifest));
    await put(into, right, pictures);
    return { folder: into, manifest: right, notes };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function lastOf(folder: FeedFolder, id: string) {
  const last = (await folder.revisions()).filter((each) => each.id === id).at(-1);
  if (!last) return null;
  const text = await writeManifest(await folder.manifest(last));
  return { manifest: (await readManifest(text)).manifest, pictures: await folder.pictures(last) };
}

/** Each file, and the plug-ins in it. */
async function measureFiles({ files }: NewOptions, work: string) {
  return Promise.all(
    files.map(async ({ path, url }, index) => {
      const archive = extname(path).slice(1).toLowerCase();
      if (archive !== 'zip' && archive !== 'dmg' && archive !== 'pkg')
        throw new Wrong(`${path} is no .zip, .dmg or .pkg.`);
      const is = await stat(path).catch(() => null);
      if (!is?.isFile()) throw new Wrong(`There is no file at ${path}.`);
      const opened = await openFiles([{ path, archive }], join(work, `file-${index}`), {
        licence: true,
      });
      const bundles = await Promise.all(
        (await Promise.all(opened.map(foldersOfBundles))).flat().map(async (at) => ({
          ...(await measure(at)),
          ...{ at, digest: await bundleDigest(at) },
        })),
      );
      if (!bundles.length) throw new Wrong(`${path} holds no .component, .vst3 or .clap.`);
      const kinds = new Set(bundles.flatMap(({ architectures }) => architectures));
      if (!kinds.size) throw new Wrong(`${path} holds no plug-in for a Mac of today.`);
      const its = [...kinds].sort() as Architecture[];
      return {
        for: its,
        archive,
        bytes: is.size,
        sha256: await fileDigest(path),
        url,
        bundles,
      } as const;
    }),
  );
}
/** One for each name: the largest where the files for two processors both have it, and an error where one has two. */
function oneOfEach(all: readonly Bundle[]): Bundle[] {
  const found = new Map<string, Bundle>();
  for (const each of [...all].sort((a, b) => b.bytes - a.bytes)) {
    const other = found.get(each.name);
    if (!other) found.set(each.name, each);
    else if (
      other.digest !== each.digest &&
      each.architectures.some((one) => other.architectures.includes(one))
    )
      throw new Wrong(`The files hold two different ${each.name}.`);
  }
  return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** What each bundle's plug-ins are to a DAW, asked of the plug-ins themselves. */
async function listedBy(
  bundles: readonly Bundle[],
  host: TestHost,
  before: KlangPackage | null,
  notes: string[],
) {
  // A person may have named them otherwise: by the native ID, which never changes, that is kept.
  const known = new Map(
    (before?.contents.bundles ?? []).flatMap(({ components }) =>
      components.map((each) => [each.nativeId, each] as const),
    ),
  );
  const listed = new Map<string, Component[]>();
  const plugins = new Map<string, Plugin>();
  for (const { at, name } of bundles) {
    const trial = await host.describe(at);
    if (trial.how !== 'answered')
      throw new Wrong(`${name} can’t be asked what it is, as it ${trial.how}: ${trial.why}`);
    const its = trial.said.components.map(({ nativeId, name: says, kind }): Component => {
      const is = known.get(nativeId) ?? { nativeId, name: says, plugin: says };
      const kept = before?.contents.plugins.find((each) => each.name === is.plugin);
      if (!plugins.has(is.plugin))
        plugins.set(is.plugin, kept ?? { name: is.plugin, kind: kind ?? 'effect' });
      if (!kept && !kind)
        notes.push(`${says} doesn’t say what kind of plugin it is: “effect” is a guess.`);
      return is;
    });
    if (!its.length) throw new Wrong(`${name} holds no plug-in.`);
    listed.set(name, its);
  }
  const now = new Set([...listed.values()].flat().map(({ nativeId }) => nativeId));
  for (const { nativeId, name } of known.values())
    if (!now.has(nativeId))
      notes.push(`${name} (${nativeId}) is gone: projects that use it will miss it.`);
  return { listed, plugins: [...plugins.values()] };
}

/** How each bundle is signed, the processors that are signed alike together. */
async function signingFor(bundles: readonly Bundle[]): Promise<Signing[]> {
  const all: Signing[] = [];
  for (const { at, name, architectures } of bundles)
    for (const each of architectures) {
      const { level, sealed, team } = await signingOf(at, each);
      const alike = all.find(
        (one) =>
          one.bundle === name && one.level === level && one.sealed === sealed && one.team === team,
      );
      if (!alike) all.push({ bundle: name, for: [each], level, sealed, team });
      else if (!alike.for.includes(each)) alike.for = [...alike.for, each].sort() as Signing['for'];
    }
  return all.sort((a, b) => (a.bundle < b.bundle ? -1 : 1));
}

/** What the address of a file in a GitHub release says of it. */
function releaseOf(
  url: string | null,
): { readonly repository: string; readonly tag: string } | null {
  const [, repository, tag] =
    /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/releases\/download\/([^/]+)\//.exec(url ?? '') ?? [];
  return repository && tag ? { repository, tag: decodeURIComponent(tag) } : null;
}
const wordsFor = (id: string, [plugin]: readonly Plugin[], from: ReturnType<typeof releaseOf>) => ({
  product: {
    ...{ name: plugin?.name ?? id, maker: write('whose plugin it is') },
    tagline: write('what it is, in a line'),
    summary: write('what somebody would use it for, in two sentences'),
    description: write('all there is to say about it'),
    ...{ features: [], categories: [], notes: [] },
  },
  links: { website: null, manual: null, source: from?.repository ?? null },
  licence: {
    plugin: write('its licence, as SPDX names it, or LicenseRef- and a name'),
    ...{ source: null, texts: [], mustAccept: false, copyright: null, thirdParty: [] },
  },
  updates: from && { repository: from.repository, tagPrefix: null, rolling: false },
  provenance: {
    origin: 'human' as const,
    madeWith: { name: 'klang-feed', version: '0' },
    sources: [],
  },
});

/** Pictures as WebP. macOS writes none itself, so others than WebP take Google's `cwebp`. */
async function webps(paths: readonly string[], work: string): Promise<Uint8Array<ArrayBuffer>[]> {
  return Promise.all(
    paths.map(async (path, index) => {
      if (extname(path).toLowerCase() === '.webp') return new Uint8Array(await readFile(path));
      const into = join(work, `${index}.webp`);
      for (const cwebp of ['/opt/homebrew/bin/cwebp', '/usr/local/bin/cwebp']) {
        if (!(await stat(cwebp).catch(() => null))) continue;
        const { code, err } = await run(cwebp, ['-quiet', '-q', '90', '-m', '6', path, '-o', into]);
        if (code !== 0) throw new Wrong(`${path} can’t be made a WebP: ${err.trim().slice(-300)}`);
        return new Uint8Array(await readFile(into));
      }
      throw new Wrong(`${path} is no WebP. Install cwebp (brew install webp), or save it as one.`);
    }),
  );
}
function mediaOf(bytes: Uint8Array, maker?: string): KlangPackage['media'][number] {
  const size = webpSize(bytes);
  if (!size) throw new Wrong('A picture is no WebP that can be read.');
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    ...{ bytes: bytes.length, type: 'image/webp', role: 'interface', ...size },
    alt: write('what the picture shows, for who can’t see it'),
    credit: maker ?? write('who made the picture'),
  };
}
async function put(
  into: string,
  manifest: KlangPackage,
  pictures: readonly Uint8Array[],
): Promise<void> {
  const part = join(dirname(into), `.${randomUUID()}`);
  await mkdir(join(part, 'media'), { recursive: true });
  try {
    await writeFile(join(part, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    for (const [index, bytes] of pictures.entries())
      await writeFile(join(part, 'media', `${index + 1}.webp`), bytes);
    await rename(part, into);
  } finally {
    await rm(part, { recursive: true, force: true });
  }
}
