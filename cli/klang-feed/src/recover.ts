/**
 * An old copy of a feed's folder brought up to what is published: the roots, approvals and packages it lacks, and what
 * was taken away since. All of it is believed as far as the feed's own keys signed it, and nothing that lies in the
 * folder already is changed. For whoever lost the newer copy: what was never published is gone.
 */
import { extname, join } from 'node:path';
import { type FeedSource, fetchInto, PLACES, type Policy, packagePath } from '@klang-feed/feed';
import {
  approvalIn,
  areRoots,
  bodyOf,
  filesSigned,
  isBy,
  type PluginFile,
  type PublishedNow,
  publishedIn,
  readRoot,
  standsFor,
  storedAt,
} from '@klang-feed/feed/write';
import { examplesOf } from '@klang-feed/package';
import { outOfPackage } from './add.ts';
import type { Decisions } from './documents.ts';
import { type Approval, type FeedFolder, Wrong } from './folder.ts';
import { make, servable } from './made.ts';
import { policyOf, signedSoFar } from './offer.ts';
import { writePages } from './open.ts';
import { isSame as isSamePause, unknownIn } from './pauses.ts';
import { leaveFolder, workFolder } from './work.ts';

const MOST = 16 * 1024 * 1024;

export interface Recovered {
  readonly roots: number;
  readonly approvals: readonly number[];
  readonly packages: readonly string[];
  /** What a person has to look at, as nothing signed settles it. */
  readonly notes: readonly string[];
}
export async function recover(
  folder: FeedFolder,
  source: FeedSource,
  signal: AbortSignal = AbortSignal.timeout(60 * 60_000),
): Promise<Recovered> {
  const get = async (path: string): Promise<Uint8Array | null> => {
    const got = await source.get(path, { most: MOST, signal });
    return typeof got === 'string' ? null : got.bytes;
  };
  const had = (await folder.roots()).length;
  for (let next = had + 1; ; next += 1) {
    const root = await get(`metadata/${next}.root.json`);
    if (!root) break;
    if (!areRoots([...(await folder.roots()), root]))
      throw new Wrong(`Root ${next} that lies there is not this feed’s.`);
    await folder.addRoot(root);
  }
  const roots = await folder.roots();
  const out = await publishedIn({ source }, { roots, signal });
  if (!out) throw new Wrong('Nothing is published there.');
  const mine = await folder.approvals({ lacking: true });
  const newest = bodyOf(out.roles.get('targets') as Uint8Array).version;
  const approvals = await approvalsSince(source, mine, { roots, newest, signal });
  const all = [...mine, ...approvals];
  const last = all.at(-1);
  if (!last)
    throw new Wrong('What is published lacks parts of its approval, and this folder has none.');
  const notes = signedByWhom(approvals, roots);
  const files = filesSigned(signedSoFar(all));
  // All of it is right, and nothing of the folder's own is in its way: now it is written.
  await notAnother(folder, files);
  const was = await folder.decisions();
  const now = withTaken(was, { policy: policyOf(last), out, files, notes });
  await folder.decide(() => now);
  for (const each of approvals) await folder.addApproval(each);
  const work = await workFolder('recover');
  try {
    const packages = await packagesOf(folder, policyOf(last), {
      ...{ files, work, notes },
      async take({ path, length, sha256 }) {
        const got = await source.stream(storedAt(path, sha256), { most: length, signal });
        if (got === 'missing') throw new Wrong(`What is published lacks ${path}.`);
        const into = join(work, `${sha256}${extname(path)}`);
        await fetchInto(got, into, { bytes: length, sha256 }, signal);
        return into;
      },
    });
    // What people browse says what is offered, as after an approval.
    if ((await folder.settings()).open) await writePages(folder);
    return {
      ...{ roots: roots.length - had, approvals: approvals.map(({ number }) => number) },
      ...{ packages, notes },
    };
  } finally {
    await leaveFolder(work);
  }
}

