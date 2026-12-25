/** Words that anybody may have written. */

/** For a terminal: what moves the cursor, ends a line, turns it around or can't be seen is shown as a mark. */
export const plain = (text: string): string =>
  text.replace(/\n/g, ' ⏎ ').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '\ufffd');
/**
 * Plain text: no control characters, none that hide or turn text around, no brackets of markup. The two joiners are
 * letters' business: Persian, Hindi and many emoji are written with them.
 */
export const PLAIN = /^(?:[^\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>]|[\u200c\u200d])+$/u;
