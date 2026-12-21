/** The owner's word on a package that is out: paused, let go again, or withdrawn. In force with the next publishing. */
import { PLACES } from '@klang-feed/feed';
import { type FeedFolder, type Revision, Wrong } from './folder.ts';
import { digestsOf, make } from './made.ts';

const now = () => `${new Date().toISOString().slice(0, 19)}Z`;

async function named(folder: FeedFolder, [id, revision]: readonly string[]): Promise<Revision> {
  const found = (await folder.revisions()).find(
    (each) => each.id === id && String(each.revision) === revision,
  );
  if (!found) throw new Wrong('Name a package of this feed and its revision: acme/gate 3');
  return found;
}
const because = (why: string | undefined): string => {
  if (!why) throw new Wrong('Say why, for the people who have it: --why "…"');
  return why;
};

export async function decide(
  folder: FeedFolder,
  what: 'pause' | 'resume' | 'withdraw',
  names: readonly string[],
  o: { readonly from?: string | undefined; readonly why?: string | undefined },
): Promise<string> {
  const of = await named(folder, names);
  const { id, revision } = of;
  const its = (each: { id: string; revision: number }) =>
    each.id === id && each.revision === revision;
  const is = `${id} ${revision}`;
  if (what === 'resume') {
    await folder.decide((was) => ({ ...was, paused: was.paused.filter((each) => !its(each)) }));
    return `${is} isn’t paused any more, once you publish.`;
  }
  const reason = because(o.why);
  if (what === 'pause') {
    const ways = o.from === undefined ? PLACES : PLACES.filter((place) => place === o.from);
    if (!ways.length) throw new Wrong(`--from is one of ${PLACES.join(', ')}; without it, all.`);
    const paused = ways.map((way) => ({ id, revision, way, reason, since: now() }));
    await folder.decide((was) => ({
      ...was,
      paused: [...was.paused.filter((each) => !its(each) || !ways.includes(each.way)), ...paused],
    }));
    return `${is} is paused, once you publish.`;
  }
  // The manifest and every file of it: a file that does harm does so in any package that has it.
  const at = now();
  const digests = new Set(digestsOf(await make(folder, of)));
  await folder.decide((was) => ({
    ...was,
    withdrawn: [
      ...was.withdrawn.filter(({ sha256 }) => !digests.has(sha256)),
      ...[...digests].map((sha256) => ({ sha256, id, revision, say: reason, at })),
    ],
  }));
  return `${is} and its files are withdrawn: at once when you publish, and for ever with your next approval.`;
}
