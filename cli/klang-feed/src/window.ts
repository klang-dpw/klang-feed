/**
 * What a person who signs sees, in a window they can take in: which plugins, what changed, what they accepted before, how
 * far it is, and one question. The whole of it, value by value, is a word away, and it says how much that is: a signature
 * is a yes to all of it. Nothing marked in it goes unmentioned here.
 */
import { spawnSync } from 'node:child_process';
import { styleText } from 'node:util';
import { plain } from '@klang-feed/package';
import { type Changes, type Difference, differences } from './changes.ts';
import type { Doubts } from './doubt.ts';
import type { Made } from './made.ts';
import type { Step } from './validate/index.ts';
import { shorter } from './words.ts';

/** Where it is drawn: a terminal, or a test's own. */
export interface Screen {
  readonly columns?: number | undefined;
  write(text: string): unknown;
}
type Style = Parameters<typeof styleText>[0];

const DAY = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
export const day = (at: string): string => DAY.format(new Date(at));
const many = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`;
const nameOf = ({ manifest }: Made) => plain(manifest.product.name);
/** One that is only described may have no release. */
const versionOf = ({ manifest }: Made) => plain(manifest.release?.version ?? 'no version');

const [DOWNLOAD, SIGNED, TERMS] = [
  'another download',
  'signed otherwise',
  'other terms for passing it on',
] as const;
/** What a marked value is about, in words. One that isn't here is called by its own name, and never left out. */
const ABOUT: readonly (readonly [RegExp, string])[] = [
  [/^install\[.*\]\.files\[/, DOWNLOAD],
  [/^install.*\.signing/, SIGNED],
  [/^install.*\.permission/, TERMS],
  [/^install/, 'installs otherwise'],
  [/^licence\./, 'other licence details'],
  [/^links\./, 'other links'],
  [/^updates/, 'updates from elsewhere'],
  [/^release\.askFirst/, 'asks something else before it installs'],
  [/^contents/, 'other plug-ins in it'],
  [/^provenance/, 'its page written by another kind of author'],
];
const SAID: Readonly<Record<string, string>> = {
  'product.name': 'name',
  'product.maker': 'maker',
  'licence.plugin': 'licence',
};
/** A value as `facts` writes it: JSON, of which a text needs no quotes here. */
const bare = (value: string | null) => {
  const is: unknown = value === null ? null : JSON.parse(value);
  return typeof is === 'string' ? is : (value ?? 'none');
};
export function inWords(all: readonly Difference[]): string[] {
  const marked = all.filter(({ marked }) => marked);
  const isRelicensed = marked.some(({ what }) => what === 'licence.plugin');
  const words = marked.flatMap(({ what, was, is }) => {
    const said = SAID[what];
    if (said) return `${said} ${bare(was)} → ${bare(is)}`;
    // Its texts and parts go with the licence, which is named beside them.
    if (isRelicensed && what.startsWith('licence.')) return [];
    return ABOUT.find(([about]) => about.test(what))?.[1] ?? what;
  });
  if (marked.length < all.length) words.push('words on its page');
  // What runs comes first, and then whose it is.
  const rank = (one: string) => [DOWNLOAD as string, SIGNED].indexOf(one) >>> 0;
  return [...new Set(words)].sort((a, b) => rank(a) - rank(b));
}

/** What somebody should know of a package before they say yes to it, whatever its page says. */
function remarks({ manifest, served }: Made): string[] {
  const signing = manifest.install.flatMap((way) => ('signing' in way ? (way.signing ?? []) : []));
  const isKnown = signing.every(({ level }) => level === 'notarized' || level === 'developer-id');
  return [
    ...(isKnown ? [] : ['Not signed by a developer Apple knows']),
    ...(manifest.licence.mustAccept ? ['People have to accept its licence'] : []),
    ...(manifest.release?.askFirst ? ['Asks something before it installs'] : []),
    ...(served.size ? ['This feed keeps a copy of the download'] : []),
  ];
}
/** What changed in one, and what it is now that it wasn't. */
function changedIn(one: Made, before: Made | null): string[] {
  if (!before)
    return ['the version before is gone from this folder, so nobody can say what changed'];
  const isKept = one.served.size > 0 && before.served.size === 0;
  const had = remarks(before);
  const now = remarks(one).filter((each) => !had.includes(each));
  return [
    // That it is kept says why the terms are others.
    ...inWords(differences(one, before)).filter((each) => !(isKept && each === TERMS)),
    ...now.map((each) => `${each[0]?.toLowerCase()}${each.slice(1)}`),
  ];
}

/** How many of each, for the question too. */
export function counted({ packages }: Changes): string {
  const anew = packages.filter(({ isNew }) => isNew).length;
  const changed = packages.length - anew;
  return [
    ...(anew ? [many(anew, 'new plugin')] : []),
    ...(changed ? [anew ? `${changed} updated` : many(changed, 'updated plugin')] : []),
  ].join(' and ');
}

export function overview(changes: Changes, publishers: readonly string[] = []): Line[] {
  const anew = changes.packages.filter(({ isNew }) => isNew);
  const changed = changes.packages.filter(({ isNew }) => !isNew);
  const lines: Line[] = [];
  const title = (text: string) => lines.push({ text: '' }, { text, style: 'bold' });
  if (anew.length) title('New');
  for (const { one } of anew)
    lines.push({
      ...{ text: `${nameOf(one)} ${versionOf(one)}`, in: 2 },
      after: `by ${plain(one.manifest.product.maker)} · ${one.id}`,
    });
  // Each remark once, with all it is true of.
  const said = Map.groupBy(
    anew.flatMap(({ one }) => remarks(one).map((remark) => ({ remark, one }))),
    ({ remark }) => remark,
  );
  for (const [remark, all] of said)
    lines.push({
      ...{ text: `${remark}: ${all.map(({ one }) => nameOf(one)).join(', ')}.`, in: 2 },
      style: 'yellow',
    });
  if (changed.length) title('Updated');
  for (const { one, before } of changed) {
    const [was, is] = [before && versionOf(before), versionOf(one)];
    lines.push(
      {
        ...{ text: `${nameOf(one)} ${was && was !== is ? `${was} → ` : ''}${is}`, in: 2 },
        after: one.id,
      },
      { text: changedIn(one, before).map(plain).join(', '), in: 4, style: 'yellow' },
    );
  }
  if (changes.others.length) title('Also');
  for (const each of changes.others)
    lines.push({ text: plain(each), in: 2, style: each.startsWith('!') ? 'yellow' : 'reset' });
  if (publishers.length) lines.push({ text: '' });
  for (const each of publishers) lines.push({ text: plain(each), style: 'dim' });
  return lines;
}

/** What was accepted before, each reason once: twelve checks that one reason answers are one thing to know. */
export function acceptedLines(accepted: Doubts['accepted']): Line[] {
  const all = accepted.flatMap(({ of, result }) =>
    result.accepted ? [{ of, ...result.accepted }] : [],
  );
  if (!all.length) return [];
  const each = Map.groupBy(all, ({ of, why, until, by }) =>
    [of.id, of.revision, why, until, by].join('\n'),
  );
  return [
    ...[{ text: '' }, { text: 'Accepted as it is', style: 'bold' as const }],
    ...[...each.values()].flatMap((same) => {
      const { of, why, until, by } = same[0] as (typeof all)[number];
      return [
        {
          ...{ text: nameOf(of), in: 2 },
          after: `by ${plain(by)}, until ${day(until)}`,
        },
        { text: plain(why), in: 4 },
      ];
    }),
  ];
}

const EACH = 4;
/** Why nothing can be signed, package by package: the same thing said of four formats is said once. */
export function refusal(doubts: readonly string[], packages: readonly Made[]): Line[] {
  const whose = (doubt: string) =>
    packages.find(({ id, revision }) => doubt.startsWith(`${id} ${revision}: `)) ?? null;
  return [
    ...[{ text: '' }, { text: 'Not signed: something speaks against it.', style: 'red' as const }],
    ...[...Map.groupBy(doubts, whose)].flatMap(([of, all]) => {
      const says = all.map((each) => (of ? each.slice(`${of.id} ${of.revision}: `.length) : each));
      const kinds = [...Map.groupBy(says, (each) => /^[a-z-]+\.[a-z-]+/.exec(each)?.[0] ?? each)];
      const more = kinds.length - EACH;
      return [
        { text: of ? nameOf(of) : 'The feed itself', in: 2, ...(of && { after: of.id }) },
        ...kinds.slice(0, EACH).map(([, same]) => ({
          text: `${plain(same[0] as string)}${same.length > 1 ? ` (and ${same.length - 1} more like it)` : ''}`,
          in: 4,
        })),
        ...(more > 0 ? [{ text: `and ${many(more, 'other thing')}`, in: 4 }] : []),
      ];
    }),
  ];
}

export interface Line {
  readonly text: string;
  /** Beside it, where there is room, and paler. */
  readonly after?: string;
  readonly in?: number;
  readonly style?: Style;
}
const WIDEST = 100;
/** A text in rows no wider than that. A word that is wider itself is broken: an address, say. */
export function rows(text: string, width: number): string[] {
  const all: string[] = [];
  let row = '';
  for (let word of text.split(' ')) {
    if (row && row.length + 1 + word.length > width) {
      all.push(row);
      row = '';
    }
    for (; word.length > width; word = word.slice(width)) all.push(word.slice(0, width));
    row = row ? `${row} ${word}` : word;
  }
  return [...all, row];
}

export class Window {
  readonly #out: Screen;
  readonly #began = Date.now();
  #ticks: NodeJS.Timeout | undefined;
  #step = '';
  /** Whether the last row is empty: two of them part nothing more. */
  #isParted = true;
  constructor(out: Screen) {
    this.#out = out;
  }
  get #width() {
    return Math.max(40, Math.min(this.#out.columns || 80, WIDEST));
  }

  show(lines: readonly Line[]): void {
    // What stands beside begins in one column, so that both can be read downwards.
    const beside = Math.min(
      Math.max(0, ...lines.map(({ text, after, in: by = 0 }) => (after ? by + text.length : 0))) +
        3,
      Math.floor(this.#width * 0.6),
    );
    for (const { text, after, in: by = 0, style } of lines) {
      if (text === '' && this.#isParted) continue;
      this.#isParted = text === '';
      const pad = ' '.repeat(by);
      const drawn = (row: string) => pad + (style ? styleText(style, row) : row);
      const all = rows(text, this.#width - by).map(drawn);
      if (after) {
        const used = by + (rows(text, this.#width - by).at(-1) as string).length;
        const gap = Math.max(beside - used, 2);
        const room = this.#width - used - gap;
        if (room >= after.length)
          all.push(`${all.pop()}${' '.repeat(gap)}${styleText('dim', after)}`);
        else all.push(...rows(after, this.#width - 4).map((row) => `    ${styleText('dim', row)}`));
      }
      this.#out.write(`${all.join('\n')}\n`);
    }
  }
  /** Says what is being done, in one row that is written over, with the time it has taken. */
  working(step: string): void {
    this.#step = step;
    this.#draw();
    this.#ticks ??= setInterval(() => this.#draw(), 1000).unref();
  }
  #draw() {
    const all = Math.floor((Date.now() - this.#began) / 1000);
    const took = `${Math.floor(all / 60)}:${String(all % 60).padStart(2, '0')}`;
    // One column less: a full row would begin the next.
    const said = shorter(this.#step, this.#width - took.length - 3);
    this.#out.write(`\r\u001b[K${said}  ${styleText('dim', took)}`);
  }
  /** Takes that row away, and leaves this in its place. */
  done(said?: Line): void {
    clearInterval(this.#ticks);
    this.#ticks = undefined;
    if (this.#step) this.#out.write('\r\u001b[K');
    this.#step = '';
    if (said) this.show([said]);
  }
  /** For whoever went to do something else meanwhile. */
  ring(): void {
    this.#out.write('\u0007');
  }
}

/** A step of the checks, in words. */
export function stepOf(step: Step, packages: readonly Made[]): string {
  if (step.at === 'web') return 'Checking links, files and licences …';
  const its = packages.find(({ id }) => id === step.id);
  return `Opening the downloads, ${step.nth} of ${step.of}: ${its ? nameOf(its) : step.id} …`;
}

/** All of it, to read up and down in, and back to the question. False where this Mac has nothing to read it with. */
export function readThrough(lines: readonly string[]): boolean {
  const { error } = spawnSync('less', ['-P', 'q goes back to the question, / searches'], {
    input: `${lines.join('\n')}\n`,
    stdio: ['pipe', 'inherit', 'inherit'],
    // Options that somebody has for elsewhere could have it end at once, or read colours into this.
    env: { ...process.env, LESS: '', LESSOPEN: '' },
  });
  return !error;
}
