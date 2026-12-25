/**
 * Everything a manifest states, each under its path, for a person to read and to hold against the revision before. It
 * knows no field by name, so a field that is new to the format is shown and never passed over.
 */

/** What tells one thing of a list from the others, so that a new one in front doesn't change all that follow. */
function nameOf(value: object, index: number): string {
  const { nativeId, bundle, sha256, to, name, title, how, by, kind } = value as Record<
    string,
    unknown
  >;
  const digest = typeof sha256 === 'string' ? sha256.slice(0, 12) : undefined;
  // The ways are tried in their order, so each goes by its place in it.
  if (typeof how === 'string') return `${index + 1} ${how}`;
  return String(nativeId ?? bundle ?? digest ?? to ?? name ?? title ?? by ?? kind ?? index + 1);
}

export function facts(value: unknown): Map<string, string> {
  const found = new Map<string, string>();
  const put = (at: string, says: string) => {
    // Two that go by one name are still two.
    let name = at;
    for (let more = 2; found.has(name); more += 1) name = `${at} (${more})`;
    found.set(name, says);
  };
  const walk = (of: unknown, at: string): void => {
    // As JSON, which tells a word from nothing, and two of them from one.
    if (of === null || typeof of !== 'object') put(at, JSON.stringify(of));
    else if (!Array.isArray(of))
      for (const [name, each] of Object.entries(of)) walk(each, at ? `${at}.${name}` : name);
    else if (of.every((each) => each === null || typeof each !== 'object'))
      put(at, JSON.stringify(of));
    else {
      const names = of.map(nameOf);
      if (names.length > 1) put(`${at}, in order`, JSON.stringify(names));
      for (const [index, each] of of.entries()) walk(each, `${at}[${names[index]}]`);
    }
  };
  walk(value, '');
  return found;
}
