/** Deeper than any manifest. It keeps a hostile one from using up the stack. */
const DEEPEST = 32;

/**
 * The one way a value is written as JSON (RFC 8785), so that the same content always has the same digest. Throws for what
 * has no such writing, or could be read in two ways.
 */
export function canonical(value: unknown, deep = 0): string {
  if (deep > DEEPEST) throw new Error('Nested too deep');
  if (Array.isArray(value)) return `[${value.map((each) => canonical(each, deep + 1)).join(',')}]`;
  if (value === null || typeof value !== 'object') {
    const text = JSON.stringify(value);
    if (text === undefined || (typeof value === 'number' && !Number.isFinite(value)))
      throw new Error('Not a JSON value');
    if (typeof value === 'string' && /\p{Cs}/u.test(value)) throw new Error('Half a character');
    return text;
  }
  // By UTF-16 code units, which is how JavaScript compares strings.
  const names = Object.keys(value).sort();
  // Some readers take this name for something else than a field.
  if (names.includes('__proto__')) throw new Error('A field is named __proto__');
  return `{${names.map((name) => `${canonical(name, deep)}:${canonical((value as Record<string, unknown>)[name], deep + 1)}`).join(',')}}`;
}
