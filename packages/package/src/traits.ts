/**
 * What a plugin does or needs that a person may want to know: the kinds there are (klang-package/1 §3.11). They are
 * data, in traits.json, so a new one is an entry there and no code: how it is worded, what can be said of it, and how
 * early it is told at the least.
 */
import type { KlangPackage } from './manifest.ts';
import { PLAIN } from './plain.ts';
import known from './traits.json' with { type: 'json' };

/** How early a person is told: on the plugin's page, or besides before it is installed, which takes their yes. */
export const TELLS = ['page', 'before-installing'] as const;
export type Tell = (typeof TELLS)[number];
/** Who looked: its maker, whoever reviewed it for a feed, or a Mac that tried it. */
export const LOOKERS = ['maker', 'reviewer', 'measured'] as const;

export type Details = Readonly<Record<string, unknown>>;
/** One thing that can be said of a trait: a word of a few, plain text or a size, with how a sentence has it. */
interface Detail {
  readonly words?: Readonly<Record<string, string>>;
  /** `{}` stands for the text, or the size. */
  readonly text?: string;
  readonly bytes?: string;
  /** What the sentence has where nothing is said of it. */
  readonly unsaid?: string;
}
interface Kind {
  /** The sentence, with its details in braces: those, and no others, can be said of it. */
  readonly says: string;
  /** How early at the least. */
  readonly tell: Tell;
  /** The page is enough where each of these details is one of these words. */
  readonly unless?: Readonly<Record<string, readonly string[]>>;
  /** It follows from the rest of the package, which nobody says twice. */
  readonly derived?: boolean;
  /** Each release asks anew, whatever was said yes to before. */
  readonly again?: boolean;
}
export interface Vocabulary {
  readonly details: Readonly<Record<string, Detail>>;
  readonly kinds: Readonly<Record<string, Kind>>;
}
export const VOCABULARY: Vocabulary = known as Vocabulary;

const MAX_TEXT = 180;
const own = <T>(all: Readonly<Record<string, T>>, name: string): T | undefined =>
  Object.hasOwn(all, name) ? all[name] : undefined;
export const kindOf = ({ kinds }: Vocabulary, kind: string): Kind | undefined => own(kinds, kind);

const size = (bytes: number): string => {
  if (bytes < 999_500) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  const [amount, unit] = bytes < 999_500_000 ? [bytes / 1e6, 'MB'] : [bytes / 1e9, 'GB'];
  return `${amount < 9.95 ? amount.toFixed(1).replace(/\.0$/, '') : Math.round(amount)} ${unit}`;
};
/** A detail in its sentence; null: it holds what this vocabulary has no words for. */
function phrase(detail: Detail | undefined, value: unknown): string | null {
  if (!detail) return null;
  if (value === undefined) return detail.unsaid ?? '';
  if (detail.words) return typeof value === 'string' ? (own(detail.words, value) ?? null) : null;
  const put = (form: string, said: string) => form.replace('{}', () => said);
  if (detail.text !== undefined)
    // Nobody checked it while it was read.
    return typeof value === 'string' && value.length <= MAX_TEXT && PLAIN.test(value)
      ? put(detail.text, value)
      : null;
  return detail.bytes !== undefined && Number.isSafeInteger(value) && (value as number) > 0
    ? put(detail.bytes, size(value as number))
    : null;
}
const SLOT = /\{([a-z-]+)\}/g;
const slotsOf = ({ says }: Kind): string[] => [...says.matchAll(SLOT)].map(([, name = '']) => name);

/** The sentence for a trait; null: this vocabulary lacks its kind or a word of it, and only `what` can say it. */
export function worded(vocabulary: Vocabulary, kind: string, details: Details): string | null {
  const its = kindOf(vocabulary, kind);
  if (!its) return null;
  let whole = true;
  const says = its.says.replace(SLOT, (_, name: string) => {
    const part = phrase(own(vocabulary.details, name), own(details, name));
    whole &&= part !== null;
    return part ?? '';
  });
  return whole ? says : null;
}

/** How early a trait is told at the least. What isn't said of it is never taken for harmless. */
export function leastOf(vocabulary: Vocabulary, kind: string, details: Details): Tell {
  const its = kindOf(vocabulary, kind);
  if (!its) return 'page';
  const { unless } = its;
  const isMild =
    unless !== undefined &&
    Object.entries(unless).every(([name, words]) =>
      words.some((word) => word === own(details, name)),
    );
  return isMild ? 'page' : its.tell;
}
export const earlier = (a: Tell, b: Tell): Tell => (a === 'page' ? b : a);

/** What a writer refuses of the looks a package tells of, in sentences. A reader takes all of it. */
export function wrongInLooks(
  { looked = [], product }: Pick<KlangPackage, 'looked' | 'product'>,
  vocabulary: Vocabulary,
): string[] {
  const wrong: string[] = [];
  for (const [index, { by, found }] of looked.entries()) {
    if (by === null) wrong.push('a look doesn’t say who looked');
    else if (looked.slice(0, index).some((other) => other.by === by))
      wrong.push(`${by} is there with two looks`);
    for (const { kind, tell, what, details } of found) {
      const its = kindOf(vocabulary, kind);
      if (!its) {
        wrong.push(`${kind} is no kind of trait of version 1`);
        continue;
      }
      if (its.derived) wrong.push(`${kind} follows from the rest of the package`);
      const slots = slotsOf(its);
      for (const [name, value] of Object.entries(details))
        if (!slots.includes(name)) wrong.push(`${name} is no detail of ${kind}`);
        else if (phrase(own(vocabulary.details, name), value) === null)
          wrong.push(`${name} of ${kind} can’t be ${JSON.stringify(value)}`);
      if (earlier(tell, leastOf(vocabulary, kind, details)) !== tell)
        wrong.push(
          `${kind} as it is here has to be told before installing, and not on the page alone`,
        );
      // An older reader knows nothing of looks, and shows the notes.
      if (tell !== 'page' && !product.notes.includes(what))
        wrong.push(`what is said of ${kind} is not among the product’s notes, word for word`);
    }
  }
  return wrong;
}
