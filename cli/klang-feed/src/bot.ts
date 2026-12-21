/**
 * New releases of the feed's plugins, proposed without a person. Three steps, for jobs that never meet: `lookForNewer` asks
 * which there are, and opens nothing; `measureNewer` downloads one plugin's files and loads what is in them, and so has
 * nothing worth taking; `take` writes what it found into the feed's folder, for whoever may open a pull request. A plug-in
 * that ran in the second may have written anything into its answer. So that is about one plugin, which the third knows
 * from elsewhere, and says no more than a release may change, from where the last one came.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ID, PLAIN } from '@klang-feed/feed';
import { type KlangPackage, readManifest, writeManifest } from '@klang-feed/package';
import * as z from 'zod/mini';
import { add } from './add.ts';
import { digestOf, type FeedFolder, type Revision, Wrong } from './folder.ts';
import type { TestHost } from './host.ts';
import { type Made, make } from './made.ts';
import { draft } from './new.ts';
import { nextOf } from './offer.ts';
import { code, text } from './pages.ts';
import { factsOf, placesOf } from './review.ts';
import { newer } from './validate/files.ts';
import { createGitHub, type GitHub, type Release, repositoryOf } from './validate/github.ts';
import { reason, type Web } from './validate/web.ts';
import { shorter } from './words.ts';
import { leaveFolder, workFolder } from './work.ts';

const line = z.string().check(z.maxLength(600), z.regex(PLAIN));
const MOST_NOTES = 50;
export const found = z.strictObject({
  format: z.literal('klang-newer/1'),
  id: z.string().check(z.regex(ID)),
  after: z.number(),
  notes: z.array(line).check(z.maxLength(MOST_NOTES)),
  /** A whole manifest: read as strictly as anybody's. */
  manifest: z.unknown(),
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

interface Asking {
  readonly web: Web;
  readonly token?: string | undefined;
}
interface Newer {
  readonly made: Made;
  readonly release: Release;
}
async function newerOf(folder: FeedFolder, of: Revision, github: GitHub): Promise<Newer | null> {
  const made = await make(folder, of);
  const repository = repositoryOf(made.manifest.updates?.repository);
  const release = repository && next(made, (await github.releases(repository)) ?? []);
  return release ? { made, release } : null;
}
const newestOf = async (folder: FeedFolder): Promise<Revision[]> =>
  [...Map.groupBy(await folder.revisions(), (each) => each.id).values()].map(
    (its) => its.at(-1) as Revision,
  );

/** The plugins that have a newer release than the feed. One that can't be asked is that one's alone. */
export async function lookForNewer(
  folder: FeedFolder,
  { web, token }: Asking,
): Promise<{ readonly id: string; readonly tag: string | null; readonly why?: string }[]> {
  const github = createGitHub(web, token);
  const all = [];
  for (const of of await newestOf(folder))
    try {
      const is = await newerOf(folder, of, github);
      if (is) all.push({ id: of.id, tag: is.release.tag_name });
    } catch (error) {
      all.push({ id: of.id, tag: null, why: short(reason(error)) });
    }
  return all;
}
/** One of them measured, as its next revision would say. */
export async function measureNewer(
  folder: FeedFolder,
  id: string,
  o: Asking & {
    /** It loads each plug-in of the new release, to ask for its native IDs. */
    readonly host: TestHost;
    readonly now: Date;
  },
): Promise<Found> {
  const of = (await newestOf(folder)).find((each) => each.id === id);
  if (!of) throw new Wrong(`This feed has no ${id}.`);
  const is = await newerOf(folder, of, createGitHub(o.web, o.token));
  if (!is) throw new Wrong(`${id} has no newer release.`);
  const all = await drafted(folder, is.made, is.release, o);
  // What this ends in would be refused where it is taken, so a person hears of it here.
  mustBeRelease(all.manifest as KlangPackage, is.made, o.now);
  return found.parse(all);
}
const short = (said: string) =>
  shorter(said.replace(/[\p{C}\p{Zl}\p{Zp}\s<>]+/gu, ' ').trim(), 500) || 'nobody says why';

const few = (notes: readonly string[]) =>
  notes.length > MOST_NOTES
    ? [...notes.slice(0, MOST_NOTES - 1).map(short), `and ${notes.length - MOST_NOTES + 1} more`]
    : notes.map(short);

