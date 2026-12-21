/** What speaks against signing: everything that would be signed for the first time is looked at now, from the start. */
import { stat } from 'node:fs/promises';
import { fileDigest } from '@klang-feed/verify';
import type { FeedFolder } from './folder.ts';
import type { Made } from './made.ts';
import { wrongInOpen } from './open.ts';
import { type Reports, validate } from './validate/index.ts';
import { isWrong, keepsBack, told } from './validate/report.ts';
import { reason, type Web } from './validate/web.ts';

export interface Doubts {
  /** Why it can't be signed. */
  readonly doubts: readonly string[];
  /** What a person took as it is, for whoever says yes to the whole. */
  readonly accepted: readonly string[];
}
export async function doubtsOf(o: {
  readonly folder: FeedFolder;
  /** What would be signed for the first time, or offered again. */
  readonly changed: readonly Made[];
  /** What is out, by id. */
  readonly offered: ReadonlyMap<string, number>;
  readonly reports: Reports;
  /** Null: the web can't be asked. What is wrong in the folder, or was found wrong before, still counts. */
  readonly web: Web | null;
  readonly now: Date;
  readonly token?: string | undefined;
}): Promise<Doubts> {
  const { folder, changed, offered, reports, web, now, token } = o;
  const doubts: string[] = [];
  const accepted: string[] = [];
  doubts.push(...(await wrongInOpen(folder)));
  const { open, repository } = await folder.settings();
  if (open && !repository)
    doubts.push('feed.json names no “repository”, so nobody could make this approval again');
  if (!changed.length) return { doubts, accepted };
  const { reports: all } = await validate({
    ...{ folder, web, now, offered, token, only: changed },
    // Nothing that was right before is taken as right now: a memory is a file, and no word of anybody's.
    ...{ reports: web && reports, anew: true },
  });
  for (const made of changed) {
    const { id, revision, digest } = made;
    const report = all.find((each) => each.package === id && each.revision === revision) ?? null;
    const found = new Set(await servedWrongly(folder, made, web));
    if (web || !report) for (const why of keepsBack(report, digest, now)) found.add(why);
    else {
      const last = await reports.of(id, revision);
      for (const { digest: of, checks } of [report, ...(last ? [last] : [])])
        if (of === digest) for (const each of checks.filter(isWrong)) found.add(told(each));
    }
    doubts.push(...[...found].map((why) => `${id} ${revision}: ${why}`));
    for (const each of report?.checks ?? [])
      if (each.accepted) accepted.push(`${id} ${revision}: ${told(each)}`);
  }
  return { doubts, accepted };
}

/** The files the feed serves of it, that aren't there to serve, or are others. */
export async function servedWrongly(
  folder: FeedFolder,
  { served }: Made,
  web: Web | null,
): Promise<string[]> {
  const wrong: string[] = [];
  for (const { sha256, bytes, archive, from } of served.values()) {
    const path = folder.fileAt(sha256, archive);
    const is = await stat(path).catch(() => null);
    if (is) {
      if (is.size !== bytes || (await fileDigest(path)) !== sha256)
        wrong.push(`files/${sha256}.${archive} is another file than its name says`);
    } else if (!from) wrong.push(`the feed is to serve ${sha256}.${archive}, and files/ hasn’t it`);
    else if (web)
      await web.digest(from, bytes).then(
        (digest) => {
          if (digest !== sha256) wrong.push(`${from} is another file, ${digest}`);
        },
        (error: unknown) => wrong.push(`${from}: ${reason(error)}`),
      );
  }
  return wrong;
}
