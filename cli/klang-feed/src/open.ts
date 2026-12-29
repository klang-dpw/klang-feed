/**
 * A feed that others send packages to (`"open": true` in feed.json). There, everybody a package is from is named, a
 * reviewer finds each plugin's page beside it, what is written is what is signed, and nothing lies among the packages
 * that no part of the feed is.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  examplesOf,
  FLAC_HEAD,
  isOnlyPicture,
  isOnlySound,
  type KlangPackage,
  picturesOf,
  webpParts,
} from '@klang-feed/package';
import { PAGE_FILE, type Publisher } from './documents.ts';
import { readMidi, writeMidi } from './examples/midi.ts';
import { isOnlyText, namesAHome } from './examples/state.ts';
import { digestOf, type FeedFolder, place, type Revision, Wrong, written } from './folder.ts';
import { gitIn } from './git.ts';
import { digestsOf, type Made, make } from './made.ts';
import { areAlike, comesCloseTo } from './names.ts';
import { approvedOf, policyOf } from './offer.ts';
import { listPage, pluginPage, type Shown } from './pages.ts';

/** Of one revision's pictures together, and of its sounds: they are kept for ever, and everyone who clones the feed gets them. */
const MOST_PICTURES = 2_000_000;
const MOST_SOUNDS = 4_000_000;
const LIST = 'publishers/README.md';
const pageOf = (id: string) => `publishers/${id}/README.md`;
const words = (error: unknown) => {
  if (error instanceof Wrong) return error.message;
  throw error;
};

// The pages.

const newestOf = (all: readonly Revision[]): Revision[] =>
  [...Map.groupBy(all, ({ id }) => id).values()].map((its) => its.at(-1) as Revision);
async function shown(folder: FeedFolder, { id, revision, folder: at }: Revision): Promise<Shown> {
  const made = await make(folder, { id, revision, folder: at });
  const { withdrawn } = await folder.decisions();
  const its = digestsOf(made);
  return {
    withdrawn: withdrawn.find(({ sha256 }) => its.includes(sha256))?.say ?? null,
    ...{
      manifest: made.manifest,
      names: await folder.namesOfMedia({ id, revision, folder: at }),
    },
    publisher: await folder.publisher(id.split('/')[0] as string),
    repository: (await folder.settings()).repository,
  };
}
/** What the list is of: what the last approval offers. Before there is one, all there is. */
async function listed(folder: FeedFolder): Promise<Shown[]> {
  const all = await folder.revisions();
  const last = (await folder.approvals()).at(-1);
  const packages = last && policyOf(last).packages;
  const its = packages
    ? all.filter(({ id, revision }) => packages[id]?.offered === revision)
    : newestOf(all);
  return Promise.all(its.map((of) => shown(folder, of)));
}
/** Writes the pages of these plugins; or of each, and the list of them all. Answers with how many. */
export async function writePages(folder: FeedFolder, ids: readonly string[] = []): Promise<number> {
  const its = newestOf(await folder.revisions()).filter(
    ({ id }) => !ids.length || ids.includes(id),
  );
  const missing = ids.find((id) => !its.some((each) => each.id === id));
  if (missing) throw new Wrong(`This feed has no ${missing}.`);
  const all = await Promise.all(its.map((of) => shown(folder, of)));
  for (const one of all) await place(join(folder.path, pageOf(one.manifest.id)), pluginPage(one));
  // Of some alone: whoever proposes one leaves the list as it is.
  if (!ids.length) await folder.keepList(LIST, listPage(await listed(folder)));
  return all.length;
}
/**
 * In an open feed, writes the page of what was added. Not the list: it is everybody's, and two proposals would fight
 * over it, so an approval writes that.
 */
export async function keepPage(folder: FeedFolder, of: Revision): Promise<void> {
  if ((await folder.settings()).open)
    await place(join(folder.path, pageOf(of.id)), pluginPage(await shown(folder, of)));
}

// What is asked.

