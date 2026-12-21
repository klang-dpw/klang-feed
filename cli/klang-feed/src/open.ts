/**
 * A feed that others send packages to (`"open": true` in feed.json). There, everybody a package is from is named, a
 * reviewer sees each picture in the proposal and each plugin's page beside it, and nothing lies among the packages that
 * no part of the feed is.
 */
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { KlangPackage } from '@klang-feed/package';
import { type FeedFolder, place, type Revision, Wrong } from './folder.ts';
import { make } from './made.ts';
import { listPage, pluginPage, type Shown } from './pages.ts';

/** Of one revision's pictures together: they are kept for ever, and everyone who clones the feed gets them. */
const MOST_PICTURES = 2_000_000;
/** What may lie below `publishers/`. */
const PLACES = [
  /^README\.md$/,
  /^[a-z0-9-]+\/publisher\.json$/,
  /^[a-z0-9-]+\/[a-z0-9-]+\/README\.md$/,
  /^[a-z0-9-]+\/[a-z0-9-]+\/[1-9]\d*\/(?:manifest\.json|hosted\.json|media\/[A-Za-z0-9][\w-]*\.webp)$/,
];

const pathOf = (id: string) => join('publishers', id, 'README.md');
/** The newest revision of each plugin: what its page is about. */
async function newest(folder: FeedFolder): Promise<Revision[]> {
  const all = Map.groupBy(await folder.revisions(), ({ id }) => id);
  return [...all.values()].map((its) => its.at(-1) as Revision);
}
async function shown(folder: FeedFolder, of: Revision): Promise<Shown> {
  const { manifest } = await make(folder, of);
  return { manifest, pictures: await folder.namesOfPictures(of) };
}

/** Writes each plugin's page, and the list of them all. Answers with how many plugins it has. */
export async function writePages(folder: FeedFolder): Promise<number> {
  const all = await Promise.all((await newest(folder)).map((of) => shown(folder, of)));
  for (const one of all) await place(join(folder.path, pathOf(one.manifest.id)), pluginPage(one));
  await place(join(folder.path, 'publishers/README.md'), listPage(all));
  return all.length;
}
/** Writes the page of one plugin, for who proposes it: the list is everybody's, and two proposals would fight over it. */
export async function writePage(folder: FeedFolder, id: string): Promise<void> {
  const of = (await newest(folder)).find((one) => one.id === id);
  if (of) await place(join(folder.path, pathOf(id)), pluginPage(await shown(folder, of)));
}

/** What is wrong in an open feed, beyond what validation says of each package; nothing in another. */
export async function wrongInOpen(folder: FeedFolder): Promise<string[]> {
  if (!(await folder.settings()).open) return [];
  const wrong = await strays(join(folder.path, 'publishers'));
  for (const of of await newest(folder)) {
    const { id } = of;
    const found = await shown(folder, of).catch((error: unknown) => {
      // Validation says that of it, and why.
      if (error instanceof Wrong) return null;
      throw error;
    });
    if (!found) continue;
    wrong.push(...(await byWhom(folder, id, found.manifest)).map((why) => `${id}: ${why}`));
    for (const { from, sha256 } of await folder.hosted(of))
      if (from === null)
        wrong.push(
          `${id}: hosted.json doesn’t say where publishing takes ${sha256.slice(0, 12)}… from`,
        );
    const pictures = found.manifest.media.reduce((sum, { bytes }) => sum + bytes, 0);
    if (pictures > MOST_PICTURES)
      wrong.push(`${id}: its pictures take ${pictures} bytes, and may take ${MOST_PICTURES}`);
    if ((await folder.page(id)) !== pluginPage(found))
      wrong.push(`${id}: ${pathOf(id)} is not what its manifest says. “klang-feed pages” makes it`);
  }
  return wrong;
}

async function byWhom(folder: FeedFolder, id: string, manifest: KlangPackage): Promise<string[]> {
  const [name = ''] = id.split('/');
  const who = await folder.publisher(name).catch((error: unknown) => {
    if (error instanceof Wrong) return error.message;
    throw error;
  });
  if (typeof who === 'string') return [who];
  if (!who) return [`nobody says who ${name} is: publishers/${name}/publisher.json is missing`];
  if (who.curates) return [];
  const teams = manifest.install.flatMap((way) =>
    way.how === 'ready-made' ? way.signing.flatMap(({ team }) => team ?? []) : [],
  );
  return [...new Set(teams)]
    .filter((team) => !who.teams.includes(team))
    .map((team) => `it is signed by the team ${team}, which isn’t ${name}’s`);
}

/** What lies among the packages and is no part of one: nobody would look at it, and somebody might use it. */
async function strays(top: string): Promise<string[]> {
  const found = await readdir(top, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const wrong: string[] = [];
  for (const path of found.sort()) {
    const is = await lstat(join(top, path));
    if (is.isDirectory()) continue;
    // A Mac leaves these behind, and git ignores them.
    if (/(?:^|\/)\.DS_Store$/.test(path)) continue;
    if (!is.isFile() || !PLACES.some((place) => place.test(path)))
      wrong.push(`publishers/${path} is no part of a package`);
  }
  return wrong;
}
