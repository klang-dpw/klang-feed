/**
 * An approval, from the folder to the signature. `prepare` makes everything a person must see and what they would sign;
 * only `sign` needs the key. The same steps, run again from the commit an approval names, are how publishing makes sure
 * that what was signed is what lies in the open.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  APPROVAL_DAYS,
  type Body,
  bodyOf,
  type Composed,
  composeApproval,
  filesSigned,
  type Keepers,
  readRoot,
  type Signer,
  signed,
  standsFor,
} from '@klang-feed/feed/write';
import { type Changes, changesOf } from './changes.ts';
import { type Approval, FeedFolder, Wrong } from './folder.ts';
import { type Made, make } from './made.ts';
import { type Offer, offerOf, planOf, policyOf, signedSoFar } from './offer.ts';
import { TOOL } from './validate/report.ts';

const exec = promisify(execFile);
const DAY = 86_400_000;
const timeOf = (at: number) => `${new Date(at).toISOString().slice(0, 19)}Z`;

export interface Prepared {
  readonly composed: Composed;
  readonly offer: Offer;
  readonly changes: Changes;
  readonly keepers: Keepers;
}
/** What approving this folder now would sign. */
export async function prepare(
  working: FeedFolder,
  o: {
    readonly at: number;
    readonly source: Source;
    /** Digests that a status withdrew, and that the person approving says were withdrawn wrongly. */
    readonly notWithdrawn?: readonly string[];
  },
): Promise<Prepared> {
  // From the commit it names and not from what lies around it: what git doesn't have is not what anyone could check.
  const { folder, close } = await folderAt(working, o.source);
  try {
    return await preparedIn(folder, o);
  } finally {
    await close();
  }
}
async function preparedIn(
  folder: FeedFolder,
  { source, notWithdrawn = [], ...o }: Parameters<typeof prepare>[1],
): Promise<Prepared> {
  const [settings, roots, approvals] = await Promise.all([
    folder.settings(),
    folder.roots(),
    folder.approvals(),
  ]);
  const { keepers } = readRoot(roots.at(-1) as Uint8Array);
  const at = Math.floor(o.at / 1000) * 1000;
  const holders = keepers.approval;
  const offer = await offerOf(folder, { approvals, at: timeOf(at), holders });
  const before = signedSoFar(approvals);
  const plan = planOf(offer, {
    ...{ at, before, keepers, settings, source, tool: TOOL, notWithdrawn },
  });
  const last = approvals.at(-1);
  const earlier = last && {
    ...{ policy: policyOf(last), made: await offeredIn(folder, last) },
    ...{ targets: last.roles.get('targets') as Uint8Array, files: filesSigned(before) },
  };
  return {
    ...{ composed: composeApproval(plan), offer, keepers },
    changes: changesOf(offer, earlier ?? null, { keepers, notWithdrawn }),
  };
}
/** The packages an approval offered, as far as the folder still has them. */
async function offeredIn(folder: FeedFolder, approval: Approval): Promise<Made[]> {
  const { packages } = policyOf(approval);
  const all = (await folder.revisions()).filter(
    ({ id, revision }) => packages[id]?.offered === revision,
  );
  return Promise.all(all.map((each) => make(folder, each)));
}

export async function sign(
  folder: FeedFolder,
  { composed, keepers }: Prepared,
  signers: readonly Signer[],
): Promise<Approval> {
  const { keys, threshold } = keepers.approval;
  const mine = signers.filter(({ public: { id } }) => keys.some((each) => each.id === id));
  if (mine.length < threshold)
    throw new Wrong('That is not the key this feed’s root names for the approval.');
  const roles = new Map<string, Uint8Array>();
  // One after another: a hardware key answers one question at a time.
  for (const [role, body] of composed.roles) roles.set(role, await signed(body, mine));
  const policy = composed.documents.get('policy.json') as Uint8Array;
  const approval = { number: composed.version, roles, policy };
  await folder.addApproval(approval);
  return approval;
}

/** Git, as a clone elsewhere would see it: without what this one replaced. */
const gitIn =
  ({ path }: FeedFolder) =>
  async (...args: string[]) =>
    (
      await exec('git', ['--no-replace-objects', '-C', path, ...args], { encoding: 'utf8' })
    ).stdout.trim();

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

/**
 * An approval made again from what it names, and refused where it isn't the same to the digest. Answers with everything
 * it signs, ready to be served.
 */
export async function again(
  folder: FeedFolder,
  approval: Approval,
): Promise<{ readonly composed: Composed; readonly made: readonly Made[] }> {
  const targets = bodyOf(approval.roles.get('targets') as Uint8Array) as Body & {
    readonly 'x-klang': {
      source: Source;
      tool: { name: string; version: string };
      notWithdrawn?: readonly string[];
    };
  };
  const { source, tool, notWithdrawn = [] } = targets['x-klang'];
  const at = Date.parse(targets.expires) - APPROVAL_DAYS * DAY;
  const approvals = (await folder.approvals()).filter(({ number }) => number < approval.number);
  const from = await folderAt(folder, source);
  try {
    const [settings, roots] = await Promise.all([from.folder.settings(), from.folder.roots()]);
    const { keepers } = readRoot(roots.at(-1) as Uint8Array);
    const holders = keepers.approval;
    const offer = await offerOf(from.folder, { approvals, at: timeOf(at), holders });
    const before = signedSoFar(approvals);
    const composed = composeApproval(
      planOf(offer, { at, before, keepers, settings, source, tool, notWithdrawn }),
    );
    const digests = (roles: Iterable<readonly [string, Body]>) =>
      [...roles].map(([role, body]) => `${role} ${standsFor(body).signed}`).sort();
    const [now, then] = [
      digests(composed.roles),
      digests([...approval.roles].map(([role, bytes]) => [role, bodyOf(bytes)] as const)),
    ];
    const other = [
      ...now.filter((each) => !then.includes(each)),
      ...then.filter((each) => !now.includes(each)),
    ];
    if (other.length)
      throw new Wrong(
        `Approval ${approval.number} is not what ${source ? `commit ${source.commit}` : 'this folder'} gives (${other
          .map((each) => each.split(' ')[0])
          .join(', ')}). ${source ? '' : 'Was something changed since? Approve again.'}`.trim(),
      );
    return { composed, made: offer.made };
  } finally {
    await from.close();
  }
}

/** The feed's folder as a commit has it, where one is named; the one that is worked in, where none is. */
const folderAt = (folder: FeedFolder, source: Source) =>
  source ? checkout(folder, source.commit) : Promise.resolve({ folder, close: async () => {} });
/** The feed's folder as a commit has it, out of the way of the one that is worked in. */
async function checkout(folder: FeedFolder, commit: string) {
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
