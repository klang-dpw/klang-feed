/** A feed's folder as one of its commits has it: what anyone else can read, and what an approval is made from. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FeedFolder, Wrong } from './folder.ts';
import { gitIn } from './git.ts';

/** The commit a folder is at; null: it is in no repository, or its feed names none. */
export type Source = { readonly repository: string; readonly commit: string } | null;
export async function sourceOf(folder: FeedFolder): Promise<Source> {
  const { repository } = await folder.settings();
  if (repository === null) return null;
  const git = gitIn(folder);
  // What isn't committed could never be made again by anyone else.
  const open = await git('status', '--porcelain', '--', '.');
  if (open)
    throw new Wrong(
      `Commit these first, and merge them where others send packages too, so anyone can make this approval again:\n${open}`,
    );
  return { repository, commit: await git('rev-parse', 'HEAD') };
}

/**
 * Whether the feed's own line has this commit, as far as this clone knows of it; null: it knows of none. What is merged
 * there by squashing becomes another commit, and one that is on a branch alone goes with it.
 */
export async function isMerged(folder: FeedFolder, commit: string): Promise<boolean | null> {
  const git = gitIn(folder);
  const has = (ref: string) =>
    git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`).catch(() => null);
  const line = (await has('refs/remotes/origin/HEAD')) ?? (await has('refs/remotes/origin/main'));
  return line === null ? null : isBefore(folder, commit, line);
}
/** Whether one commit is part of another's history. One that isn't here is part of none. */
export const isBefore = (folder: FeedFolder, commit: string, line: string): Promise<boolean> =>
  gitIn(folder)('merge-base', '--is-ancestor', commit, line).then(
    () => true,
    () => false,
  );

/** The feed's folder as a commit has it, where one is named; the one that is worked in, where none is. */
export const folderAt = (folder: FeedFolder, source: Source) =>
  source ? checkout(folder, source.commit) : Promise.resolve({ folder, close: async () => {} });
/** The feed's folder as a commit has it, out of the way of the one that is worked in. */
export async function checkout(folder: FeedFolder, commit: string) {
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(commit)) throw new Wrong('It names no commit.');
  const git = gitIn(folder);
  const at = await mkdtemp(join(tmpdir(), 'klang-feed-commit-'));
  const close = async () => {
    await git('worktree', 'remove', '--force', at).catch(() => undefined);
    await rm(at, { recursive: true, force: true });
  };
  try {
    const below = await git('rev-parse', '--show-prefix');
    await git('worktree', 'add', '--detach', '--force', at, commit);
    return { folder: new FeedFolder(join(at, below)), close };
  } catch (error) {
    await close();
    throw new Wrong(
      `Commit ${commit}, which the approval was made from, can’t be read here: ${(error as Error).message.trim().split('\n').at(-1)}. Fetch the whole history (“git fetch --unshallow”). If it is lost, approve again.`,
    );
  }
}
