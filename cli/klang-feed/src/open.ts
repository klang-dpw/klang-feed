/**
 * A feed that others send packages to (`"open": true` in feed.json). There, everybody a package is from is named, a
 * reviewer finds each plugin's page beside it, what is written is what is signed, and nothing lies among the packages
 * that no part of the feed is.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type KlangPackage, webpParts } from '@klang-feed/package';
import type { Publisher } from './documents.ts';
import { type FeedFolder, place, type Revision, Wrong, written } from './folder.ts';
import { type Made, make } from './made.ts';
import { approvedOf, policyOf } from './offer.ts';
import { listPage, pluginPage, type Shown } from './pages.ts';

/** Of one revision's pictures together: they are kept for ever, and everyone who clones the feed gets them. */
const MOST_PICTURES = 2_000_000;
/** What a WebP needs to be drawn. Others tell of the Mac it was taken on, or carry what nobody sees. */
const PARTS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP']);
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
  const { manifest } = await make(folder, { id, revision, folder: at });
  return {
    ...{ manifest, pictures: await folder.namesOfPictures({ id, revision, folder: at }) },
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
  if (!ids.length) await place(join(folder.path, LIST), listPage(await listed(folder)));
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

/** A name as somebody reads it who isn't looking closely. */
const looks = (name: string) =>
  name
    .replace(/[01345789]/g, (digit) => 'oleastbg'['01345789'.indexOf(digit)] ?? digit)
    .replace(/-/g, '')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/i/g, 'l');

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
    const alike = [...reserved, ...lies.publishers.filter((each) => each < name)].find(
      (each) => looks(each) === looks(name),
    );
    if (alike)
      wrong.push(
        `publishers/${name}: ${alike === name ? 'nobody may have that name' : `that looks like ${alike}`}`,
      );
  }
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
    for (const of of new Set([...waiting, newest])) {
      // One that can't be made, validation tells of.
      const made = await make(folder, of).catch((error: unknown) => void words(error));
      if (made)
        wrong.push(
          ...(await wrongWith(folder, made, who ?? null)).map(
            (why) => `${id} ${of.revision}: ${why}`,
          ),
        );
    }
    const page = await shown(folder, newest).then(
      pluginPage,
      (error: unknown) => void words(error),
    );
    if (page !== undefined && (await folder.page(id)) !== page)
      wrong.push(
        `${id}: ${pageOf(id)} is not what its manifest says. “klang-feed pages ${id}” makes it`,
      );
  }
  return [...wrong, ...(await wrongInList(folder, approvals.length > 0))];
}
/** A list that says anything but what the tool makes of the packages. */
async function wrongInList(folder: FeedFolder, isApproved: boolean): Promise<string[]> {
  const right = await listed(folder).then(listPage, (error: unknown) => void words(error));
  const list = await folder.text(LIST);
  if (right === undefined || list === right) return [];
  // Before the first approval there is no telling which plugins it should have, but only what each line may be.
  const lines = new Set(right.split('\n'));
  if (!isApproved && (list ?? '').split('\n').every((line) => lines.has(line))) return [];
  return [`${LIST} is not what the approved packages say. “klang-feed pages” makes it`];
}
async function wrongWith(folder: FeedFolder, made: Made, who: Publisher | null): Promise<string[]> {
  const { manifest, pictures } = made;
  const wrong: string[] = [];
  // Nothing beside what is read: no second value for a field, no page of blanks that hides one.
  for (const name of ['manifest.json', 'hosted.json']) {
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
  for (const [index, bytes] of pictures.entries()) {
    const parts = webpParts(bytes);
    const more = parts?.filter((part) => !PARTS.has(part));
    if (!more) wrong.push(`picture ${index + 1} is no whole WebP`);
    else if (more.length)
      wrong.push(
        `picture ${index + 1} holds more than a picture (${more.join(', ').trim()}). Export it without metadata`,
      );
  }
  const { install, licence, product, media } = manifest;
  if (install.length && !media.length) wrong.push('it has no picture of its window');
  if (!licence.texts.length) wrong.push('it links to no text of its licence');
  if (!product.categories.length)
    wrong.push('it names no category, and the list goes by the first');
  return who && !who.curates ? [...wrong, ...notTheirs(manifest, who)] : wrong;
}
/** What says that a maker's package isn't of their own plugin. */
function notTheirs(manifest: KlangPackage, { name, teams }: Publisher): string[] {
  const wrong: string[] = [];
  if (manifest.product.maker !== name)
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
          `publisher ${name}: ${who.name}, ${who.curates ? 'which has other people’s plugins' : `teams ${who.teams.join(', ') || 'none'}, accounts ${who.accounts.join(', ') || 'none'}, ${who.domain ? `domain ${who.domain.name}` : 'no domain'}`}`,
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
      // A Mac leaves these behind, and git ignores them.
      else if (!(each.isFile() && (file(each.name) || each.name === '.DS_Store')))
        wrong.push(`${its} is no part of a package. Delete it`);
    }
    return found.sort();
  };
  const top = 'publishers';
  for (const name of await walk(top, (file) => file === 'README.md', isName)) {
    publishers.push(name);
    for (const plugin of await walk(
      `${top}/${name}`,
      (file) => file === 'publisher.json',
      isName,
    )) {
      const at = `${top}/${name}/${plugin}`;
      const revisions = await walk(at, (file) => file === 'README.md', isRevision);
      if (!revisions.length) wrong.push(`${at} holds no package`);
      for (const revision of revisions) {
        const its = (file: string) => file === 'manifest.json' || file === 'hosted.json';
        for (const media of await walk(`${at}/${revision}`, its, (one) => one === 'media'))
          await walk(
            `${at}/${revision}/${media}`,
            (file) => /^[A-Za-z0-9][\w-]*\.webp$/.test(file),
            null,
          );
      }
    }
  }
  return { wrong, publishers };
}
