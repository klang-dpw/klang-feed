/**
 * A draft of a package, from the plugin's own files: everything that can be measured is, and everything that takes a
 * person says so. For a plugin the feed has already it is the next revision, with the words of the last one.
 *
 * This opens the files, and loads each plug-in once, to ask it for its native IDs: it is for plugins one would run.
 */
import { randomUUID } from 'node:crypto';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import { ID } from '@klang-feed/feed';
import {
  type Architecture,
  type Before,
  byVersion,
  type Example,
  examplesOf,
  isMakersFile,
  isPicture,
  isRecording,
  type KlangPackage,
  type Media,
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
  macsOf,
  measure,
  openFiles,
  run,
  signingOf,
} from '@klang-feed/verify';
import type { Recipe } from './documents.ts';
import {
  digestOf,
  type FeedFolder,
  type MediaFile,
  manifestAt,
  mediaAt,
  recipesAt,
  Wrong,
  writeMedia,
  written,
} from './folder.ts';
import type { TestHost } from './host.ts';
import { TO_WRITE } from './made.ts';
import { comesCloseTo } from './names.ts';
import { nextOf } from './offer.ts';
import { leaveFolder, workFolder } from './work.ts';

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
  /** The day its release says; without it, today, and a person looks. */
  readonly publishedAt?: string;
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
  const { url: other } = o.files.find(({ url }) => url && !isMakersFile(url)) ?? {};
  if (other)
    throw new Wrong(
      `${other} is not a file’s own address in a GitHub release: https://github.com/<maker>/<project>/releases/download/<tag>/<file>`,
    );
  const who = await folder.publisher(o.id.split('/')[0] as string);
  const { open, reserved } = await folder.settings();
  if ((open || who?.curates) && o.files.some(({ url }) => !url))
    throw new Wrong(
      'This feed carries no plugin’s file, but names where its maker has it. Say so with --url: https://github.com/<maker>/<project>/releases/download/<tag>/<file>',
    );
  const taken = open ? comesCloseTo(o.id.split('/')[0] as string, reserved) : null;
  if (taken) throw new Wrong(`Nobody may be called ${taken} in this feed, or like it.`);
  const into = join(folder.path, 'drafts', o.id);
  if (await stat(into).catch(() => null)) {
    if (!(await isAdded(folder, o.id, into)))
      throw new Wrong(
        `There is a draft at ${into} that is not what the feed has. Add it, or move it away.`,
      );
  }
  const work = await workFolder('new');
  const notes: string[] = [];
  try {
    const before = await lastOf(folder, o.id);
    // A maker takes their own. Of somebody else's plugin nobody but its sender knows who did.
    const credit = who?.curates ? undefined : before?.manifest.product.maker;
    const revision = await nextOf(folder, o.id);
    if (!o.files.length) {
      if (!before) throw new Wrong('Give the plugin’s own file: --file <zip, dmg or pkg>.');
      const its = o.pictures.length
        ? [
            ...(await webps(o.pictures, work)).map((file) => pictured(file, credit)),
            ...before.its.filter(({ says }) => isRecording(says)),
          ]
        : before.its;
      const { manifest } = await readManifest(
        await writeManifest({ ...before.manifest, revision, media: its.map(({ says }) => says) }),
      );
      await put(into, manifest, filesOf(its), before.recipes);
      return {
        folder: into,
        manifest,
        notes: ['It is the last one as it was: change what is wrong in it.'],
      };
    }
    const measured = await measureFiles(o, work);
    const bundles = oneOfEach(measured.flatMap((each) => each.bundles));
    const { listed, plugins } = await listedBy(bundles, o.host, before?.manifest ?? null, notes);
    for (const other of await othersWith(folder, o.id, listed))
      notes.push(`${other} has the same plug-ins already.`);
    const signing = await signingFor(measured.flatMap((each) => each.bundles));
    const [first] = bundles as [Bundle];
    const way = before?.manifest.install.find((each) => each.how === 'ready-made');
    if (before && before.manifest.install.length > 1)
      notes.push('Its other ways to install are left out: write them again for this release.');
    const version = first.reportedVersion ?? write('its version');
    const was = before?.manifest.release;
    const isSame = was?.version === version;
    if (!isSame && !o.publishedAt)
      notes.push('It says that it came out today: if it didn’t, change “release.publishedAt”.');
    const own = o.files.some(({ url }) => url === null);
    if (own && !way?.permission)
      notes.push('It says that the file is yours to pass on: if it isn’t, change “permission”.');
    // What it was heard with is still what it does, until somebody records it anew. The page says which version that was.
    const heard = stillHeard(before?.its ?? [], plugins);
    const its = [
      ...(before && !o.pictures.length
        ? before.its.filter(({ says }) => isPicture(says))
        : (await webps(o.pictures, work)).map((file) => pictured(file, credit))),
      ...heard,
    ];
    if (heard.length) notes.push('Its sound examples are of the version before: listen again.');

    const from = releaseOf(o.files.find(({ url }) => url)?.url ?? null);
    const manifest: KlangPackage = {
      ...(before?.manifest ?? wordsFor(o.id, plugins, from)),
      ...{ format: 'klang-package/1', id: o.id, revision },
      media: its.map(({ says }) => says),
      release: {
        ...{ version, tag: from?.tag ?? null },
        publishedAt:
          o.publishedAt ?? (isSame && was ? was.publishedAt : o.now.toISOString().slice(0, 10)),
        ...{ notes: isSame ? was.notes : null, askFirst: isSame ? was.askFirst : null },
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
    await put(
      into,
      right,
      filesOf(its),
      (before?.recipes ?? []).filter((one) => heard.some(({ says }) => says.sha256 === one.sha256)),
    );
    return { folder: into, manifest: right, notes };
  } finally {
    await leaveFolder(work);
  }
}

/** A draft with all that lies in it, for whoever adds to it. */
export interface Drafted {
  readonly folder: string;
  readonly manifest: KlangPackage;
  readonly media: readonly MediaFile[];
  readonly recipes: readonly Recipe[];
}
const draftAt = (folder: FeedFolder, id: string) => join(folder.path, 'drafts', id);
/** Whether somebody works on a draft of it that the feed hasn't yet. */
const isOpen = async (folder: FeedFolder, id: string) =>
  !!(await stat(draftAt(folder, id)).catch(() => null)) &&
  !(await isAdded(folder, id, draftAt(folder, id)));
/** A plugin as somebody has it in work, or else as the feed's folder last had it. */
export async function newestOf(folder: FeedFolder, id: string): Promise<KlangPackage> {
  if (await isOpen(folder, id))
    return (await readManifest(await writeManifest(await manifestAt(draftAt(folder, id)))))
      .manifest;
  const last = (await folder.revisions()).filter((each) => each.id === id).at(-1);
  if (!last) throw new Wrong(`The feed has no ${id}.`);
  return (await readManifest(await writeManifest(await folder.manifest(last)))).manifest;
}
/** The draft of a plugin the feed has: the one somebody works on, or else a new one of the last revision. */
export async function openDraft(folder: FeedFolder, id: string, host: TestHost): Promise<Drafted> {
  const at = draftAt(folder, id);
  if (!(await isOpen(folder, id)))
    await draft(folder, { ...{ id, files: [], pictures: [], host }, now: new Date() });
  const { manifest } = await readManifest(await writeManifest(await manifestAt(at)));
  return { folder: at, manifest, media: await mediaAt(at), recipes: await recipesAt(at) };
}
/** Keeps what was made of it in its place. */
export async function keepDraft(
  { folder }: Drafted,
  { manifest, media, recipes }: Omit<Drafted, 'folder'>,
): Promise<Draft> {
  const { manifest: right } = await readManifest(await writeManifest(manifest));
  await put(folder, right, media, recipes);
  return { folder, manifest: right, notes: [] };
}

/** Whether a draft is what the feed's folder has as that revision, and no more: nothing is lost with it then. */
async function isAdded(folder: FeedFolder, id: string, draft: string): Promise<boolean> {
  const revisions = await folder.revisions();
  const filesIn = async (path: string) =>
    new Map(
      await Promise.all(
        (await readdir(path, { recursive: true, withFileTypes: true }))
          .filter((each) => !each.isDirectory() && each.name !== '.DS_Store')
          .map(async (each) => {
            const at = join(each.parentPath, each.name);
            return [relative(path, at), digestOf(await readFile(at))] as const;
          }),
      ),
    );
  try {
    const said = new TextDecoder().decode(await writeManifest(await manifestAt(draft)));
    const { revision } = JSON.parse(said) as { revision: number };
    const of = revisions.find((each) => each.id === id && each.revision === revision);
    if (!of || new TextDecoder().decode(await writeManifest(await folder.manifest(of))) !== said)
      return false;
    const [mine, its] = await Promise.all([filesIn(draft), filesIn(of.folder)]);
    // Compared already, whatever its spaces.
    mine.delete('manifest.json');
    return [...mine].every(([path, digest]) => its.get(path) === digest);
  } catch {
    // Unfinished: nobody could have added it.
    return false;
  }
}
/** A picture or sound, with what the manifest says of it. */
interface Its {
  readonly file: MediaFile;
  readonly says: Media;
}
const filesOf = (its: readonly Its[]) => its.map(({ file }) => file);
/** The sounds whose plugin is in the new release still, each example with what it is heard against. */
function stillHeard(its: readonly Its[], plugins: readonly Plugin[]): Its[] {
  const kept = examplesOf({ media: its.map(({ says }) => says) }).filter(({ example }) =>
    plugins.some(({ name }) => name === example.plugin),
  );
  const heard = new Set(kept.flatMap(({ example, before }) => [example, before]));
  return its.filter(({ says }) => heard.has(says as Example | Before));
}
async function lastOf(folder: FeedFolder, id: string) {
  const last = (await folder.revisions()).filter((each) => each.id === id).at(-1);
  if (!last) return null;
  const text = await writeManifest(await folder.manifest(last));
  const { manifest } = await readManifest(text);
  const files = new Map((await folder.media(last)).map((file) => [digestOf(file.bytes), file]));
  const its = manifest.media.flatMap((says): Its[] => {
    const file = files.get(says.sha256);
    return file ? [{ file, says }] : [];
  });
  return { manifest, its, recipes: await folder.recipes(last) };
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
      const copies = Object.values(
        Object.groupBy((await Promise.all(opened.map(foldersOfBundles))).flat(), (at) =>
          basename(at).normalize('NFC'),
        ),
      );
      const bundles = await Promise.all(
        (await Promise.all(copies.map((each = []) => macsOf(each)))).flat().map(async (at) => ({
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
/**
 * One for each name: the largest where the files for two processors both have it, with the newest macOS that any of them
 * takes; and an error where one has two.
 */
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
    else found.set(each.name, { ...other, minimumMacos: newer(other, each) });
  }
  return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

const newer = (...of: readonly Bundle[]): string | null =>
  of
    // That code for Apple silicon says 11 tells of no bound, as there is nothing older.
    .filter(
      ({ architectures, minimumMacos }) =>
        !architectures.every((each) => each === 'arm64') ||
        byVersion(minimumMacos ?? '11.0', '11.0') > 0,
    )
    .flatMap(({ minimumMacos }) => minimumMacos ?? [])
    .sort(byVersion)
    .at(-1) ?? null;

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

/** Who else in the feed has one of these plug-ins. */
async function othersWith(
  folder: FeedFolder,
  id: string,
  listed: ReadonlyMap<string, readonly Component[]>,
): Promise<string[]> {
  const mine = new Set([...listed.values()].flat().map(({ nativeId }) => nativeId));
  const others = (await folder.revisions()).filter((each) => each.id !== id);
  const found = await Promise.all(
    others.map(async (of) => {
      const { manifest } = await readManifest(await writeManifest(await folder.manifest(of)));
      const its = manifest.contents.bundles.flatMap(({ components }) => components);
      return its.some(({ nativeId }) => mine.has(nativeId)) ? [of.id] : [];
    }),
  );
  return [...new Set(found.flat())];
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
    features: [write('what it offers, a few words each')],
    categories: [write('what it is: EQ, Compressor, Reverb')],
    notes: [],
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

/** A picture as WebP. macOS writes none itself, so it takes Google's `cwebp`. */
export async function webpOf(path: string, into: string): Promise<Uint8Array<ArrayBuffer>> {
  for (const cwebp of ['/opt/homebrew/bin/cwebp', '/usr/local/bin/cwebp']) {
    if (!(await stat(cwebp).catch(() => null))) continue;
    const { code, err } = await run(cwebp, ['-quiet', '-q', '90', '-m', '6', path, '-o', into]);
    if (code !== 0) throw new Wrong(`${path} can’t be made a WebP: ${err.trim().slice(-300)}`);
    return new Uint8Array(await readFile(into));
  }
  throw new Wrong(`${path} is no WebP. Install cwebp (brew install webp), or save it as one.`);
}
async function webps(paths: readonly string[], work: string): Promise<MediaFile[]> {
  const names = paths.map((path, index) => {
    const name = basename(path, extname(path))
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase();
    return `${name && !paths.slice(0, index).some((each) => basename(each) === basename(path)) ? name : index + 1}.webp`;
  });
  return Promise.all(
    paths.map(async (path, index) => {
      const name = names[index] as string;
      if (!(await stat(path).catch(() => null))?.isFile())
        throw new Wrong(`There is no picture at ${path}.`);
      if (extname(path).toLowerCase() === '.webp')
        return { name, bytes: new Uint8Array(await readFile(path)) };
      return { name, bytes: await webpOf(path, join(work, `${index}.webp`)) };
    }),
  );
}
function pictured(file: MediaFile, credit?: string): Its {
  const { bytes } = file;
  const size = webpSize(bytes);
  if (!size) throw new Wrong('A picture is no WebP that can be read.');
  const says: Media = {
    sha256: digestOf(bytes),
    ...{ bytes: bytes.length, type: 'image/webp', role: 'interface', ...size },
    alt: write('what the picture shows, for who can’t see it'),
    credit: credit ?? write('who took the picture'),
  };
  return { file, says };
}
async function put(
  into: string,
  manifest: KlangPackage,
  media: readonly MediaFile[],
  recipes: readonly Recipe[],
): Promise<void> {
  const part = join(dirname(into), `.${randomUUID()}`);
  try {
    await writeMedia(part, { media, recipes });
    await writeFile(join(part, 'manifest.json'), written(manifest));
    // One that was there is in the feed, whole.
    await rm(into, { recursive: true, force: true });
    await rename(part, into);
  } finally {
    await rm(part, { recursive: true, force: true });
  }
}
