/**
 * A plugin's page and what it is made from. `page/page.json` is its source, which people and agents write; a package's
 * words, pictures and sounds are built from it, and each sound is made only where nothing was made of the same before.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  examplesOf,
  type KlangPackage,
  type Media,
  webpSize,
  writeManifest,
} from '@klang-feed/package';
import type { Page, PageSound, Recipe } from './documents.ts';
import {
  inWords,
  keyOf,
  type Material,
  materialOf,
  type Recorded,
  record,
  type Tools,
} from './examples/index.ts';
import { digestOf, type FeedFolder, type MediaFile, type Revision, Wrong } from './folder.ts';
import { type Drafted, keepDraft, openDraft } from './new.ts';
import { nextOf } from './offer.ts';
import { leaveFolder, workFolder } from './work.ts';

type Its = Recorded['media'][number];
const MOST_SOUNDS = 4;

/** What a package's page says, as its source would. Its sounds are made, and only their source knows how. */
export function pageOf(
  { product, links, media }: KlangPackage,
  nameOf: (sha256: string, index: number) => string,
): Omit<Page, 'sounds'> {
  const {
    name,
    maker,
    tagline,
    summary,
    description,
    features,
    categories,
    notes,
    goodFor,
    controls,
  } = product;
  return {
    format: 'klang-page/1',
    product: {
      ...{ name, maker, tagline, summary, description, features, categories, notes },
      ...{ ...(goodFor && { goodFor }), ...(controls && { controls }) },
    },
    links,
    pictures: media
      .filter((each) => each.type === 'image/webp')
      .map(({ sha256, role, alt, caption, credit }, index) => ({
        ...{ file: nameOf(sha256, index), role, alt, credit },
        ...(caption ? { caption } : {}),
      })),
  };
}
/** Writes a plugin's first source, from the page it has. Where it has one, nothing is changed. */
export async function beginPage(
  folder: FeedFolder,
  id: string,
): Promise<{
  readonly at: string;
  readonly isNew: boolean;
  /** The examples it has, by title: how they were made is for a person to write into the source, or they are gone. */
  readonly sounds: readonly string[];
}> {
  const at = folder.pageOf(id);
  if (await folder.source(id)) return { at, isNew: false, sounds: [] };
  const last = (await folder.revisions()).filter((each) => each.id === id).at(-1);
  if (!last) throw new Wrong(`The feed has no ${id}.`);
  const manifest = (await folder.manifest(last)) as KlangPackage;
  const files = new Map((await folder.media(last)).map(({ bytes }) => [digestOf(bytes), bytes]));
  const named = (_: string, index: number) => `window${index ? `-${index + 1}` : ''}.webp`;
  const pictures = manifest.media.filter(({ type }) => type === 'image/webp');
  await folder.keepSource(
    id,
    { ...pageOf(manifest, named), sounds: [] },
    pictures.flatMap(({ sha256 }, index) => {
      const bytes = files.get(sha256);
      return bytes ? [{ name: named(sha256, index), bytes }] : [];
    }),
  );
  return { at, isNew: true, sounds: titlesOf(manifest) };
}

const titlesOf = (manifest: KlangPackage) =>
  manifest.media.flatMap((each) => (each.role === 'example' ? [each.title] : []));

