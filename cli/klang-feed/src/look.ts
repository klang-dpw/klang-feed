/** What is published, read as a Mac that never saw it reads it, and what waits in the folder. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FeedSource, openFeed, packagePath } from '@klang-feed/feed';
import { bodyOf, memoryTrust } from '@klang-feed/feed/write';
import type { FeedFolder } from './folder.ts';

const DAY = 86_400_000;
export interface Look {
  readonly name: string | null;
  readonly id: string;
  readonly approval: number;
  readonly offered: readonly string[];
  /** What can't be had from somewhere now, and why. */
  readonly paused: readonly string[];
  /** What somebody has to do something about. */
  readonly problems: readonly string[];
  /** In the folder, and in no approval that is out. */
  readonly waiting: readonly string[];
}
export async function look(o: {
  readonly root: Uint8Array;
  readonly source: FeedSource;
  readonly folder: FeedFolder | null;
  readonly now: number;
  /** Fetches every package too, not only what is signed of it. */
  readonly whole: boolean;
}): Promise<Look> {
  const trust = memoryTrust();
  const feed = openFeed({ root: o.root, source: o.source, trust, clock: () => o.now });
  const work = await mkdtemp(join(tmpdir(), 'klang-feed-look-'));
  try {
    const seen = await feed.read(async (view) => {
      const problems: string[] = [];
      const paused: string[] = [];
      if (!view.status) problems.push(`Its status can’t be used: ${words(view.statusFault)}`);
      const offered = await view.offered();
      const { packages } = await view.policy();
      for (const [id, { offered: revision }] of Object.entries(packages)) {
        const found = offered.find(({ manifest }) => manifest.id === id);
        if (!found) problems.push(`${id} ${revision} is not offered, though its policy says so.`);
        const why = Map.groupBy(found?.paused ?? [], ({ reason }) => reason);
        for (const [reason, ways] of why)
          paused.push(
            `${id} ${revision}, from ${ways.map(({ way }) => way).join(', ')}: ${reason}`,
          );
        if (o.whole && found)
          await view
            .fetch(packagePath(id, revision), join(work, 'package'))
            .catch((error: unknown) => problems.push(`${id} ${revision}: ${words(error)}`));
      }
      return { name: view.name, approval: view.approval.version, packages, paused, problems };
    });
    const { paused, problems } = seen;
    // Each role lasts its own time: said while there is still time to renew it.
    const kept = await trust.load(feed.id);
    for (const [role, days] of [
      ...([
        ['timestamp', 3],
        ['snapshot', 3],
        ['status', 3],
      ] as const),
      ...([
        ['targets', 30],
        ['plugins', 30],
        ['root', 30],
      ] as const),
    ]) {
      const file = kept?.files.get(role);
      if (!file) continue;
      const { expires } = bodyOf(file.bytes);
      if (Date.parse(expires) - o.now < days * DAY)
        problems.push(`Its ${role} ends on ${expires}.`);
    }
    const waiting: string[] = [];
    const withdrawn = (await o.folder?.decisions())?.withdrawn ?? [];
    for (const { id, revision } of (await o.folder?.revisions()) ?? []) {
      const its = seen.packages[id];
      if (withdrawn.some((each) => each.id === id && each.revision === revision)) continue;
      if (its?.offered !== revision && !its?.earlier.includes(revision))
        waiting.push(`${id} ${revision}`);
    }
    return {
      ...{ name: seen.name, id: feed.id, approval: seen.approval, paused, problems, waiting },
      offered: Object.entries(seen.packages).map(([id, { offered }]) => `${id} ${offered}`),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));
