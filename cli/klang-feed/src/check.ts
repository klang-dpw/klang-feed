/** What is wrong in a feed's folder, as far as the folder itself can tell. */
import { NotWritten } from '@klang-feed/feed/write';
import type { KlangPackage } from '@klang-feed/package';
import { prepare } from './approve.ts';
import { servedWrongly } from './doubt.ts';
import type { FeedFolder } from './folder.ts';
import { wrongInOpen } from './open.ts';
import { strayed } from './page.ts';
import { validate } from './validate/index.ts';
import { isWrong, toldOf } from './validate/report.ts';

/** A pause that stands in the folder and ended already, for whoever thinks that it holds. */
export const noPauses = async (folder: FeedFolder): Promise<string[]> => [
  ...new Set(
    (await folder.endedPauses()).map(
      ({ id, revision, since }) =>
        `${id} ${revision}: the pause of ${since} in feed/decisions.json counts for nothing, as that one was let go again. If it should hold, “klang-feed pause” it anew`,
    ),
  ),
];

export interface Checked {
  readonly packages: number;
  readonly wrong: readonly { readonly stops: boolean; readonly line: string }[];
}
export async function check(
  folder: FeedFolder,
  offered: ReadonlyMap<string, number>,
): Promise<Checked> {
  const { reports: all } = await validate({
    ...{ folder, web: null, now: new Date(), offered, reports: null },
  });
  const wrong = all.flatMap((each) =>
    (['stops', 'warns'] as const).flatMap((outcome) =>
      toldOf(each.checks.filter((one) => isWrong(one) && one.outcome === outcome)).map((line) => ({
        ...{ stops: outcome === 'stops', line: `${each.package}: ${line}` },
      })),
    ),
  );
  const newest = new Map((await folder.revisions()).map((each) => [each.id, each]));
  for (const [id, of] of newest) {
    const line = await strayed(folder, id, (await folder.manifest(of)) as KlangPackage);
    if (line) wrong.push({ stops: true, line: `${id} ${of.revision}: ${line}` });
  }
  for (const line of await wrongInOpen(folder)) wrong.push({ stops: true, line });
  for (const line of await noPauses(folder)) wrong.push({ stops: false, line });
  // An approval would find these as well: revisions that were changed, or don't rise.
  if ((await folder.hasRoot()) && !wrong.some(({ stops }) => stops)) {
    const prepared = await prepare(folder, { at: Date.now(), source: null }).catch(
      (error: unknown) => {
        if (!(error instanceof NotWritten)) throw error;
        wrong.push({ stops: true, line: error.message });
      },
    );
    for (const made of prepared?.offer.unsigned ?? [])
      for (const each of await servedWrongly(folder, made, null))
        wrong.push({ stops: true, line: `${made.id} ${made.revision}: ${each}` });
  }
  return { packages: new Set(all.map((each) => each.package)).size, wrong };
}
