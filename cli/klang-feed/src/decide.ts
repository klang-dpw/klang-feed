/** The owner's word on a package that is out: paused, let go again, or withdrawn. In force with the next publishing. */
import { PLACES } from '@klang-feed/feed';
import { type FeedFolder, type Revision, Wrong } from './folder.ts';
import { digestsOf, make } from './made.ts';
import { writePages } from './open.ts';
import { endedOf, isSame, sinceNow } from './pauses.ts';

const now = () => `${new Date().toISOString().slice(0, 19)}Z`;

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
const timeIn = (said: string): string => {
  // Also one there never was: a thief's pause may say any.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(said)) return said;
  throw new Wrong(`--since is a time as “klang-feed status” writes it: ${now()}`);
};
const because = (why: string | undefined): string => {
  if (!why) throw new Wrong('Say why, for the people who have it: --why "…"');
  return why;
};

export async function decide(
  folder: FeedFolder,
  what: 'pause' | 'resume' | 'withdraw',
  names: readonly string[],
  o: {
    readonly from?: string | undefined;
    readonly why?: string | undefined;
    /** Of a pause: when it began, where it is out already. Of a resume: which ones end, beside this folder's. */
    readonly since?: readonly string[] | undefined;
  },
): Promise<string> {
  const of = await named(folder, names);
  const { id, revision } = of;
  const its = (each: { id: string | null; revision: number | null }) =>
    each.id === id && each.revision === revision;
  const is = `${id} ${revision}`;
  if (what === 'resume') {
    const decided = await folder.decisions();
    if (decided.withdrawn.some(its)) throw new Wrong(`${is} was withdrawn, which is for ever.`);
    // One that is named alone: somebody may have paused it elsewhere, and what is published says so, and since when.
    const ends = o.since?.map(timeIn) ?? decided.paused.filter(its).map(({ since }) => since);
    if (!ends.length)
      throw new Wrong(
        `Nobody paused ${is} in this folder. Where it is published it may be: “klang-feed status” says since when, and --since ends that one. What validation finds wrong ends when validation finds it right.`,
      );
    const all = [...new Set([...endedOf(decided, of), ...ends])].sort();
    await folder.decide((was) => ({
      ...was,
      paused: was.paused.filter((each) => !its(each) || !ends.includes(each.since)),
      resumed: [
        ...was.resumed.filter((each) => !its(each)),
        { id, revision, at: now(), ends: all },
      ],
    }));
    const which =
      ends.length === 1
        ? `The pause of ${is} since ${ends[0]} ends`
        : `${ends.length} pauses of ${is} end`;
    const left = decided.paused.filter((each) => its(each) && !ends.includes(each.since)).length;
    return `${o.since ? which : `All that paused ${is} here ends`}, once you publish${left ? '. Another one goes on' : ''}. “klang-feed status” shows whether it can be had again.`;
  }
  const reason = because(o.why);
  if (what === 'pause') {
    const ways = o.from === undefined ? PLACES : PLACES.filter((place) => place === o.from);
    if (!ways.length) throw new Wrong(`--from is one of ${PLACES.join(', ')}; without it, all.`);
    const decided = await folder.decisions();
    const out = o.since?.map(timeIn).at(-1);
    // Written down once it was let go, it would be another pause, which nobody published.
    if (out && endedOf(decided, of).includes(out))
      throw new Wrong(`The pause of ${is} since ${out} was let go again.`);
    const since = out ?? sinceNow(decided, of);
    const paused = ways.map((way) => ({ id, revision, way, reason, since }));
    await folder.decide((was) => ({
      ...was,
      paused: [...was.paused.filter((each) => !paused.some((one) => isSame(one, each))), ...paused],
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
  // It waits for no page: what is wrong with one is said beside it.
  const page = (await folder.settings()).open
    ? await writePages(folder, [id]).then(
        () => '',
        (error: unknown) =>
          ` Its page can’t be made, and doesn’t say so yet: ${error instanceof Error ? error.message : error}`,
      )
    : '';
  return `${is} and its files are withdrawn: at once when you publish, and for ever with your next approval.${page}`;
}