export interface Built {
  /** The draft; null: the package in the feed is this page already. */
  readonly draft: string | null;
  /** The titles of its sounds: made now, and taken along. */
  readonly made: readonly string[];
  readonly kept: readonly string[];
  /** Those that can't be made as its source has them, and why. The draft is there without them. */
  readonly failed: readonly { readonly title: string; readonly why: string }[];
  /** Those that the package before has, and its source doesn't. */
  readonly gone: readonly string[];
}
/** Builds the next package of a plugin from its page's source. */
export async function buildPage(
  folder: FeedFolder,
  id: string,
  /** `records`: may run the plugin; otherwise it is built of the sounds that there are. */
  { records = true, ...tools }: Tools & { readonly records?: boolean },
): Promise<Built> {
  const page = await folder.source(id);
  if (!page) throw new Wrong(`${id} has no ${folder.pageOf(id)} yet.`);
  const draft = await openDraft(folder, id, tools.host);
  // One that was begun before the last approval would be a revision that is out already.
  const manifest = { ...draft.manifest, revision: await nextOf(folder, id) };
  const credit =
    (await folder.publisher(id.split('/')[0] as string))?.name ?? manifest.product.maker;
  const its: Its[] = await picturesOf(folder, id, page);
  const said = { ...manifest, links: page.links, product: page.product };
  // What no package may say is found before anything is played, and not after all of it was.
  await writeManifest({
    ...said,
    media: once(its, ({ says }) => says.sha256).map(({ says }) => says),
  });
  if (page.sounds.length > MOST_SOUNDS)
    throw new Wrong(
      `Its page has ${page.sounds.length} sounds, and a package takes ${MOST_SOUNDS}.`,
    );
  const work = await workFolder('page');
  try {
    const [made, kept]: [string[], string[]] = [[], []];
    const recipes: Recipe[] = [];
    let { plugins } = manifest.contents;
    const failed: Built['failed'][number][] = [];
    for (const sound of page.sounds) {
      const { title } = sound;
      try {
        const material = await materialOf(sound, { page: folder.pageOf(id), work, web: tools.web });
        const had = hadOf(draft, sound, material);
        if (!had && !records) throw new Wrong('It has to be recorded first.');
        const at = { ...tools, material, credit, files: work };
        const now = had ?? (await record(folder, manifest, sound, at));
        (had ? kept : made).push(title);
        its.push(...now.media);
        recipes.push(now.recipe);
        const { presets } = now;
        const of = now.media.flatMap(({ says }) => (says.role === 'example' ? says.plugin : []))[0];
        if (presets) plugins = plugins.map((one) => (one.name === of ? { ...one, presets } : one));
      } catch (error) {
        if (!(error instanceof Wrong)) throw error;
        // What the others were made into is kept: nobody waits for them twice.
        failed.push({ title, why: error.message });
      }
    }
    const next: KlangPackage = {
      ...{ ...said, contents: { ...manifest.contents, plugins } },
      media: once(its, ({ says }) => says.sha256).map(({ says }) => says),
    };
    const { folder: at } = await keepDraft(draft, {
      ...{
        manifest: next,
        media: namedApart(once(its, ({ file }) => digestOf(file.bytes))),
        recipes,
      },
    });
    const last = (await folder.revisions()).filter((each) => each.id === id).at(-1);
    const was = last && {
      ...((await folder.manifest(last)) as KlangPackage),
      revision: next.revision,
    };
    const isSame = written(was) === written(next);
    if (isSame) await rm(at, { recursive: true, force: true });
    const titles = new Set(page.sounds.map(({ title }) => title));
    const gone = titlesOf(manifest).filter((title) => !titles.has(title));
    return { draft: isSame ? null : at, made, kept, failed, gone };
  } finally {
    await leaveFolder(work);
  }
}
async function picturesOf(folder: FeedFolder, id: string, page: Page): Promise<Its[]> {
  const files = new Map((await folder.sourceFiles(id)).map((file) => [file.name, file]));
  return page.pictures.map(({ file: name, role, alt, caption, credit }) => {
    const file = files.get(name);
    if (!file) throw new Wrong(`Its page shows ${name}, which isn’t in ${folder.pageOf(id)}.`);
    const size = webpSize(file.bytes);
    if (!size) throw new Wrong(`${join(folder.pageOf(id), name)} is no WebP that can be read.`);
    const { length } = file.bytes;
    const says: Media = {
      ...{ sha256: digestOf(file.bytes), bytes: length, ...size, alt, credit },
      ...{ type: 'image/webp', role },
      ...(caption ? { caption } : {}),
    };
    return { says, file };
  });
}
/** An example that was made of the very same, with the words it has now. */
function hadOf(
  { manifest, media, recipes }: Drafted,
  sound: PageSound,
  material: Material,
): Recorded | null {
  const key = keyOf(sound, material, manifest);
  const recipe = recipes.find((each) => each.key === key);
  const example = manifest.media.find((each) => each.sha256 === recipe?.sha256);
  if (!recipe || example?.role !== 'example') return null;
  const files = new Map(media.map((file) => [digestOf(file.bytes), file]));
  const said = manifest.media.flatMap((says): Media[] => {
    if (says === example)
      return [
        {
          ...says,
          title: sound.title,
          alt: sound.listen,
          settings: sound.settings ?? inWords(example.start),
        },
      ];
    const isIts = says.sha256 === example.before || says.sha256 === example.notes;
    return isIts ? [{ ...says, credit: sound.play.credit } as Media] : [];
  });
  const its = said.flatMap((says) => {
    const file = files.get(says.sha256);
    return file ? [{ says, file }] : [];
  });
  return its.length === said.length ? { media: its, recipe, presets: null } : null;
}
const once = <T>(all: readonly T[], of: (one: T) => string): T[] => [
  ...new Map(all.map((each) => [of(each), each])).values(),
];
/** Two titles may well come to one name, and a disk may not tell large letters from small. */
function namedApart(all: readonly Its[]): MediaFile[] {
  const taken = new Set<string>();
  return all.map(({ file: { name, bytes } }) => {
    const as = taken.has(name.toLowerCase())
      ? name.replace(/(\.\w+)$/, `-${digestOf(bytes).slice(0, 12)}$1`)
      : name;
    taken.add(as.toLowerCase());
    return { name: as, bytes };
  });
}

