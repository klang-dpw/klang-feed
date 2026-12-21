// The library of packages/feed, as the harness asks it.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FeedProblem, folderSource, folderTrust, openFeed } from '@klang-feed/feed';

export function open({ trust, root, floor = null, built = null }) {
  async function step({ served, now, action, path, byItself, ...ask }) {
    const feed = openFeed({
      root,
      source: folderSource(served),
      trust: folderTrust(trust),
      floor,
      built,
      clock: () => now,
    });
    const work = mkdtempSync(join(tmpdir(), 'klang-feed-got-'));
    try {
      return await feed.read(async (view) => {
        if (action === 'refresh') return { ok: true };
        if (action === 'lookup') {
          const info = await view.lookup(path);
          if (info) await view.fetchToLookInto(path, join(work, 'file'));
          return info ? { found: true, sha256: info.sha256 } : { found: false };
        }
        if (action === 'offered')
          return {
            offered: (await view.offered()).map((each) => each.manifest.id),
            status: view.status ? 'current' : 'unknown',
          };
        const allowed = await view.allow(
          { processor: 'arm64', installed: null, by: byItself ? 'itself' : 'person', ...ask },
          work,
        );
        return { ok: true, sha256: /([0-9a-f]{64})\.klang-package$/.exec(allowed.package)[1] };
      });
    } catch (error) {
      if (error instanceof FeedProblem) return { refused: error.kind };
      throw error;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  return { step };
}
