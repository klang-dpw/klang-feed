// The answers of klang-package/1 §8, written from its text, on the reference reader of the package. The vocabulary is
// data that every reader takes as it is.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonical, manifestIn } from './package.mjs';

const { kinds: KINDS, details: DETAILS } = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../../packages/package/src/traits.json'), 'utf8'),
);
const CPUS = ['arm64', 'x86_64'];
const LEVELS = ['none', 'ad-hoc', 'developer-id', 'notarized'];
const PLAIN = /^(?:[^\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>]|[\u200c\u200d])+$/u;

function sized(n) {
  if (n < 999_500) return `${Math.max(1, Math.round(n / 1000))} KB`;
  const giga = n >= 999_500_000;
  const amount = n / (giga ? 1e9 : 1e6);
  const short = amount < 9.95 ? String(Math.round(amount * 10) / 10) : String(Math.round(amount));
  return `${short} ${giga ? 'GB' : 'MB'}`;
}
/** §3.11: the sentence of a kind, or undefined where a word is missing. */
function sentence(kind, details) {
  if (!Object.hasOwn(KINDS, kind)) return undefined;
  const parts = KINDS[kind].says.split(/\{([a-z-]+)\}/);
  for (let i = 1; i < parts.length; i += 2) {
    const d = DETAILS[parts[i]];
    const has = Object.hasOwn(details, parts[i]);
    const v = details[parts[i]];
    if (!has) parts[i] = d.unsaid ?? '';
    else if (d.words)
      parts[i] = typeof v === 'string' && Object.hasOwn(d.words, v) ? d.words[v] : null;
    else if (d.text)
      parts[i] =
        typeof v === 'string' && v.length <= 180 && PLAIN.test(v)
          ? d.text.split('{}').join(v)
          : null;
    else parts[i] = Number.isSafeInteger(v) && v > 0 ? d.bytes.split('{}').join(sized(v)) : null;
    if (parts[i] === null) return undefined;
  }
  return parts.join('');
}
function isEarly(kind, tell, details) {
  if (tell !== 'page') return true;
  const k = Object.hasOwn(KINDS, kind) ? KINDS[kind] : { tell: 'page' };
  if (k.tell === 'page') return false;
  if (!k.unless) return true;
  return !Object.entries(k.unless).every(([name, words]) => words.includes(details[name]));
}
const numbers = (v) => v.split('.').map(Number);
const later = (a, b) => {
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

/** §8.2: what the package shows by itself, as [kind, details, { cannot, known, what }]. */
function shows(m, newer, mac, here) {
  const out = [];
  const placed = {};
  for (const cpu of CPUS)
    for (const way of m.install) {
      if (way.how !== 'ready-made' || placed[cpu]) continue;
      const files = way.files.filter((f) => f.for.includes(cpu));
      const bundles = m.contents.bundles.filter((b) => !way.gives || way.gives.includes(b.format));
      if (files.length && bundles.length)
        placed[cpu] = { cpu, files, bundles, signing: way.signing };
    }
  const all = Object.values(placed);
  const its = mac ? all.filter((p) => p.cpu === mac.processor) : all;
  if (newer) out.push(['needs.newer-reader', {}, { cannot: true }]);
  else if (!all.length) out.push(['lacks.way', {}, { cannot: true }]);
  if (all.length) {
    const macs = all.length === 2 ? 'both' : all[0].cpu;
    out.push(
      its.length
        ? ['needs.processor', { macs }, {}]
        : ['needs.processor', { macs, mac: mac.processor }, { cannot: true }],
    );
  }
  const bundles = its.length ? its.flatMap((p) => p.bundles) : m.contents.bundles;
  if (bundles.length) {
    const macos = bundles.map((b) => b.minimumMacos).reduce((a, b) => (later(b, a) ? b : a));
    out.push(
      mac && all.length && later(macos, mac.macos)
        ? ['needs.macos', { macos, has: mac.macos }, { cannot: true }]
        : ['needs.macos', { macos }, {}],
    );
    const formats = [...new Set(bundles.map((b) => b.format))].join(', ');
    out.push(['comes-as.formats', { formats }, {}]);
  }
  const { mustAccept, texts } = m.licence;
  if (mustAccept && texts.length) out.push(['asks.licence', { texts }, {}]);
  if (mustAccept && !texts.length) out.push(['needs.licence-text', {}, { cannot: true }]);
  const why = m.release?.askFirst;
  if (here && why) out.push(['asks.first', { why }, { what: why }]);
  if (its.length) {
    const signing = its.flatMap((p) =>
      p.signing.filter((s) => s.for.includes(p.cpu)).map((s) => ({ ...s, cpu: p.cpu })),
    );
    const level = LEVELS.find((l) => signing.some((s) => s.level === l));
    const known = signing
      .filter((s) => s.level !== 'notarized')
      .every((s) => {
        if (here && here.signing === null) return true;
        const was = LEVELS.indexOf(
          here?.signing.find((h) => h.bundle === s.bundle && (!h.for || h.for.includes(s.cpu)))
            ?.level,
        );
        return was >= 0 && was <= LEVELS.indexOf(s.level);
      });
    out.push(['signed.how', { level }, { known }]);
    const beside = m.contents.data.reduce((n, x) => n + (x.bytes ?? 0), 0);
    const most = (of) => Math.max(...its.map((p) => p[of].reduce((n, x) => n + x.bytes, 0)));
    out.push(['takes.space', { download: most('files'), installed: most('bundles') + beside }, {}]);
  }
  return out;
}

export async function answer({ manifest: given, mac, here }) {
  const { raw, manifest: m } = manifestIn(Buffer.from(canonical(given)));
  const looked = m.looked ?? [];
  const found = shows(m, raw.install.length > 0 && !m.install.length, mac, here);
  const had = new Map();
  for (const look of looked) {
    for (const t of look.found) {
      const early = isEarly(t.kind, t.tell, t.details);
      const was = had.get(t.kind);
      if (!was || (early && !was.early)) had.set(t.kind, { early, t });
    }
  }
  for (const [kind, { t }] of had) found.push([kind, t.details, { what: t.what, trait: true }]);
  const place = (kind) => {
    const i = Object.keys(KINDS).indexOf(kind);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const rank = { cannot: 0, 'before-installing': 1, page: 2 };
  const answers = found.map(([kind, details, o]) => {
    const early = isEarly(
      kind,
      o.trait && had.get(kind).early ? 'before-installing' : 'page',
      details,
    );
    const tell = o.cannot ? 'cannot' : early ? 'before-installing' : 'page';
    const told = here?.told.includes(`${kind} ${canonical(details)}`) && !KINDS[kind]?.again;
    const known = tell === 'before-installing' && !!(o.known ?? told);
    return { kind, tell, says: sentence(kind, details) ?? o.what, known };
  });
  answers.sort((a, b) => rank[a.tell] - rank[b.tell] || place(a.kind) - place(b.kind));
  return { answers, looks: looked.map(({ by, version }) => ({ by, version })) };
}
