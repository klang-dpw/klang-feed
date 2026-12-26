/**
 * A feed's folder (docs/run-your-own-feed.md): the one owner of where everything in it lies. Whatever is made of a feed
 * is made from what this reads, and everything a person keeps is written by this.
 *
 *     feed/feed.json, feed/decisions.json           what the feed is, and what its owner decided
 *     feed/root/<n>.root.json                       its roots
 *     feed/approvals/<n>/                           each approval: the roles it signed, and its policy to read
 *     publishers/<publisher>/publisher.json         who that is, where others send packages (open.ts)
 *     publishers/<publisher>/<plugin>/README.md     the plugin's page, made from its newest revision (pages.ts)
 *     publishers/<publisher>/<plugin>/page/         page.json, what its page is made of, and the files that names (page.ts)
 *     publishers/<publisher>/<plugin>/<revision>/   manifest.json, media/, hosted.json, and examples.json
 *     files/<sha256>.<archive>                      plugins' files the feed serves itself
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { feedId, ID } from '@klang-feed/feed';
import { areRoots, bodyOf, isBy, readRoot } from '@klang-feed/feed/write';
import { wrongWith } from '@klang-feed/package';
import type * as z from 'zod/mini';
import {
  type Decisions,
  decisions,
  type Hosted,
  hosted,
  type Page,
  type Publisher,
  page,
  publisher,
  type Recipe,
  recipes,
  type Settings,
  settings,
  UNDECIDED,
} from './documents.ts';
import { isResumed } from './pauses.ts';

/** What a person has to put right: said as it is, without where in this program it was found. */
export class Wrong extends Error {}

export interface Revision {
  readonly id: string;
  readonly revision: number;
  readonly folder: string;
}
/** A picture or a sound of a package. Its name is for people. */
export interface MediaFile {
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}
/** An approval as it was signed. */
export interface Approval {
  readonly number: number;
  /** The roles it signed, by name. */
  readonly roles: ReadonlyMap<string, Uint8Array>;
  readonly policy: Uint8Array;
}

/** Beside a plugin's revisions, which are numbers. */
const PAGE = 'page';
const ROOT = /^([1-9]\d*)\.root\.json$/;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const orNull = <T>(work: Promise<T>): Promise<T | null> =>
  work.catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
/** A file of the folder's own. A link would have the approval sign what nobody sees in it. */
export async function bytesAt(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(
    (error: NodeJS.ErrnoException) => {
      throw error.code === 'ELOOP'
        ? new Wrong(`${path} is a link, and no file of the feed’s.`)
        : error;
    },
  );
  try {
    return new Uint8Array(await file.readFile());
  } finally {
    await file.close();
  }
}
const textAt = async (path: string) => new TextDecoder().decode(await bytesAt(path));
/** Folders and files a person sees, and none that a Mac or an editor left. */
const namesIn = async (folder: string) =>
  ((await orNull(readdir(folder))) ?? []).filter((name) => !name.startsWith('.')).sort();
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
export const digestOf = (bytes: string | Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');
export const written = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Whole, or not at all. */
export async function place(path: string, bytes: string | Uint8Array): Promise<void> {
  const part = `${path}.${randomUUID()}.part`;
  await mkdir(dirname(path), { recursive: true });
  try {
    const file = await open(part, 'wx');
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(part, path);
  } finally {
    await rm(part, { force: true });
  }
}

function parsed(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Wrong(`${path} is not JSON: ${(error as Error).message}`);
  }
}
/** A document as its schema has it, or in a line what is wrong with it. */
function held<T extends z.ZodMiniType>(schema: T, value: unknown, path: string): z.infer<T> {
  const read = schema.safeParse(value);
  if (!read.success) throw new Wrong(`${path}: ${wrongWith(read.error)}.`);
  return read.data;
}
/** What the manifest in a folder says, as JSON and no more. */
export async function manifestAt(folder: string): Promise<unknown> {
  const path = join(folder, 'manifest.json');
  const text = await orNull(textAt(path));
  if (text === null) throw new Wrong(`${folder} has no manifest.json.`);
  return parsed(path, text);
}
/** The pictures and sounds of a package, in its folder. */
export async function mediaAt(of: string): Promise<MediaFile[]> {
  const folder = join(of, 'media');
  if ((await orNull(lstat(folder)))?.isSymbolicLink())
    throw new Wrong(`${folder} is a link, and no folder of the feed’s.`);
  return Promise.all(
    (await namesIn(folder)).map(async (name) => ({
      name,
      bytes: await bytesAt(join(folder, name)),
    })),
  );
}
/** How a package's sound examples were made, in its folder. */
export async function recipesAt(folder: string): Promise<Recipe[]> {
  const path = join(folder, 'examples.json');
  const text = await orNull(textAt(path));
  return text === null ? [] : held(recipes, parsed(path, text), path).examples;
}
/** Writes both into a package's folder. */
export async function writeMedia(
  folder: string,
  o: { readonly media: readonly MediaFile[]; readonly recipes: readonly Recipe[] },
): Promise<void> {
  await mkdir(join(folder, 'media'), { recursive: true });
  for (const { name, bytes } of o.media) await writeFile(join(folder, 'media', name), bytes);
  if (o.recipes.length)
    await writeFile(
      join(folder, 'examples.json'),
      written({ format: 'klang-examples/1', examples: o.recipes }),
    );
}

