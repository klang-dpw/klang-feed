/**
 * New releases of the feed's plugins, proposed without a person. Two halves, for two jobs that never meet: `lookForNewer`
 * downloads makers' files and loads what is in them, and so has nothing worth taking; `take` writes one of its findings
 * into the feed's folder, for whoever may open a pull request. A plug-in that ran in the first may have written anything
 * into its answer, so the second takes no more from it than a release may change, from where the last one came.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ID, PLAIN } from '@klang-feed/feed';
import { type KlangPackage, readManifest, writeManifest } from '@klang-feed/package';
import * as z from 'zod/mini';
import { add } from './add.ts';
import { type FeedFolder, Wrong } from './folder.ts';
import type { TestHost } from './host.ts';
import { type Made, make } from './made.ts';
import { draft } from './new.ts';
import { code, text } from './pages.ts';
import { factsOf, placesOf } from './review.ts';
import { newer } from './validate/files.ts';
import { createGitHub, type Release, repositoryOf } from './validate/github.ts';
import { reason, type Web } from './validate/web.ts';

const line = z.string().check(z.maxLength(600), z.regex(PLAIN));
const id = z.string().check(z.regex(ID));
export const found = z.strictObject({
  format: z.literal('klang-newer/1'),
  found: z.array(
    z.strictObject({
      ...{ id, after: z.number(), notes: z.array(line).check(z.maxLength(50)) },
      /** A whole manifest: read as strictly as anybody's. */
      manifest: z.unknown(),
    }),
  ),
  /** Those with something newer that takes a person, and why. */
  left: z.array(z.strictObject({ id, why: line })),
});
export type Found = z.infer<typeof found>;

type Asset = Release['assets'][number];
/** A file's name without what a release changes in it: its numbers. */
const shape = (name: string) => name.toLowerCase().replace(/\d+(?:[._]\d+)*/g, '#');
/** The file of a release that is what this one was of the last: the only one with its name, but for the numbers in it. */
export function likeIt(last: string, assets: readonly Asset[]): Asset | null {
  const its = decodeURIComponent(basename(new URL(last).pathname));
  const like = assets.filter(({ name }) => shape(name) === shape(its));
  return like.length === 1 ? (like[0] as Asset) : (like.find(({ name }) => name === its) ?? null);
}
/** The release to go to: the newest, or where a maker remakes one release, that one with another file. */
function next(made: Made, releases: readonly Release[]): Release | null {
  const { updates, release } = made.manifest;
  if (!updates?.rolling) return newer(made, releases);
  const same = releases.find((each) => each.tag_name === release?.tag);
  const files = filesOf(made.manifest);
  const isOther = files.some(({ url, sha256 }) => {
    const asset = url && same && likeIt(url, same.assets);
    return asset && asset.digest !== null && asset.digest !== `sha256:${sha256}`;
  });
  return same && isOther ? same : null;
}
const filesOf = ({ install }: KlangPackage) =>
  install.flatMap((way) => (way.how === 'ready-made' ? way.files : []));

export async function lookForNewer(
  folder: FeedFolder,
  o: {
    readonly ids?: readonly string[] | undefined;
    readonly web: Web;
    readonly token?: string | undefined;
    /** It loads each plug-in of a new release, to ask for its native IDs. */
    readonly host: TestHost;
    readonly now: Date;
    readonly tell?: (line: string) => void;
  },
): Promise<Found> {
  const github = createGitHub(o.web, o.token);
  const newest = [...Map.groupBy(await folder.revisions(), (each) => each.id).values()]
    .map((its) => its.at(-1) as (typeof its)[number])
    .filter((each) => !o.ids || o.ids.includes(each.id));
  const all: Found = { format: 'klang-newer/1', found: [], left: [] };
  for (const of of newest) {
    // One that can't be asked, or goes wrong, is that one's alone.
    try {
      const made = await make(folder, of);
      const repository = repositoryOf(made.manifest.updates?.repository);
      const release = repository && next(made, (await github.releases(repository)) ?? []);
      if (!release) continue;
      o.tell?.(`${of.id}: ${release.tag_name}`);
      all.found.push(await drafted(folder, made, release, o));
    } catch (error) {
      all.left.push({ id: of.id, why: short(reason(error)) });
    }
  }
  return found.parse(all);
}
const short = (said: string) =>
  said
    .replace(/[\p{C}\p{Zl}\p{Zp}\s<>]+/gu, ' ')
    .trim()
    .slice(0, 500) || 'nobody says why';

