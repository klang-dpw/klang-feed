/**
 * Everything a manifest states, each under its path, for a person to read and to hold against the revision before. It
 * knows no field by name, so a field that is new to the format is shown and never passed over.
 */

/** What tells one thing of a list from the others, so that a new one in front doesn't change all that follow. */
function nameOf(value: object, index: number): string {
  const { nativeId, bundle, sha256, to, name, title, how } = value as Record<string, unknown>;
  const digest = typeof sha256 === 'string' ? sha256.slice(0, 12) : undefined;
  return String(nativeId ?? bundle ?? digest ?? to ?? name ?? title ?? how ?? index + 1);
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
    if (of === null || typeof of !== 'object') put(at, of === null ? 'none' : String(of));
    else if (!Array.isArray(of))
      for (const [name, each] of Object.entries(of)) walk(each, at ? `${at}.${name}` : name);
    else if (of.every((each) => each === null || typeof each !== 'object'))
      put(at, of.length ? of.join(' · ') : 'none');
    else for (const [index, each] of of.entries()) walk(each, `${at}[${nameOf(each, index)}]`);
  };
  walk(value, '');
  return found;
}
