/** Words that anybody may have written, for a terminal. */

/** What moves the cursor, ends a line, turns it around or can't be seen is shown as a mark. */
export const plain = (text: string): string =>
  text.replace(/\n/g, ' ⏎ ').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '\ufffd');