export class FeedFolder {
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }

  async #json<T extends z.ZodMiniType>(path: string, schema: T): Promise<z.infer<T> | null> {
    const text = await orNull(textAt(join(this.path, path)));
    if (text === null) return null;
    return held(schema, parsed(path, text), path);
  }

  // What the feed is.

  async settings(): Promise<Settings> {
    const read = await this.#json('feed/feed.json', settings);
    if (!read)
      throw new Wrong(
        `${this.path} is no feed’s folder: go to the one that has feed/feed.json. (“klang-feed init” begins a feed of your own.)`,
      );
    return read;
  }
  /** Whether it has its keys: a feed's folder may be laid out, and filled, before anybody makes them. */
  async hasRoot(): Promise<boolean> {
    if ((await this.settings()).identity) return true;
    return (await namesIn(join(this.path, 'feed/root'))).some((name) => ROOT.test(name));
  }
  /**
   * What a feed that begins here is, asked before a key is made for it: what its folder says already, or else this.
   * Never where one has begun: its new keys would open nothing of it.
   */
  async mayBegin(o: Partial<Settings>): Promise<Settings> {
    const said = await this.#json('feed/feed.json', settings);
    if (!said) {
      if (await orNull(stat(join(this.path, 'feed'))))
        throw new Wrong(
          `${this.path}/feed is there, and has no feed.json: it is no feed’s folder.`,
        );
      const { bits = 8, repository = null } = o;
      const begins = { format: 'klang-feed-folder/1', bits, repository };
      return held(settings, begins, 'feed/feed.json');
    }
    if ((await this.hasRoot()) || (await orNull(stat(join(this.path, 'feed/approvals')))))
      throw new Wrong(`${this.path} is a feed’s folder already.`);
    for (const what of ['bits', 'repository'] as const)
      if (o[what] !== undefined && o[what] !== said[what])
        throw new Wrong(
          `Its feed.json says otherwise: “${what}” is ${JSON.stringify(said[what])}.`,
        );
    return said;
  }
  /** Begins a feed. What its folder has already stays. */
  async begin(o: Partial<Settings>, root: Uint8Array): Promise<void> {
    const is = await this.mayBegin(o);
    const decided = join(this.path, 'feed/decisions.json');
    if (!(await orNull(stat(decided)))) await place(decided, written(UNDECIDED));
    await this.addRoot(root);
    // Last: from now on it can't begin again.
    await place(join(this.path, 'feed/feed.json'), written({ ...is, identity: feedId(root) }));
    const ignored = join(this.path, '.gitignore');
    // Validation's memory and unfinished drafts are nobody else's.
    if (!(await orNull(stat(ignored)))) await place(ignored, 'drafts/\nreports/\n');
  }
  /** A pause that was let go since it began is none, though somebody merges it only now. */
  async decisions(): Promise<Decisions> {
    const said = await this.#decided();
    return { ...said, paused: said.paused.filter((each) => !isResumed(said, each)) };
  }
  /** The pauses that stand there and count for nothing: right for one merged late, and not for one written by hand. */
  async endedPauses(): Promise<Decisions['paused']> {
    const said = await this.#decided();
    return said.paused.filter((each) => isResumed(said, each));
  }
  async #decided(): Promise<Decisions> {
    return (await this.#json('feed/decisions.json', decisions)) ?? UNDECIDED;
  }
  async decide(change: (was: Decisions) => Decisions): Promise<void> {
    const path = 'feed/decisions.json';
    const next = held(decisions, change(await this.decisions()), path);
    await place(join(this.path, path), written(next));
  }

  // What was signed.

  /** In order, from the first. */
  async roots(): Promise<Uint8Array[]> {
    // A folder that is no feed's says so, and not that a file is missing.
    const { identity } = await this.settings();
    const folder = join(this.path, 'feed/root');
    const found = (await namesIn(folder)).flatMap((name) => {
      const [, number] = ROOT.exec(name) ?? [];
      return number ? [Number(number)] : [];
    });
    found.sort((a, b) => a - b);
    if (!found.length)
      throw new Wrong(
        identity
          ? 'feed/root is empty, and this feed has begun: get its roots back, from its history or a copy.'
          : 'This feed has no keys yet: “klang-feed init” makes them.',
      );
    if (found.some((number, index) => number !== index + 1))
      throw new Wrong('feed/root doesn’t hold every root from the first.');
    const roots = await Promise.all(
      found.map((number) => bytesAt(join(folder, `${number}.root.json`))),
    );
    if (identity && feedId(roots[0] as Uint8Array) !== identity)
      throw new Wrong('feed/root holds another feed’s roots than feed.json names.');
    if (!areRoots(roots))
      throw new Wrong('feed/root holds a root that the keys of the one before it didn’t sign.');
    return roots;
  }
  async addRoot(root: Uint8Array): Promise<void> {
    const { version } = bodyOf(root);
    if (!isCount(version)) throw new Wrong('A root has no such version.');
    await place(join(this.path, `feed/root/${version}.root.json`), root);
  }

  /**
   * In order, from the first, as far as this feed's own keys signed them: what the next one is shown to change, and may
   * not take back, is told by these. So nothing in them is anybody's word who can only write in the folder.
   *
   * `lacking`: also where the last ones are gone, for whoever is bringing them back.
   */
  async approvals({ lacking = false } = {}): Promise<Approval[]> {
    const numbers = (await namesIn(join(this.path, 'feed/approvals')))
      .filter((name) => /^[1-9]\d*$/.test(name))
      .map(Number);
    const { approved } = await this.settings();
    if (approved && !lacking && !numbers.includes(approved))
      throw new Wrong(
        `feed/approvals lacks approval ${approved}, which feed.json names as the last: get it back from the folder’s history, or with “klang-feed recover”.`,
      );
    // Nobody could have signed any.
    if (!numbers.length && !(await this.hasRoot())) return [];
    const holders = (await this.roots()).map((root) => readRoot(root).keepers.approval);
    const folder = join(this.path, 'feed/approvals');
    numbers.sort((a, b) => a - b);
    if (numbers.some((number, index) => number !== (numbers[0] as number) + index))
      throw new Wrong('feed/approvals lacks one between those it has.');
    return Promise.all(
      numbers.map(async (number) => {
        const at = join(folder, String(number));
        const roles = new Map<string, Uint8Array>();
        for (const name of await namesIn(at)) {
          const [, version, role] = /^(\d+)\.([a-z0-9-]+)\.json$/.exec(name) ?? [];
          if (!role) continue;
          const bytes = await bytesAt(join(at, name));
          if (bodyOf(bytes).version !== Number(version))
            throw new Wrong(`feed/approvals/${number}/${name} is another version than its name.`);
          if (!holders.some((each) => isBy(bytes, each)))
            throw new Wrong(`feed/approvals/${number}/${name} isn’t signed by this feed’s keys.`);
          roles.set(role, bytes);
        }
        const targets = roles.get('targets');
        if (!targets || bodyOf(targets).version !== number)
          throw new Wrong(`feed/approvals/${number} holds no approval ${number}.`);
        const policy = await orNull(bytesAt(join(at, 'policy.json')));
        if (!policy) throw new Wrong(`feed/approvals/${number} has no policy.json.`);
        const { targets: named } = bodyOf(targets) as unknown as {
          targets: Record<string, { hashes: { sha256: string } }>;
        };
        if (digestOf(policy) !== named['policy.json']?.hashes.sha256)
          throw new Wrong(`feed/approvals/${number}/policy.json is not the one that was signed.`);
        return { number, roles, policy };
      }),
    );
  }
  async addApproval({ number, roles, policy }: Approval): Promise<void> {
    for (const [role, bytes] of roles)
      if (!/^(?:targets|plugins|bin-[0-9a-f]{1,4})$/.test(role) || !isCount(bodyOf(bytes).version))
        throw new Wrong(`An approval has no ${role}.`);
    if (!isCount(number)) throw new Wrong(`${number} is no approval’s number.`);
    const folder = join(this.path, 'feed/approvals');
    const part = join(folder, `.${randomUUID()}`);
    await mkdir(part, { recursive: true });
    try {
      for (const [role, bytes] of roles)
        await writeFile(join(part, `${bodyOf(bytes).version}.${role}.json`), bytes);
      await writeFile(join(part, 'policy.json'), policy);
      // One rename: an approval is there whole or not. Over another it fails.
      await rename(part, join(folder, String(number)));
    } finally {
      await rm(part, { recursive: true, force: true });
    }
    if (number > ((await this.settings()).approved ?? 0)) await this.#say({ approved: number });
  }
  /** The list of what is offered, for people. It stays as it is until the tool makes it anew. */
  async keepList(path: string, text: string): Promise<void> {
    await place(join(this.path, path), text);
    await this.#say({ list: digestOf(text) });
  }
  /** What the feed says of itself, where it changed. */
  async #say(what: Partial<Pick<Settings, 'approved' | 'list'>>): Promise<void> {
    const is = await this.settings();
    const next = { ...is, ...what };
    if (written(next) !== written(is))
      await place(join(this.path, 'feed/feed.json'), written(next));
  }

  // The packages.

  async revisions(): Promise<Revision[]> {
    const top = join(this.path, 'publishers');
    const found: Revision[] = [];
    for (const publisher of await foldersIn(top))
      for (const plugin of await foldersIn(join(top, publisher)))
        for (const name of await foldersIn(join(top, publisher, plugin))) {
          if (name === PAGE) continue;
          const id = `${publisher}/${plugin}`;
          const folder = join(top, id, name);
          if (!ID.test(id) || !/^[1-9]\d{0,9}$/.test(name))
            throw new Wrong(
              `publishers/${id}/${name} is no place for a package: that is publishers/<publisher>/<plugin>/<revision>/.`,
            );
          found.push({ id, revision: Number(name), folder });
        }
    return found.sort((a, b) => (a.id === b.id ? a.revision - b.revision : a.id < b.id ? -1 : 1));
  }
  folderOf = (id: string, revision: number): string =>
    join(this.path, 'publishers', id, String(revision));

  manifest = (of: Revision): Promise<unknown> => manifestAt(of.folder);
  media = (of: Revision): Promise<MediaFile[]> => mediaAt(of.folder);
  /** What each of those files is called, by its digest. */
  namesOfMedia = async (of: Revision): Promise<Map<string, string>> =>
    new Map((await this.media(of)).map(({ name, bytes }) => [digestOf(bytes), name]));
  recipes = (of: Revision): Promise<Recipe[]> => recipesAt(of.folder);
  /** The names of the publishers' folders. */
  publishers = (): Promise<string[]> => foldersIn(join(this.path, 'publishers'));
  /** Who answers for a publisher's packages; null: nobody says. */
  publisher = (name: string): Promise<Publisher | null> =>
    this.#json(`publishers/${name}/publisher.json`, publisher);
  /** A plugin's page as it lies there; null: it has none. */
  page = (id: string): Promise<string | null> => this.text(`publishers/${id}/README.md`);
  // What a plugin's page is made of.

  pageOf = (id: string): string => join(this.path, 'publishers', id, PAGE);
  source = (id: string): Promise<Page | null> =>
    this.#json(`publishers/${id}/${PAGE}/page.json`, page);
  /** The pictures and music beside it. */
  async sourceFiles(id: string): Promise<MediaFile[]> {
    const names = (await namesIn(this.pageOf(id))).filter((name) => name !== 'page.json');
    return Promise.all(
      names.map(async (name) => ({ name, bytes: await bytesAt(join(this.pageOf(id), name)) })),
    );
  }
  async keepSource(id: string, says: Page, files: readonly MediaFile[]): Promise<void> {
    const there = new Map((await this.sourceFiles(id)).map((file) => [file.name, file.bytes]));
    for (const { name, bytes } of files) {
      const its = there.get(name);
      if (its && digestOf(its) !== digestOf(bytes))
        throw new Wrong(
          `There is another ${name} in ${this.pageOf(id)} already. Move it away, and say this again.`,
        );
    }
    for (const { name, bytes } of files) await place(join(this.pageOf(id), name), bytes);
    await place(join(this.pageOf(id), 'page.json'), written(says));
  }
  /** What a file for people says; null: there is none. */
  text = (path: string): Promise<string | null> => orNull(textAt(join(this.path, path)));
  async hosted(of: Revision): Promise<Hosted['files']> {
    const path = relative(this.path, join(of.folder, 'hosted.json'));
    return (await this.#json(path, hosted))?.files ?? [];
  }
  /**
   * Makes a revision's folder, whole and only where `right` finds it so. One that was there is replaced: whoever calls
   * knows that nobody approved it.
   */
  async addRevision(
    id: string,
    revision: number,
    o: {
      readonly manifest: unknown;
      readonly media: readonly MediaFile[];
      readonly recipes: readonly Recipe[];
      readonly hosted: Hosted['files'];
      readonly right: (of: Revision) => Promise<void>;
    },
  ): Promise<Revision> {
    const into = this.folderOf(id, revision);
    const part = `${dirname(into)}/.${randomUUID()}`;
    try {
      await writeMedia(part, o);
      await writeFile(join(part, 'manifest.json'), written(o.manifest));
      if (o.hosted.length)
        await writeFile(
          join(part, 'hosted.json'),
          written({ format: 'klang-hosted/1', files: o.hosted }),
        );
      await o.right({ id, revision, folder: part });
      await rm(into, { recursive: true, force: true });
      await rename(part, into);
    } finally {
      await rm(part, { recursive: true, force: true });
      // What nothing came into leaves no empty folder: neither the plugin's, nor its publisher's.
      for (const empty of [dirname(into), dirname(dirname(into))])
        await rmdir(empty).catch(() => {});
    }
    return { id, revision, folder: into };
  }
  /** Where a file the feed serves lies, by its digest. */
  fileAt = (sha256: string, archive: string): string =>
    join(this.path, 'files', `${sha256}.${archive}`);
  async addFile(from: string, sha256: string, archive: string): Promise<void> {
    const into = this.fileAt(sha256, archive);
    const part = `${into}.${randomUUID()}.part`;
    await mkdir(dirname(into), { recursive: true });
    try {
      await copyFile(from, part, constants.COPYFILE_FICLONE);
      await rename(part, into);
    } finally {
      await rm(part, { force: true });
    }
  }
}
const foldersIn = async (folder: string) =>
  ((await orNull(readdir(folder, { withFileTypes: true }))) ?? [])
    .filter((each) => each.isDirectory() && !each.name.startsWith('.'))
    .map(({ name }) => name)
    .sort();
