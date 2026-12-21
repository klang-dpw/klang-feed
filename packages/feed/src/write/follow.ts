/**
 * What an approval may never take back of those before it (klang-feed/1 §4): a revision is one package for ever, and
 * the next one is higher; a floor never falls; what was withdrawn for ever stays so.
 */
import type { Policy } from '../documents.ts';
import { BIN_PREFIX } from '../form.ts';
import type { PluginFile } from './approval.ts';
import type { Roles } from './online.ts';
import { NotWritten } from './problem.ts';
import { bodyOf } from './roles.ts';

export interface SignedBefore {
  /** Every file that an approval ever signed, its digest by its path. */
  readonly files: ReadonlyMap<string, string>;
  /** The last approval's; null: this is the first. */
  readonly policy: Policy | null;
}
/** Every file these roles sign for a plugin: what the bins among them name. */
export function filesSigned(roles: Roles): PluginFile[] {
  type Targets = Record<
    string,
    { length: number; hashes: { sha256: string }; custom?: PluginFile['custom'] }
  >;
  return [...roles]
    .filter(([role]) => role.startsWith(BIN_PREFIX))
    .flatMap(([, bytes]) => Object.entries(bodyOf(bytes).targets as Targets))
    .map(([path, { length, hashes, custom }]) => ({
      ...{ path, length, sha256: hashes.sha256 },
      ...(custom ? { custom } : {}),
    }));
}
/** Which package a path is, if it is one. */
export function packageAt(path: string): { readonly id: string; readonly revision: number } | null {
  const [, id, revision] = /^packages\/(.+)\/(\d+)\.klang-package$/.exec(path) ?? [];
  return id ? { id, revision: Number(revision) } : null;
}
/** The highest revision of a package that was ever signed; 0: none was. */
export const highestOf = (files: SignedBefore['files'], id: string): number =>
  [...files.keys()].reduce((most, path) => {
    const its = packageAt(path);
    return its?.id === id ? Math.max(most, its.revision) : most;
  }, 0);

export function mustFollow(
  before: SignedBefore,
  next: { readonly files: readonly PluginFile[]; readonly policy: Policy },
): void {
  for (const { path, sha256 } of next.files) {
    const its = packageAt(path);
    if (!its) continue;
    const { id, revision } = its;
    const was = before.files.get(path);
    const most = highestOf(before.files, id);
    if (was && was !== sha256)
      throw new NotWritten(
        `${id} ${revision} was changed since it was approved: give it revision ${most + 1}.`,
      );
    if (!was && revision <= most)
      throw new NotWritten(`${id} ${revision} is not above ${most}, which was approved.`);
  }
  if (!before.policy) return;
  const gone = new Set(next.policy.withdrawn.map(({ sha256 }) => sha256));
  for (const { sha256 } of before.policy.withdrawn)
    if (!gone.has(sha256))
      throw new NotWritten(`${sha256} was withdrawn for ever, and isn’t in the next approval.`);
  for (const [id, { floor }] of Object.entries(next.policy.packages)) {
    const was = before.policy.packages[id]?.floor ?? 1;
    if (floor < was) throw new NotWritten(`The floor of ${id} was ${was}, and never goes down.`);
  }
}
