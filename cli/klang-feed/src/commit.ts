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
  if (open) throw new Wrong(`Commit these first, so anyone can make this approval again:\n${open}`);
  return { repository, commit: await git('rev-parse', 'HEAD') };
}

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