/** What is wrong in an open feed, beyond what validation says of each package; nothing in another. */
export async function wrongInOpen(folder: FeedFolder): Promise<string[]> {
  const { open, reserved } = await folder.settings();
  if (!open) return [];
  // First, as nothing below may follow a link or trip over what isn't there.
  const lies = await lyingIn(folder);
  if (lies.wrong.length) return lies.wrong;
  const wrong: string[] = [];
  const publishers = new Map<string, Publisher | null>();
  for (const name of lies.publishers) {
    const who = await folder.publisher(name).catch(words);
    if (typeof who === 'string') wrong.push(who);
    else publishers.set(name, who);
  }
  wrong.push(
    ...wrongNames(
      lies.publishers.map((folder) => {
        const { name = folder, formerly = [] } = publishers.get(folder) ?? {};
        return [folder, name, ...formerly] as const;
      }),
      reserved,
    ),
  );
  const approvals = await folder.approvals();
  for (const [id, all] of Map.groupBy(await folder.revisions(), (each) => each.id)) {
    const [name = ''] = id.split('/');
    const who = publishers.get(name);
    if (who === null)
      wrong.push(`${id}: publishers/${name}/publisher.json is missing, which says who that is`);
    const last = approvedOf(approvals, id);
    const waiting = all.filter(({ revision }) => revision > last);
    // One that nobody approved is offered beside the newest, and a page is only of the newest.
    if (waiting.length && (waiting.length > 1 || waiting[0]?.revision !== last + 1))
      wrong.push(
        `${id}: its next revision is ${last + 1}, and here ${waiting.length > 1 ? 'are' : 'is'} ${waiting.map(({ revision }) => revision).join(' and ')}`,
      );
    const newest = all.at(-1) as Revision;
    wrong.push(...(await wrongInPage(folder, id).catch((error: unknown) => [words(error)])));
    for (const of of new Set([...waiting, newest])) {
      // One that can't be made, validation tells of.
      const made = await make(folder, of).catch((error: unknown) => void words(error));
      if (made)
        wrong.push(
          ...[
            ...(await wrongWith(folder, made, who ?? null)),
            ...(of.revision > last ? await unexplained(folder, made) : []),
          ].map((why) => `${id} ${of.revision}: ${why}`),
        );
    }
    const is = await shown(folder, newest).catch((error: unknown) => void words(error));
    // That it was withdrawn may not stand there yet: a withdrawal waits for no page, and an approval writes them all.
    const right = is ? [is, { ...is, withdrawn: null }].map(pluginPage) : [];
    if (is && !right.includes((await folder.page(id)) ?? ''))
      wrong.push(
        `${id}: ${pageOf(id)} is not what its manifest says. Change that and not the page: “klang-feed pages ${id}” makes it`,
      );
  }
  return [...wrong, ...(await wrongInList(folder))];
}
/** Publishers that could pass for somebody else, by the name of their folder or by one people read, or did. */
function wrongNames(
  publishers: readonly (readonly [folder: string, ...names: string[]])[],
  reserved: readonly string[],
): string[] {
  const wrong: string[] = [];
  const all = publishers.map((names) => ({ folder: names[0], names }));
  for (const [index, { folder, names }] of all.entries()) {
    const close = names.map((name) => [name, comesCloseTo(name, reserved)] as const);
    const [name, taken] = close.find(([, each]) => each) ?? [];
    if (taken)
      wrong.push(
        `publishers/${folder}: ${name === taken ? `nobody may be called ${taken}` : `“${name}” looks like ${taken}, which nobody may be called`}`,
      );
    for (const other of all.slice(0, index)) {
      const [one, two] =
        names
          .flatMap((mine) => other.names.map((theirs) => [mine, theirs] as const))
          .find(([mine, theirs]) => areAlike(mine, theirs)) ?? [];
      if (one)
        wrong.push(
          `publishers/${other.folder} and publishers/${folder} could pass for one another: “${two}” and “${one}”`,
        );
    }
  }
  return wrong;
}
/** What a page may be made of: its page.json, and what lies beside it. */
const SOURCE = new RegExp(`^${PAGE_FILE}$`);
/** A list that somebody else than the tool wrote in. That it lags behind the packages is no proposal's doing. */
async function wrongInList(folder: FeedFolder): Promise<string[]> {
  const [list, { list: made }] = [await folder.text(LIST), await folder.settings()];
  if (list === null ? made === null : digestOf(list) === made) return [];
  return [
    `${LIST} is not as it was made, and no proposal changes it. Get it back: git restore ${LIST}. Whoever keeps the feed makes it anew with “klang-feed pages”`,
  ];
}
/**
 * Sounds that nobody could make again who doubts what they hear. Asked of what is proposed alone: a feed that was brought
 * back from what it published has lost how its older ones were made, as that is not published.
 */