async function drafted(
  folder: FeedFolder,
  made: Made,
  release: Release,
  { web, host, now }: Pick<Parameters<typeof lookForNewer>[1], 'web' | 'host' | 'now'>,
): Promise<Found['found'][number]> {
  const work = await mkdtemp(join(tmpdir(), 'klang-feed-newer-'));
  try {
    const files = [];
    for (const { url } of filesOf(made.manifest)) {
      if (!url) throw new Wrong('the feed serves its file, so a person brings the new one');
      const asset = likeIt(url, release.assets);
      if (!asset)
        throw new Wrong(
          `${release.tag_name} has no one file like ${basename(url)}: ${release.assets.map(({ name }) => name).join(', ')}`,
        );
      const path = join(work, String(files.length), asset.name.replaceAll('/', '_'));
      await mkdir(dirname(path));
      const digest = await web.digest(asset.browser_download_url, asset.size, path);
      if (asset.digest && asset.digest !== `sha256:${digest}`)
        throw new Wrong(`${asset.name} is another file than GitHub says`);
      files.push({ path, url: asset.browser_download_url });
    }
    if (!files.length) throw new Wrong('it is built from source, so a person looks at what is new');
    const publishedAt = release.published_at.slice(0, 10);
    const o = { id: made.id, files, pictures: [], host, now, publishedAt };
    const { manifest, notes, folder: at } = await draft(folder, o);
    await rm(at, { recursive: true, force: true });
    return {
      ...{ id: made.id, after: made.revision, notes: notes.map(short) },
      manifest: asReleased(manifest, made.manifest, release),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
/** With the tag it has, and the licence's text as it was then. */
function asReleased(manifest: KlangPackage, was: KlangPackage, release: Release): KlangPackage {
  const [old, tag] = [was.release?.tag, release.tag_name];
  const texts = manifest.licence.texts.map((address) =>
    old ? address.replace(`/${encodeURI(old)}/`, `/${encodeURI(tag)}/`) : address,
  );
  return {
    ...manifest,
    licence: { ...manifest.licence, texts },
    release: manifest.release && { ...manifest.release, tag },
  };
}

/** What a release may change, and nobody has to have written. */
const BY_RELEASE =
  /^(?:release\.(?:version|tag|publishedAt|notes)$|licence\.texts$|contents\.(?:plugins|bundles)|install\[1 ready-made\]\.(?:files|signing)|provenance\.madeWith)/;
/**
 * Writes one of the findings into the feed's folder. Answers with what a pull request says of it. That it is what its files
 * say, the gate finds out, as of anybody's.
 */
export async function take(folder: FeedFolder, said: unknown, which: string) {
  const all = found.parse(said);
  const its = all.found.find((each) => each.id === which);
  if (!its) throw new Wrong(`It speaks of no ${which}.`);
  const last = (await folder.revisions()).filter((each) => each.id === which).at(-1);
  if (!last || last.revision !== its.after)
    throw new Wrong(`${which} is at revision ${last?.revision ?? 'none'} now: look again.`);
  const was = await make(folder, last);
  const { manifest } = await readManifest(await writeManifest(its.manifest));
  if (manifest.id !== which) throw new Wrong(`It names ${manifest.id} as ${which}.`);
  const [says, before] = [factsOf({ manifest }), factsOf(was)];
  const other = [...new Set([...says.keys(), ...before.keys()])].filter(
    (what) => says.get(what) !== before.get(what) && !BY_RELEASE.test(what),
  );
  if (other.length) throw new Wrong(`A release changes no ${other.slice(0, 5).join(', ')}.`);
  const known = new Set(placesOf(was));
  const strange = placesOf({ manifest }).filter((place) => !known.has(place));
  if (strange.length) throw new Wrong(`Its files are at ${strange.join(', ')}, and never were.`);

  const work = await mkdtemp(join(tmpdir(), 'klang-feed-take-'));
  try {
    await writeFile(join(work, 'manifest.json'), JSON.stringify(manifest));
    await mkdir(join(work, 'media'));
    for (const name of (await folder.namesOfPictures(last)).values())
      await writeFile(join(work, 'media', name), await readFile(join(last.folder, 'media', name)));
    const { revision } = await add(folder, work);
    const { product, release } = manifest;
    return {
      ...{ id: which, revision },
      title: `${product.name} ${release?.version ?? revision}`.replace(/\s+/g, ' ').slice(0, 100),
      body: [
        `${text(product.maker)} has released ${text(product.name)} ${text(release?.version ?? '')}, as ${code(release?.tag ?? '')}.`,
        '',
        'Found, measured and proposed by a machine. Its words and its picture are the last version’s: a person looks whether they still hold.',
        ...(its.notes.length ? ['', ...its.notes.map((note) => `- ${text(note)}`)] : []),
        '',
      ].join('\n'),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
