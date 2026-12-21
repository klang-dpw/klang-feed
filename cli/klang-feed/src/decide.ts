/** The owner's word on a package that is out: paused, let go again, or withdrawn. In force with the next publishing. */
import { PLACES } from '@klang-feed/feed';
import { type FeedFolder, type Revision, Wrong } from './folder.ts';
import { digestsOf, make } from './made.ts';
import { writePages } from './open.ts';

const timeOf = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const now = () => timeOf(Date.now());

async function named(folder: FeedFolder, [id, revision]: readonly string[]): Promise<Revision> {
  if (!id || !revision) throw new Wrong('Name a package and its revision: acme/gate 3');
  const all = await folder.revisions();
  const its = all.filter((each) => each.id === id);
  const found = its.find((each) => String(each.revision) === revision);
  if (found) return found;
  throw new Wrong(
    its.length
      ? `${id} has no revision ${revision}: it has ${its.map((each) => each.revision).join(', ')}.`
      : `This feed has no ${id}.`,
  );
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
  const its = (each: { id: string | null; revision: number | null }) =>
    each.id === id && each.revision === revision;
  const is = `${id} ${revision}`;
  if (what === 'resume') {
    const { paused, withdrawn } = await folder.decisions();
    if (withdrawn.some(its)) throw new Wrong(`${is} was withdrawn, which is for ever.`);
    await folder.decide((was) => ({
      ...was,
      paused: was.paused.filter((each) => !its(each)),
      resumed: [...was.resumed.filter((each) => !its(each)), { id, revision, at: now() }],
    }));
    if (paused.some(its)) return `${is} isn’t paused any more, once you publish.`;
    // Somebody may have paused it elsewhere, and what is published says so.
    return `Nobody paused ${is} in this folder. If somebody did where it is published, that ends once you publish. What validation finds wrong ends when validation finds it right.`;
  }
  const reason = because(o.why);
  if (what === 'pause') {
    const ways = o.from === undefined ? PLACES : PLACES.filter((place) => place === o.from);
    if (!ways.length) throw new Wrong(`--from is one of ${PLACES.join(', ')}; without it, all.`);
    // After the last time it was let go, whatever this Mac's clock says: a pause from before that is none.
    const ended = (await folder.decisions()).resumed.filter(its).map(({ at }) => Date.parse(at));
    const since = timeOf(Math.max(Date.now(), ...ended.map((at) => at + 1000)));
    const paused = ways.map((way) => ({ id, revision, way, reason, since }));
    await folder.decide((was) => ({
      ...was,
      paused: [...was.paused.filter((each) => !its(each) || !ways.includes(each.way)), ...paused],
    }));
    return `${is} is paused, once you publish.`;
  }
  // The manifest and every file of it: a file that does harm does so in any package that has it.
  const at = now();
  const known = new Set((await folder.decisions()).withdrawn.map(({ sha256 }) => sha256));
  const digests = new Set(digestsOf(await make(folder, of)).filter((digest) => !known.has(digest)));
  // What it was first withdrawn for, and when, stands.
  if (!digests.size) throw new Wrong(`${is} was withdrawn already.`);
  await folder.decide((was) => ({
    ...was,
    withdrawn: [
      ...was.withdrawn,
      ...[...digests].map((sha256) => ({ sha256, id, revision, say: reason, at })),
    ],
  }));
  // Its page tells how to get it by hand. Another that has the same file is told of with the next approval.
  if ((await folder.settings()).open) await writePages(folder, [id]);
  return `${is} and its files are withdrawn: at once when you publish, and for ever with your next approval.`;
}