async function unexplained(folder: FeedFolder, made: Made): Promise<string[]> {
  const recipes = new Set((await folder.recipes(made)).map(({ sha256 }) => sha256));
  return examplesOf(made.manifest).flatMap(({ example }) =>
    recipes.has(example.sha256)
      ? []
      : [`examples.json doesn’t say how “${example.title}” was made`],
  );
}
/** Written as the tool writes them: so there are no names, words or anything else in it that nobody sees. */
function isOnlyNotes(bytes: Uint8Array): boolean {
  try {
    return digestOf(writeMidi(readMidi(bytes))) === digestOf(bytes);
  } catch (error) {
    if (error instanceof Wrong) return false;
    throw error;
  }
}
function isWhatItSays(name: string, bytes: Uint8Array): boolean {
  if (name.endsWith('.webp')) return isOnlyPicture(bytes);
  if (name.endsWith('.mid')) return isOnlyNotes(bytes);
  if (name.endsWith('.flac')) return isOnlySound(bytes.subarray(0, FLAC_HEAD));
  return !/\.(?:json|xml|nam)$/.test(name) || isOnlyText(name, bytes);
}
/** What a page is made of lies there because its page.json names it, and is what its name says. */
async function wrongInPage(folder: FeedFolder, id: string): Promise<string[]> {
  const page = await folder.source(id);
  if (!page) return [];
  const named = new Set(
    [
      ...page.pictures.map(({ file }) => file),
      ...page.sounds.flatMap(({ play, state, files }) => [
        'notes' in play ? play.notes : play.sound,
        state,
        ...files,
      ]),
    ].filter((each) => typeof each === 'string'),
  );
  return (await folder.sourceFiles(id)).flatMap(({ name, bytes }) => {
    const at = join('publishers', id, 'page', name);
    if (!named.has(name)) return [`${at} isn’t in its page.json. Take it out`];
    if (name.endsWith('.state') && namesAHome(bytes))
      return [`${at} names a folder in somebody’s home. Take it out`];
    return isWhatItSays(name, bytes)
      ? []
      : [`${at} holds more than its name says. Leave out what isn’t it`];
  });
}
async function wrongWith(folder: FeedFolder, made: Made, who: Publisher | null): Promise<string[]> {
  const { manifest } = made;
  const pictures = [...made.media].flatMap(([path, bytes]) =>
    path.endsWith('.webp') ? [bytes] : [],
  );
  const sounds = [...made.media].filter(([path]) => path.endsWith('.flac'));
  const wrong: string[] = [];
  // Nothing beside what is read: no second value for a field, no page of blanks that hides one.
  for (const name of ['manifest.json', 'hosted.json', 'examples.json']) {
    const text = await readFile(join(made.folder, name), 'utf8').catch(() => null);
    if (text !== null && text !== written(JSON.parse(text)))
      wrong.push(`${name} is written otherwise than “klang-feed add” writes it`);
  }
  for (const { from, sha256 } of await folder.hosted(made))
    if (from === null)
      wrong.push(`hosted.json doesn’t say where publishing takes ${sha256.slice(0, 12)}… from`);
  const size = pictures.reduce((sum, { length }) => sum + length, 0);
  if (size > MOST_PICTURES)
    wrong.push(`its pictures take ${size} bytes, and may take ${MOST_PICTURES}`);
  for (const [index, bytes] of pictures.entries())
    if (!isOnlyPicture(bytes))
      wrong.push(
        `picture ${index + 1} is more than one still picture (${webpParts(bytes)?.join(', ').trim() ?? 'no whole WebP'}). Export it without metadata and colour profile`,
      );
  const heard = sounds.reduce((sum, [, { length }]) => sum + length, 0);
  if (heard > MOST_SOUNDS)
    wrong.push(`its sounds take ${heard} bytes, and may take ${MOST_SOUNDS}`);
  for (const [path, bytes] of sounds)
    if (!isOnlySound(bytes.subarray(0, FLAC_HEAD)))
      wrong.push(
        `${path.split('/').at(-1)} is more than 16-bit sound. Make it with “klang-feed example”, which leaves tags out`,
      );
  for (const [path, bytes] of made.media)
    if (path.endsWith('.mid') && !isOnlyNotes(bytes))
      wrong.push(
        `${path.split('/').at(-1)} is more than notes. Make it with “klang-feed page”, which leaves out the rest`,
      );
  const { install, licence, product } = manifest;
  if (install.length && !picturesOf(manifest).length) wrong.push('it has no picture of its window');
  if (!licence.texts.length) wrong.push('it links to no text of its licence');
  if (!product.categories.length)
    wrong.push('it names no category, and the list goes by the first');
  return who && !who.curates ? [...wrong, ...notTheirs(manifest, who)] : wrong;
}
/** What says that a maker's package isn't of their own plugin. */
function notTheirs(manifest: KlangPackage, { name, formerly, teams }: Publisher): string[] {
  const wrong: string[] = [];
  if (![name, ...formerly].includes(manifest.product.maker))
    wrong.push(`its maker is “${manifest.product.maker}”, and this is the folder of “${name}”`);
  const signing = manifest.install.flatMap((way) => (way.how === 'ready-made' ? way.signing : []));
  for (const { bundle, team } of signing)
    if (team ? !teams.includes(team) : teams.length)
      wrong.push(
        `${bundle} is signed by ${team ? `the team ${team}, which isn’t` : 'no team, and has to be by one of'} ${name}’s`,
      );
  return wrong;
}

