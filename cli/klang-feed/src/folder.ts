/**
 * A feed's folder (docs/run-your-own-feed.md): the one owner of where everything in it lies. Whatever is made of a feed
 * is made from what this reads, and everything a person keeps is written by this.
 *
 *     feed/feed.json, feed/decisions.json           what the feed is, and what its owner decided
 *     feed/root/<n>.root.json                       its roots
 *     feed/approvals/<n>/                           each approval: the roles it signed, and its policy to read
 *     publishers/<publisher>/<plugin>/<revision>/   manifest.json, media/, and hosted.json
 *     files/<sha256>.<archive>                      plugins' files the feed serves itself
 */
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ID } from '@klang-feed/feed';
import { bodyOf } from '@klang-feed/feed/write';
import type * as z from 'zod/mini';
import {
  type Decisions,
  decisions,
  type Hosted,
  hosted,
  type Settings,
  settings,
  UNDECIDED,
} from './documents.ts';

/** What a person has to put right: said as it is, without where in this program it was found. */
export class Wrong extends Error {}

export interface Revision {
  readonly id: string;
  readonly revision: number;
  readonly folder: string;
}
/** An approval as it was signed. */
export interface Approval {
  readonly number: number;
  /** The roles it signed, by name. */
  readonly roles: ReadonlyMap<string, Uint8Array>;
  readonly policy: Uint8Array;
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const orNull = <T>(work: Promise<T>): Promise<T | null> =>
  work.catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
const bytesAt = async (path: string) => new Uint8Array(await readFile(path));
/** Folders and files a person sees, and none that a Mac or an editor left. */
const namesIn = async (folder: string) =>
  ((await orNull(readdir(folder))) ?? []).filter((name) => !name.startsWith('.')).sort();
const written = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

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

export class FeedFolder {
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }

  async #json<T extends z.ZodMiniType>(path: string, schema: T): Promise<z.infer<T> | null> {
    const text = await orNull(readFile(join(this.path, path), 'utf8'));
    if (text === null) return null;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new Wrong(`${path} is not JSON: ${(error as Error).message}`);
    }
    const read = schema.safeParse(value);
    if (read.success) return read.data;
    const [first] = read.error.issues;
    throw new Wrong(
      `${path}: ${[first?.path.join('.'), first?.message].filter(Boolean).join(': ')}`,
    );
  }

  // What the feed is.

  async settings(): Promise<Settings> {
    const read = await this.#json('feed/feed.json', settings);
    if (!read) throw new Wrong(`${this.path} is no feed’s folder. “klang-feed init” makes one.`);
    return read;
  }
  /** Begins a feed. Never over one that is there: its keys would open nothing any more. */
  async begin(o: Settings, root: Uint8Array): Promise<void> {
    if (await orNull(stat(join(this.path, 'feed'))))
      throw new Wrong(`${this.path} is a feed’s folder already.`);
    await this.addRoot(root);
    await place(join(this.path, 'feed/decisions.json'), written(UNDECIDED));
    await place(join(this.path, 'feed/feed.json'), written(o));
    const ignored = join(this.path, '.gitignore');
    // Validation's memory and unfinished drafts are nobody else's.
    if (!(await orNull(stat(ignored)))) await place(ignored, 'drafts/\nreports/\n');
  }
  async decisions(): Promise<Decisions> {
    return (await this.#json('feed/decisions.json', decisions)) ?? UNDECIDED;
  }
  async decide(change: (was: Decisions) => Decisions): Promise<void> {
    const next = decisions.parse(change(await this.decisions()));
    await place(join(this.path, 'feed/decisions.json'), written(next));
  }

  // What was signed.

  /** In order, from the first. */
  async roots(): Promise<Uint8Array[]> {
    const folder = join(this.path, 'feed/root');
    const found = (await namesIn(folder)).flatMap((name) => {
      const [, number] = /^([1-9]\d*)\.root\.json$/.exec(name) ?? [];
      return number ? [Number(number)] : [];
    });
    found.sort((a, b) => a - b);
    if (!found.length || found.some((number, index) => number !== index + 1))
      throw new Wrong('feed/root doesn’t hold every root from the first.');
    return Promise.all(found.map((number) => bytesAt(join(folder, `${number}.root.json`))));
  }
  addRoot = (root: Uint8Array): Promise<void> =>
    place(join(this.path, `feed/root/${bodyOf(root).version}.root.json`), root);

  async approvals(): Promise<Approval[]> {
    const folder = join(this.path, 'feed/approvals');
    const numbers = (await namesIn(folder)).filter((name) => /^[1-9]\d*$/.test(name)).map(Number);
    return Promise.all(
      numbers
        .sort((a, b) => a - b)
        .map(async (number) => {
          const at = join(folder, String(number));
          const roles = new Map<string, Uint8Array>();
          for (const name of await namesIn(at)) {
            const [, version, role] = /^(\d+)\.([a-z0-9-]+)\.json$/.exec(name) ?? [];
            if (!role) continue;
            const bytes = await bytesAt(join(at, name));
            if (bodyOf(bytes).version !== Number(version))
              throw new Wrong(`feed/approvals/${number}/${name} is another version than its name.`);
            roles.set(role, bytes);
          }
          const targets = roles.get('targets');
          if (!targets || bodyOf(targets).version !== number)
            throw new Wrong(`feed/approvals/${number} holds no approval ${number}.`);
          return { number, roles, policy: await bytesAt(join(at, 'policy.json')) };
        }),
    );
  }
  async addApproval({ number, roles, policy }: Approval): Promise<void> {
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
  }

  // The packages.

  async revisions(): Promise<Revision[]> {
    const top = join(this.path, 'publishers');
    const found: Revision[] = [];
    for (const publisher of await namesIn(top))
      for (const plugin of await foldersIn(join(top, publisher)))
        for (const name of await foldersIn(join(top, publisher, plugin))) {
          const id = `${publisher}/${plugin}`;
          const folder = join(top, id, name);
          if (!ID.test(id) || !/^[1-9]\d{0,9}$/.test(name))
            throw new Wrong(`publishers/${id}/${name} is no place for a package’s revision.`);
          found.push({ id, revision: Number(name), folder });
        }
    return found.sort((a, b) => (a.id === b.id ? a.revision - b.revision : a.id < b.id ? -1 : 1));
  }
  folderOf = (id: string, revision: number): string =>
    join(this.path, 'publishers', id, String(revision));

  manifestText = (of: Revision): Promise<string> =>
    readFile(join(of.folder, 'manifest.json'), 'utf8').catch((error: unknown) => {
      throw missing(error) ? new Wrong(`${of.id} ${of.revision} has no manifest.json.`) : error;
    });
  /** Its pictures. Their names are for people. */
  async pictures(of: Revision): Promise<Uint8Array<ArrayBuffer>[]> {
    const folder = join(of.folder, 'media');
    return Promise.all((await namesIn(folder)).map((name) => bytesAt(join(folder, name))));
  }
  async hosted(of: Revision): Promise<Hosted['files']> {
    const path = join('publishers', of.id, String(of.revision), 'hosted.json');
    return (await this.#json(path, hosted))?.files ?? [];
  }
  /** Makes a revision's folder, whole. */
  async addRevision(
    id: string,
    revision: number,
    o: {
      readonly manifest: unknown;
      readonly pictures: readonly { readonly name: string; readonly bytes: Uint8Array }[];
      readonly hosted: Hosted['files'];
    },
  ): Promise<string> {
    const into = this.folderOf(id, revision);
    if (await orNull(stat(into))) throw new Wrong(`${id} has a revision ${revision} already.`);
    const part = `${dirname(into)}/.${randomUUID()}`;
    await mkdir(join(part, 'media'), { recursive: true });
    try {
      await writeFile(join(part, 'manifest.json'), written(o.manifest));
      for (const { name, bytes } of o.pictures) await writeFile(join(part, 'media', name), bytes);
      if (o.hosted.length)
        await writeFile(
          join(part, 'hosted.json'),
          written({ format: 'klang-hosted/1', files: o.hosted }),
        );
      await rename(part, into);
    } finally {
      await rm(part, { recursive: true, force: true });
    }
    return into;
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