/** The approvals after the folder's last, each with the roles that it signed. Nothing of them is in the folder yet. */
async function approvalsSince(
  source: FeedSource,
  mine: readonly Approval[],
  o: {
    readonly roots: readonly Uint8Array[];
    readonly newest: number;
    readonly signal: AbortSignal;
  },
): Promise<Approval[]> {
  const found: Approval[] = [];
  let before: ReadonlyMap<string, Uint8Array> = signedSoFar(mine);
  for (let number = mine[0]?.number ?? 1; number <= o.newest; number += 1) {
    const there = await approvalIn(source, number, o);
    const its = mine.find((each) => each.number === number);
    if (its) {
      if (there && !isSame(there.roles, its.roles, 'targets'))
        throw new Wrong(
          `Approval ${number} that is published is another one than this folder’s. Take feed/approvals/${number} out of it, with every later one, and recover again.`,
        );
      continue;
    }
    if (!there) {
      // The feed moved since, and this one was never published here. Those after it stand on their own.
      if (mine.length || found.length)
        throw new Wrong(`What is published lacks approval ${number}, which the later ones follow.`);
      continue;
    }
    // What it signed: the rest stands as an approval before signed it.
    const roles = [...there.roles].filter(([role]) => !isSame(there.roles, before, role));
    found.push({ number, roles: new Map(roles), policy: there.policy });
    before = there.roles;
  }
  return found;
}
function isSame(
  a: ReadonlyMap<string, Uint8Array>,
  b: ReadonlyMap<string, Uint8Array>,
  role: string,
): boolean {
  const [one, other] = [a.get(role), b.get(role)];
  return !!one && !!other && standsFor(bodyOf(one)).signed === standsFor(bodyOf(other)).signed;
}

/** A revision of the folder's own that isn't the one that was signed is somebody's work: it is told, and never kept over. */
async function notAnother(folder: FeedFolder, files: readonly PluginFile[]): Promise<void> {
  const signed = new Map(files.map(({ path, sha256 }) => [path, sha256]));
  for (const of of await folder.revisions()) {
    const digest = signed.get(packagePath(of.id, of.revision));
    if (!digest) continue;
    const [file] = (await make(folder, of)).files;
    if (file?.sha256 !== digest)
      throw new Wrong(
        `${of.id} ${of.revision} in this folder is another package than the one that was approved. Move publishers/${of.id}/${of.revision} out of the folder, and recover again.`,
      );
  }
}

/**
 * Refuses a newest approval by a key that the feed replaced, which is never published beside the root that replaced it:
 * a thief who has the old key could have put it there. Of an earlier one a person is told.
 */
function signedByWhom(approvals: readonly Approval[], roots: readonly Uint8Array[]): string[] {
  const { approval: holders } = readRoot(roots.at(-1) as Uint8Array).keepers;
  const old = approvals.filter(({ roles }) => !isBy(roles.get('targets') as Uint8Array, holders));
  const [last, newest] = [old.at(-1), approvals.at(-1)];
  if (last && last === newest)
    throw new Wrong(
      `Approval ${last.number} that is published is signed by an approval key that root ${roots.length} replaced. The feed never publishes that, so somebody who has the old key may have. Nothing was taken from there: go on from what this folder has, and approve again.`,
    );
  return old.map(
    ({ number }) =>
      `Approval ${number} is signed by an approval key that was replaced since. If it was stolen, look at what that approval says.`,
  );
}