/** Everybody whose packages would be signed, as a person who signs has to know them. */
export async function whoseIn(
  folder: FeedFolder,
  changed: readonly Pick<Made, 'id'>[],
): Promise<string[]> {
  if (!(await folder.settings()).open) return [];
  const names = new Set(changed.map(({ id }) => id.split('/')[0] as string));
  const all = await Promise.all(
    [...names].map(async (name) => [name, await folder.publisher(name)] as const),
  );
  return all.flatMap(([name, who]) =>
    who
      ? [
          `publisher ${name}: ${who.name}, ${who.curates ? 'which has other people’s plugins' : `teams ${who.teams.join(', ') || 'none'}, accounts ${who.accounts.map((one) => one.name).join(', ') || 'none'}, ${who.domain ? `domain ${who.domain.name}` : 'no domain'}`}`,
        ]
      : [],
  );
}

/**
 * What lies below `publishers/`: the publishers, and what no part of a package is. Nobody would look at that, and somebody
 * might use it. A link is named and never followed: it may lead anywhere on the Mac this runs on.
 */
async function lyingIn(folder: FeedFolder) {
  const wrong: string[] = [];
  const publishers: string[] = [];
  const left: string[] = [];
  const isRevision = (name: string) => /^[1-9]\d{0,9}$/.test(name);
  const isName = (name: string) => /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(name);
  /** Looks into a folder: `file` and `into` say what may be in it. Answers with the folders it holds. */
  const walk = async (
    path: string,
    file: (name: string) => boolean,
    into: ((name: string) => boolean) | null,
  ): Promise<string[]> => {
    const found: string[] = [];
    for (const each of await readdir(join(folder.path, path), { withFileTypes: true })) {
      const its = `${path}/${each.name}`;
      if (each.isDirectory() && into?.(each.name)) found.push(each.name);
      else if (each.isFile() && each.name === '.DS_Store') left.push(its);
      else if (!(each.isFile() && file(each.name)))
        wrong.push(`${its} is no part of a package. Delete it`);
    }
    return found.sort();
  };
  const top = 'publishers';
  const is = await lstat(join(folder.path, top)).catch(() => null);
  if (!is) return { wrong, publishers };
  if (!is.isDirectory()) return { wrong: [`${top} is no folder of the feed’s`], publishers };
  for (const name of await walk(top, (file) => file === 'README.md', isName)) {
    publishers.push(name);
    for (const plugin of await walk(
      `${top}/${name}`,
      (file) => file === 'publisher.json',
      isName,
    )) {
      const at = `${top}/${name}/${plugin}`;
      const all = await walk(
        at,
        (file) => file === 'README.md',
        (one) => isRevision(one) || one === 'page',
      );
      const revisions = all.filter(isRevision);
      if (all.length > revisions.length)
        await walk(`${at}/page`, (file) => SOURCE.test(file), null);
      if (!revisions.length) wrong.push(`${at} holds no package. Delete it`);
      for (const revision of revisions) {
        const its = (file: string) =>
          ['manifest.json', 'hosted.json', 'examples.json'].includes(file);
        for (const media of await walk(`${at}/${revision}`, its, (one) => one === 'media'))
          await walk(
            `${at}/${revision}/${media}`,
            (file) => /^[A-Za-z0-9][\w-]*\.(?:webp|flac|mid)$/.test(file),
            null,
          );
      }
    }
  }
  // A Mac leaves these behind. In the feed they are only where git has them.
  const kept = left.length
    ? await gitIn(folder)('ls-files', '-z', '--', ...left).catch(() => '')
    : '';
  for (const path of kept.split('\0').filter(Boolean))
    wrong.push(`${path} is no part of a package. Take it out: git rm --cached ${path}`);
  return { wrong, publishers };
}
