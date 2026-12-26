/** What speaks against signing: everything that would be signed for the first time is looked at now, from the start. */
import { stat } from 'node:fs/promises';
import { fileDigest } from '@klang-feed/verify';
import { unfounded } from './fit.ts';
import type { FeedFolder } from './folder.ts';
import { type Made, make } from './made.ts';
import { wrongInOpen } from './open.ts';
import { type Reports, type Step, validate } from './validate/index.ts';
import { accepting, isWrong, keepsBack, type Result, told } from './validate/report.ts';
import { reason, type Web } from './validate/web.ts';

export interface Doubts {
  /** Why it can't be signed. */
  readonly doubts: readonly string[];
  /** What a person took as it is, for whoever says yes to the whole. */
  readonly accepted: readonly { readonly of: Made; readonly result: Result }[];
}
export async function doubtsOf(o: {
  readonly folder: FeedFolder;
  /** What would be signed for the first time, or offered again. */
  readonly changed: readonly Made[];
  /** Of those, what was never signed: in an open feed somebody has to have tried it. None said: all of them. */
  readonly first?: ReadonlySet<Made>;
  /** What is let install by itself from now on, changed or not. */
  readonly letting?: readonly Made[];
  /** What is out, by id. */
  readonly offered: ReadonlyMap<string, number>;
  readonly reports: Reports;
  /** The plugins' files are brought and opened here, and not only by who wrote the reports: it takes a Mac, and runs nothing of them. */
  readonly openFiles?: boolean;
  /** Null: the web can't be asked. What is wrong in the folder, or was found wrong before, still counts. */
  readonly web: Web | null;
  readonly now: Date;
  readonly token?: string | undefined;
  /** Told how far it is. */
  readonly step?: ((at: Step) => void) | undefined;
}): Promise<Doubts> {
  const { folder, changed, offered, reports, web, now, token, openFiles = false } = o;
  const { first = new Set(changed), letting = [] } = o;
  const doubts: string[] = [];
  const accepted: { of: Made; result: Result }[] = [];
  doubts.push(...(await wrongInOpen(folder)));
  const { open, repository } = await folder.settings();
  if (open && !repository)
    doubts.push('feed.json names no “repository”, so nobody could make this approval again');
  const decisions = await folder.decisions();
  // Of one that is signed already, what was found when it was tried is all there is to go by.
  for (const made of letting.filter((one) => !changed.includes(one))) {
    const report = await reports.of(made.id, made.revision);
    for (const why of await unfounded(folder, made, decisions, report))
      doubts.push(`${made.id} ${made.revision}: ${why}`);
  }
  if (!changed.length) return { doubts, accepted };
  const { reports: all, failed } = await validate({
    ...{ folder, web, now, offered, token, only: changed, open: openFiles },
    // Nothing that was right before is taken as right now: a memory is a file, and no word of anybody's.
    ...{ reports: web && reports, anew: true, step: o.step },
  });
  doubts.push(...failed);
  for (const made of changed) {
    const { id, revision, digest } = made;
    const report = all.find((each) => each.package === id && each.revision === revision) ?? null;
    const found = new Set(await servedWrongly(folder, made, web));
    const taken = new Map<string, Result>();
    // One that is only described has nothing to open. A feed of one's own is believed where there is no Mac to open it on.
    const isTried =
      first.has(made) &&
      made.manifest.install.some(({ how }) => how === 'ready-made') &&
      !(await saysTheSame(folder, made, offered));
    const onMac = !isTried ? [] : open ? BOTH : openFiles ? [4 as const] : [];
    if (web || !report) for (const why of keepsBack(report, digest, now, onMac)) found.add(why);
    else {
      const last = await reports.of(id, revision);
      // What was taken as it is since that report was written counts, as it would in a new one.
      for (const { digest: of, checks } of [report, ...(last ? [last] : [])])
        if (of === digest)
          for (const each of accepting(id, checks, decisions.accepted, now)) {
            if (isWrong(each)) found.add(told(each));
            else if (each.accepted) taken.set(told(each), each);
          }
      const had = last?.digest === digest ? last.levels : [];
      if (open)
        for (const level of onMac.filter((one) => !had.includes(one)))
          found.add(`level ${level} did not run`);
    }
    for (const why of await unfounded(folder, made, decisions, report)) found.add(why);
    doubts.push(...[...found].map((why) => `${id} ${revision}: ${why}`));
    for (const each of report?.checks ?? []) if (each.accepted) taken.set(told(each), each);
    accepted.push(...[...taken.values()].map((result) => ({ of: made, result })));
  }
  return { doubts, accepted };
}

const BOTH = [4, 5] as const;
/** Whether its files are the very ones of what is out, and said to be the same: only its page changed then. */
async function saysTheSame(
  folder: FeedFolder,
  { id, manifest }: Made,
  offered: ReadonlyMap<string, number>,
): Promise<boolean> {
  const out = (await folder.revisions()).find(
    (each) => each.id === id && each.revision === offered.get(id),
  );
  const was = out && (await make(folder, out).catch(() => null));
  // The presets that a plugin brings are words of its page: the very files hold them, whether it names them or not.
  const what = ({ contents: { plugins, ...contents }, install }: Made['manifest']) =>
    JSON.stringify([contents, plugins.map(({ presets: _, ...one }) => one), install]);
  return was ? what(was.manifest) === what(manifest) : false;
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