/** In what a plugin's newest package says otherwise than its page's source; null: it has none, or they agree. */
export async function strayed(folder: FeedFolder, of: Revision): Promise<string | null> {
  const { id } = of;
  const manifest = (await folder.manifest(of)) as KlangPackage;
  const page = await folder.source(id);
  if (!page) return null;
  const names = new Map(
    (await folder.sourceFiles(id)).map(({ name, bytes }) => [digestOf(bytes), name]),
  );
  const { sounds, ...told } = page;
  const is = pageOf(manifest, (sha256) => names.get(sha256) ?? sha256);
  const parts = { product: 'words', links: 'links', pictures: 'pictures' } as const;
  const keys = Object.keys(parts) as (keyof typeof parts)[];
  const other = keys.find((part) => written(is[part]) !== written(told[part]));
  const recipes = new Map((await folder.recipes(of)).map((each) => [each.sha256, each]));
  const heard = examplesOf(manifest);
  const isTold = async (sound: PageSound, index: number) => {
    const { example, before, notes } = heard[index] ?? {};
    if (!example) return false;
    const { title, listen, plugin = example.plugin, asItIs, settings = example.settings } = sound;
    const said = [title, listen, plugin, !asItIs, settings, sound.play.credit];
    const { matched } = example;
    const its = [example.title, example.alt, example.plugin, matched, example.settings];
    if (written(said) !== written([...its, (before ?? notes)?.credit])) return false;
    // A new release takes the sounds of the one before along, until somebody makes them anew.
    const key = recipes.get(example.sha256)?.key;
    if (!key || example.version !== manifest.release?.version) return true;
    const material = await materialOf(sound, { page: folder.pageOf(id), work: '', web: null });
    return key === keyOf(sound, material, manifest);
  };
  const all = await Promise.all(sounds.map(isTold)).catch((error) => {
    if (error instanceof Wrong) return [false];
    throw error;
  });
  const isHeard = heard.length === sounds.length && all.every(Boolean);
  const what = other ? parts[other] : isHeard ? null : 'sounds';
  return (
    what && `its ${what} aren’t those of its page/page.json. Build it: “klang-feed page ${id}”`
  );
}
/** Told apart by what they say, whatever the order of their fields. */
const written = (value: unknown): string =>
  JSON.stringify(value, (_, each) =>
    each && typeof each === 'object' && !Array.isArray(each)
      ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => (a < b ? -1 : 1)))
      : each,
  );