async function drafted(
  folder: FeedFolder,
  made: Made,
  release: Release,
  { web, host, now }: { readonly web: Web; readonly host: TestHost; readonly now: Date },
): Promise<Found> {
  const work = await workFolder('newer');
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
      ...{ format: 'klang-newer/1', id: made.id, after: made.revision, notes: few(notes) },
      manifest: asReleased(manifest, made.manifest, release),
    };
  } finally {
    await leaveFolder(work);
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
  /^(?:release\.(?:version|tag|publishedAt|notes|askFirst)$|licence\.texts$|contents\.(?:plugins|bundles)|install\[1 ready-made\]\.(?:files|signing)|provenance\.madeWith)/;
/** Refuses what says more than that, or is from elsewhere. */
function mustBeRelease(manifest: KlangPackage, was: Made, now: Date): void {
  const [says, before] = [factsOf({ manifest }), factsOf(was)];
  const other = [...new Set([...says.keys(), ...before.keys()])].filter(
    (what) => says.get(what) !== before.get(what) && !BY_RELEASE.test(what),
  );
  if (other.length) throw new Wrong(`A release changes no ${other.slice(0, 5).join(', ')}.`);
  const known = new Set(placesOf(was));
  const strange = placesOf({ manifest }).filter((place) => !known.has(place));
  if (strange.length) throw new Wrong(`Its files are at ${strange.join(', ')}, and never were.`);
  const { release } = manifest;
  // Words are a person's to write: people read these under the plugin's name.
  if (release?.notes || release?.askFirst) throw new Wrong('It has words of its own.');
  if (!/^[0-9A-Za-z][\w.+-]{0,39}$/.test(release?.version ?? ''))
    throw new Wrong('Its version is none that a machine takes: “1.2.0”, say.');
  const day = release?.publishedAt ?? '';
  if (day > now.toISOString().slice(0, 10) || day < (was.manifest.release?.publishedAt ?? ''))
    throw new Wrong(`It says that it came out on ${day}, which can’t be.`);
}
/**
 * Writes what was found into the feed's folder, of the plugin that was asked for. Answers with what a pull request says of it.
 * That it is what its files say, the gate finds out, as of anybody's.
 */
export async function take(folder: FeedFolder, said: unknown, which: string, now: Date) {
  const its = found.parse(said);
  if (its.id !== which) throw new Wrong(`It speaks of ${its.id}, and not of ${which}.`);
  const last = (await folder.revisions()).filter((each) => each.id === which).at(-1);
  if (!last || last.revision !== its.after)
    throw new Wrong(`${which} is at revision ${last?.revision ?? 'none'} now: look again.`);
  const was = await make(folder, last);
  const { manifest } = await readManifest(await writeManifest(its.manifest));
  if (manifest.id !== which) throw new Wrong(`It names ${manifest.id} as ${which}.`);
  const next = await nextOf(folder, which);
  if (manifest.revision !== next)
    throw new Wrong(`It is revision ${manifest.revision}, and the next is ${next}.`);
  mustBeRelease(manifest, was, now);

  const work = await workFolder('take');
  try {
    await writeFile(join(work, 'manifest.json'), JSON.stringify(manifest));
    await mkdir(join(work, 'media'));
    for (const name of (await folder.namesOfPictures(last)).values())
      await writeFile(join(work, 'media', name), await readFile(join(last.folder, 'media', name)));
    const { revision } = await add(folder, work);
    const { product, release } = manifest;
    return {
      ...{ id: which, revision },
      /** The same for the same release and files, whoever finds them and when. */
      branch: `bot/${which}/${digestOf(JSON.stringify([release?.tag, filesOf(manifest).map(({ sha256 }) => sha256)])).slice(0, 12)}`,
      title: shorter(`${product.name} ${release?.version ?? revision}`.replace(/\s+/g, ' '), 100),
      body: [
        `${text(product.maker)} has released ${text(product.name)} ${text(release?.version ?? '')}, as ${code(release?.tag ?? '')}.`,
        '',
        'Found, measured and proposed by a machine. Its words and its picture are the last version’s: a person looks whether they still hold.',
        ...(next === last.revision
          ? ['', `It takes the place of revision ${next} here, which nobody has approved yet.`]
          : []),
        ...(its.notes.length ? ['', ...its.notes.map((note) => `- ${code(note)}`)] : []),
        '',
      ].join('\n'),
    };
  } finally {
    await leaveFolder(work);
  }
}
