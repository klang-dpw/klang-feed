/** Names as somebody reads them who isn't looking closely: two that look alike could pass for one another. */

/** Letters of other alphabets, and digits, that are drawn like a Latin one. */
const DRAWN_LIKE = new Map([
  ['а', 'a'],
  ['α', 'a'],
  ['в', 'b'],
  ['β', 'b'],
  ['с', 'c'],
  ['ϲ', 'c'],
  ['ԁ', 'd'],
  ['е', 'e'],
  ['ε', 'e'],
  ['ө', 'e'],
  ['ɡ', 'g'],
  ['һ', 'h'],
  ['н', 'h'],
  ['і', 'l'],
  ['ι', 'l'],
  ['ı', 'l'],
  ['ӏ', 'l'],
  ['ј', 'j'],
  ['к', 'k'],
  ['κ', 'k'],
  ['м', 'm'],
  ['η', 'n'],
  ['ո', 'n'],
  ['о', 'o'],
  ['ο', 'o'],
  ['σ', 'o'],
  ['р', 'p'],
  ['ρ', 'p'],
  ['ԛ', 'q'],
  ['ѕ', 's'],
  ['т', 't'],
  ['τ', 't'],
  ['υ', 'u'],
  ['ս', 'u'],
  ['ν', 'v'],
  ['ѵ', 'v'],
  ['ԝ', 'w'],
  ['ω', 'w'],
  ['х', 'x'],
  ['χ', 'x'],
  ['у', 'y'],
  ['γ', 'y'],
  ['0', 'o'],
  ['1', 'l'],
  ['3', 'e'],
  ['4', 'a'],
  ['5', 's'],
  ['7', 't'],
  ['8', 'b'],
  ['9', 'g'],
  ['i', 'l'],
]);
const looks = (name: string) =>
  [...name.normalize('NFKD').toLowerCase()]
    .map((letter) => DRAWN_LIKE.get(letter) ?? letter)
    .filter((letter) => /[\p{L}\p{N}]/u.test(letter))
    .join('')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w');

export const areAlike = (one: string, other: string): boolean => looks(one) === looks(other);

/** The first of these names that one is, looks like, or has as a word of its own; null: it is none's. */
export const comesCloseTo = (name: string, taken: readonly string[]): string | null =>
  taken.find((each) => [name, ...name.split(/[\s_-]+/)].some((part) => areAlike(part, each))) ??
  null;
