// A small JSON Schema (2020-12) validator, with only the keywords these specifications' schemas use.
const cp = (s) => [...s].length; // JSON Schema counts code points
const typeOf = (v) =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const reCache = new Map();
const re = (p) => {
  if (!reCache.has(p)) reCache.set(p, new RegExp(p, 'u'));
  return reCache.get(p);
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function valid(s, v) {
  if (s === true) return true;
  if (s === false) return false;
  if (s.type) {
    const t = typeOf(v);
    const ok = (Array.isArray(s.type) ? s.type : [s.type]).some(
      (x) => x === t || (x === 'number' && t === 'integer'),
    );
    if (!ok) return false;
  }
  if ('const' in s && !eq(s.const, v)) return false;
  if (s.enum && !s.enum.some((e) => eq(e, v))) return false;
  if (typeof v === 'string') {
    if (s.pattern && !re(s.pattern).test(v)) return false;
    if (s.maxLength !== undefined && cp(v) > s.maxLength) return false;
    if (s.minLength !== undefined && cp(v) < s.minLength) return false;
    if (s.format === 'date' && !DATE.test(v)) return false;
  }
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) return false;
    if (s.maximum !== undefined && v > s.maximum) return false;
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) return false;
    if (s.maxItems !== undefined && v.length > s.maxItems) return false;
    if (s.items && !v.every((x) => valid(s.items, x))) return false;
  }
  if (typeOf(v) === 'object') {
    for (const r of s.required ?? []) if (!Object.hasOwn(v, r)) return false;
    for (const [k, x] of Object.entries(v)) {
      if (s.propertyNames && !valid(s.propertyNames, k)) return false;
      if (s.properties && Object.hasOwn(s.properties, k)) {
        if (!valid(s.properties[k], x)) return false;
      } else if (s.additionalProperties !== undefined && !valid(s.additionalProperties, x))
        return false;
    }
  }
  if (s.allOf && !s.allOf.every((x) => valid(x, v))) return false;
  if (s.anyOf && !s.anyOf.some((x) => valid(x, v))) return false;
  if (s.oneOf && s.oneOf.filter((x) => valid(x, v)).length !== 1) return false;
  if (s.not && valid(s.not, v)) return false;
  return true;
}
/** Tolerant reading: without the members a schema doesn't name. */
export function strip(s, v) {
  if (!s || typeof s !== 'object' || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return s.items ? v.map((x) => strip(s.items, x)) : v;
  for (const alt of [...(s.anyOf ?? []), ...(s.oneOf ?? []), ...(s.allOf ?? [])]) {
    if (alt.type === 'object' || alt.properties) {
      // choose the branch whose const discriminators match
      const consts = Object.entries(alt.properties ?? {}).filter(([, p]) => 'const' in p);
      if (consts.every(([k, p]) => eq(v[k], p.const))) return strip(alt, v);
    }
  }
  if (s.properties) {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (Object.hasOwn(s.properties, k)) o[k] = strip(s.properties[k], x);
    }
    return o;
  }
  return v;
}