type Named = { readonly id: string; readonly revision: number };
/** The folder's decisions, with what the last approval and the last status take away beside them. */
function withTaken(
  was: Decisions,
  o: {
    readonly policy: Policy;
    readonly out: PublishedNow;
    readonly files: readonly PluginFile[];
    readonly notes: string[];
  },
): Decisions {
  const { policy, notes } = o;
  const { status, former } = o.out;
  const has = (all: readonly Named[], one: Named) =>
    all.some(({ id, revision }) => id === one.id && revision === one.revision);
  const floors = Object.entries(policy.packages).filter(
    ([id, { floor }]) => floor > (was.floors[id] ?? 1),
  );
  /** Whose a digest is, as the path that was signed for it says. */
  const signedAs = (digest: string) => {
    const file = o.files.find(({ sha256, custom }) =>
      [sha256, custom?.klang.manifest].includes(digest),
    );
    const [, id = null, revision] =
      /^(?:packages|files)\/([^/]+\/[^/]+)\/(?:(\d+)\.klang-package$)?/.exec(file?.path ?? '') ??
      [];
    return { id, revision: revision ? Number(revision) : null };
  };
  const gone = new Map(was.withdrawn.map((each) => [each.sha256, each]));
  for (const each of policy.withdrawn) if (!gone.has(each.sha256)) gone.set(each.sha256, each);
  for (const { sha256, reason, since } of status.withdrawn) {
    if (gone.has(sha256)) continue;
    // A replaced key may have been a thief's: what it alone says is for a person to look at.
    if (former) {
      notes.push(
        `Withdrawn by a key that was replaced since, and by nothing else: ${sha256} (${reason}). If it was you, withdraw it again.`,
      );
      continue;
    }
    gone.set(sha256, { sha256, ...signedAs(sha256), say: reason, at: since });
  }
  if (former && status.paused.length + status.unfit.length)
    notes.push(
      'What was paused there was signed by a key that was replaced since: pause again what should be.',
    );
  const theirs = (former ? [] : unknownIn(was, status)).flatMap(({ way, ...each }) => {
    const place = PLACES.find((one) => one === way);
    return place ? [{ ...each, way: place }] : [];
  });
  if (!former) {
    const mine = was.paused.filter((each) => !status.paused.some((one) => isSamePause(one, each)));
    // By its time: another pause of the same revision may be out, and goes on.
    for (const is of new Set(
      mine.map(({ id, revision, since }) => `${id} ${revision} --since ${since}`),
    ))
      notes.push(
        `${is.replace(' --since', ' is paused here since')}, and not where it is published. If that was ended since, “klang-feed resume ${is}”.`,
      );
  }
  const byItself = Object.entries(policy.packages).flatMap(([id, its]) =>
    its.byItself
      .filter(({ revision }) => !has(was.byItself, { id, revision }))
      .map((each) => ({
        ...{ id, revision: each.revision, from: each.from },
        for: each.for.filter(
          (one): one is 'arm64' | 'x86_64' => one === 'arm64' || one === 'x86_64',
        ),
        why: 'It was approved so. Why is written in the copy that was lost.',
      })),
  );
  return {
    ...was,
    withdrawn: [...gone.values()],
    floors: { ...was.floors, ...Object.fromEntries(floors.map(([id, { floor }]) => [id, floor])) },
    paused: [...was.paused, ...theirs],
    unfit: [...was.unfit, ...(former ? [] : status.unfit).filter((each) => !has(was.unfit, each))],
    byItself: [...was.byItself, ...byItself],
  };
}

/** The revisions the last approval offers and the folder lacks, out of their published packages. */
async function packagesOf(
  folder: FeedFolder,
  { packages }: Policy,
  o: {
    readonly files: readonly PluginFile[];
    readonly work: string;
    readonly notes: string[];
    readonly take: (file: PluginFile) => Promise<string>;
  },
): Promise<string[]> {
  const mine = new Set((await folder.revisions()).map(({ id, revision }) => `${id} ${revision}`));
  const signed = new Map(o.files.map((file) => [file.path, file]));
  const found: string[] = [];
  for (const [id, { offered, earlier }] of Object.entries(packages))
    for (const revision of [...earlier, offered]) {
      if (mine.has(`${id} ${revision}`)) continue;
      const file = signed.get(packagePath(id, revision));
      if (!file) throw new Wrong(`Nothing signed names ${id} ${revision}.`);
      const { manifest, media, recipes } = await outOfPackage(await o.take(file), o.work);
      const served = servable(manifest).flatMap(({ sha256, archive }) => {
        const its = signed.get(`files/${id}/${sha256}.${archive}`);
        return its ? [{ sha256, archive, its }] : [];
      });
      for (const { sha256, archive, its } of served)
        await folder.addFile(await o.take(its), sha256, archive);
      await folder.addRevision(id, revision, {
        ...{ manifest, media, recipes },
        hosted: served.map(({ sha256 }) => ({ sha256, from: null })),
        right: async (of) => void (await make(folder, of)),
      });
      found.push(`${id} ${revision}`);
      if (examplesOf(manifest).length)
        o.notes.push(
          `How the sound examples of ${id} ${revision} were made is nowhere but in the copy that was lost: its examples.json. The sounds are back, and the next release needs them made anew.`,
        );
    }
  return found;
}
