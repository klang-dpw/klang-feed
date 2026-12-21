/**
 * What the gate found of a proposal, as the job that may write on GitHub reads it: that one opens nothing of a stranger's,
 * and believes no more of this than its schema lets through. And what people read of it.
 */
import { PLAIN } from '@klang-feed/feed';
import * as z from 'zod/mini';
import { code, text } from './pages.ts';
import { MAC } from './validate/opened.ts';

const LONGEST = 600;
const LINES = 200;
const line = z.string().check(z.maxLength(LONGEST), z.regex(PLAIN));
const lines = z.array(line).check(z.maxLength(LINES));
const commit = z.string().check(z.regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/));
const mac = z.enum(['arm64', 'x86_64']);
export const verdict = z.strictObject({
  format: z.literal('klang-verdict/1'),
  tool: z.strictObject({ name: line, version: line }),
  at: line,
  ...{ base: commit, head: commit, author: line },
  /** Everything it changes, by its digest: the same where it was only brought up to the feed as it is now. */
  proposes: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
  /** What it proposes; null: no one package. */
  id: z.nullable(line),
  revision: z.nullable(z.number()),
  /** Whose yes it takes, once nothing stops it. */
  needs: z.enum(['owner', 'reviewer']),
  review: z.nullable(z.strictObject({ full: z.boolean(), why: lines })),
  /** The levels that were run to their end. */
  levels: z.array(z.number()),
  /** The kinds of Mac it is for, and those it was tried on. */
  ...{ runsOn: z.array(mac), tried: z.array(mac) },
  /** With any of these it can't be merged. */
  stops: lines,
  warns: lines,
  /** What nobody could say now. An approval asks it again, and refuses without an answer. */
  unasked: lines,
  notes: lines,
  /** What it says otherwise than the revision before. */
  changes: lines,
});
export type Verdict = z.infer<typeof verdict>;

/** As it is written down: what a manifest or a server said is cut to what the schema takes, and said to be cut. */
export function cut(all: Verdict): Verdict {
  const short = (said: string) => {
    const plain = said
      .replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ')
      .replaceAll('<', '‹')
      .replaceAll('>', '›')
      .trim();
    return plain.length > LONGEST ? `${plain.slice(0, LONGEST - 1)}…` : plain;
  };
  const some = (of: readonly string[]) =>
    of.length > LINES
      ? [...of.slice(0, LINES - 1).map(short), `… and ${of.length - LINES + 1} more`]
      : of.map(short);
  return verdict.parse({
    ...{ ...all, author: short(all.author) },
    review: all.review && { ...all.review, why: some(all.review.why) },
    ...{ stops: some(all.stops), warns: some(all.warns), unasked: some(all.unasked) },
    ...{ notes: some(all.notes), changes: some(all.changes) },
  });
}

/** Of several, each by a job of its own: the gate, and those on a Mac. */
export const passes = (all: readonly Verdict[]): boolean =>
  all.length > 0 && all.every(({ stops }) => stops.length === 0);

const LEVEL: Record<number, string> = {
  ...{ 1: 'its form', 2: 'its links', 3: 'its files’ digests', 4: 'what is in its files' },
  ...{ 5: 'whether it works', 6: 'its licence' },
};
/** As long as GitHub takes. */
const MOST = 60_000;
/** The one comment on a pull request. */
export function commentOf(all: readonly Verdict[]): string {
  const whole = said(all);
  if (whole.length <= MOST) return whole;
  const less = said(
    all.map((one) => ({ ...one, changes: ['It is longer than fits here: look at the files'] })),
  );
  return less.length <= MOST ? less : `${less.slice(0, MOST)}…\n`;
}
function said(all: readonly Verdict[]): string {
  const [first] = all;
  if (!first) throw new Error('There is no verdict to tell of.');
  const each = (key: 'stops' | 'warns' | 'unasked' | 'notes') => [
    ...new Set(all.flatMap((one) => one[key])),
  ];
  const { id, revision, review, needs, changes, head } = first;
  const levels = [...new Set(all.flatMap((one) => one.levels))].sort();
  const untried = first.runsOn.filter((each) => !all.some(({ tried }) => tried.includes(each)));
  const part = (title: string, found: readonly string[]) =>
    found.length ? [`**${title}**`, '', ...found.map((said) => `- ${text(said)}`), ''] : [];
  const what = id ? `${code(`${id} ${revision ?? ''}`.trim())}` : 'This proposal';
  return [
    passes(all) ? `### ${what}: nothing stops it` : `### ${what} can’t be merged as it is`,
    '',
    ...part('This has to change', each('stops')),
    ...part('A reviewer looks at this', each('warns')),
    ...part('Nobody could say now. It is asked again before anything is approved', each('unasked')),
    ...part('Good to know', each('notes')),
    ...(changes.length
      ? [
          '<details><summary>What it says otherwise than before</summary>',
          '',
          '```text',
          ...changes.map((said) => said.replaceAll('`', '’')),
          '```',
          '</details>',
          '',
        ]
      : []),
    ...(passes(all)
      ? [
          needs === 'owner' ? 'It waits for this feed’s owner.' : 'It waits for a reviewer.',
          ...(untried.length
            ? [
                `Nobody has tried it on ${untried.map((each) => MAC[each]).join(' or ')} yet: a reviewer starts that, once they know what it is.`,
              ]
            : []),
          ...(review
            ? [
                review.full
                  ? `It takes a full review: ${text(review.why.join('; '))}.`
                  : 'It takes a light review.',
              ]
            : []),
        ]
      : [
          'Push to the same branch to mend it: it is looked at again by itself. What waits for somebody here, as a licence that nobody has read, needs nothing of you: say so, and once that is done close it and open it again.',
        ]),
    '',
    `<sub>Looked at: ${levels.map((one) => LEVEL[one] ?? one).join(', ') || 'who changes what'}. Commit ${head.slice(0, 12)}, by ${first.tool.name} ${text(first.tool.version)}. What a machine finds nothing against isn’t safe for that.</sub>`,
    '',
  ].join('\n');
}
